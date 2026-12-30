// The controls of the phone board zoom (src/ui/zoom.js): a button to zoom in on the whole board, and while zoomed in
// a button back and a small map with everyone's token, where a tap moves the view.
import {useLayoutEffect} from 'react';
import {app} from '../app/state';
import type {Game} from '../engine/types';
import {t} from '../i18n/core';
import {canZoom, mapPoint, setZoom, syncZoom, zoomed} from '../ui/zoom';
import {refresh, useRefresh} from './store';

const Lens = ({plus}: {plus: boolean}) => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="6.5" cy="6.5" r="4.5" /><path d={'M10 10l4 4M4.7 6.5h3.6' + (plus ? 'M6.5 4.7v3.6' : '')} />
  </svg>
);

export function BoardZoom() {
  useRefresh();
  useLayoutEffect(() => { if (syncZoom()) queueMicrotask(refresh); });
  if (!canZoom()) return null;
  const G = app.V as Game;
  if (!zoomed()) return <button type="button" className="zoom-btn zoom-in" onClick={() => setZoom(true)}><Lens plus />{t('btn.zoomIn')}</button>;
  return (
    <div className="zoom-tools">
      <div className="zoom-map" aria-hidden="true" onPointerDown={mapPoint} onPointerMove={mapPoint}>
        <b />
        {G.players.filter(p => !p.bankrupt).map(p => <i key={p.id} data-p={p.id} style={{background: p.color}} />)}
      </div>
      <button type="button" className="zoom-btn" onClick={() => setZoom(false)}><Lens plus={false} />{t('btn.zoomOut')}</button>
    </div>
  );
}
