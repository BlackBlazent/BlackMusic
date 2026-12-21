import { PlaybackRecovery, isTruncatedEnd, classify } from "../.build/playbackRecovery.mjs";
import assert from "node:assert/strict";
const snap = (o={}) => ({trackId:"a",title:"A",code:3,message:"",position:42,duration:200,readyState:1,networkState:1,hasSource:true,source:"local",extension:"mp3",truncated:false,...o});
// decode: resume -> restart -> skip, bounded
let r = new PlaybackRecovery();
let s1 = r.plan(snap()); assert.equal(s1.action,"resume"); assert.ok(s1.startAt>42);
let s2 = r.plan(snap()); assert.equal(s2.action,"restart");
let s3 = r.plan(snap()); assert.equal(s3.action,"skip"); assert.ok(r.hasFailed("a"));
// benign errors ignored
assert.equal(r.plan(snap({hasSource:false,trackId:"b"})).action,"ignore");
assert.equal(r.plan(snap({code:1,trackId:"b"})).action,"ignore");
// unsupported skips immediately, no retries
r = new PlaybackRecovery(); assert.equal(r.plan(snap({extension:"wma",code:4})).action,"skip");
r = new PlaybackRecovery(); assert.equal(r.plan(snap({code:4,extension:"mp3"})).action,"restart"); assert.equal(r.plan(snap({code:4,extension:"mp3"})).action,"skip");
// healthy progress resets attempts
r = new PlaybackRecovery(); r.plan(snap()); assert.equal(r.noteProgress("a",42.75+3),true);
assert.equal(r.plan(snap()).action,"resume");
// streak stop after 5 consecutive failed tracks
r = new PlaybackRecovery(); let last;
for (let i=0;i<5;i++) { r.plan(snap({trackId:"t"+i,code:4})); last = r.plan(snap({trackId:"t"+i,code:4})); }
assert.equal(last.action,"stop");
// notify dedupe
r = new PlaybackRecovery(); assert.equal(r.shouldNotify("a","x"),true); assert.equal(r.shouldNotify("a","x"),false);
r.beginUserLoad("a"); assert.equal(r.shouldNotify("a","x"),true);
// truncated detection
assert.equal(isTruncatedEnd(240,120,"local"),true);
assert.equal(isTruncatedEnd(240,238,"local"),false);
assert.equal(isTruncatedEnd(240,120,"remote"),false);
assert.equal(isTruncatedEnd(0,120,"local"),false);
console.log("all recovery tests passed");
{ const r = new PlaybackRecovery();
  const t = {trackId:"z",title:"Z",code:0,message:"",position:120,duration:240,readyState:4,networkState:1,hasSource:true,source:"local",extension:"mp3",truncated:true};
  assert.equal(r.plan(t).action,"resume"); assert.equal(r.plan(t).action,"ignore"); assert.equal(r.hasFailed("z"),false);
  console.log("truncated-end tests passed"); }
