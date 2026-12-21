import assert from "node:assert/strict";
import { entriesToTracks, entryToTrack } from "../.build/ytdlpEntries.mjs";

const yt = entryToTrack("youtube", { id: "dQw4w9WgXcQ", title: "  Never  Gonna Give You Up ", channel: "Rick Astley", duration: 212.4, thumbnails: [{ url: "s.jpg", width: 120 }, { url: "l.jpg", width: 640 }] }, 5);
assert.deepEqual([yt.id, yt.title, yt.artist, yt.duration, yt.artworkUrl, yt.provider], ["youtube:dQw4w9WgXcQ", "Never Gonna Give You Up", "Rick Astley", 212, "l.jpg", "youtube"]);
assert.deepEqual(yt.resolve, { kind: "youtube", videoId: "dQw4w9WgXcQ" });
assert.equal(yt.sourceUrl, ""); // resolved later, at playback, through the paced yt-dlp path

const sc = entryToTrack("soundcloud", { id: "123", title: "Song", uploader: "Some Artist", url: "https://soundcloud.com/some/song", duration: 90 });
assert.deepEqual(sc.resolve, { kind: "url", url: "https://soundcloud.com/some/song" });
assert.equal(sc.artist, "Some Artist");

assert.equal(entryToTrack("youtube", { id: "UCabcdefghijklmnopqrstuv", title: "A channel" }), null, "channel rows are not tracks");
assert.equal(entryToTrack("soundcloud", { title: "No page url" }), null);
assert.equal(entryToTrack("youtube", { id: "x1234567", title: "   " }), null);

const list = entriesToTracks("youtube", { entries: [{ id: "aaaaaaaaaaa", title: "A" }, { id: "aaaaaaaaaaa", title: "A again" }, null, { id: "bbbbbbbbbbb", title: "B" }, { id: "ccccccccccc", title: "C" }] }, 2);
assert.deepEqual(list.map((t) => t.title), ["A", "B"], "de-duplicated and limited");
assert.deepEqual(entriesToTracks("youtube", null), []);
// "public" mode: a service without its own catalog route keeps its tab (provider/id) but plays through a YouTube match
const pub = entryToTrack("pandora", { id: "abcdefghijk", title: "Some Song", channel: "Some Artist" }, 1, "youtube");
assert.equal(pub.id, "pandora:abcdefghijk"); assert.equal(pub.provider, "pandora"); assert.deepEqual(pub.resolve, { kind: "youtube", videoId: "abcdefghijk" });
assert.equal(entriesToTracks("spotify", { entries: [{ id: "zzzzzzzzzzz", title: "T" }] }, 5, "youtube")[0].id, "spotify:zzzzzzzzzzz");
console.log("✓ ytdlp-entries.test.mjs — search rows → tracks");
