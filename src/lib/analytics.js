// Lightweight anonymous gameplay beacons to /api/ev (zero cookies, zero PII, skipped on localhost).
import {app} from '../app/state';

const endedLocal = new WeakSet();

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
  const board=G.settings&&G.settings.board==='classic'?'classic':'grand';
  const humans=Array.isArray(G.players)?G.players.filter(p=>p.human).length:1;
  sendEv({t:'localStart',board,humans});
}

export function trackLocalEnd(G){
  if(!G||!G.over||endedLocal.has(G)) return;
  endedLocal.add(G);
  const board=G.settings&&G.settings.board==='classic'?'classic':'grand';
  sendEv({t:'localEnd',board});
}
