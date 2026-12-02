// Discord Activity bootstrap: initializes @discord/embedded-app-sdk lazily (only inside Discord),
// authenticates the player via /api/discord/token, derives a deterministic channel table code from
// discordSdk.instanceId, and tracks Discord's Picture-in-Picture layout mode.
import {app, saveName} from '../app/state';
import {clientIdFromHost, discordRoomCode} from '../online/protocol';
import {refresh} from '../react/store';
import {serverCid, setSessionSecret} from './server';

export {clientIdFromHost, discordRoomCode};

interface DiscordConfig {
  enabled: boolean;
  clientId: string | null;
}

async function fetchDiscordConfig(): Promise<DiscordConfig> {
  try {
    const r = await fetch('/api/discord/config', {cache: 'no-store'});
    if (r.ok) {
      const data = (await r.json()) as {enabled?: boolean; clientId?: string | null};
      return {enabled: !!data.enabled, clientId: data.clientId || null};
    }
  } catch { /* fallback below */ }
  return {enabled: false, clientId: null};
}

export async function initDiscord(): Promise<string | null> {
  app.discord.active = true;
  document.body.classList.add('in-discord');

  const cfg = await fetchDiscordConfig();
  const envClientId = (import.meta.env.VITE_DISCORD_CLIENT_ID as string | undefined)?.trim() || null;
  const clientId = cfg.clientId || envClientId || clientIdFromHost(location.hostname);

  const params = new URLSearchParams(location.search);
  const fallbackInstance = params.get('instance_id') || params.get('channel_id') || 'discord';

  if (!clientId) {
    const code = await discordRoomCode(fallbackInstance);
    app.discord.code = code;
    app.discord.ready = true;
    refresh();
    return code;
  }

  const {DiscordSDK, Common} = await import('@discord/embedded-app-sdk');
  const sdk = new DiscordSDK(clientId);
  await sdk.ready();

  app.discord.channelId = sdk.channelId;
  app.discord.invite = () => { sdk.commands.openInviteDialog().catch(() => {}); };

  // Keep 3D Three.js dice & table smooth inside Discord desktop clients
  sdk.commands.encourageHardwareAcceleration().catch(() => {});

  // React to Discord Picture-in-Picture / Focused layout switches
  sdk.subscribe('ACTIVITY_LAYOUT_MODE_UPDATE', ({layout_mode}) => {
    const pip = layout_mode === Common.LayoutModeTypeObject.PIP;
    app.discord.pip = pip;
    document.body.classList.toggle('discord-pip', pip);
    refresh();
  });

  // Authenticate via Worker OAuth2 exchange when configured on the server
  if (cfg.enabled) {
    try {
      const {code: authCode} = await sdk.commands.authorize({
        client_id: clientId,
        response_type: 'code',
        state: '',
        prompt: 'none',
        scope: ['identify'],
      });
      const tokRes = await fetch('/api/discord/token', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({code: authCode}),
      });
      if (tokRes.ok) {
        const tokData = (await tokRes.json()) as {
          access_token?: string;
          seatSecret?: string | null;
          user?: {id: string; name: string} | null;
        };
        if (tokData.access_token) {
          const auth = await sdk.commands.authenticate({access_token: tokData.access_token});
          const display = (
            tokData.user?.name ||
            auth?.user?.global_name ||
            auth?.user?.username ||
            ''
          ).trim().slice(0, 16);
          if (display) {
            app.discord.name = display;
            saveName(display);
          }
          app.discord.userId = tokData.user?.id || auth?.user?.id || null;
          if (tokData.seatSecret) {
            setSessionSecret(tokData.seatSecret);
            app.myCid = await serverCid();
          }
        }
      }
    } catch {
      // Non-fatal: player still joins the shared channel table with a session secret
    }
  }

  const roomCode = await discordRoomCode(sdk.instanceId || fallbackInstance);
  app.discord.code = roomCode;
  app.discord.ready = true;
  refresh();
  return roomCode;
}
