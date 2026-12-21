import type { Track } from "@/lib/types";

/** The Playground registers the tracks currently shown in its film strip here, so the `filmstrip.getTracks` hook can read them without the
 *  extension system knowing anything about Playground internals. */
let current: Track[] = [];
export const setFilmstripTracks = (tracks: Track[]): void => { current = tracks; };
export const getFilmstripTracks = (): Track[] => current;
