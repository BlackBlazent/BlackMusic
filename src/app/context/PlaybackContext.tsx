import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isRouted } from "@/lib/audio/audioEngine";
import { PlaybackRecovery, REASONS, classify, extensionOfPath, isTruncatedEnd, recordDiagnostic, type FailureSnapshot } from "@/lib/audio/playbackRecovery";
import { mimeTypeFor } from "@/lib/library/localAudioSource";
import { serviceFetch } from "@/lib/services/serviceFetch";
import type { LoopSection, RepeatMode, Track } from "@/lib/types";
import { usePlaybackHistory } from "./PlaybackHistoryContext";
import { useActionHistory } from "./ActionHistoryContext";
import { useNotifications } from "./NotificationsContext";
import { createLocalBlobUrl } from "@/lib/library/localAudioSource";
import { needsResolving, resolveStream } from "@/lib/services/streamResolver";
import { useLibrary } from "./LibraryContext";
import { getPreference, setPreference } from "@/lib/preferencesStore";
import {
  ensureSpotifyPlayer,
  isSpotifyTrackId,
  spotifyPause,
  spotifyPlayUri,
  spotifyResume,
  spotifySeek,
  spotifySetVolume,
  type SpotifyPlaybackState,
} from "@/lib/services/spotifyPlayerBridge";

interface PlaybackContextValue {
  queue: Track[];
  currentTrack: Track | null;
  currentIndex: number;
  isPlaying: boolean;
  position: number;
  duration: number;
  volume: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  playbackRate: number;
  loopSection: LoopSection;
  /** Plays `track` immediately. If `queue` is given, replaces the play queue with it. */
  playTrack: (track: Track, queue?: Track[]) => void;
  togglePlay: () => void;
  next: () => void;
  previous: () => void;
  seek: (seconds: number) => void;
  setVolume: (volume: number) => void;
  toggleShuffle: () => void;
  cycleRepeatMode: () => void;
  setPlaybackRate: (rate: number) => void;
  setLoopSection: (section: LoopSection) => void;
  /** Mutes the local audio engine (still runs as the clock) — used when Video Mode supplies the sound. */
  setAudioMuted: (muted: boolean) => void;
  /** Sleep timer: stops once whole tracks totalling `minutes` have played. */
  sleepTimer: SleepTimerState | null;
  startSleepTimer: (minutes: number) => void;
  cancelSleepTimer: () => void;
  /** Replaces the play queue without changing what's playing (strip reorder/remove). */
  reorderQueue: (next: Track[]) => void;
  /** 2.2.0: the one shared <audio> engine — the analyser, filters, cutter preview and fader tap into it. */
  audioElement: HTMLAudioElement | null;
  /** 2.2.0: multiplies the user's volume (auto-volume, deep-sleep fader, normalizer). 1 = unchanged. */
  setGainMultiplier: (multiplier: number) => void;
}

export interface SleepTimerState {
  minutes: number;
  /** Seconds of music still to play before stopping (counted in whole tracks). */
  remainingSeconds: number;
}

const SESSION_KEY = "blackmusic:playbackSession";
interface SavedSession {
  /** Local tracks are stored by id only (the library is the source of truth); remote tracks in full. */
  items: ({ id: string } | { track: Track })[];
  index: number;
  position: number;
  volume: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  playbackRate: number;
}

const PlaybackContext = createContext<PlaybackContextValue | null>(null);

/**
 * 3.1.0 (Part XIII) — a SECOND, tiny context holding only "which track is current" and "is the engine actually playing". Track lists read this
 * instead of usePlayback(), so rows don't re-render on every position tick, and the indicator follows the real player state (not a selection).
 */
export interface ActivePlayState { trackId: string | null; playing: boolean }
const ActivePlayContext = createContext<ActivePlayState>({ trackId: null, playing: false });
export function useActivePlayState(): ActivePlayState {
  return useContext(ActivePlayContext);
}

const DEFAULT_LOOP_SECTION: LoopSection = { enabled: false, start: 0, end: 0 };

export function PlaybackProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  if (!audioRef.current && typeof window !== "undefined") {
    audioRef.current = new Audio();
  }

  const { recordPlay, recordSkip } = usePlaybackHistory();
  const { pushAction } = useActionHistory();
  const { push: pushNotification } = useNotifications();
  const { tracks: libraryTracks, ready: libraryReady } = useLibrary();

  const [queue, setQueue] = useState<Track[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.8);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("off");
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [loopSection, setLoopSectionState] = useState<LoopSection>(DEFAULT_LOOP_SECTION);
  const [sleepTimer, setSleepTimer] = useState<SleepTimerState | null>(null);
  const sleepRef = useRef<SleepTimerState | null>(null);
  sleepRef.current = sleepTimer;
  const pendingSeekRef = useRef<number | null>(null);
  const sessionReadyRef = useRef(false);

  // Kept alongside their state counterparts so callbacks that are only ever
  // (re)created once — the <audio> listeners, the Spotify state-change handler —
  // can still read the current value instead of a stale closed-over one.
  const repeatModeRef = useRef(repeatMode);
  repeatModeRef.current = repeatMode;
  const loopSectionRef = useRef(loopSection);
  loopSectionRef.current = loopSection;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;

  const currentTrack = currentIndex >= 0 ? queue[currentIndex] ?? null : null;
  const currentTrackRef = useRef<Track | null>(currentTrack);
  currentTrackRef.current = currentTrack;

  // Tracks the blob: URL currently assigned to the <audio> element (local
  // files only — see loadTrackAt) so it can be revoked on the next track
  // change or unmount instead of leaking memory.
  const currentBlobUrlRef = useRef<string | null>(null);
  // Guards against a slow blob read finishing after the user has already
  // moved on to a different track (e.g. rapid skips) and clobbering it.
  const loadRequestIdRef = useRef(0);
  // 3.1.0 — failure diagnosis & recovery (see lib/audio/playbackRecovery.ts).
  const recoveryRef = useRef(new PlaybackRecovery());
  // What the listener last asked for. Recovery only keeps playback going when this is "play" (user pause/stop is respected).
  const userIntentRef = useRef<"play" | "pause">("pause");
  // One auto-advance per loaded source, and one failure verdict per loaded source — no duplicate "next" triggers.
  const advancedForRequestRef = useRef(-1);
  const failureHandledForRequestRef = useRef(-1);
  // Blob URLs of previous sources, revoked only AFTER the new source is attached (revoking early could break a still-playing track).
  const staleBlobUrlsRef = useRef<string[]>([]);
  // Assigned further down (they read queue/index/repeat state); declared here so loadTrackAt's callbacks can reach them.
  const recoverRef = useRef<(info: { code: number; message: string; truncated?: boolean; hasSource?: boolean }) => boolean>(() => false);
  const unplayableRef = useRef<(track: Track, reason: string, _generic?: boolean) => void>(() => {});

  // --- Spotify bridge ----------------------------------------------------------
  //
  // Spotify's streams are DRM-protected and can only play through their own Web
  // Playback SDK, not a plain <audio src>. Rather than pop open some separate
  // "Spotify window", the SDK player is just a second engine feeding the exact
  // same position/duration/isPlaying state as the <audio> element — every page
  // that reads usePlayback() (the global bar, Playground) works the same either
  // way, without knowing which engine is actually behind it.

  const handleSpotifyState = useCallback((state: SpotifyPlaybackState | null) => {
    const track = currentTrackRef.current;
    if (!track || !isSpotifyTrackId(track.id) || !state) return;
    setPosition(state.positionMs / 1000);
    setDuration(state.durationMs / 1000);
    setIsPlaying(!state.paused);
  }, []);

  // --- transport ---------------------------------------------------------------
  //
  // Every one of these takes the queue it should act on as an explicit argument
  // rather than reading `queue` off React state. That matters specifically in
  // `playTrack`: it calls `setQueue(effectiveQueue)` and then needs to load a
  // track from *that* queue in the same call — but `setQueue` doesn't take
  // effect until the next render, so anything reading the `queue` *state*
  // synchronously afterwards (in the same tick) would still see the previous
  // queue. That was a real bug here before: switching from one queue (e.g. an
  // Audius track played from Online) to a track in a different queue (e.g.
  // Local) loaded the wrong `<audio>` source — metadata displayed correctly
  // because it just reflects `queue[currentIndex]` from state, but the actual
  // audio element kept playing/showing the previous queue's track, which is
  // exactly the "duration and seek stuck on the previous track" symptom.

  const loadTrackAt = useCallback(
    (targetQueue: Track[], index: number, autoplay: boolean, opts?: { retry?: boolean; auto?: boolean; startAt?: number }) => {
      const track = targetQueue[index];
      const audio = audioRef.current;
      if (!track) return;

      const requestId = ++loadRequestIdRef.current;

      // Added lines
      // Release the previous local or remote Blob URL whenever
      // the playback source changes.
      if (currentBlobUrlRef.current) {
        staleBlobUrlsRef.current.push(currentBlobUrlRef.current);
        currentBlobUrlRef.current = null;
      }
      const flushStaleBlobs = () => {
        for (const u of staleBlobUrlsRef.current.splice(0)) URL.revokeObjectURL(u);
      };

      // A deliberate load (not a recovery retry or an automatic advance) gives the track a clean failure record.
      if (!opts?.retry && !opts?.auto) recoveryRef.current.beginUserLoad(track.id);
      userIntentRef.current = autoplay ? "play" : "pause";
      // Only a recovery retry sets this here; session restore sets pendingSeekRef itself before calling in.
      if (opts?.startAt !== undefined) pendingSeekRef.current = opts.startAt > 0 ? opts.startAt : null;

      setCurrentIndex(index);
      // Sleep timer counts WHOLE tracks: a track that has started will finish.
      if (autoplay && !opts?.retry && sleepRef.current) {
        const left = sleepRef.current.remainingSeconds - (track.duration || 180);
        setSleepTimer({ ...sleepRef.current, remainingSeconds: left });
      }
      // Reset immediately so the UI doesn't show the previous track's
      // duration/position for the moment before the new source loads.
      setDuration(0);
      setPosition(0);

      if (isSpotifyTrackId(track.id)) {
        flushStaleBlobs();
        audio?.pause(); // make sure the local element isn't also making sound
        if (audio?.src) {
          audio.removeAttribute("src");
          audio.load();
        }
        if (autoplay) {
          recordPlay(track.id);
          void ensureSpotifyPlayer(handleSpotifyState).then(async () => {
            await spotifySetVolume(volumeRef.current);
            await spotifyPlayUri(track.id);
          });
        }
        return;
      }

      void spotifyPause(); // make sure a previous Spotify track isn't still playing underneath
      if (!audio) return;

      {/*
      const assignAndMaybePlay = (src: string) => {
        if (loadRequestIdRef.current !== requestId) return; // superseded by a newer load
        audio.src = src;
        if (autoplay) {
          void audio.play().catch((err) => {
            pushNotification("Couldn't play track", `${track.title}: ${err instanceof Error ? err.message : String(err)}`);
          });
          recordPlay(track.id);
        }
      };
      */}

    const assignAndMaybePlay = async (rawSrc: string) => {
      if (loadRequestIdRef.current !== requestId) return;
    
      let src = rawSrc;
    
      // Once the element has been routed through the effects graph (createMediaElementSource) it can never be un-routed, and a
      // cross-origin stream played through that graph is SILENT while currentTime keeps advancing. Give it a same-origin blob.
      if (isRouted() && /^https?:/i.test(rawSrc)) {
        try {
          const res = await serviceFetch(rawSrc);
          if (!res.ok) throw new Error(`The stream answered ${res.status}.`);
    
          const blobUrl = URL.createObjectURL(await res.blob());
    
          if (loadRequestIdRef.current !== requestId) {
            URL.revokeObjectURL(blobUrl);
            return;
          }
    
          if (currentBlobUrlRef.current) {
            URL.revokeObjectURL(currentBlobUrlRef.current);
          }
    
          currentBlobUrlRef.current = blobUrl;
          src = blobUrl;
        } catch (err) {
          if (loadRequestIdRef.current !== requestId) return;
    
          unplayableRef.current(track, `the stream couldn't be fetched (${err instanceof Error ? err.message : String(err)})`);
          return;
        }
      }
    
      audio.src = src;
      flushStaleBlobs(); // the new source is attached — only now is it safe to release the previous one(s)
    
      if (autoplay) {
        void audio.play().catch((err) => {
          // AbortError = a newer load superseded this play(); NotAllowedError = the browser wants a gesture. Neither is a broken track.
          const name = err instanceof DOMException ? err.name : "";
          if (name === "AbortError" || loadRequestIdRef.current !== requestId) return;
          if (name === "NotAllowedError") {
            userIntentRef.current = "pause";
            setIsPlaying(false);
            pushNotification("Press play to start", `${track.title} is ready.`);
            return;
          }
          // NotSupportedError → the <audio> "error" event follows and goes through recovery; anything else is reported once.
          if (name !== "NotSupportedError") unplayableRef.current(track, err instanceof Error ? err.message : String(err), true);
        });
    
        if (!opts?.retry) recordPlay(track.id);
      }
    };
        

      // Local files: read through the same fs call scanning already proves
      // works, and hand the <audio> element a plain blob: URL — see
      // localAudioSource.ts for why this is preferred over the asset:// URL.
      // Anything else (Audius, or any future remote source) already has a
      // normal http(s) stream URL that <audio> can use directly.
      if (track.path) {

        /*
        if (currentBlobUrlRef.current) {
          URL.revokeObjectURL(currentBlobUrlRef.current);
          currentBlobUrlRef.current = null;
        }
        */

        createLocalBlobUrl(track.path)
          .then((blobUrl) => {
            if (loadRequestIdRef.current !== requestId) {
              URL.revokeObjectURL(blobUrl); // superseded before it even loaded
              return;
            }
            currentBlobUrlRef.current = blobUrl;
            // assignAndMaybePlay(blobUrl);
            // Add void
            void assignAndMaybePlay(blobUrl);
          })
          .catch((err) => {
            if (loadRequestIdRef.current !== requestId) return;
            flushStaleBlobs();
            unplayableRef.current(track, `the file couldn't be read (${err instanceof Error ? err.message : String(err)})`);
          });
        return;
      }

      // 2.2.0: YouTube / Last.fm / MusicBrainz / Tidal tracks list music without a stream URL — resolve one first.
      if (needsResolving(track)) {
        pushNotification("Finding a stream…", `${track.title} — ${track.artist}`);
        resolveStream(track)
          .then(({ url, preview, matched }) => {
            if (loadRequestIdRef.current !== requestId) return;
            if (preview) pushNotification("Playing a 30-second preview", "Only a preview of this track was available. On desktop you can allow full playback by turning on online access without keys in Settings → Service API keys; otherwise it may need setup in Settings → Plug-ins & Tools.");
            // 3.1.0 (Part VI): be honest when the audio is a public match, not the original service's own stream.
            else if (matched) pushNotification("Matched on a public source", `${track.title} — ${track.artist} is playing from a matching public version, not the original service's own stream.`);
            // assignAndMaybePlay(url);
            // Add void
            void assignAndMaybePlay(url);
          })
          .catch((err) => {
            if (loadRequestIdRef.current !== requestId) return;
            unplayableRef.current(track, err instanceof Error ? err.message : String(err));
          });
        return;
      }

      // assignAndMaybePlay(track.sourceUrl);
      // Add void
      void assignAndMaybePlay(track.sourceUrl);
    },
    [recordPlay, handleSpotifyState, pushNotification],
  );

  const resolveNextIndex = useCallback(
    (targetQueue: Track[], direction: 1 | -1): number => {
      if (targetQueue.length === 0) return -1;
      if (shuffle) {
        if (targetQueue.length === 1) return 0;
        let candidate = currentIndex;
        while (candidate === currentIndex) candidate = Math.floor(Math.random() * targetQueue.length);
        return candidate;
      }
      const next = currentIndex + direction;
      if (next < 0) return repeatMode === "queue" ? targetQueue.length - 1 : 0;
      if (next >= targetQueue.length) return repeatMode === "queue" ? 0 : targetQueue.length - 1;
      return next;
    },
    [currentIndex, shuffle, repeatMode],
  );

  const advanceRef = useRef<(cause: "auto" | "manual") => void>(() => {});
  advanceRef.current = (cause: "auto" | "manual") => {
    const audio = audioRef.current;
    if (!audio) return;
    // Sleep timer: the budget was spent when the current track started — stop at its end.
    if (cause === "auto" && sleepRef.current && sleepRef.current.remainingSeconds <= 0) {
      setIsPlaying(false);
      setSleepTimer(null);
      pushNotification("Sleep timer", "Playback stopped — sweet dreams.");
      return;
    }
    if (cause === "auto" && repeatMode === "track") {
      audio.currentTime = 0;
      void audio.play();
      return;
    }
    // Spec 5.2: prevent duplicate next-track triggers — an automatic advance happens at most once per loaded source.
    if (cause === "auto") {
      if (advancedForRequestRef.current === loadRequestIdRef.current) return;
      advancedForRequestRef.current = loadRequestIdRef.current;
    }
    const nextIndex = resolveNextIndex(queue, 1);
    if (nextIndex === -1) return;
    if (cause === "auto" && repeatMode === "off" && nextIndex <= currentIndex) {
      setIsPlaying(false);
      return; // reached the end of the queue with nothing to repeat into
    }
    loadTrackAt(queue, nextIndex, true, cause === "auto" ? { auto: true } : undefined);
  };

  /** Next track after the current one that hasn't already failed — queue order preserved, repeat/shuffle respected. -1 = none. */
  const pickNextPlayable = (): number => {
    const n = queue.length;
    if (n <= 1) return -1;
    if (shuffle) {
      for (let tries = 0; tries < n * 2; tries++) {
        const idx = resolveNextIndex(queue, 1);
        if (idx !== -1 && idx !== currentIndex && !recoveryRef.current.hasFailed(queue[idx].id)) return idx;
      }
      return -1;
    }
    for (let step = 1; step < n; step++) {
      let idx = currentIndex + step;
      if (idx >= n) {
        if (repeatMode !== "queue") return -1;
        idx %= n;
      }
      if (!recoveryRef.current.hasFailed(queue[idx].id)) return idx;
    }
    return -1;
  };

  /**
   * Spec 5.2 recovery sequence: detect → capture state → classify → reload (resume) → full reset → retry → skip to the next playable
   * track → continue. Returns true when it started a retry (so a truncated `ended` doesn't also advance).
   */
  recoverRef.current = (info) => {
    const audio = audioRef.current;
    const track = currentTrackRef.current;
    if (!audio || !track || isSpotifyTrackId(track.id)) return false;
    // One verdict per loaded source — an error event firing twice (or error + ended) must not double-trigger.
    if (failureHandledForRequestRef.current === loadRequestIdRef.current) return false;

    const snapshot: FailureSnapshot = {
      trackId: track.id,
      title: track.title,
      code: info.code,
      message: info.message,
      position: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      readyState: audio.readyState,
      networkState: audio.networkState,
      hasSource: info.hasSource ?? true,
      source: track.path ? "local" : "remote",
      extension: extensionOfPath(track.path),
      truncated: Boolean(info.truncated),
    };
    const kind = classify(snapshot);
    if (kind === "ignore") return false;
    failureHandledForRequestRef.current = loadRequestIdRef.current;
    const step = recoveryRef.current.plan(snapshot);
    // Diagnostic trail for bug reports (spec 5.1: trace the actual error; code 3 has no single cause).
    const diag = {
      ...snapshot,
      at: Date.now(),
      kind,
      step: step.action,
      canPlayType: snapshot.extension ? audio.canPlayType(mimeTypeFor(snapshot.extension)) || "no" : "n/a",
      platform: typeof navigator !== "undefined" ? navigator.userAgent : "",
    };
    recordDiagnostic(diag);
    console.warn("[BlackMusic] playback failure", diag);

    // The listener paused/stopped: don't fight them. Report once, don't retry or skip.
    if (userIntentRef.current !== "play") {
      setIsPlaying(false);
      if (recoveryRef.current.shouldNotify(track.id, kind)) pushNotification("Playback error", `Couldn't play "${track.title}" — ${REASONS[kind]}.`);
      return false;
    }

    switch (step.action) {
      case "ignore":
        return false;
      case "resume":
        loadTrackAt(queue, currentIndex, true, { retry: true, startAt: step.startAt });
        return true;
      case "restart":
        loadTrackAt(queue, currentIndex, true, { retry: true, startAt: 0 });
        return true;
      case "skip": {
        const nextIndex = pickNextPlayable();
        if (recoveryRef.current.shouldNotify(track.id, "skip")) {
          pushNotification("Skipped a track", `"${track.title}" — ${step.reason}.${nextIndex === -1 ? "" : " Moving on."}`);
        }
        if (nextIndex === -1) {
          setIsPlaying(false);
          userIntentRef.current = "pause";
          audio.pause();
          return false;
        }
        loadTrackAt(queue, nextIndex, true, { auto: true });
        return true;
      }
      case "stop":
        setIsPlaying(false);
        userIntentRef.current = "pause";
        audio.pause();
        pushNotification("Playback paused", `${step.reason}. Check the folder or drive these tracks live on.`);
        return false;
    }
    return false;
  };

  // A source that never reached the <audio> element (file unreadable, stream unresolved) goes through the same bounded recovery.
  unplayableRef.current = (track, reason) => {
    if (currentTrackRef.current?.id !== track.id) return;
    const audio = audioRef.current;
    // No src was assigned yet: take the "network" path (reload → restart → skip) without an <audio> error code.
    const handled = recoverRef.current({ code: 2, message: reason });
    if (!handled && audio && userIntentRef.current === "play" && recoveryRef.current.shouldNotify(track.id, "unplayable")) {
      pushNotification("Couldn't play track", `${track.title}: ${reason}`);
    }
  };

  // --- <audio> element wiring ---------------------------------------------------
  // Only ever fires for local/Audius tracks — Spotify tracks never touch this
  // element, so its "ended" event can't auto-advance a Spotify track (Spotify
  // just stops after the one URI it was given finishes; see PlaybackContext's
  // notes in DEVELOPMENT.md for what a full Spotify queue integration needs).

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onTimeUpdate = () => {
      setPosition(audio.currentTime);
      // Recovery bookkeeping: a reloaded track that has played on for a few seconds is healthy again; a track that plays normally ends any failure streak.
      const playing = currentTrackRef.current;
      if (playing) {
        recoveryRef.current.noteProgress(playing.id, audio.currentTime);
        if (audio.currentTime > 5) recoveryRef.current.noteHealthyPlayback();
      }
      const loop = loopSectionRef.current;
      if (loop.enabled && audio.currentTime >= loop.end) {
        audio.currentTime = loop.start;
      }
    };
    // Some files (particularly certain MP3 encodes without an accurate VBR
    // header) report `duration` as NaN/Infinity right when `loadedmetadata`
    // fires, with the real value only arriving later via `durationchange` —
    // without this listener those tracks would show a stuck 0:00 forever.
    const onDurationChange = () => {
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
      if (pendingSeekRef.current !== null && Number.isFinite(audio.duration)) {
        audio.currentTime = Math.min(pendingSeekRef.current, audio.duration);
        setPosition(audio.currentTime);
        pendingSeekRef.current = null;
      }
    };
    const onEnded = () => {
      // `ended` far from the real end of a local file = truncated decode / bad header, not a finish: reload and carry on once (bounded),
      // otherwise accept it as the end. Never for loop/repeat-track handling, which advanceRef owns.
      const t = currentTrackRef.current;
      if (t && t.path && repeatModeRef.current !== "track" && isTruncatedEnd(t.duration, audio.currentTime, "local")) {
        if (recoverRef.current({ code: 0, message: "ended before the end of the file", truncated: true })) return;
      }
      advanceRef.current("auto");
    };
    const onPlay = () => {
      userIntentRef.current = "play";
      setIsPlaying(true);
    };
    const onPause = () => {
      // A pause that isn't caused by an error or the natural end is the listener's (or the OS's) choice — remember it.
      if (!audio.error && !audio.ended) userIntentRef.current = "pause";
      setIsPlaying(false);
    };
    const onError = () => {
      setIsPlaying(false);
      const code = audio.error?.code ?? 0;
      const message = audio.error?.message ?? "";
      const hasSource = Boolean(audio.getAttribute("src"));
      // Diagnose → reset → retry → skip. Benign errors (the engine clearing its own element, a superseded load) are ignored inside.
      const track = currentTrackRef.current;
      const handled = recoverRef.current({ code, message, hasSource });
      if (!handled && hasSource && code !== 1 && track && userIntentRef.current === "play" && recoveryRef.current.shouldNotify(track.id, `final-${code}`)) {
        pushNotification("Playback error", `Couldn't play "${track.title}" (code ${code || "unknown"}).`);
      }
    };

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onDurationChange);
    audio.addEventListener("durationchange", onDurationChange);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("error", onError);

    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onDurationChange);
      audio.removeEventListener("durationchange", onDurationChange);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("error", onError);
      if (currentBlobUrlRef.current) URL.revokeObjectURL(currentBlobUrlRef.current);
      for (const u of staleBlobUrlsRef.current.splice(0)) URL.revokeObjectURL(u);
    };
    // Bound once — loop section and advance logic are read from refs above,
    // so this never needs to tear down and re-bind the <audio> listeners.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const gainMultiplierRef = useRef(1);
  const setGainMultiplier = useCallback((m: number) => {
    gainMultiplierRef.current = Math.min(1, Math.max(0, m));
    if (audioRef.current) audioRef.current.volume = Math.min(1, Math.max(0, volumeRef.current * gainMultiplierRef.current));
  }, []);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = Math.min(1, volume * gainMultiplierRef.current);
    if (currentTrackRef.current && isSpotifyTrackId(currentTrackRef.current.id)) {
      void spotifySetVolume(volume);
    }
  }, [volume]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = playbackRate;
    // Spotify's SDK doesn't expose a playback-rate control at all — speed
    // changes only apply to local/Audius tracks playing through <audio>.
  }, [playbackRate]);

  const playTrack = useCallback(
    (track: Track, newQueue?: Track[]) => {
      const effectiveQueue = newQueue ?? [track];
      const index = effectiveQueue.findIndex((t) => t.id === track.id);
      const resolvedIndex = index === -1 ? 0 : index;
      const previousIndex = currentIndex;
      const previousQueue = queue;

      setQueue(effectiveQueue);
      loadTrackAt(effectiveQueue, resolvedIndex, true);

      pushAction({
        label: `Play "${track.title}"`,
        do: () => {
          setQueue(effectiveQueue);
          loadTrackAt(effectiveQueue, resolvedIndex, true);
        },
        undo: () => {
          setQueue(previousQueue);
          if (previousIndex >= 0) loadTrackAt(previousQueue, previousIndex, true);
          else setIsPlaying(false);
        },
      });
    },
    [currentIndex, queue, loadTrackAt, pushAction],
  );

  const togglePlay = useCallback(() => {
    const track = currentTrackRef.current;
    if (!track) return;
    if (isSpotifyTrackId(track.id)) {
      if (isPlaying) void spotifyPause();
      else void spotifyResume();
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      userIntentRef.current = "play";
      void audio.play();
    } else {
      userIntentRef.current = "pause";
      audio.pause();
    }
  }, [isPlaying]);

  const next = useCallback(() => {
    const previousIndex = currentIndex;
    // Skipped before the halfway point = a "skip" (feeds Smart Playlists → most skipped).
    const cur = currentTrackRef.current;
    if (cur && duration > 0 && position < duration / 2) recordSkip(cur.id);
    const nextIndex = resolveNextIndex(queue, 1);
    if (nextIndex === -1) return;
    loadTrackAt(queue, nextIndex, true);
    pushAction({
      label: "Skip next",
      do: () => loadTrackAt(queue, nextIndex, true),
      undo: () => loadTrackAt(queue, previousIndex, true),
    });
  }, [currentIndex, queue, resolveNextIndex, loadTrackAt, pushAction, duration, position, recordSkip]);

  const previous = useCallback(() => {
    const track = currentTrackRef.current;
    const audio = audioRef.current;
    // Standard player behavior: restart the current track if we're more than
    // 3s in, otherwise actually go to the previous track. Spotify tracks use
    // the position state we're already syncing from the SDK for this check.
    const currentSeconds = track && isSpotifyTrackId(track.id) ? position : audio?.currentTime ?? 0;
    if (currentSeconds > 3) {
      seek(0);
      return;
    }
    const previousIndex = currentIndex;
    const targetIndex = resolveNextIndex(queue, -1);
    if (targetIndex === -1) return;
    loadTrackAt(queue, targetIndex, true);
    pushAction({
      label: "Skip previous",
      do: () => loadTrackAt(queue, targetIndex, true),
      undo: () => loadTrackAt(queue, previousIndex, true),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `seek` is stable (defined below with []); avoiding a hoist reorder
  }, [currentIndex, queue, position, resolveNextIndex, loadTrackAt, pushAction]);

  const seek = useCallback((seconds: number) => {
    const track = currentTrackRef.current;
    if (track && isSpotifyTrackId(track.id)) {
      void spotifySeek(seconds * 1000);
      setPosition(seconds);
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = seconds;
    setPosition(seconds);
  }, []);

  // --- saved state & resume ------------------------------------------------------
  // Restores queue, current track, position and settings once the library has loaded,
  // paused (browsers block autoplay anyway, and surprising sound on launch is rude).
  useEffect(() => {
    if (!libraryReady || sessionReadyRef.current) return;
    sessionReadyRef.current = true;
    getPreference<SavedSession | null>(SESSION_KEY, null).then((saved) => {
      if (!saved || saved.items.length === 0) return;
      const byId = new Map(libraryTracks.map((t) => [t.id, t]));
      const restored: Track[] = [];
      let restoredIndex = -1;
      saved.items.forEach((item, i) => {
        const track = "track" in item ? item.track : byId.get(item.id);
        if (!track) return;
        if (i === saved.index) restoredIndex = restored.length;
        restored.push(track);
      });
      setVolumeState(saved.volume ?? 0.8);
      setShuffle(Boolean(saved.shuffle));
      setRepeatMode(saved.repeatMode ?? "off");
      setPlaybackRateState(saved.playbackRate ?? 1);
      if (restored.length === 0 || restoredIndex === -1) return;
      setQueue(restored);
      pendingSeekRef.current = saved.position > 1 ? saved.position : null;
      loadTrackAt(restored, restoredIndex, false);
      setPosition(saved.position ?? 0);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the library is ready
  }, [libraryReady]);

  const lastSavedAt = useRef(0);
  useEffect(() => {
    if (!sessionReadyRef.current) return;
    const now = Date.now();
    if (now - lastSavedAt.current < 3000) return; // throttle: position ticks several times a second
    lastSavedAt.current = now;
    const session: SavedSession = {
      items: queue.map((t) => (t.path ? { id: t.id } : { track: t })),
      index: currentIndex,
      position,
      volume,
      shuffle,
      repeatMode,
      playbackRate,
    };
    void setPreference(SESSION_KEY, session);
  }, [queue, currentIndex, position, volume, shuffle, repeatMode, playbackRate]);

  const setAudioMuted = useCallback((muted: boolean) => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, []);

  const startSleepTimer = useCallback((minutes: number) => {
    const track = currentTrackRef.current;
    const audio = audioRef.current;
    // Budget = target minus what's left of the track already playing (it will finish regardless).
    const leftInCurrent = track ? Math.max(0, (audio?.duration || track.duration || 0) - (audio?.currentTime ?? 0)) : 0;
    setSleepTimer({ minutes, remainingSeconds: minutes * 60 - leftInCurrent });
    pushNotification("Sleep timer set", `Music will stop after about ${minutes >= 60 ? `${minutes / 60} hour` : `${minutes} minutes`} of whole tracks.`);
  }, [pushNotification]);

  const cancelSleepTimer = useCallback(() => setSleepTimer(null), []);

  const reorderQueue = useCallback((nextQueue: Track[]) => {
    const current = currentTrackRef.current;
    setQueue(nextQueue);
    if (current) {
      const idx = nextQueue.findIndex((t) => t.id === current.id);
      if (idx !== -1) setCurrentIndex(idx);
    }
  }, []);

  const value = useMemo<PlaybackContextValue>(
    () => ({
      queue,
      currentTrack,
      currentIndex,
      isPlaying,
      position,
      duration,
      volume,
      shuffle,
      repeatMode,
      playbackRate,
      loopSection,
      playTrack,
      togglePlay,
      next,
      previous,
      seek,
      setVolume: setVolumeState,
      toggleShuffle: () => setShuffle((s) => !s),
      cycleRepeatMode: () =>
        setRepeatMode((mode) => (mode === "off" ? "queue" : mode === "queue" ? "track" : "off")),
      setPlaybackRate: setPlaybackRateState,
      setLoopSection: setLoopSectionState,
      setAudioMuted,
      sleepTimer,
      startSleepTimer,
      cancelSleepTimer,
      reorderQueue,
      audioElement: audioRef.current,
      setGainMultiplier,
    }),
    [
      queue,
      currentTrack,
      currentIndex,
      isPlaying,
      position,
      duration,
      volume,
      shuffle,
      repeatMode,
      playbackRate,
      loopSection,
      playTrack,
      togglePlay,
      next,
      previous,
      seek,
      setAudioMuted,
      sleepTimer,
      startSleepTimer,
      cancelSleepTimer,
      reorderQueue,
      setGainMultiplier,
    ],
  );

  const activePlay = useMemo<ActivePlayState>(() => ({ trackId: currentTrack?.id ?? null, playing: isPlaying }), [currentTrack?.id, isPlaying]);
  return (
    <PlaybackContext.Provider value={value}>
      <ActivePlayContext.Provider value={activePlay}>{children}</ActivePlayContext.Provider>
    </PlaybackContext.Provider>
  );
}

export function usePlayback(): PlaybackContextValue {
  const ctx = useContext(PlaybackContext);
  if (!ctx) throw new Error("usePlayback must be used within a PlaybackProvider");
  return ctx;
}
