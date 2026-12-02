// Compact status card shown when Discord shrinks the Activity into its Picture-in-Picture mini tile.
import {app} from '../app/state';
import {actorOf} from '../engine/engine';
import type {Game} from '../engine/types';
import {fmt, t} from '../i18n/core';
import {iControl} from '../ui/render';
import {useRefresh} from './store';

export function DiscordPip() {
  useRefresh();
  if (!app.discord.pip) return null;

  const V = app.V;
  const playing = V && V.status === 'play' ? (V as Game) : null;
  const actor = playing ? actorOf(playing) : -1;
  const activePlayer = playing && actor >= 0 ? playing.players[actor] : null;
  const myTurn = !!(playing && !playing.over && actor >= 0 && iControl(actor));
  const mine = playing ? playing.players.find(p => p.cid === app.myCid) : null;

  return (
    <div className={`dc-pip${myTurn ? ' mine' : ''}`}>
      <div className="dc-pip-brand">
        <span className="mini-flag">
          <svg viewBox="-1 -1 2 2">
            <path d="M0,-0.95L0.56,0.77L-0.9,-0.29H0.9L-0.56,0.77Z" fill="none" stroke="#006233" strokeWidth=".13" strokeLinejoin="miter" />
          </svg>
        </span>
        <b>MOROPOLY</b>
        {playing && <span className="dc-pip-rd">R{playing.round}</span>}
      </div>

      {playing ? (
        playing.over ? (
          <div className="dc-pip-status">{t('dc.pipOver')}</div>
        ) : myTurn ? (
          <div className="dc-pip-turn">{t('dc.pipYourTurn')}</div>
        ) : (
          <div className="dc-pip-status">{t('dc.pipTurn', {p: activePlayer?.name || ''})}</div>
        )
      ) : V?.status === 'lobby' ? (
        <div className="dc-pip-status">{t('lb.atTable', {n: V.players.length})}</div>
      ) : (
        <div className="dc-pip-status">{t('dc.connecting')}</div>
      )}

      {mine && !mine.bankrupt && (
        <div className="dc-pip-cash">{fmt(mine.cash)}</div>
      )}
    </div>
  );
}
