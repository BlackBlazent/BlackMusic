import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getPreference, setPreference } from "@/lib/preferencesStore";
import { recordUnfavorite } from "@/lib/sync/tombstones";
import type { Track } from "@/lib/types";
import { toPlaylistTrack, type OnlinePlaylistTrack } from "@/lib/online/onlinePlaylists";

const STORAGE_KEY = "blackmusic:favorites";
/** 3.1.0 (§11.3): favourites from online services keep their source. Ids sync as before; these snapshots are device-local only. */
const SNAPSHOT_KEY = "blackmusic:favoriteSources:v1";

function loadSnapshots(): Record<string, OnlinePlaylistTrack> {
  try {
    const raw = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

interface FavoritesContextValue {
  favoriteIds: Set<string>;
  isFavorite: (trackId: string) => boolean;
  /** Pass the track when it can be an online item so its provider/source/playback recipe is kept with the favourite. */
  toggleFavorite: (trackId: string, track?: Track) => void;
  /** Favourited ONLINE items (source retained). Local files are resolved from the library by id instead. */
  sourceSnapshots: Record<string, OnlinePlaylistTrack>;
  /** 3.0.0 (sync): apply another device's favorites in one write. */
  replaceAll: (updater: (prev: Set<string>) => Set<string>) => void;
}

const FavoritesContext = createContext<FavoritesContextValue | null>(null);

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [sourceSnapshots, setSourceSnapshots] = useState<Record<string, OnlinePlaylistTrack>>({});
  useEffect(() => setSourceSnapshots(loadSnapshots()), []);
  const saveSnapshots = (next: Record<string, OnlinePlaylistTrack>) => {
    try { localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(next)); } catch { /* quota/private mode */ }
  };

  useEffect(() => {
    getPreference<string[]>(STORAGE_KEY, []).then((ids) => setFavoriteIds(new Set(ids)));
  }, []);

  const toggleFavorite = (trackId: string, track?: Track) => {
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (next.has(trackId)) { next.delete(trackId); recordUnfavorite(trackId); }
      else next.add(trackId);
      void setPreference(STORAGE_KEY, [...next]);
      return next;
    });
    // Snapshot bookkeeping lives outside the state updater (updaters must stay pure).
    setSourceSnapshots((prev) => {
      const next = { ...prev };
      if (track?.provider && !track.path.match(/^[a-zA-Z]:[\\/]|^\//)) {
        if (!(trackId in next)) next[trackId] = toPlaylistTrack(track);
      } else if (!track) {
        return prev;
      }
      saveSnapshots(next);
      return next;
    });
  };

  const replaceAll = (updater: (prev: Set<string>) => Set<string>) =>
    setFavoriteIds((prev) => {
      const next = updater(prev);
      void setPreference(STORAGE_KEY, [...next]);
      return next;
    });

  return (
    <FavoritesContext.Provider
      value={{ replaceAll, favoriteIds, sourceSnapshots, isFavorite: (id) => favoriteIds.has(id), toggleFavorite }}
    >
      {children}
    </FavoritesContext.Provider>
  );
}

export function useFavorites(): FavoritesContextValue {
  const ctx = useContext(FavoritesContext);
  if (!ctx) throw new Error("useFavorites must be used within a FavoritesProvider");
  return ctx;
}
