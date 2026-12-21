const assert = require("node:assert/strict");
const calls = { exec: [], fetch: [], ui: [], propose: [], notify: [] };
const handlers = { cli: {}, action: {} };
let cfg = { acoustidKey: "KEY123" };
let mode = "ok";
const fp = JSON.stringify({ duration: 214.4, fingerprint: "AQADtEq" });
global.create = Object.freeze({
  config: { get: async () => cfg },
  process: { exec: async (p, a, o) => { calls.exec.push([p, a, o]); if (mode === "nofpcalc") { const e = new Error("Couldn't start fpcalc: not found. Is it installed?"); throw e; } if (mode === "denied") { const e = new Error("denied"); e.code = "denied"; throw e; } return { code: 0, stdout: fp, stderr: "", timedOut: false }; } },
  network: { fetch: async (u, i) => { calls.fetch.push([u, i]);
    if (u.startsWith("https://api.acoustid.org")) { if (mode === "none") return { ok: true, status: 200, text: JSON.stringify({ status: "ok", results: [] }) }; if (mode === "badkey") return { ok: false, status: 400, text: "" };
      return { ok: true, status: 200, text: JSON.stringify({ status: "ok", results: [{ id: "x", score: 0.97, recordings: [{ id: "mbid-1", title: "Blinding Lights", artists: [{ name: "The Weeknd" }], releasegroups: [{ title: "After Hours" }] }] }, { id: "y", score: 0.2, recordings: [{ id: "bad", title: "Nope" }] }] }) }; }
    if (u.startsWith("https://musicbrainz.org")) return { ok: true, status: 200, text: JSON.stringify({ title: "Blinding Lights", "artist-credit": [{ name: "The Weeknd", joinphrase: "" }], releases: [{ title: "After Hours", date: "2020-03-20" }], genres: [{ name: "synth-pop", count: 3 }, { name: "pop", count: 9 }] }) };
    if (u.startsWith("https://genius.com")) return { ok: true, status: 200, text: JSON.stringify({ response: { sections: [{ hits: [{ type: "song", result: { title: "Song A", primary_artist: { name: "Artist A" } } }, { type: "artist", result: { title: "x", primary_artist: { name: "y" } } }] }] } }) };
    return { ok: false, status: 404, text: "" }; } },
  storage: { set: async () => null },
  playback: { getState: async () => ({ track: { id: "t1", title: "283779o2sjehkw" } }) },
  library: { getTracks: async (q) => [{ id: "t1", title: "283779o2sjehkw", artist: "", source: "local" }, { id: "t2", title: "Good Song", artist: "A", source: "local" }, { id: "t3", title: "Online", artist: "", source: "online" }].filter((t) => !q || t.title.toLowerCase().includes(q.toLowerCase())) },
  filmstrip: { getTracks: async () => [{ id: "t9", title: "Strip", artist: "S", source: "local" }] },
  lyrics: { getLines: async () => ({ trackId: "t1", lines: ["la la la", "I've been tryna call you from the other side", "I've been tryna call you from the other side", "Some very distinctive lyric line goes right here", "[Chorus]"] }) },
  metadata: { propose: async (id, p) => { calls.propose.push([id, p]); return "opened"; } },
  ui: { setContainer: async (t) => { calls.ui.push(t); return null; }, onAction: (id, f) => { handlers.action[id] = f; } },
  events: { on: async () => null }, cli: { onCommand: (n, f) => { handlers.cli[n] = f; } }, lifecycle: { onActivate: (f) => { handlers.activate = f; } },
  notify: async (...a) => { calls.notify.push(a); return null; },
});
// The extension runs as a plain script in the sandbox; the repo is "type": "module", so load a .cjs copy of the very same bytes.
require("node:fs").copyFileSync(__dirname + "/../extensions/music-recognition/index.js", __dirname + "/../.build/mr_index.cjs");
const m = require("../.build/mr_index.cjs");
(async () => {
  // pure helpers
  for (const t of ["283779o2sjehkw", "track 03", "Track03", "12345", "", "audio_1", "a8f3k29dj2h1x7q"]) assert.equal(m.looksMeaningless(t), true, t);
  for (const t of ["Blinding Lights", "Bohemian Rhapsody", "Sweet Child O' Mine", "Dancing Queen.mp3"]) assert.equal(m.looksMeaningless(t), false, t);
  assert.deepEqual(m.parseFpcalc(fp), { duration: 214, fingerprint: "AQADtEq" }); assert.throws(() => m.parseFpcalc("garbage"), /couldn.t be analysed/); assert.throws(() => m.parseFpcalc('{"duration":0,"fingerprint":""}'), /fingerprinted/);
  assert.equal(m.pickRecording({ status: "ok", results: [{ score: 0.3, recordings: [{ id: "a", title: "A" }] }] }), null); assert.equal(m.pickRecording(null), null);
  assert.equal(m.toForm({ a: "x y", b: "&=" }), "a=x%20y&b=%26%3D");
  assert.equal(m.distinctiveLines(["la la la", "I've been tryna call you from the other side", "I've been tryna call you from the other side", "[Chorus]"]).length, 1);
  await handlers.activate(); assert.ok(calls.ui.length >= 1);
  const listed = JSON.stringify(calls.ui.at(-1)); assert.ok(listed.includes("rec:t1") && listed.includes("rec:t9") && !listed.includes("rec:t2") && !listed.includes("rec:t3"), "candidates: strip + meaningless local only");
  // CLI happy path
  let out = await handlers.cli.recognize([]);
  assert.equal(out[0], "status: identified"); assert.ok(out.includes("title: Blinding Lights") && out.includes("artist: The Weeknd") && out.includes("album: After Hours") && out.includes("year: 2020") && out.includes("genre: Pop"));
  assert.ok(out.at(-1).startsWith("json: ") && JSON.parse(out.at(-1).slice(6)).mbid === "mbid-1");
  assert.deepEqual(calls.exec[0].slice(0, 2), ["fpcalc", ["-json", "-length", "120", "{{track:t1}}"]]);
  const phases = calls.ui.map((t) => JSON.stringify(t)); assert.ok(phases.some((p) => p.includes("Recognizing music...")) && phases.some((p) => p.includes("Searching music information...")) && phases.some((p) => p.includes("Music identified.")));
  assert.ok(!phases.some((p) => /fingerprint|AcoustID|MusicBrainz API|Chromaprint/i.test(p.replace(/"MusicBrainz: https:[^"]*"/, ""))), "user-facing messages don't narrate the pipeline");
  const acoustid = calls.fetch.find((f) => f[0].includes("acoustid")); assert.equal(acoustid[1].method, "POST"); assert.ok(acoustid[1].body.includes("client=KEY123") && acoustid[1].body.includes("duration=214"));
  // apply → proposal only
  await handlers.action.apply(); assert.deepEqual(calls.propose[0], ["t1", { title: "Blinding Lights", artist: "The Weeknd", album: "After Hours", genre: "Pop", year: 2020 }]);
  // not found
  mode = "none"; out = await handlers.cli.recognize([]); assert.equal(out[0], "status: not-found");
  // errors are human, not stack traces
  mode = "nofpcalc"; out = await handlers.cli.recognize([]); assert.match(out[1], /isn't set up on this computer/); assert.ok(!/fpcalc|chromaprint|acoustid/i.test(out[1]));
  mode = "denied"; out = await handlers.cli.recognize([]); assert.match(out[1], /one more permission/); assert.ok(!/fpcalc/i.test(out[1]));
  mode = "badkey"; out = await handlers.cli.recognize([]); assert.match(out[1], /key wasn.t accepted/);
  mode = "ok"; cfg = {}; out = await handlers.cli.recognize([]); assert.match(out[1], /one-time setup/); cfg = { acoustidKey: "K" };
  out = await handlers.cli.recognize(["nonexistent-zzz"]); assert.equal(out[0], "status: error") ;
  // lyrics fallback
  out = await handlers.cli["recognize-lyrics"]([]); assert.equal(out[0], "status: possible-match"); assert.ok(out.includes("title: Song A"));
  console.log("music recognition tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
