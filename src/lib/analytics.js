// Lightweight anonymous gameplay beacons to /api/ev (zero cookies, zero PII, skipped on localhost).
import {app} from '../app/state';
import {lsGet, lsSet} from './storage';

const endedLocal = new WeakSet();
/** where this device's unfinished game was last counted as left: {round, day} */
const STOP = 'moropoly.localStop';
const lastStop = () => lsGet(STOP) || undefined;

function canSend(){
  try{
    if(typeof location==='undefined') return false;
    if(location.protocol!=='https:'&&location.protocol!=='http:') return false;
    const h=location.hostname;
    if(!h||h==='localhost'||h==='127.0.0.1'||h==='::1'||h.endsWith('.local')) return false;
    return true;
  }catch{return false;}
}

function sendEv(payload){
  if(!canSend()) return;
  try{
    const body=JSON.stringify(payload);
    if(typeof navigator!=='undefined'&&typeof navigator.sendBeacon==='function'){
      if(navigator.sendBeacon('/api/ev',new Blob([body],{type:'application/json'}))) return;
    }
    fetch('/api/ev',{method:'POST',headers:{'Content-Type':'application/json'},body,keepalive:true}).catch(()=>{});
  }catch{}
}

export function trackVisit(){
  if(!canSend()) return;
  try{
    if(sessionStorage.getItem('moropoly.v')) return;
    sessionStorage.setItem('moropoly.v','1');
  }catch{}
  const mobile=typeof matchMedia==='function'&&(matchMedia('(pointer:coarse)').matches||Math.min(innerWidth,innerHeight)<640);
  sendEv({t:'visit',lang:app.LANG||'en',device:mobile?'mobile':'desktop'});
}

export function trackLocalStart(G){
  if(!G) return;
  lsSet(STOP,null);
  const board=G.settings&&G.settings.board==='classic'?'classic':'grand';
  const humans=Array.isArray(G.players)?G.players.filter(p=>p.human).length:1;
  sendEv({t:'localStart',board,humans});
}

export function trackLocalEnd(G){
  if(!G||!G.over||endedLocal.has(G)) return;
  endedLocal.add(G);
  const board=G.settings&&G.settings.board==='classic'?'classic':'grand';
  sendEv({t:'localEnd',board,round:G.round,was:lastStop()});
  if(canSend()) lsSet(STOP,null);
}

/** the player leaves the page or goes home with a game unfinished: counts the round it stands at, once per round */
export function trackLocalStop(){
  const G=app.G;
  if(app.MODE!=='local'||!G||G.over||!canSend()) return;
  const was=lastStop();
  if(was&&was.round===G.round) return;
  lsSet(STOP,{round:G.round,day:new Date().toISOString().slice(0,10)});
  sendEv({t:'localStop',round:G.round,was});
}
