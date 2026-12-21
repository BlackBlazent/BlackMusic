import * as h from "../.build/hooks.mjs"; import * as man from "../.build/manifest.mjs"; import assert from "node:assert/strict";
const mk = (o={}) => man.validateManifest({ manifestVersion:1,id:"raven.t",name:"T",version:"1.0.0",description:"d",author:"a",stack:["javascript"],entryModes:["ui","cli"],targets:["playground"],capabilities:["playback.read","metadata.write","process.exec","network.http","library.read","storage","ui.container","events.app"],permissions:{exec:["ffmpeg","fpcalc"],network:["api.acoustid.org"]},platforms:["desktop"],...o }).manifest;
const calls=[]; const store={};
const host = { desktop:true,
 playback:{state:()=>({isPlaying:true,position:1,duration:2,volume:.5,shuffle:false,repeat:"off",track:null}),queue:()=>Array.from({length:500},(_, i)=>({id:""+i})),play(){},pause(){},toggle(){},next(){},previous(){},seek(){},setVolume(v){calls.push(["vol",v])},playTrack:id=>id==="ok"},
 library:{tracks:()=>[],playlists:()=>[],trackPath:id=>id==="t1"?"C:\\Music\\a.mp3":null},
 metadata:{get:()=>null,propose:async(id,p,src)=>{calls.push(["propose",id,p,src]);return "opened"}},
 filmstrip:{tracks:()=>[]},stage:{state:()=>({mode:"audio",hasArtwork:false})},lyrics:{state:()=>({available:false,lineCount:0})},ui:{notify(){}},
 exec:async(p,a,o)=>{calls.push(["exec",p,a,o]);return {code:0,stdout:"ok",stderr:"",timedOut:false}},
 fetch:async(u,i)=>{calls.push(["fetch",u,i]);return {status:200,ok:true,text:"x".repeat(2e6)}},
 storage:{get:(e,k)=>store[e+k]??null,set:(e,k,v)=>{store[e+k]=v},remove(){},bytesUsed:()=>0} };
const ctx = { manifest: mk(), grants:{exec:["ffmpeg"],network:["api.acoustid.org"]} };
const rej = async (p, code, re) => { try { await p; assert.fail("should reject"); } catch(e){ assert.equal(e.code,code,e.message); if(re) assert.match(e.message,re); } };
// allowed
assert.equal((await h.callHook(host,ctx,"playback.getState",[])).isPlaying,true);
assert.equal((await h.callHook(host,ctx,"playback.getQueue",[])).length,200);
// capability not declared → denied
await rej(h.callHook(host,ctx,"playback.pause",[]),"denied",/playback.control/);
await rej(h.callHook(host,ctx,"stage.getState",[]),"denied");
// unknown / prototype names
await rej(h.callHook(host,ctx,"constructor",[]),"invalid"); await rej(h.callHook(host,ctx,"__proto__",[]),"invalid"); await rej(h.callHook(host,ctx,"nope.x",[]),"invalid");
// exec: declared+granted ok; declared-not-granted denied; undeclared denied; token expansion; shell metachars are just literal args
let r = await h.callHook(host,ctx,"process.exec",["ffmpeg",["-i","{{track:t1}}","a;b && rm -rf /"],{timeoutMs:5000}]); assert.equal(r.code,0);
assert.deepEqual(calls.at(-1)[2],["-i","C:\\Music\\a.mp3","a;b && rm -rf /"]); assert.equal(calls.at(-1)[3].timeoutMs,5000);
await rej(h.callHook(host,ctx,"process.exec",["fpcalc",[]]),"denied",/haven't allowed/); await rej(h.callHook(host,ctx,"process.exec",["bash",["-c","x"]]),"denied",/didn't declare/);
await rej(h.callHook(host,ctx,"process.exec",["ffmpeg",["{{track:unknown}}"]]),"unavailable"); await rej(h.callHook(host,ctx,"process.exec",["ffmpeg","notalist"]),"invalid"); await rej(h.callHook(host,ctx,"process.exec",["ffmpeg",["a\0b"]]),"invalid");
await rej(h.callHook({...host,desktop:false},ctx,"process.exec",["ffmpeg",[]]),"unavailable",/desktop/);
// timeout clamp
await h.callHook(host,ctx,"process.exec",["ffmpeg",[],{timeoutMs:1e9}]); assert.equal(calls.at(-1)[3].timeoutMs,600000);
// network
r = await h.callHook(host,ctx,"network.fetch",["https://api.acoustid.org/v2/lookup?x=1",{method:"POST",body:"a=1",headers:{"Content-Type":"x","Host":"evil"}}]); assert.equal(r.text.length,1048576);
assert.deepEqual(Object.keys(calls.at(-1)[2].headers),["Content-Type"]);
await rej(h.callHook(host,ctx,"network.fetch",["http://api.acoustid.org/"]),"denied"); await rej(h.callHook(host,ctx,"network.fetch",["https://evil.example/"]),"denied",/didn't declare/);
await rej(h.callHook(host,ctx,"network.fetch",["https://api.acoustid.org.evil.example/"]),"denied"); await rej(h.callHook(host,{...ctx,grants:{exec:[],network:[]}},"network.fetch",["https://api.acoustid.org/"]),"denied",/haven't allowed/);
// metadata: only proposes; validated fields
r = await h.callHook(host,ctx,"metadata.propose",["t1",{title:" Song\u0007 ",year:1999}]); assert.equal(r,"opened"); assert.deepEqual(calls.at(-1)[2],{title:"Song",year:1999}); assert.equal(calls.at(-1)[3],"T");
await rej(h.callHook(host,ctx,"metadata.propose",["t1",{path:"/etc/passwd"}]),"invalid"); await rej(h.callHook(host,ctx,"metadata.propose",["t1",{year:12345}]),"invalid");
// storage
await h.callHook(host,ctx,"storage.set",["k","v"]); assert.equal(await h.callHook(host,ctx,"storage.get",["k"]),"v");
await rej(h.callHook({...host,storage:{...host.storage,bytesUsed:()=>262140}},ctx,"storage.set",["k","0123456789"]),"failed",/full/);
// ui cleaning
assert.throws(()=>h.cleanUi({type:"script",src:"x"}),/Unknown interface element/); assert.throws(()=>h.cleanUi({type:"column",children:Array.from({length:60},()=>({type:"text",text:"x"}))}),/Too many/);
const ui=h.cleanUi({type:"column",children:[{type:"text",text:"hi",html:"<img onerror=x>"},{type:"progress",value:5}]}); assert.deepEqual(ui,{type:"column",children:[{type:"text",text:"hi",tone:"normal"},{type:"progress",value:1,label:undefined}]});
// events
assert.equal(h.canSubscribe(ctx.manifest,"playback:state"),true); assert.equal(h.canSubscribe(ctx.manifest,"navigation:route"),false); assert.equal(h.canSubscribe(ctx.manifest,"toString"),false);
// result is plain data
const out = await h.callHook({...host,playback:{...host.playback,state:()=>({isPlaying:false,fn(){}})}},ctx,"playback.getState",[]); assert.deepEqual(out,{isPlaying:false});
console.log("hook portal tests passed", Object.keys(h.HOOKS).length, "hooks");
