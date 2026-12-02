// Discord Activity backend endpoints:
//   GET  /api/discord/config  returns the public Discord Client ID (if configured)
//   POST /api/discord/token   exchanges an Embedded App OAuth2 code for an access_token
//                             and derives a stable, unforgeable seatSecret via HMAC-SHA256.

export interface DiscordEnv {
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
}

const MAX_BODY = 1024;
const enc = new TextEncoder();

function toBase64Url(buf: ArrayBuffer): string {
  let s = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Derives a deterministic, unforgeable Moropoly seat secret for a verified Discord user ID. */
export async function deriveDiscordSeatSecret(clientSecret: string, userId: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(clientSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode('moropoly-discord-seat:' + userId));
  return 'dc_' + toBase64Url(sig);
}

export function handleDiscordConfig(env: DiscordEnv): Response {
  const clientId = (env.DISCORD_CLIENT_ID || '').trim() || null;
  const enabled = Boolean(clientId && (env.DISCORD_CLIENT_SECRET || '').trim());
  return Response.json(
    { enabled, clientId },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function handleDiscordToken(
  req: Request,
  env: DiscordEnv,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const clientId = (env.DISCORD_CLIENT_ID || '').trim();
  const clientSecret = (env.DISCORD_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    return Response.json({ error: 'discord_not_configured' }, { status: 503 });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY) return new Response('Payload too large', { status: 413 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return Response.json({ error: 'bad_json' }, { status: 400 }); }
  const code = body && typeof body === 'object' ? (body as Record<string, unknown>).code : null;
  if (typeof code !== 'string' || code.length < 4 || code.length > 256) {
    return Response.json({ error: 'bad_code' }, { status: 400 });
  }

  const tokenRes = await fetcher('https://discord.com/api/v10/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
    }),
  });
  if (!tokenRes.ok) {
    return Response.json({ error: 'token_exchange_failed', status: tokenRes.status }, { status: 502 });
  }
  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    return Response.json({ error: 'missing_access_token' }, { status: 502 });
  }

  let seatSecret: string | null = null;
  let user: { id: string; name: string } | null = null;
  try {
    const meRes = await fetcher('https://discord.com/api/v10/users/@me', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (meRes.ok) {
      const me = (await meRes.json()) as { id?: string; global_name?: string | null; username?: string };
      if (me.id) {
        const display = (me.global_name || me.username || 'Player').trim().slice(0, 16) || 'Player';
        seatSecret = await deriveDiscordSeatSecret(clientSecret, me.id);
        user = { id: me.id, name: display };
      }
    }
  } catch {
    // Non-fatal: client still has access_token for discordSdk.commands.authenticate()
  }

  return Response.json(
    { access_token: tokenData.access_token, seatSecret, user },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
