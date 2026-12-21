import assert from "node:assert/strict";
import { directSubfolders, isInside } from "../.build/pathUtils.mjs";

const items = [
  { path: "C:\\Music\\a.mp3", size: 10 },                       // directly in the folder → no sub-folder
  { path: "C:\\Music\\Worship\\1.mp3", size: 100 },
  { path: "C:\\Music\\Worship\\Live\\2.mp3", size: 200 },       // nested → counts under Worship
  { path: "C:\\Music\\Projects\\3.mp3", size: 50 },
  { path: "C:\\Music Videos\\x.mp3", size: 999 },               // sibling with a shared prefix → excluded
  { path: "C:\\Other\\y.mp3", size: 1 },
];
const subs = directSubfolders("C:\\Music", items);
assert.deepEqual(subs.map((s) => [s.name, s.count, s.bytes]), [["Worship", 2, 300], ["Projects", 1, 50]]);
assert.ok(!subs.some((s) => /Videos/.test(s.name)));
assert.deepEqual(directSubfolders("/home/u/Music/", [{ path: "/home/u/Music/Rock/a.flac", size: 5 }, { path: "/home/u/Music/b.flac" }]).map((s) => s.name), ["Rock"]);
assert.deepEqual(directSubfolders("C:\\Music", []), []);
assert.ok(isInside("C:\\Music\\Worship\\1.mp3", "c:/music"));
console.log("✓ folder-subfolders.test.mjs — direct sub-folder grouping");
