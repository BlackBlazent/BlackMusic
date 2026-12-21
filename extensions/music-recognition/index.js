// Music Recognition — a BlackMusic RavenSyntha extension. Runs in the sandbox; the only API is the global `create`.
// Flow:  audio file → fingerprint (fpcalc) → AcoustID → MusicBrainz → result you can copy or review in BlackMusic's tag editor.
"use strict";

var ACOUSTID = "https://api.acoustid.org/v2/lookup";
var MB = "https://musicbrainz.org/ws/2/recording/";
var GENIUS = "https://genius.com/api/search/multi";
var UA = "BlackMusic-MusicRecognition/1.0 ( https://github.com/blackzent/blackmusic )";
// User-facing wording — short, never a description of the whole pipeline.
var MSG = { working: "Recognizing music...", searching: "Searching music information...", done: "Music identified.", none: "No matching music found." };

/* ---------------------------------------------------------------- pure helpers (unit-tested) ---- */

function looksMeaningless(title) {
  var t = String(title || "").replace(/\.[a-z0-9]{2,4}$/i, "").trim();
  if (!t) return true;
  if (/^(track|audio|untitled|unknown|new recording|recording)[\s_-]*\d*$/i.test(t)) return true;
  if (/^\d+$/.test(t)) return true;
  if (/^[a-z0-9_-]{8,}$/i.test(t) && /\d/.test(t) && !/\s/.test(t) && !/[aeiou]{2}.*[aeiou]{2}/i.test(t.replace(/\d/g, ""))) return true; // e.g. 283779o2sjehkw
  return false;
}

function parseFpcalc(stdout) {
  var data;
  try { data = JSON.parse(stdout); } catch (e) { throw new Error("This track couldn't be analysed."); }
  var duration = Math.round(Number(data.duration));
  if (!data.fingerprint || !(duration > 0)) throw new Error("This file couldn't be fingerprinted (too short or unreadable).");
  return { duration: duration, fingerprint: String(data.fingerprint) };
}

function pickRecording(json) {
  if (!json || json.status !== "ok" || !Array.isArray(json.results)) return null;
  var results = json.results.slice().sort(function (a, b) { return (b.score || 0) - (a.score || 0); });
  for (var i = 0; i < results.length; i++) {
    var r = results[i];
    if (!(r.score >= 0.5) || !Array.isArray(r.recordings)) continue;
    for (var j = 0; j < r.recordings.length; j++) {
      var rec = r.recordings[j];
      if (rec && rec.id && rec.title) return { mbid: rec.id, score: r.score, title: rec.title, artist: (rec.artists || []).map(function (a) { return a.name; }).join(", "), album: rec.releasegroups && rec.releasegroups[0] ? rec.releasegroups[0].title : "" };
    }
  }
  return null;
}

function resultFromMusicBrainz(mb, hit) {
  var credit = Array.isArray(mb["artist-credit"]) ? mb["artist-credit"].map(function (c) { return (c.name || (c.artist && c.artist.name) || "") + (c.joinphrase || ""); }).join("").trim() : "";
  var rel = Array.isArray(mb.releases) && mb.releases.length ? mb.releases[0] : null;
  var year = rel && rel.date ? parseInt(String(rel.date).slice(0, 4), 10) : NaN;
  var genres = (mb.genres || []).slice().sort(function (a, b) { return (b.count || 0) - (a.count || 0); }).map(function (g) { return g.name; });
  return {
    title: mb.title || hit.title, artist: credit || hit.artist, album: (rel && rel.title) || hit.album || "", year: isFinite(year) ? year : null,
    genre: genres[0] ? genres[0].replace(/\b\w/g, function (c) { return c.toUpperCase(); }) : "", mbid: hit.mbid, score: hit.score, source: "fingerprint",
    url: "https://musicbrainz.org/recording/" + hit.mbid,
  };
}

function distinctiveLines(lines) {
  var seen = {}, out = [];
  (lines || []).forEach(function (l) {
    var t = String(l || "").trim();
    var key = t.toLowerCase();
    if (t.length < 24 || t.length > 90 || seen[key] || /^\[.*\]$/.test(t) || /^(la|na|oh|ooh|hey|yeah)[\s,]/i.test(t)) return;
    seen[key] = true; out.push(t);
  });
  out.sort(function (a, b) { return b.length - a.length; });
  return out.slice(0, 2);
}

function geniusHits(json) {
  var out = [];
  var sections = json && json.response && json.response.sections;
  (sections || []).forEach(function (s) { (s.hits || []).forEach(function (h) { var r = h.result; if (r && r.title && r.primary_artist && (h.type === "song" || h.type === "lyric")) out.push({ title: r.title, artist: r.primary_artist.name }); }); });
  return out;
}

function toForm(obj) { return Object.keys(obj).map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(obj[k]); }).join("&"); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/* ---------------------------------------------------------------- pipeline ---- */

var ui = { phase: "idle", message: "", progress: 0, result: null, trackId: null, trackTitle: "", candidates: [], error: "" };

async function setPhase(phase, message, progress) { ui.phase = phase; ui.message = message; ui.progress = progress; await render(); }

async function fingerprintTrack(trackId) {
  var r;
  try { r = await create.process.exec("fpcalc", ["-json", "-length", "120", "{{track:" + trackId + "}}"], { timeoutMs: 90000 }); }
  catch (e) {
    if (e.code === "denied") throw new Error("Music recognition needs one more permission. Open Settings → Extensions → Music Recognition to finish setup.");
    if (/Couldn't start|installed/i.test(e.message)) throw new Error("Music recognition isn't set up on this computer yet. Open Settings → Extensions → Music Recognition for the setup steps.");
    throw e;
  }
  if (r.timedOut) throw new Error("Fingerprinting took too long.");
  if (r.code !== 0) throw new Error("This file couldn't be read for recognition.");
  return parseFpcalc(r.stdout);
}

async function lookupAcoustid(key, fp) {
  var r = await create.network.fetch(ACOUSTID, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: toForm({ client: key, meta: "recordings releasegroups", duration: fp.duration, fingerprint: fp.fingerprint, format: "json" }) });
  if (r.status === 400 || r.status === 401) throw new Error("The recognition key wasn't accepted. Check it in Settings → Extensions → Music Recognition.");
  if (r.status === 429) throw new Error("Recognition is busy right now — try again in a minute.");
  if (!r.ok) throw new Error("The recognition service isn't answering right now.");
  return pickRecording(JSON.parse(r.text));
}

async function lookupMusicBrainz(hit) {
  await sleep(1100); // MusicBrainz asks for at most one request per second
  var r = await create.network.fetch(MB + encodeURIComponent(hit.mbid) + "?inc=artists+releases+genres&fmt=json", { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!r.ok) return resultFromMusicBrainz({}, hit); // the AcoustID data alone is still a usable answer
  return resultFromMusicBrainz(JSON.parse(r.text), hit);
}

async function recognizeTrack(trackId, title) {
  ui.trackId = trackId; ui.trackTitle = title || trackId; ui.result = null; ui.error = "";
  var cfg = await create.config.get();
  var key = String(cfg.acoustidKey || "").trim();
  if (!key) { ui.error = "Music recognition needs a one-time setup. Open Settings → Extensions → Music Recognition → Configure."; await setPhase("error", "", 0); return { ok: false, reason: ui.error }; }
  try {
    await setPhase("working", MSG.working, 0.15);
    var fp = await fingerprintTrack(trackId);
    await setPhase("working", MSG.working, 0.45);
    var hit = await lookupAcoustid(key, fp);
    if (!hit) { await setPhase("none", MSG.none, 1); return { ok: false, reason: MSG.none }; }
    await setPhase("working", MSG.searching, 0.75);
    ui.result = await lookupMusicBrainz(hit);
    await setPhase("done", MSG.done, 1);
    await create.storage.set("last", JSON.stringify(ui.result));
    return { ok: true, result: ui.result };
  } catch (e) { ui.error = e.message || String(e); await setPhase("error", "", 0); return { ok: false, reason: ui.error }; }
}

async function recognizeFromLyrics() {
  ui.result = null; ui.error = "";
  try {
    var st = await create.playback.getState();
    if (!st.track) throw new Error("Play the track you want to identify first.");
    var l = await create.lyrics.getLines();
    if (l.trackId !== st.track.id || !l.lines.length) throw new Error("There are no lyrics for this track yet. Generate them from the audio in the Lyrics overlay, then try again.");
    var picks = distinctiveLines(l.lines);
    if (!picks.length) throw new Error("The lyrics don't have lines distinctive enough to search.");
    await setPhase("working", MSG.searching, 0.4);
    var all = [];
    for (var i = 0; i < picks.length; i++) {
      var r = await create.network.fetch(GENIUS + "?per_page=5&q=" + encodeURIComponent(picks[i]), { headers: { Accept: "application/json" } });
      if (r.ok) all.push(geniusHits(JSON.parse(r.text)));
    }
    var first = all[0] || [];
    var both = first.find(function (h) { return all.slice(1).every(function (set) { return set.some(function (x) { return x.title === h.title && x.artist === h.artist; }); }); });
    var best = both || first[0];
    if (!best) { await setPhase("none", MSG.none, 1); return { ok: false, reason: MSG.none }; }
    ui.trackId = st.track.id; ui.trackTitle = st.track.title;
    ui.result = { title: best.title, artist: best.artist, album: "", year: null, genre: "", mbid: "", score: both ? 0.6 : 0.4, source: "lyrics", url: "" };
    await setPhase("done", MSG.done + " (a lyrics match — check it before applying)", 1);
    return { ok: true, result: ui.result };
  } catch (e) { ui.error = e.message || String(e); await setPhase("error", "", 0); return { ok: false, reason: ui.error }; }
}

/* ---------------------------------------------------------------- UI ---- */

async function loadCandidates() {
  var seen = {}, list = [];
  try {
    var strip = await create.filmstrip.getTracks();
    strip.forEach(function (t) { if (t.source === "local" && !seen[t.id]) { seen[t.id] = 1; list.push({ id: t.id, title: t.title, artist: t.artist, from: "film strip" }); } });
  } catch (e) { /* not on the Playground */ }
  try {
    var lib = await create.library.getTracks("", 500);
    lib.forEach(function (t) { if (t.source === "local" && !seen[t.id] && (looksMeaningless(t.title) || !t.artist || /^unknown/i.test(t.artist))) { seen[t.id] = 1; list.push({ id: t.id, title: t.title, artist: t.artist, from: "needs tags" }); } });
  } catch (e) { /* library hook unavailable */ }
  ui.candidates = list.slice(0, 40);
}

function field(label, value) { return value ? { type: "text", text: label + ": " + value } : null; }

function tree() {
  var kids = [{ type: "heading", text: "Music Recognition" }];
  if (ui.phase === "working") kids.push({ type: "text", text: ui.message, tone: "accent" }, { type: "progress", value: ui.progress });
  else if (ui.phase === "none") kids.push({ type: "text", text: MSG.none, tone: "muted" }, { type: "text", text: "Free recognition can miss very recent releases, noisy or edited audio, TikTok-style clips and some OPM recordings.", tone: "muted" });
  else if (ui.phase === "error") kids.push({ type: "text", text: ui.error, tone: "error" });
  else if (ui.phase === "done" && ui.result) {
    var r = ui.result;
    kids.push({ type: "text", text: ui.message, tone: "accent" });
    [field("Title", r.title), field("Artist", r.artist), field("Album", r.album), field("Year", r.year), field("Genre", r.genre), field("More info", r.url), field("Match", Math.round((r.score || 0) * 100) + "% (" + (r.source === "lyrics" ? "lyrics" : "audio") + ")")].forEach(function (f) { if (f) kids.push(f); });
    kids.push({ type: "row", children: [{ type: "button", id: "apply", label: "Review in tag editor" }, { type: "button", id: "again", label: "Dismiss" }] });
    kids.push({ type: "text", text: "Select the text above to copy it. Nothing is written to your file until you confirm in the editor.", tone: "muted" });
  } else kids.push({ type: "text", text: "Pick a track to identify. Files with missing or meaningless names are listed first.", tone: "muted" });
  if (ui.phase !== "working") {
    kids.push({ type: "row", children: [{ type: "button", id: "current", label: "Identify what's playing" }, { type: "button", id: "lyrics", label: "Try from lyrics" }, { type: "button", id: "refresh", label: "Refresh list" }] });
    if (ui.candidates.length) kids.push({ type: "list", items: ui.candidates.map(function (c) { return { id: "rec:" + c.id, title: c.title, subtitle: (c.artist || "unknown artist") + " · " + c.from }; }) });
  }
  return { type: "column", children: kids };
}

var rendering = false, registered = {};
async function render() {
  if (rendering) return; rendering = true;
  try {
    // List items carry dynamic ids ("rec:<track id>"), so a handler is registered the first time each one appears.
    ui.candidates.forEach(function (c) { var id = "rec:" + c.id; if (!registered[id]) { registered[id] = 1; create.ui.onAction(id, function () { return runFor(c.id, c.title); }); } });
    await create.ui.setContainer(tree());
  } catch (e) { /* the host may be shutting us down */ }
  rendering = false;
}

async function runFor(trackId, title) { var out = await recognizeTrack(trackId, title); return out; }

/* ---------------------------------------------------------------- wiring ---- */

create.lifecycle.onActivate(async function () {
  await loadCandidates();
  await render();
  create.ui.onAction("current", async function () { var st = await create.playback.getState(); if (st.track) await runFor(st.track.id, st.track.title); else { ui.error = "Play a track first."; await setPhase("error", "", 0); } });
  create.ui.onAction("lyrics", function () { return recognizeFromLyrics(); });
  create.ui.onAction("refresh", async function () { await loadCandidates(); await render(); });
  create.ui.onAction("again", async function () { ui.phase = "idle"; ui.result = null; await render(); });
  create.ui.onAction("apply", async function () {
    var r = ui.result; if (!r || !ui.trackId) return;
    var patch = {}; ["title", "artist", "album", "genre"].forEach(function (k) { if (r[k]) patch[k] = r[k]; }); if (r.year) patch.year = r.year;
    var res = await create.metadata.propose(ui.trackId, patch);
    if (res !== "opened") await create.notify("Music Recognition", "That track's tags can't be edited here — copy the result above instead.");
  });
  await create.events.on("playback:track", function () { /* the list is refreshed on demand; keep the UI quiet while playing */ });
});

create.cli.onCommand("recognize", async function (args) {
  var q = (args || []).join(" ").trim(), id = null, title = "";
  if (q) {
    var needle = q.toLowerCase();
    var strip = (await create.filmstrip.getTracks().catch(function () { return []; })).filter(function (x) { return x.id === q || (x.title + " " + x.artist).toLowerCase().indexOf(needle) !== -1; });
    var found = (await create.library.getTracks(q, 5)).concat(strip);
    var t = found.find(function (x) { return x.id === q; }) || found[0];
    if (!t) return ["status: error", "reason: no track matches \"" + q + "\""];
    id = t.id; title = t.title;
  } else { var st = await create.playback.getState(); if (!st.track) return ["status: error", "reason: nothing is playing"]; id = st.track.id; title = st.track.title; }
  var out = await runFor(id, title);
  return out.ok ? ["status: identified", "title: " + out.result.title, "artist: " + out.result.artist, "album: " + out.result.album, "year: " + (out.result.year || ""), "genre: " + out.result.genre, "match: " + Math.round(out.result.score * 100) + "%", "json: " + JSON.stringify(out.result)] : ["status: " + (out.reason === MSG.none ? "not-found" : "error"), "reason: " + out.reason];
});
create.cli.onCommand("recognize-lyrics", async function () {
  var out = await recognizeFromLyrics();
  return out.ok ? ["status: possible-match", "title: " + out.result.title, "artist: " + out.result.artist, "json: " + JSON.stringify(out.result)] : ["status: " + (out.reason === MSG.none ? "not-found" : "error"), "reason: " + out.reason];
});

if (typeof module !== "undefined") module.exports = { looksMeaningless: looksMeaningless, parseFpcalc: parseFpcalc, pickRecording: pickRecording, resultFromMusicBrainz: resultFromMusicBrainz, distinctiveLines: distinctiveLines, geniusHits: geniusHits, toForm: toForm };
