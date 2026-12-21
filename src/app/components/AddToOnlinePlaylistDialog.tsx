import { useState, type FormEvent } from "react";
import type { Track } from "@/lib/types";
import { Modal } from "@/app/overlay/Modal";
import { CloseIcon } from "@/app/layout/icons";
import { useOnlinePlaylists } from "@/app/context/OnlinePlaylistsContext";
import { useNotifications } from "@/app/context/NotificationsContext";
import { useServices } from "@/app/context/ServicesContext";
import { providerLabel, providerOf, sourceLabel } from "@/lib/online/onlinePlaylists";
import "./EditMetadataModal.css";
import "./AddToPlaylistDialog.css";

/** Add online tracks to an ONLINE playlist (Part XII) — never to a Library playlist. Tracks keep their original source. */
export function AddToOnlinePlaylistDialog({ tracks, onClose }: { tracks: Track[]; onClose: () => void }) {
  const { playlists, addTracks, create } = useOnlinePlaylists();
  const { activeServiceId } = useServices();
  const { push } = useNotifications();
  const [name, setName] = useState("");

  const finish = (id: string, playlistName: string) => {
    const added = addTracks(id, tracks);
    const skipped = tracks.length - added;
    push("Added to online playlist", `${added} track${added === 1 ? "" : "s"} added to “${playlistName}”${skipped > 0 ? ` (${skipped} already there)` : ""}.`);
    onClose();
  };
  const createAndAdd = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    // A new playlist takes the source of the tracks being added (or the active service when they differ).
    const providers = new Set(tracks.map(providerOf));
    const p = create({ name, provider: providers.size === 1 ? [...providers][0] : activeServiceId });
    finish(p.id, p.name);
  };

  return (
    <Modal onClose={onClose}>
      <div className="changelog-dialog add-to-playlist" role="dialog" aria-label="Add to online playlist">
        <div className="edit-meta__header">
          <h2>Add {tracks.length} track{tracks.length === 1 ? "" : "s"} to an online playlist</h2>
          <button type="button" onClick={onClose} aria-label="Close"><CloseIcon /></button>
        </div>
        <div className="add-to-playlist__list">
          {playlists.length === 0 && <p className="add-to-playlist__empty">No online playlists yet — create the first one below.</p>}
          {playlists.map((p) => (
            <button key={p.id} type="button" className="add-to-playlist__item" onClick={() => finish(p.id, p.name)}>
              <strong>{p.name}</strong>
              <small>{sourceLabel(p.provider)} · {p.tracks.length}</small>
            </button>
          ))}
        </div>
        <form className="add-to-playlist__new" onSubmit={createAndAdd}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={`New playlist (${providerLabel(activeServiceId)})`} aria-label="New playlist name" maxLength={80} />
          <button type="submit" disabled={!name.trim()}>Create &amp; add</button>
        </form>
      </div>
    </Modal>
  );
}
