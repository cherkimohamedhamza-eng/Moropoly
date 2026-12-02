// The Moropoly game server, as a Cloudflare Worker.
//   GET  /api/games/<code>/ws   a player's WebSocket to that table (see src/online/protocol.ts)
//   GET  /api/games/<code>      a short summary of the table, for the home page's "resume" list
//   POST /api/ev                anonymous client gameplay beacon (visits, local games)
//   GET  /api/stats             anonymous aggregate gameplay stats (totals + last 30 days)
//   GET  /api/discord/config    public Discord Activity client ID (when configured)
//   POST /api/discord/token     Discord Activity OAuth2 code exchange + seat secret derivation
// Every table lives in its own Durable Object, named after its code. Anything else is the website itself,
// served from dist/ when the site and the server are deployed together.
import { isCode } from '../src/online/protocol';
import { handleDiscordConfig, handleDiscordToken, type DiscordEnv } from './discord';
import { GameRoom, STATS_ID } from './game-room';

export { GameRoom };

export interface Env extends DiscordEnv {
  ROOMS: DurableObjectNamespace<GameRoom>;
  ASSETS?: Fetcher;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/api/discord/config') {
      if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });
      return handleDiscordConfig(env);
    }
    if (url.pathname === '/api/discord/token') {
      return handleDiscordToken(req, env);
    }
    if (url.pathname === '/api/ev' || url.pathname === '/api/stats') {
      return env.ROOMS.get(env.ROOMS.idFromName(STATS_ID)).fetch(req);
    }
    const m = url.pathname.match(/^\/api\/games\/([^/]+)(\/ws)?$/);
    if (m) {
      if (!isCode(m[1])) return new Response('Not found', { status: 404 });
      return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
    }
    if (url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
