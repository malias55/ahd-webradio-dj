import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startSpeakerMode, stopSpeakerMode, activeSpeakerVolume, activeSpeakerPlaybackStatus, resumeSpeakerPlayback, speakerEqualizerState, previewSpeakerEqualizer } from '../src/lib/speakerMode';

class AudioWithoutVolume extends EventTarget {
  static instances: AudioWithoutVolume[] = [];
  preload=''; crossOrigin=''; src=''; currentTime=1; pauses=0; loads=0;
  get volume() { return 1; }
  set volume(_value: number) { /* Safari/iOS can ignore media-element volume. */ }
  constructor() { super(); AudioWithoutVolume.instances.push(this); }
  async play() {}
  pause() { this.pauses++; }
  load() { this.loads++; }
  removeAttribute() {}
}
class VolumeEvents {
  static instances: VolumeEvents[]=[];
  onmessage: ((event: {data:string})=>void)|null=null;
  onerror: (()=>void)|null=null;
  closed=false;
  constructor(readonly url:string) { VolumeEvents.instances.push(this); }
  send(zoneId:string,volume:unknown) { this.onmessage?.({data:JSON.stringify({zoneId,volume})}); }
  close() { this.closed=true; }
}
class GainContext {
  static instances: GainContext[]=[];
  static allowResume=true;
  state='suspended'; onstatechange: (()=>void)|null=null;
  destination={}; gain={gain:{value:1},connect:()=>{}};
  sources: {disconnects:number; connect:()=>void; disconnect:()=>void}[]=[];
  constructor() { GainContext.instances.push(this); }
  currentTime=0; filters: {type:string; frequency:{value:number; setTargetAtTime:(v:number)=>void}; Q:{value:number}; gain:{value:number; setTargetAtTime:(v:number)=>void}; connect:()=>void}[]=[];
  createGain() { return this.gain; }
  createBiquadFilter() {
    const filter={type:'',frequency:{value:0,setTargetAtTime:(v:number)=>{filter.frequency.value=v;}},Q:{value:1},gain:{value:0,setTargetAtTime:(v:number)=>{filter.gain.value=v;}},connect:()=>{}};
    this.filters.push(filter);return filter;
  }
  createMediaElementSource() {
    const source={disconnects:0,connect:()=>{},disconnect:()=>{source.disconnects++;}};
    this.sources.push(source);return source;
  }
  async resume() { if (GainContext.allowResume) { this.state='running';this.onstatechange?.(); } }
  async close() { this.state='closed'; }
}
const saved=new Map<string,PropertyDescriptor|undefined>();
let reply:()=>Promise<Response>;
const response=(volume=80,url='/radio.mp3')=>Response.json({url,volume,live:false});
async function flush() { for(let i=0;i<30;i++)await Promise.resolve(); }
beforeEach(()=>{
 AudioWithoutVolume.instances=[];VolumeEvents.instances=[];GainContext.instances=[];GainContext.allowResume=true;
 reply=async()=>response();
 for(const [name,value] of Object.entries({document:{createElement:()=>({get volume(){return 1;},set volume(_v:number){}})},Audio:AudioWithoutVolume,AudioContext:GainContext,EventSource:VolumeEvents,fetch:()=>reply()})) {
  saved.set(name,Object.getOwnPropertyDescriptor(globalThis,name));Object.defineProperty(globalThis,name,{configurable:true,writable:true,value});
 }
});
afterEach(()=>{
 stopSpeakerMode();
 for(const [name,descriptor] of saved) { if(descriptor)Object.defineProperty(globalThis,name,descriptor);else Reflect.deleteProperty(globalThis,name); }
 saved.clear();
});

test('remote volume and mute control audible gain even when media volume is ignored',async()=>{
 await startSpeakerMode('showroom');
 const audio=AudioWithoutVolume.instances[0],context=GainContext.instances[0],events=VolumeEvents.instances[0];
 assert.equal(context.gain.gain.value,.8);
 events.send('showroom',23);
 assert.equal(context.gain.gain.value,.23);assert.equal(activeSpeakerVolume(),23);
 assert.equal(audio.volume,1,'gain is applied exactly once');
 events.send('showroom',0);assert.equal(context.gain.gain.value,0,'zero really mutes');
 events.send('other-zone',90);events.send('showroom','90');
 assert.equal(context.gain.gain.value,0,'wrong-zone and invalid messages cannot change volume');
 events.send('showroom',100);assert.equal(context.gain.gain.value,1);
 assert.equal(audio.pauses,0);assert.equal(audio.loads,0);assert.equal(context.sources.length,1);
});

test('an old status response cannot undo a remote change and polling recovers after event disconnect',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 await startSpeakerMode('showroom');
 let resolve!:(r:Response)=>void;
 reply=()=>new Promise(r=>{resolve=r;});
 t.mock.timers.tick(2000);await flush();
 VolumeEvents.instances[0].send('showroom',31);
 resolve(response(80));await flush();
 assert.equal(activeSpeakerVolume(),31);assert.equal(GainContext.instances[0].gain.gain.value,.31);
 VolumeEvents.instances[0].onerror?.();reply=async()=>response(44);
 t.mock.timers.tick(2000);await flush();
 assert.equal(activeSpeakerVolume(),44);assert.equal(GainContext.instances[0].gain.gain.value,.44);
});

test('live volume survives a source change and old-zone events are ignored after switching or stopping',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 await startSpeakerMode('showroom');
 const oldEvents=VolumeEvents.instances[0],oldContext=GainContext.instances[0];
 oldEvents.send('showroom',35);reply=async()=>response(80,'/news.mp3');
 t.mock.timers.tick(2000);await flush();
 assert.equal(oldContext.gain.gain.value,.35);assert.equal(AudioWithoutVolume.instances[0].src,'/news.mp3');assert.equal(AudioWithoutVolume.instances.length,1);assert.equal(oldContext.sources.length,1);
 await startSpeakerMode('workshop');
 assert.equal(oldEvents.closed,true);assert.equal(oldContext.state,'closed');
 assert.ok(oldContext.sources.every(source=>source.disconnects===1));
 oldEvents.send('showroom',0);assert.equal(activeSpeakerVolume(),80);
 const current=VolumeEvents.instances[1];stopSpeakerMode();current.send('workshop',0);
 assert.equal(current.closed,true);assert.equal(activeSpeakerVolume(),null);
});

test('a suspended gain context requests a gesture and resumes without replacing audio',async()=>{
 GainContext.allowResume=false;
 await startSpeakerMode('showroom');assert.equal(activeSpeakerPlaybackStatus(),'blocked');
 GainContext.allowResume=true;resumeSpeakerPlayback();await flush();
 assert.notEqual(activeSpeakerPlaybackStatus(),'blocked');assert.equal(AudioWithoutVolume.instances.length,1);
});


test('Android/native volume uses no AudioContext, survives news switches and accepts remote changes',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 class NativeAudio extends AudioWithoutVolume {
   level=1; get volume(){return this.level;} set volume(value:number){this.level=value;}
 }
 Object.defineProperty(globalThis,'Audio',{configurable:true,value:NativeAudio});
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({volume:1})}});
 await startSpeakerMode('showroom');
 const audio=AudioWithoutVolume.instances[0];
 assert.equal(GainContext.instances.length,0,'native playback is never routed through Web Audio');
 assert.equal(audio.volume,.8);
 VolumeEvents.instances[0].send('showroom',26);assert.equal(audio.volume,.26);
 reply=async()=>response(80,'/news.mp3');t.mock.timers.tick(2000);await flush();
 assert.equal(AudioWithoutVolume.instances.length,1,'news retains the unlocked player');
 assert.equal(audio.src,'/news.mp3');assert.equal(audio.volume,.26);
 assert.equal(audio.pauses,0,'source changes do not explicitly pause background playback');
 reply=async()=>response();t.mock.timers.tick(2000);await flush();
 assert.equal(audio.src,'/radio.mp3');assert.equal(AudioWithoutVolume.instances.length,1);
 VolumeEvents.instances[0].send('showroom',0);assert.equal(audio.volume,0);
});

test('a zone equalizer reroutes native-volume playback in place and follows server changes',async()=>{
 Object.defineProperty(globalThis,'document',{configurable:true,writable:true,value:{createElement:()=>({volume:1}),addEventListener(){},removeEventListener(){}}});
 const eq=(values:Record<string,number>)=>Response.json({url:'/radio.mp3',volume:80,live:false,equalizer:values});
 reply=async()=>eq({highpass:150,bass:-18,lowMid:-6,mid:1,treble:2});
 await startSpeakerMode('showroom');await flush();
 const audio=AudioWithoutVolume.instances[0],context=GainContext.instances[0];
 assert.ok(context,'a non-neutral equalizer creates the audio graph');
 assert.equal(speakerEqualizerState(),'active');
 assert.equal(context.sources.length,1);
 const [hp1,hp2,bass]=context.filters;
 assert.equal(hp1.type,'highpass');assert.equal(hp2.frequency.value,150);assert.equal(bass.type,'lowshelf');assert.equal(bass.gain.value,-18);
 assert.equal(context.gain.gain.value,.8);assert.equal(audio.volume,1);
 assert.equal(audio.pauses,0);assert.equal(audio.loads,0,'the running stream is not reconnected');
 previewSpeakerEqualizer('showroom',{highpass:0,bass:0,lowMid:0,mid:0,treble:0});
 assert.equal(bass.gain.value,0);assert.equal(hp1.frequency.value,10);assert.equal(context.sources.length,1);
});

test('a neutral equalizer keeps native playback without an audio graph',async()=>{
 Object.defineProperty(globalThis,'document',{configurable:true,writable:true,value:{createElement:()=>({volume:1}),addEventListener(){},removeEventListener(){}}});
 await startSpeakerMode('showroom');await flush();
 assert.equal(GainContext.instances.length,0);assert.equal(speakerEqualizerState(),'off');
});
