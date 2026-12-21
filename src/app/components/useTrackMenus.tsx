import { useCallback, useState, type ReactNode } from "react";
import type { Track } from "@/lib/types";
import type { TrackMenuItem } from "./TrackMenu";
import { useTrackContextMenu } from "./TrackContextMenu";
import { AddToPlaylistDialog } from "./AddToPlaylistDialog";
import { AddToOnlinePlaylistDialog } from "./AddToOnlinePlaylistDialog";
import { EditMetadataModal } from "./EditMetadataModal";
import { BmIcon } from "./BmIcon";
import { PinIcon } from "@/app/layout/icons";
import { useLibrary } from "@/app/context/LibraryContext";
import { useNotifications } from "@/app/context/NotificationsContext";
import { usePersistentState } from "@/lib/usePersistentState";

/** Same cap and storage key the Local page has always used, so a pin made anywhere is the same pin everywhere. */
export const LOCAL_PIN_KEY = "local.pinned";
export const MAX_PINS = 10;

type PinState = [string[], (next: string[] | ((prev: string[]) => string[])) => void];

interface Options {
  /** Pass the page's own pin state (Local) so the list re-sorts immediately; Home uses the hook's own copy of the same stored key. */
  pins?: PinState;
  /**
   * Tracks the action should apply to when the row belongs to a multi-selection (Part X: multiple selection where applicable).
   * Return the full selection when `track` is part of it, otherwise just [track].
   */
  targets?: (track: Track) => Track[];
}

/**
 * 3.1.0 (Part X §10.2) — Local / offline context menu for Home and Local:
 *   Pin to First · Edit Metadata · Add to Playlist · Remove from List.
 * Reuses the existing metadata editor, playlists and library removal. "Remove from List" removes the track from the library list only —
 * the audio file on disk is never touched.
 */
export function useLocalTrackMenu(options: Options = {}) {
  const ctx = useTrackContextMenu();
  const { removeFromLibrary } = useLibrary();
  const { push } = useNotifications();
  const ownPins = usePersistentState<string[]>(LOCAL_PIN_KEY, []);
  const [pinnedIds, setPinnedIds] = (options.pins ?? ownPins) as PinState;
  const [editing, setEditing] = useState<Track | null>(null);
  const [addIds, setAddIds] = useState<string[] | null>(null);

  const itemsFor = useCallback(
    (track: Track): TrackMenuItem[] => {
      const targets = options.targets?.(track) ?? [track];
      const multi = targets.length > 1;
      const allPinned = targets.every((t) => pinnedIds.includes(t.id));
      const count = multi ? ` (${targets.length})` : "";
      return [
        {
          label: (allPinned ? "Unpin" : "Pin to First") + count,
          icon: <PinIcon />,
          onSelect: () => {
            if (allPinned) {
              setPinnedIds((prev) => prev.filter((id) => !targets.some((t) => t.id === id)));
              return;
            }
            const fresh = targets.filter((t) => !pinnedIds.includes(t.id));
            if (pinnedIds.length + fresh.length > MAX_PINS) {
              push("Pin limit reached", `You can pin up to ${MAX_PINS} tracks — unpin one first.`);
              return;
            }
            setPinnedIds((prev) => [...prev, ...fresh.map((t) => t.id)]);
          },
        },
        // Metadata editing is per track; with a multi-selection it edits the one that was right-clicked.
        { label: "Edit Metadata", icon: <BmIcon name="lyrics-style" size={16} />, onSelect: () => setEditing(track) },
        { label: "Add to Playlist" + count, icon: <BmIcon name="lyrics-file" size={16} />, onSelect: () => setAddIds(targets.map((t) => t.id)) },
        {
          label: "Remove from List" + count,
          icon: <BmIcon name="close" size={16} />,
          danger: true,
          onSelect: () => {
            for (const t of targets) removeFromLibrary(t.id);
            push("Removed from list", `${targets.length} track${targets.length === 1 ? "" : "s"} removed. The audio files were not deleted.`);
          },
        },
      ];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pinnedIds, options.targets, removeFromLibrary],
  );

  const bindRow = (track: Track) => ctx.bind(() => itemsFor(track));

  const elements: ReactNode = (
    <>
      {ctx.element}
      {editing && <EditMetadataModal track={editing} onClose={() => setEditing(null)} />}
      {addIds && <AddToPlaylistDialog trackIds={addIds} onClose={() => setAddIds(null)} />}
    </>
  );
  return { bindRow, elements, pinnedIds };
}

export const ONLINE_PIN_KEY = "online.pinned";

/**
 * 3.1.0 (Part X §10.4) — Online context menu: Pin to First · Add to Playlist · Remove from List.
 * No Edit Metadata: online tracks belong to their provider and BlackMusic has no write permission for them.
 * "Add to Playlist" targets ONLINE playlists (Part XII). "Remove from List" removes the item from the list being viewed only.
 */
export function useOnlineTrackMenu(options: { onRemove: (tracks: Track[]) => void; targets?: (track: Track) => Track[] }) {
  const ctx = useTrackContextMenu();
  const [pinnedIds, setPinnedIds] = usePersistentState<string[]>(ONLINE_PIN_KEY, []);
  const [addTracks, setAddTracks] = useState<Track[] | null>(null);
  const { push } = useNotifications();

  const itemsFor = (track: Track): TrackMenuItem[] => {
    const targets = options.targets?.(track) ?? [track];
    const count = targets.length > 1 ? ` (${targets.length})` : "";
    const allPinned = targets.every((t) => pinnedIds.includes(t.id));
    return [
      {
        label: (allPinned ? "Unpin" : "Pin to First") + count,
        icon: <PinIcon />,
        onSelect: () => {
          if (allPinned) return setPinnedIds((prev) => prev.filter((id) => !targets.some((t) => t.id === id)));
          const fresh = targets.filter((t) => !pinnedIds.includes(t.id));
          if (pinnedIds.length + fresh.length > MAX_PINS) return push("Pin limit reached", `You can pin up to ${MAX_PINS} tracks — unpin one first.`);
          setPinnedIds((prev) => [...prev, ...fresh.map((t) => t.id)]);
        },
      },
      { label: "Add to Playlist" + count, icon: <BmIcon name="lyrics-file" size={16} />, onSelect: () => setAddTracks(targets) },
      { label: "Remove from List" + count, icon: <BmIcon name="close" size={16} />, danger: true, onSelect: () => options.onRemove(targets) },
    ];
  };

  const bindRow = (track: Track) => ctx.bind(() => itemsFor(track));
  const elements: ReactNode = (
    <>
      {ctx.element}
      {addTracks && <AddToOnlinePlaylistDialog tracks={addTracks} onClose={() => setAddTracks(null)} />}
    </>
  );
  return { bindRow, elements, pinnedIds };
}
