// The board zoom for phones and tablets. The board keeps its place on the page; zoomed in, that place becomes a
// window onto the same board drawn larger, where the names can be read. A finger drags the board around, the view
// follows this device's own token when it moves, and the dice, the caption and the revealed cards come along on
// the part of the board that is in view. The controls and the small map are React (src/react/BoardZoom.tsx).
import {app} from '../app/state';
import {lsGet, lsSet} from '../lib/storage';
import {refresh} from '../react/store';
import {cellBox, layoutPawns} from './board';
import {$, reduceMotion} from './dom';
import {iControl} from './render';

const KEY='moropoly.zoom', EASE='cubic-bezier(.3,.7,.3,1)';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const wrap=()=>document.querySelector('.board-wrap'), box=()=>document.querySelector('.board-box');

let wanted=lsGet(KEY)===true;    // the player's choice, remembered on this device
let live=false;                  // the zoom is on screen
let leaving=0;                   // the timer of a zoom-out under way
let held=false;                  // the player moved the view during this move: stop following it
/* the window W×H onto a board B wide, seen from x,y; `felt` is the green middle and `mid` the board's middle, all in the board box's own pixels */
const view={x:0,y:0,W:0,H:0,B:0,felt:{l:0,t:0,r:0,b:0},mid:0,right:true,down:false};

/** whether the board on screen can be zoomed: the flat board of a game, in the phone and tablet layout */
export function canZoom(){const b=box(); return !!(b&&app.V&&app.V.status==='play'&&innerWidth<=1000&&!b.classList.contains('table')&&!app.discord.pip);}
export const zoomed=()=>live;
/** how far the middle of the view is from the middle of the board (revealed cards open there) */
export function stageShift(){return live?{x:view.x+view.W/2-view.mid,y:view.y+view.H/2-view.mid}:{x:0,y:0};}

/** the token to look at: this device's own, or whoever is playing for someone who only watches */
function ownPos(){
  const V=app.V, me=iControl(V.cur)?V.players[V.cur]:V.players.find(p=>!p.bankrupt&&iControl(p.id))||V.players[V.cur];
  return app.playing?app.dpos[me.id]??me.pos:me.pos;       // mid-animation the token is still on its way
}
/** the middle of square `i` in the board box */
function spot(i){const b=$('board'), c=cellBox(i); return {x:b.offsetLeft+c.x,y:b.offsetTop+c.y};}

function measure(){
  const w=wrap(), bx=box(), b=$('board'), c=b&&b.querySelector('.center'); if(!c) return false;
  view.W=w.clientWidth; view.H=w.clientHeight; if(!view.W||!view.H) return false;
  const side=Math.min(view.W,view.H);                       // the size of the whole board
  view.B=Math.round(Math.max(app.V.settings.board==='grand'?930:820,side*1.6,view.W));
  bx.style.setProperty('--zb',view.B+'px'); bx.style.setProperty('--zw',view.W+'px'); bx.style.setProperty('--zh',view.H+'px');
  const l=b.offsetLeft+c.offsetLeft, t=b.offsetTop+c.offsetTop;
  view.felt={l,t,r:l+c.offsetWidth,b:t+c.offsetHeight}; view.mid=b.offsetLeft+b.offsetWidth/2;
  return true;
}
/** puts the view on screen; `ms` is how long it glides there */
function draw(ms=0,ease=EASE){
  const bx=box(), {x,y,W,H,B,felt}=view;
  bx.style.setProperty('--zt',ms+'ms'); bx.style.setProperty('--ze',ease);
  bx.style.transform=`translate(${-x}px,${-y}px)`;
  // the dice and the caption stand in the middle of the felt that shows, clear of the controls
  const l=Math.max(x,felt.l), r=Math.min(x+W,felt.r), t=Math.max(y,felt.t), b=Math.min(y+H,felt.b), clear=r-l<340?20:0;
  // the controls sit in the corner nearest to the board's middle, where there are no squares
  const cx=x+W/2-B/2, cy=y+H/2-B/2, slack=B*.04;
  if(Math.abs(cx)>slack) view.right=cx<0; if(Math.abs(cy)>slack) view.down=cy<0;
  bx.style.setProperty('--fx',((l+r)/2-(felt.l+felt.r)/2)+'px');
  bx.style.setProperty('--fy',((t+b)/2-(felt.t+felt.b)/2+(view.down?-clear:clear))+'px');
  bx.style.setProperty('--fw',Math.max(120,r-l)+'px');
  const s=stageShift(); bx.style.setProperty('--sx',s.x+'px'); bx.style.setProperty('--sy',s.y+'px');
  tools(ms);
}
/** the controls' corner, and the frame on the small map that shows the part in view */
function tools(ms){
  const {x,y,W,H,B}=view, ui=$('zoomUi'), m=ui&&ui.querySelector('.zoom-map b'); if(!m) return;
  ui.classList.toggle('at-left',!view.right); ui.classList.toggle('at-bottom',view.down);
  Object.assign(m.style,{left:x/B*100+'%',top:y/B*100+'%',width:W/B*100+'%',height:H/B*100+'%',transitionDuration:ms+'ms'});
  dots();
}
/** puts everyone's dot on the small map; players on the same square stand a little apart */
export function dots(){
  const ui=$('zoomUi'); if(!live||!ui||!view.B) return; const here={};
  ui.querySelectorAll('.zoom-map i').forEach(d=>{
    const pos=app.dpos[+d.dataset.p]; if(pos==null) return;
    const n=here[pos]=(here[pos]??-1)+1, p=spot(pos);
    d.style.left=`calc(${p.x/view.B*100}% + ${n*1.5}px)`; d.style.top=`calc(${p.y/view.B*100}% - ${n}px)`;
  });
}
/** brings the point x,y of the board to the middle of the view, as far as the board's edges allow */
function look(p,ms=0,ease){
  view.x=clamp(p.x-view.W/2,0,view.B-view.W); view.y=clamp(p.y-view.H/2,0,Math.max(0,view.B-view.H));
  draw(reduceMotion()?0:ms,ease);
}
/** the pawns take their places on a board that has just changed size, without gliding there */
function settlePawns(){
  const all=[...document.querySelectorAll('#pawns .pawn')]; all.forEach(e=>{e.style.transition='none';});
  layoutPawns(); void (all[0]&&all[0].offsetWidth); all.forEach(e=>{e.style.transition='';});
}
/** how the whole board looks from inside the zoomed view: where zooming in starts and zooming out ends */
const small=()=>{const s=Math.min(view.W,view.H); return `translate(${(view.W-s)/2}px,${(view.H-s)/2}px) scale(${s/view.B})`;};

function enter(at){
  clearTimeout(leaving); leaving=0;
  const w=wrap(), bx=box(); w.classList.add('zoomed'); live=true;
  measure(); if(!measure()){live=false; w.classList.remove('zoomed'); return false;}      // twice: the board's inner sizes follow --zb
  settlePawns();
  const p=at?{x:at.fx*view.B,y:at.fy*view.B}:spot(ownPos());
  if(at){                                                    // a pinch in the empty middle: slide to the nearest side, where there are squares
    const {l,t,r,b}=view.felt, gx=view.W/2, gy=view.H/2;
    const gaps=[['x',p.x-gx-l,-1],['x',r-p.x-gx,1],['y',p.y-gy-t,-1],['y',b-p.y-gy,1]];
    if(gaps.every(g=>g[1]>0)){const g=gaps.reduce((a,c)=>c[1]<a[1]?c:a); p[g[0]]+=g[2]*(g[1]+view.B*.12);}
  }
  if(!reduceMotion()){bx.style.setProperty('--zt','0ms'); bx.style.transform=small(); void bx.offsetWidth;}
  look(p,320); return true;
}
function leave(slow){
  if(!live) return; const w=wrap(), bx=box(); live=false;
  const done=()=>{
    leaving=0; w.classList.remove('zoomed','dragging'); bx.style.transform='';
    ['--zb','--zw','--zh','--zt','--ze','--fx','--fy','--fw','--sx','--sy'].forEach(k=>bx.style.removeProperty(k));
    if($('pawns')) settlePawns();
  };
  if(!slow||reduceMotion()){done(); return;}
  bx.style.setProperty('--zt','260ms'); ['--fx','--fy','--sx','--sy'].forEach(k=>bx.style.setProperty(k,'0px')); bx.style.transform=small();
  leaving=setTimeout(done,260);
}
/** makes the screen agree with the choice, the kind of view and the size of the window; true if something changed */
export function syncZoom(){
  if(!wrap()) return false; const want=wanted&&canZoom();
  if(want&&!live){return enter();}
  if(!want&&live){leave(false); return true;}
  if(live){
    const {W,H,B,x,y}=view, w=wrap();
    if(w.clientWidth&&(w.clientWidth!==W||w.clientHeight!==H)){      // the phone was turned: a view along an edge stays along it
      const fx=B>W?x/(B-W):.5, fy=B>H?y/(B-H):.5; measure();
      if(measure()){settlePawns(); look({x:fx*(view.B-view.W)+view.W/2,y:fy*(view.B-view.H)+view.H/2});}
    }
    else if($('zoomUi')?.querySelector('.zoom-map b')?.style.left==='') tools(0);     // the map has just appeared
    else dots();
  }
  return false;
}
/** zooms in (on the player's own token, or on `at`, a point as parts of the board's width and height) or back out */
export function setZoom(on,at){
  wanted=on; lsSet(KEY,on);
  if(on&&!live&&canZoom()) enter(at); else if(!on) leave(true);
  refresh();
}
/** the view goes along with this device's token to square `pos`; `start` begins a new move, which is followed again */
export function follow(pos,ms,start){
  if(start) held=false;
  if(!live||held||drag||pinch) return;
  const at=getComputedStyle(box()).transform;                // start from where the last glide has got to
  box().style.setProperty('--zt','0ms'); box().style.transform=at; void box().offsetWidth;
  look(spot(pos),Math.max(ms,120),'linear');
}

/* ---------- fingers ---------- */
let drag=null, pinch=null, quiet=0, lastTap=null;
/** the point of the board under a finger, as parts of its size */
function under(cx,cy){const r=box().getBoundingClientRect(); return {fx:clamp((cx-r.left)/r.width,0,1),fy:clamp((cy-r.top)/r.height,0,1)};}

function down(e){
  if(!live||leaving||pinch||(e.pointerType==='mouse'&&e.button)||!e.isPrimary||e.target.closest('#zoomUi')) return;
  drag={id:e.pointerId,sx:e.clientX,sy:e.clientY,x:view.x,y:view.y,moved:false,over:0,t:e.timeStamp,px:e.clientX,py:e.clientY,vx:0,vy:0};
}
function move(e){
  const d=drag; if(!d||e.pointerId!==d.id) return;
  if(!d.moved){
    if(Math.hypot(e.clientX-d.sx,e.clientY-d.sy)<8) return;
    d.moved=held=true; wrap().classList.add('dragging'); try{wrap().setPointerCapture(d.id);}catch(err){}
    const m=new DOMMatrix(getComputedStyle(box()).transform); d.x=-m.m41; d.y=-m.m42; d.sx=e.clientX; d.sy=e.clientY;   // catch the board where it is, even mid-glide
  }
  const x=d.x+d.sx-e.clientX, y=d.y+d.sy-e.clientY, my=Math.max(0,view.B-view.H);
  view.x=clamp(x,0,view.B-view.W); view.y=clamp(y,0,my); draw();
  const over=y-clamp(y,0,my); if(over!==d.over){scrollBy({top:over-d.over,behavior:'instant'}); d.over=over;}   // past the board's edge the finger scrolls the page
  const dt=e.timeStamp-d.t; if(dt>0){d.vx=.7*(d.px-e.clientX)/dt+.3*d.vx; d.vy=.7*(d.py-e.clientY)/dt+.3*d.vy; d.t=e.timeStamp; d.px=e.clientX; d.py=e.clientY;}
}
function up(e){
  const d=drag; if(!d||e.pointerId!==d.id) return; drag=null; if(!d.moved) return;
  wrap().classList.remove('dragging'); quiet=performance.now();
  if(e.type==='pointerup'&&e.timeStamp-d.t<60&&Math.hypot(d.vx,d.vy)>.25){                       // a flick glides on
    if(d.over) scrollBy({top:d.vy*260,behavior:'smooth'});
    else look({x:view.x+view.W/2+d.vx*240,y:view.y+view.H/2+d.vy*240},480,'cubic-bezier(.1,.7,.3,1)');
  }
}
const gap=t=>Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
function touch(e){
  if(e.touches.length!==2||!canZoom()||e.target.closest('#zoomUi')) return;
  drag=null; wrap().classList.remove('dragging'); e.preventDefault(); pinch={d:gap(e.touches)||1,done:false};
}
function touchMove(e){
  if(!pinch) return; e.preventDefault(); if(pinch.done||e.touches.length<2) return;
  const r=gap(e.touches)/pinch.d; if(live?r>.82:r<1.18) return;
  pinch.done=true; const a=e.touches[0], b=e.touches[1];
  setZoom(!live,live?undefined:under((a.clientX+b.clientX)/2,(a.clientY+b.clientY)/2));
}
function touchEnd(e){if(pinch&&!e.touches.length){pinch=null; quiet=performance.now();}}
/* a drag or a pinch that ends on a square must not open its card */
function click(e){
  if(performance.now()-quiet<350&&!e.target.closest('#zoomUi')){e.stopPropagation(); e.preventDefault(); return;}
  // two quick taps on the felt zoom in and out; on a square the first tap already opens its card, and the dice are for rolling
  if(!e.target.closest('.center')||e.target.closest('.dice,button')||!canZoom()){lastTap=null; return;}
  const n={t:e.timeStamp,x:e.clientX,y:e.clientY};
  if(lastTap&&n.t-lastTap.t<350&&Math.hypot(n.x-lastTap.x,n.y-lastTap.y)<30){lastTap=null; setZoom(!live);} else lastTap=n;
}
/** a finger on the small map goes there */
export function mapPoint(e){
  if(e.type==='pointermove'&&!e.currentTarget.hasPointerCapture(e.pointerId)) return;
  if(e.type==='pointerdown') e.currentTarget.setPointerCapture(e.pointerId);
  const r=e.currentTarget.getBoundingClientRect(); held=true;
  look({x:(e.clientX-r.left)/r.width*view.B,y:(e.clientY-r.top)/r.height*view.B},e.type==='pointerdown'?260:0);
}

const w=wrap();
if(w){
  w.addEventListener('pointerdown',down); w.addEventListener('pointermove',move); w.addEventListener('pointerup',up); w.addEventListener('pointercancel',up);
  w.addEventListener('touchstart',touch,{passive:false}); w.addEventListener('touchmove',touchMove,{passive:false}); w.addEventListener('touchend',touchEnd); w.addEventListener('touchcancel',touchEnd);
  w.addEventListener('click',click,true);
  w.addEventListener('focusin',e=>{const c=e.target.closest('.cell'); if(live&&c&&c.matches(':focus-visible')) look(spot(+c.id.slice(1)),200);});   // moving with the keyboard
  new ResizeObserver(()=>{if(syncZoom()) refresh();}).observe(w);
}
let could=false;
addEventListener('resize',()=>{const c=canZoom(); if(c!==could){could=c; refresh();}});     // the phone layout came or went, and its button with it
