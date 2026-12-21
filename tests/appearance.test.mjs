import * as m from "../.build/appearance.mjs"; import assert from "node:assert/strict";
// every combination resolves without special-casing
let n=0; for (const mode of ["dark","light","system"]) for (const identity of ["none",...m.IDENTITY_IDS]) for (const skin of ["none",...m.SKIN_IDS]) for (const sys of [true,false]) {
  const r = m.resolveAppearance({mode,identity,skin}, sys); n++;
  assert.ok(r.theme==="dark"||r.theme==="light"); assert.equal(r.skin,skin); assert.equal(Object.keys(r.vars).length, identity==="none"?0:8);
  if (mode==="system") assert.equal(r.theme, sys?"dark":"light");
}
console.log("combinations:",n);
// independence: changing identity preserves skin & mode
const a={mode:"light",identity:"aurora",skin:"glassmorphism"}; const b=m.resolveAppearance({...a,identity:"emerald"},false); assert.equal(b.skin,"glassmorphism"); assert.equal(b.theme,"light");
// None means no overrides
assert.deepEqual(m.resolveAppearance({mode:"dark",identity:"none",skin:"none"},true).vars,{});
// light vs dark tints differ for the same identity
assert.notEqual(m.resolveAppearance({mode:"dark",identity:"oceanic",skin:"none"},true).vars["--color-bg"], m.resolveAppearance({mode:"light",identity:"oceanic",skin:"none"},true).vars["--color-bg"]);
// normalize
assert.deepEqual(m.normalizeAppearance({mode:"x",identity:"nope",skin:42}),{mode:"dark",identity:"none",skin:"none"});
assert.deepEqual(m.normalizeAppearance({mode:"system",identity:"emerald",skin:"none"}),{mode:"system",identity:"emerald",skin:"none"});
assert.equal(m.withAlpha("#ff0030",0.5),"rgba(255, 0, 48, 0.5)"); assert.equal(m.ENGINE_VARS.length,8);
console.log("appearance tests passed");
