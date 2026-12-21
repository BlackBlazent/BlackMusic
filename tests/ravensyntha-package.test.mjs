import { packDirectory, writeZip, crc32 } from "../packages/ravensyntha/lib/pack.mjs";
import { validateSvg as svgJs } from "../packages/ravensyntha/lib/svg.mjs";
import * as man from "../.build/manifest.mjs"; import * as zip from "../.build/zip.mjs"; import { validateSvg } from "../.build/svg.mjs";
import assert from "node:assert/strict"; import { readFileSync, mkdirSync } from "node:fs";
mkdirSync(".build/ext-out",{recursive:true});
const r = packDirectory("tests/fixtures/demo-ext",".build/ext-out"); assert.match(r.file,/raven\.demo-1\.0\.0\.raven$/); assert.equal(r.sha256.length,64);
const r2 = packDirectory("tests/fixtures/demo-ext",".build/ext-out"); assert.equal(r.sha256,r2.sha256,"reproducible build");
const files = await zip.readZip(new Uint8Array(readFileSync(r.file)));
assert.deepEqual(files.map(f=>f.path).sort(),["icon.svg","index.js","manifest.json"]); // src/ + node_modules excluded
const m = man.validateManifest(JSON.parse(new TextDecoder().decode(files.find(f=>f.path==="manifest.json").data))); assert.ok(m.ok,m.errors.join());
assert.equal(new TextDecoder().decode(files.find(f=>f.path==="index.js").data).trim(),'console.log("hi")');
// manifest validation
const base = JSON.parse(readFileSync("tests/fixtures/demo-ext/manifest.json","utf8"));
const bad = (patch,re)=>{ const v=man.validateManifest({...base,...patch}); assert.equal(v.ok,false,JSON.stringify(patch)); assert.match(v.errors.join("|"),re); };
bad({targets:["settings"]},/Settings can't be/); bad({id:"A b"},/id must/); bad({version:"1"},/semantic/); bad({capabilities:["root.everything"]},/not supported/);
bad({permissions:{exec:["../../bin/sh"]}},/bare program/); bad({permissions:{exec:["ffmpeg; rm -rf /"]}},/bare program/); bad({platforms:["desktop","mobile"]},/desktop-only/);
bad({capabilities:["playback.read"],permissions:{exec:["ffmpeg"]}},/process.exec capability/); bad({main:"../evil.js"},/main must/); bad({icon:"/etc/passwd.svg"},/icon must/);
bad({engines:{blackmusic:">=9.0.0"}},/needs BlackMusic/); bad({github:"http://evil.example"},/github/); assert.equal(man.validateManifest(null).ok,false);
assert.ok(man.validateManifest({...base,extra:1}).warnings.some(w=>/Unknown field/.test(w)));
assert.equal(man.compareVersions("1.2.0","1.10.0"),-1); assert.equal(man.compareVersions("1.0.0-beta","1.0.0"),-1);
// hostile ZIPs
const enc = new TextEncoder();
const craft = (name, data, over={}) => { // minimal stored-zip with controllable fields
  const n=enc.encode(name); const lh=Buffer.alloc(30); lh.writeUInt32LE(0x04034b50,0); lh.writeUInt16LE(over.flags??0,6); lh.writeUInt16LE(over.method??0,8); lh.writeUInt32LE(data.length,18); lh.writeUInt32LE(over.usize??data.length,22); lh.writeUInt16LE(n.length,26);
  const ch=Buffer.alloc(46); ch.writeUInt32LE(0x02014b50,0); ch.writeUInt16LE(over.flags??0,8); ch.writeUInt16LE(over.method??0,10); ch.writeUInt32LE(data.length,20); ch.writeUInt32LE(over.usize??data.length,24); ch.writeUInt16LE(n.length,28);
  const body=Buffer.concat([lh,n,Buffer.from(data)]); const cd=Buffer.concat([ch,n]); const end=Buffer.alloc(22); end.writeUInt32LE(0x06054b50,0); end.writeUInt16LE(1,8); end.writeUInt16LE(1,10); end.writeUInt32LE(cd.length,12); end.writeUInt32LE(body.length,16);
  return new Uint8Array(Buffer.concat([body,cd,end])); };
for (const nm of ["../evil.js","/abs.js","a/../../b","C:/x.js","a\\b.js"]) await assert.rejects(zip.readZip(craft(nm,"x")),/Unsafe|invalid/,nm);
await assert.rejects(zip.readZip(craft("a.js","xx",{flags:1})),/Encrypted/); await assert.rejects(zip.readZip(craft("a.js","xx",{method:12})),/unsupported/);
await assert.rejects(zip.readZip(craft("a.js","xx",{usize:99999999})),/too large/); await assert.rejects(zip.readZip(new Uint8Array(10)),/valid/);
await assert.rejects(zip.readZip(new Uint8Array(40)),/valid/);
// SVG: TS and node validators agree
const svgs = ['<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>','<svg><script>alert(1)</script></svg>','<svg onload="x()"></svg>','<svg><image href="https://evil/x.png"/></svg>','<svg><foreignObject/></svg>','<svg><rect style="fill:url(https://x/y)"/></svg>','<svg><use href="#a"/></svg>','hello'];
const exp=[null,"script","handler","external","foreign","external",null,"not an SVG"];
svgs.forEach((s,i)=>{ assert.equal(validateSvg(s),svgJs(s)); assert.equal(validateSvg(s)===null, exp[i]===null, s); });
// packer refuses a bad icon / missing main
console.log("ravensyntha package tests passed");

// §19.8 — OS / architecture / docs / API-version declarations
{
  const ok = (patch) => { const v = man.validateManifest({ ...base, ...patch }); assert.ok(v.ok, JSON.stringify(patch) + " -> " + v.errors.join("|")); return v.manifest; };
  const m1 = ok({ platforms: ["desktop"], os: ["windows", "linux"], arch: ["x64", "arm64"], docs: "https://example.com/docs", api: { min: 1, max: 1 } });
  assert.deepEqual(m1.os, ["windows", "linux"]); assert.deepEqual(m1.api, { min: 1, max: 1 });
  ok({ docs: "README.md" });
  bad({ os: ["beos"] }, /not supported/); bad({ arch: ["mips"] }, /not supported/);
  bad({ platforms: ["desktop"], os: ["android"] }, /mobile system/); bad({ platforms: ["mobile"], os: ["windows"] }, /desktop system/);
  bad({ docs: "http://insecure.example" }, /docs must be/); bad({ docs: "../secret.md" }, /docs must be/);
  bad({ api: { min: 2 } }, /needs RavenSyntha API 2/); bad({ api: { min: 3, max: 2 } }, /can't be greater/); bad({ api: { min: 0 } }, /whole numbers/);
}
