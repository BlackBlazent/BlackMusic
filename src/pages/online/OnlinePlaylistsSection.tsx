import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import { useServices } from "@/app/context/ServicesContext";
import { usePlayback } from "@/app/context/PlaybackContext";
import { useNotifications } from "@/app/context/NotificationsContext";
import { useOnlinePlaylists } from "@/app/context/OnlinePlaylistsContext";
import { PlayingIndicator } from "@/app/components/PlayingIndicator";
import { BmIcon } from "@/app/components/BmIcon";
import { FallbackArt } from "@/app/components/FallbackArt";
import { formatDuration } from "@/lib/formatDuration";
import { fromPlaylistTrack, playability, providerLabel, sourceLabel, type OnlinePlaylist } from "@/lib/online/onlinePlaylists";
import "./OnlinePlaylistsSection.css";

/**
 * 3.1.0 (Part XII) — "Playlists" on the Online page. Imported/created ONLINE playlists only: Library playlists never appear here.
 * Playlists stay visible whichever service is active; a track plays only through its original source (shown, not hidden, when it can't).
 */
export function OnlinePlaylistsSection() {
  const { activeServiceId } = useServices();
  const { playTrack } = usePlayback();
  const { push } = useNotifications();
  const { playlists, create, remove, removeTrack, importFromUrl, canImportLinks } = useOnlinePlaylists();
  const [mode, setMode] = useState<"none" | "create" | "import">("none");
  const [openId, setOpenId] = useState<string | null>(null);
  // The Sidebar's Playlist entries open the matching online playlist here.
  const routeOpen = (useLocation().state as { openOnlinePlaylist?: string } | null)?.openOnlinePlaylist;
  useEffect(() => { if (routeOpen) setOpenId(routeOpen); }, [routeOpen]);
  const [busy, setBusy] = useState(false);
  // Filters (Part XII): Genre / Mood / Category, built from the values your playlists actually use.
  const [filters, setFilters] = useState({ genre: "", mood: "", category: "" });
  const options = (k: "genre" | "mood" | "category") => [...new Set(playlists.map((p) => p[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const shown = playlists.filter((p) => (!filters.genre || p.genre === filters.genre) && (!filters.mood || p.mood === filters.mood) && (!filters.category || p.category === filters.category));
  const [form, setForm] = useState({ name: "", description: "", genre: "", mood: "", category: "", url: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submitCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    // The playlist is created for the ACTIVE service: its tracks are added from that service, and the source label says so.
    const p = create({ name: form.name, description: form.description, genre: form.genre, mood: form.mood, category: form.category, provider: activeServiceId });
    setForm({ name: "", description: "", genre: "", mood: "", category: "", url: "" });
    setMode("none");
    setOpenId(p.id);
    push("Playlist created", `“${p.name}” — ${sourceLabel(p.provider)}. Add tracks with right-click / long-press → Add to Playlist.`);
  };

  const submitImport = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.url.trim() || busy) return;
    setBusy(true);
    try {
      const p = await importFromUrl(form.url);
      setForm((f) => ({ ...f, url: "" }));
      setMode("none");
      setOpenId(p.id);
      push("Playlist imported", `“${p.name}” — ${p.tracks.length} tracks saved on this device (no audio downloaded).`);
    } catch (err) {
      push("Couldn't import playlist", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const play = (p: OnlinePlaylist, index: number) => {
    const t = p.tracks[index];
    const verdict = playability(t, activeServiceId);
    if (!verdict.playable) {
      push("Can't play here", verdict.reason ?? "This track plays through its original service.");
      return;
    }
    // Queue = the playable tracks from this point on, so Next never lands on a track the active service can't play.
    const queue = p.tracks.filter((x) => playability(x, activeServiceId).playable).map(fromPlaylistTrack);
    playTrack(fromPlaylistTrack(t), queue);
  };

  return (
    <section className="online-playlists" aria-label="Playlists">
      <header className="online-playlists__head">
        <h2>Playlists</h2>
        <div className="online-playlists__actions">
          <button type="button" onClick={() => setMode(mode === "create" ? "none" : "create")} data-active={mode === "create"}>New playlist</button>
          {canImportLinks && <button type="button" onClick={() => setMode(mode === "import" ? "none" : "import")} data-active={mode === "import"}>Import link</button>}
        </div>
      </header>

      {mode === "create" && (
        <form className="online-playlists__form" onSubmit={submitCreate}>
          <input value={form.name} onChange={set("name")} placeholder="Name" aria-label="Playlist name" maxLength={80} required />
          <input value={form.description} onChange={set("description")} placeholder="Description" aria-label="Description" maxLength={280} />
          <div className="online-playlists__row">
            <input value={form.genre} onChange={set("genre")} placeholder="Genre" aria-label="Genre" maxLength={40} />
            <input value={form.mood} onChange={set("mood")} placeholder="Mood" aria-label="Mood" maxLength={40} />
            <input value={form.category} onChange={set("category")} placeholder="Category" aria-label="Category" maxLength={40} />
          </div>
          <p className="online-playlists__hint">Source: {providerLabel(activeServiceId)} — saved on this device only.</p>
          <button type="submit" disabled={!form.name.trim()}>Create</button>
        </form>
      )}

      {mode === "import" && (
        <form className="online-playlists__form" onSubmit={(e) => void submitImport(e)}>
          <input value={form.url} onChange={set("url")} placeholder="Paste a YouTube, SoundCloud or Audius playlist link" aria-label="Playlist link" inputMode="url" />
          <p className="online-playlists__hint">Reads the playlist's track list and saves it on this device. Nothing is downloaded.</p>
          <button type="submit" disabled={!form.url.trim() || busy}>{busy ? "Importing…" : "Import"}</button>
        </form>
      )}

      {playlists.length === 0 && mode === "none" && <p className="online-playlists__empty">No online playlists yet. Create one, or right-click / long-press a track and choose Add to Playlist.</p>}

      {playlists.some((p) => p.genre || p.mood || p.category) && (
        <div className="online-playlists__filters" role="group" aria-label="Filter playlists">
          {(["genre", "mood", "category"] as const).map((k) => options(k).length > 0 && (
            <select key={k} value={filters[k]} aria-label={`Filter by ${k}`} onChange={(e) => setFilters((f) => ({ ...f, [k]: e.target.value }))}>
              <option value="">All {k === "category" ? "categories" : `${k}s`}</option>
              {options(k).map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          ))}
        </div>
      )}
      {playlists.length > 0 && shown.length === 0 && <p className="online-playlists__empty">No playlists match those filters.</p>}

      <div className="online-playlists__grid">
        {shown.map((p) => {
          const open = openId === p.id;
          return (
            <article key={p.id} className="online-playlists__card" data-open={open}>
              <button type="button" className="online-playlists__summary" onClick={() => setOpenId(open ? null : p.id)} aria-expanded={open}>
                <span className="online-playlists__art">
                  {p.tracks.find((t) => t.artworkUrl)?.artworkUrl ? <img src={p.tracks.find((t) => t.artworkUrl)!.artworkUrl} alt="" loading="lazy" /> : <FallbackArt fallback={<BmIcon name="visualizer" size={28} />} />}
                  <PlayingIndicator ids={p.tracks.map((t) => t.id)} size={16} className="playing-indicator--badge" />
                </span>
                <strong>{p.name}</strong>
                <small>{sourceLabel(p.provider)} · {p.tracks.length} track{p.tracks.length === 1 ? "" : "s"}</small>
                {(p.genre || p.mood || p.category) && <small>{[p.genre, p.mood, p.category].filter(Boolean).join(" · ")}</small>}
              </button>
              {open && (
                <div className="online-playlists__detail">
                  {p.description && <p className="online-playlists__desc">{p.description}</p>}
                  {p.importedUrl && <p className="online-playlists__hint">Imported from {p.importedUrl}</p>}
                  <ol className="online-playlists__tracks">
                    {p.tracks.map((t, i) => {
                      const verdict = playability(t, activeServiceId);
                      return (
                        <li key={t.id} data-playable={verdict.playable}>
                          <button type="button" className="online-playlists__track" onClick={() => play(p, i)} title={verdict.reason}>
                            <span className="online-playlists__title"><PlayingIndicator trackId={t.id} />{t.title}</span>
                            <span className="online-playlists__artist">{t.artist}</span>
                            <span>{verdict.playable ? formatDuration(t.duration) : providerLabel(t.provider)}</span>
                          </button>
                          <button type="button" className="online-playlists__x" aria-label={`Remove ${t.title} from playlist`} onClick={() => removeTrack(p.id, t.id)}><BmIcon name="close" size={12} /></button>
                        </li>
                      );
                    })}
                    {p.tracks.length === 0 && <li className="online-playlists__empty">Empty — add tracks from the lists above.</li>}
                  </ol>
                  <button type="button" className="online-playlists__delete" onClick={() => { remove(p.id); setOpenId(null); push("Playlist deleted", `“${p.name}” was removed from this device.`); }}>Delete playlist</button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
