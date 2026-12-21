import { Fragment, useMemo } from "react";
import { Link } from "react-router-dom";
import { useLibrary } from "@/app/context/LibraryContext";
import { usePlaybackHistory } from "@/app/context/PlaybackHistoryContext";
import { usePlayback } from "@/app/context/PlaybackContext";
import { formatDuration } from "@/lib/formatDuration";
import { SkeletonRows } from "@/app/components/Skeleton";
import { mostPlayed, neverPlayed, playedInLastNDays, recentlyPlayed } from "./homeStats";
import type { Track } from "@/lib/types";
import type { Promotion } from "@/lib/promotions/types";
import { useManualPromotions } from "@/app/context/PromotionsContext";
import { PromotionRailItem } from "@/app/components/Promotion";
import { CoverBattle, ListeningDiary, MemoryHighlights, PlayWindowCard } from "./HomeExtras";
import { BadgesSection, CountriesSection } from "./BadgesAndCountries";
import "./Home.css";
import { PlayingIndicator } from "@/app/components/PlayingIndicator";
import { useLocalTrackMenu } from "@/app/components/useTrackMenus";
import { FallbackArt } from "@/app/components/FallbackArt";

export function Home() {
  const { tracks, scanning, ready } = useLibrary();
  const { events } = usePlaybackHistory();
  const { playTrack } = usePlayback();
  const homePromos = useManualPromotions("home");
  // One promotion per rail at most, at a different position each time (spec §6) — never every slot.
  const promoFor = (railIndex: number): Promotion | undefined => (homePromos.length ? homePromos[railIndex % homePromos.length] : undefined);

  const stats = useMemo(
    () => ({
      recent: recentlyPlayed(events, tracks, 6),
      top: mostPlayed(events, tracks, 6),
      last7: playedInLastNDays(events, 7),
      last30: playedInLastNDays(events, 30),
      unplayed: neverPlayed(events, tracks).slice(0, 6),
    }),
    [events, tracks],
  );

  if (!ready || (tracks.length === 0 && scanning)) {
    return (
      <div className="home-page">
        <h1>Home</h1>
        <SkeletonRows count={5} />
      </div>
    );
  }

  if (tracks.length === 0) {
    return (
      <div className="home-page">
        <h1>Home</h1>
        <p className="home-page__empty">
          Nothing to show yet — add a watched folder in{" "}
          <Link to="/folder">Folders</Link> and it'll show up here once you start listening.
        </p>
      </div>
    );
  }

  return (
    <div className="home-page">
      <h1>Home</h1>

      <div className="home-page__stat-row">
        <PlayWindowCard days={7} count={stats.last7} label="Plays this week" />
        <PlayWindowCard days={30} count={stats.last30} label="Plays last 30 days" />
        <div className="home-page__stat">
          <span className="home-page__stat-value">{tracks.length}</span>
          <span className="home-page__stat-label">Tracks in library</span>
        </div>
      </div>

      <TrackRail title="Last played" tracks={stats.recent} onPlay={(t) => playTrack(t, tracks)} promotion={promoFor(0)} promotionAt={2} />
      <TrackRail
        title="Most played"
        tracks={stats.top.map((e) => e.track)}
        subtitles={stats.top.map((e) => `${e.count} plays`)}
        onPlay={(t) => playTrack(t, tracks)}
        promotion={promoFor(1)}
        promotionAt={1}
      />
      <TrackRail
        title="Haven't played yet"
        tracks={stats.unplayed}
        onPlay={(t) => playTrack(t, tracks)}
        promotion={promoFor(2)}
        promotionAt={0}
      />
      {/* Confirmed order: Badges → Countries → Memory Highlights */}
      <BadgesSection />
      <CountriesSection />
      <MemoryHighlights />
      <ListeningDiary />
      <CoverBattle />
    </div>
  );
}

function TrackRail({
  title,
  tracks,
  subtitles,
  onPlay,
  promotion,
  promotionAt = 0,
}: {
  title: string;
  tracks: Track[];
  subtitles?: string[];
  onPlay: (track: Track) => void;
  promotion?: Promotion;
  promotionAt?: number;
}) {
  // 3.1.0 (Part X): right-click / long-press — Pin to First · Edit Metadata · Add to Playlist · Remove from List (same menu as Local).
  const trackMenu = useLocalTrackMenu();
  if (tracks.length === 0) return null;
  return (
    <section className="home-page__rail">
      <h2>{title}</h2>
      <div className="home-page__rail-items">
        {tracks.map((track, i) => (
          <Fragment key={track.id}>
            {promotion && i === Math.min(promotionAt, tracks.length) && <PromotionRailItem promotion={promotion} />}
            <button type="button" className="rail-item" onClick={() => onPlay(track)} {...trackMenu.bindRow(track)}>
              <span className="rail-item__art">
                {track.artworkUrl ? <img src={track.artworkUrl} alt="" /> : <FallbackArt fallback={null} />}
                <PlayingIndicator trackId={track.id} size={16} className="playing-indicator--badge" />
              </span>
              <span className="rail-item__title">{track.title}</span>
              <span className="rail-item__subtitle">{subtitles?.[i] ?? formatDuration(track.duration)}</span>
            </button>
          </Fragment>
        ))}
        {promotion && promotionAt >= tracks.length && <PromotionRailItem promotion={promotion} />}
        {trackMenu.elements}
      </div>
    </section>
  );
}
