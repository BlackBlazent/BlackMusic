import * as m from "../.build/sourceResolution.mjs"; import assert from "node:assert/strict";
const env = (o) => ({desktopExtraction:true,authenticated:false,hasDirectUrl:false,recipe:"search",...o});
// every service declares everything the spec lists
for (const id of ["bmusic","audius","spotify","tidal","soundcloud","amazon","apple","yandex","pandora","deezer","youtube"]) { const a=m.ADAPTERS[id]; assert.ok(a,id); for (const k of ["auth","search","metadata","playback","playlists","ytdlp","fallbackEligible","restrictions","integration"]) assert.ok(k in a,`${id}.${k}`); }
// DRM services are NEVER natively extracted; yt-dlp is only a labelled match
for (const id of ["spotify","tidal","apple","amazon","yandex","pandora"]) assert.equal(m.ADAPTERS[id].ytdlp,"match");
// desktop: spotify search-track -> ytdlp match first, labelled as not Spotify's own stream
let p = m.planResolution("spotify", env({})); assert.equal(p.steps[0].method,"ytdlp"); assert.match(p.steps[0].label,/not Spotify/); assert.equal(p.isMatch,true);
// official first when a direct URL exists
p = m.planResolution("audius", env({hasDirectUrl:true,recipe:"none"})); assert.equal(p.steps[0].method,"official"); assert.equal(p.isMatch,false);
// youtube native on desktop
p = m.planResolution("youtube", env({recipe:"youtube"})); assert.equal(p.steps[0].method,"ytdlp"); assert.match(p.steps[0].label,/public page/);
// MOBILE boundary: never a ytdlp step, whatever the service
for (const id of Object.keys(m.ADAPTERS)) for (const recipe of ["youtube","search","none"]) for (const direct of [true,false]) { const q=m.planResolution(id, env({desktopExtraction:false,recipe,hasDirectUrl:direct})); assert.ok(!q.steps.some(s=>s.method==="ytdlp"),`${id} mobile ytdlp`); }
// mobile + nothing available -> clear response, not a broken state
p = m.planResolution("youtube", env({desktopExtraction:false,recipe:"youtube"}));
assert.ok(p.steps.some(s=>s.method==="alternative")); // preview/open-catalog still allowed
p = m.planResolution("pandora", env({desktopExtraction:false,recipe:"none"})); assert.ok(p.blocked); 
p = m.planResolution("tidal", env({desktopExtraction:true,recipe:"none"})); assert.ok(p.blocked); assert.equal(p.blocked.code,"needs-auth");
p = m.planResolution("tidal", env({desktopExtraction:true,recipe:"none",authenticated:true})); assert.equal(p.blocked.code,"drm");
assert.match(m.failureMessage("spotify", env({desktopExtraction:false,recipe:"none"})),/Spotify|Connect/); assert.ok(!/DRM|extract|yt-dlp/i.test(m.failureMessage("tidal", env({authenticated:true,recipe:"none"})))); assert.match(m.failureMessage("audius", env({}),"timeout"),/timeout/);
console.log("source resolution tests passed");

// 3.1.0: yt-dlp switched off by the person (desktop) → no yt-dlp step is planned (public previews/alternatives remain); mobile never gets one either
{
  const { planResolution } = await import("../.build/sourceResolution.mjs");
  const base = { authenticated: true, hasDirectUrl: false, recipe: "youtube" };
  assert.ok(!planResolution("soundcloud", { ...base, desktopExtraction: false, extractionOffByUser: true }).steps.some((s) => s.method === "ytdlp"));
  assert.ok(!planResolution("soundcloud", { ...base, desktopExtraction: false }).steps.some((s) => s.method === "ytdlp"), "mobile: never");
  assert.equal(planResolution("soundcloud", { ...base, desktopExtraction: true }).steps[0].method, "ytdlp");
}
