import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { usePlaylists } from "@/app/context/PlaylistsContext";
import { useOnlinePlaylists } from "@/app/context/OnlinePlaylistsContext";
import { useFavorites } from "@/app/context/FavoritesContext";
import { useLibrary } from "@/app/context/LibraryContext";
import { usePlayback } from "@/app/context/PlaybackContext";
import { PlayingIndicator } from "@/app/components/PlayingIndicator";
import { fromPlaylistTrack, providerLabel, sourceLabel } from "@/lib/online/onlinePlaylists";
import type { Track } from "@/lib/types";
import "./SidebarCollections.css";
import { ExtensionArea } from "@/app/extensions/ExtensionUi";

const PLAYLISTS_SHOWN = 6;
const FAVORITES_SHOWN = 8;

interface PlaylistEntry { key: string; name: string; source: string; count: number; trackIds: string[]; open: () => void }

/**
 * 3.1.0 (Part XI §11.1–11.3) — below the services/pages list: a divider, then Playlists (Library playlists AND imported/created online
 * playlists, never listed twice) and Favorites (local files and online items, each keeping its original source).
 */
export function SidebarCollections() {
  const navigate = useNavigate();
  const { playlists } = usePlaylists();
  const { playlists: onlinePlaylists } = useOnlinePlaylists();
  const { favoriteIds, sourceSnapshots } = useFavorites();
  const { tracks } = useLibrary();
  const { playTrack } = usePlayback();
  const [showAllPlaylists, setShowAllPlaylists] = useState(false);

  const entries = useMemo<PlaylistEntry[]>(() => {
    const list: PlaylistEntry[] = [];
    const seen = new Set<string>();
    const add = (e: PlaylistEntry, dedupeKey: string) => {
      if (seen.has(dedupeKey)) return; // the same playlist is never listed twice
      seen.add(dedupeKey);
      list.push(e);
    };
    for (const p of [...playlists].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt)) {
      add({ key: `lib:${p.id}`, name: p.name, source: "BlackMusic", count: p.trackIds.length, trackIds: p.trackIds, open: () => navigate("/library", { state: { openPlaylist: p.id } }) }, `lib:${p.id}`);
    }
    for (const p of onlinePlaylists) {
      add({ key: `on:${p.id}`, name: p.name, source: providerLabel(p.provider), count: p.tracks.length, trackIds: p.tracks.map((t) => t.id), open: () => navigate("/online", { state: { openOnlinePlaylist: p.id } }) }, p.importedUrl ? `url:${p.importedUrl}` : `on:${p.id}`);
    }
    return list;
  }, [playlists, onlinePlaylists, navigate]);

  // Favourites: local files from the library, online items from their stored source snapshot. An id with neither is skipped (e.g. synced from a device whose online source isn't known here).
  const favorites = useMemo(() => {
    const byId = new Map(tracks.map((t) => [t.id, t]));
    const out: { track: Track; source: string }[] = [];
    for (const id of favoriteIds) {
      const local = byId.get(id);
      if (local) out.push({ track: local, source: "BlackMusic" });
      else if (sourceSnapshots[id]) out.push({ track: fromPlaylistTrack(sourceSnapshots[id]), source: providerLabel(sourceSnapshots[id].provider) });
    }
    return out;
  }, [favoriteIds, tracks, sourceSnapshots]);

  const shownPlaylists = showAllPlaylists ? entries : entries.slice(0, PLAYLISTS_SHOWN);

  return (
    <div className="sidebar-collections">
      <hr className="sidebar-collections__divider" aria-hidden="true" />

      <section aria-label="Playlists">
        <h3 className="sidebar-collections__heading">Playlist</h3>
        {entries.length === 0 && <p className="sidebar-collections__empty">No playlists yet.</p>}
        <ul>
          {shownPlaylists.map((e) => (
            <li key={e.key}>
              <button type="button" className="sidebar-collections__item" onClick={e.open} title={`${e.name} — ${sourceLabel(e.source.toLowerCase())}`}>
                <span className="sidebar-collections__name">{e.name}</span>
                <PlayingIndicator ids={e.trackIds} size={12} />
                <small>{e.count}</small>
                <span className="sidebar-collections__chev" aria-hidden="true">›</span>
              </button>
            </li>
          ))}
        </ul>
        {entries.length > PLAYLISTS_SHOWN && (
          <button type="button" className="sidebar-collections__more" onClick={() => setShowAllPlaylists((v) => !v)}>
            {showAllPlaylists ? "Show less" : `Show all ${entries.length}`}
          </button>
        )}
      </section>

      {/* 3.1.0 (Part VIII): extensions targeting the navigation area (services / search). */}
      <ExtensionArea area="navigation" page="navigation:services" />

      <section aria-label="Favorites">
        <h3 className="sidebar-collections__heading">Favorites</h3>
        {favorites.length === 0 && <p className="sidebar-collections__empty">Tap the heart on a track to keep it here.</p>}
        <ul>
          {favorites.slice(0, FAVORITES_SHOWN).map(({ track, source }) => (
            <li key={track.id}>
              <button type="button" className="sidebar-collections__item" onClick={() => playTrack(track, favorites.map((f) => f.track))} title={`${track.title} — ${track.artist} (${sourceLabel(source.toLowerCase().replace(" music", ""))})`}>
                <PlayingIndicator trackId={track.id} size={12} />
                <span className="sidebar-collections__name">{track.title}</span>
                <small>{source}</small>
              </button>
            </li>
          ))}
        </ul>
        {favorites.length > FAVORITES_SHOWN && (
          <button type="button" className="sidebar-collections__more" onClick={() => navigate("/library", { state: { openView: "favorites" } })}>
            All {favorites.length} favorites
          </button>
        )}
      </section>
    </div>
  );
}
