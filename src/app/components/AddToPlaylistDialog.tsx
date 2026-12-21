import { useState, type FormEvent } from "react";
import { Modal } from "@/app/overlay/Modal";
import { CloseIcon } from "@/app/layout/icons";
import { usePlaylists } from "@/app/context/PlaylistsContext";
import { useNotifications } from "@/app/context/NotificationsContext";
import "./EditMetadataModal.css";
import "./AddToPlaylistDialog.css";

/**
 * 3.1.0 — "Add to Playlist" for one OR many tracks (Part X). Pick an existing playlist, or create one inline (no window.prompt —
 * it is unreliable in embedded WebViews). Tracks already in the chosen playlist are skipped by the context's own de-duplication.
 */
export function AddToPlaylistDialog({ trackIds, onClose }: { trackIds: string[]; onClose: () => void }) {
  const { playlists, addTracks, createPlaylist } = usePlaylists();
  const { push } = useNotifications();
  const [name, setName] = useState("");

  const finish = (playlistId: string, playlistName: string) => {
    const added = addTracks(playlistId, trackIds);
    const skipped = trackIds.length - added;
    push("Added to playlist", `${added} track${added === 1 ? "" : "s"} added to “${playlistName}”${skipped > 0 ? ` (${skipped} already there)` : ""}.`);
    onClose();
  };

  const create = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const playlist = createPlaylist(trimmed);
    finish(playlist.id, playlist.name);
  };

  return (
    <Modal onClose={onClose}>
      <div className="changelog-dialog add-to-playlist" role="dialog" aria-label="Add to playlist">
        <div className="edit-meta__header">
          <h2>Add {trackIds.length} track{trackIds.length === 1 ? "" : "s"} to a playlist</h2>
          <button type="button" onClick={onClose} aria-label="Close"><CloseIcon /></button>
        </div>
        <div className="add-to-playlist__list">
          {playlists.length === 0 && <p className="add-to-playlist__empty">No playlists yet — create the first one below.</p>}
          {playlists.map((p) => (
            <button key={p.id} type="button" className="add-to-playlist__item" onClick={() => finish(p.id, p.name)}>
              <strong>{p.name}</strong>
              <small>{p.trackIds.length} track{p.trackIds.length === 1 ? "" : "s"}</small>
            </button>
          ))}
        </div>
        <form className="add-to-playlist__new" onSubmit={create}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New playlist name" aria-label="New playlist name" maxLength={80} />
          <button type="submit" disabled={!name.trim()}>Create &amp; add</button>
        </form>
      </div>
    </Modal>
  );
}
