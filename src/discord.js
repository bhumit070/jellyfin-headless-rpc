import { createHash, randomBytes } from 'node:crypto';

const SCOPES = 'openid sdk.social_layer_presence';
const LOGIN_TTL_MS = 10 * 60_000;
const REFRESH_EARLY_MS = 60 * 60_000;

export class LoginRequiredError extends Error {}

export class DiscordError extends Error {
  constructor(message, { status, code, retryAfterMs }) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

async function send(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(10_000) });
  const text = await response.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    // e.g. an HTML error page from a proxy: the status is what matters
  }
  if (response.ok) return body;
  const reason = body.error_description || body.message || body.error || 'no details';
  const retryAfter = Number(body.retry_after ?? response.headers.get('retry-after'));
  throw new DiscordError(`Discord answered ${response.status}: ${reason}`, {
    status: response.status,
    code: body.error ?? body.code,
    retryAfterMs: retryAfter > 0 ? retryAfter * 1000 : undefined,
  });
}

export function createDiscord(config, store) {
  async function requestTokens(params, user) {
    const form = new URLSearchParams({ client_id: config.clientId, ...params });
    if (config.clientSecret) form.set('client_secret', config.clientSecret);
    const data = await send(`${config.apiUrl}/oauth2/token`, { method: 'POST', body: form });
    const tokens = {
      user,
      accessToken: data.access_token,
      refreshToken: data.refresh_token || params.refresh_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      lifetimeMs: (data.expires_in ?? 3600) * 1000,
    };
    await store.write('tokens', tokens);
    return tokens;
  }

  // The file is read every time, so a login done while the service runs is picked up without a restart.
  async function accessToken({ rejected } = {}) {
    const tokens = await store.read('tokens');
    if (!tokens || tokens.invalid) throw new LoginRequiredError('Discord login needed');
    const early = Math.min(REFRESH_EARLY_MS, tokens.lifetimeMs / 10);
    const fresh = Date.now() < tokens.expiresAt - early;
    if (fresh && tokens.accessToken !== rejected) return tokens.accessToken;
    try {
      const renewed = await requestTokens({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }, tokens.user);
      return renewed.accessToken;
    } catch (error) {
      if (error.code !== 'invalid_grant') throw error;
      await store.write('tokens', { ...tokens, invalid: true });
      throw new LoginRequiredError('Discord login expired or was revoked');
    }
  }

  async function api(path, body) {
    const call = (token) =>
      send(`${config.apiUrl}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
    const token = await accessToken();
    try {
      return await call(token);
    } catch (error) {
      if (error.status !== 401) throw error;
      return call(await accessToken({ rejected: token }));
    }
  }

  return {
    async startLogin() {
      const verifier = randomBytes(48).toString('base64url');
      const state = randomBytes(18).toString('base64url');
      await store.write('login', { verifier, state, createdAt: Date.now() });
      const url = new URL('https://discord.com/oauth2/authorize');
      url.search = new URLSearchParams({
        client_id: config.clientId,
        response_type: 'code',
        redirect_uri: config.redirectUri,
        scope: SCOPES,
        state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      });
      return url.toString();
    },

    async currentUser() {
      const tokens = await store.read('tokens');
      return tokens && !tokens.invalid ? tokens.user || 'unknown' : null;
    },

    // params: the query Discord added to the redirect
    async finishLogin(params) {
      const pending = await store.read('login');
      if (!pending || Date.now() - pending.createdAt > LOGIN_TTL_MS) {
        throw new Error('This login is too old: start again');
      }
      if (params.get('state') !== pending.state) throw new Error('This belongs to another login attempt: start again');
      const code = params.get('code');
      if (!code) throw new Error(params.get('error_description') || params.get('error') || 'Discord sent no code');
      await requestTokens({
        grant_type: 'authorization_code',
        code,
        redirect_uri: config.redirectUri,
        code_verifier: pending.verifier,
      });
      await store.remove('login');
      const info = await api('/oauth2/userinfo');
      const user = info.preferred_username || info.nickname || info.sub;
      await store.write('tokens', { ...(await store.read('tokens')), user });
      return user;
    },

    async setActivity(activity) {
      const token = (await store.read('session'))?.token;
      let result;
      try {
        result = await api('/users/@me/headless-sessions', { activities: [activity], ...(token && { token }) });
      } catch (error) {
        // The old session may have expired on Discord's side: retry as a new one
        if (!token || ![400, 404].includes(error.status)) throw error;
        await store.remove('session');
        result = await api('/users/@me/headless-sessions', { activities: [activity] });
      }
      if (result.token && result.token !== token) await store.write('session', { token: result.token });
    },

    async clearActivity() {
      const token = (await store.read('session'))?.token;
      if (!token) return;
      try {
        await api('/users/@me/headless-sessions/delete', { token });
      } catch (error) {
        if (![400, 404].includes(error.status)) throw error; // already gone
      }
      await store.remove('session');
    },
  };
}
