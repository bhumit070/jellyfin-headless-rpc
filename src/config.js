const trimSlash = (url) => url.replace(/\/+$/, '');

function required(env, name) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function seconds(env, name, fallback) {
  const raw = env[name]?.trim();
  if (!raw) return fallback * 1000;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value * 1000;
}

export function loadConfig(env = process.env) {
  return {
    discord: {
      clientId: required(env, 'DISCORD_APPLICATION_ID'),
      clientSecret: env.DISCORD_CLIENT_SECRET?.trim() || '',
      redirectUri: required(env, 'DISCORD_REDIRECT_URI'),
      apiUrl: trimSlash(env.DISCORD_API_URL?.trim() || 'https://discord.com/api/v10'),
    },
    dataDir: env.DATA_DIR?.trim() || './data',
    port: Number(env.PORT?.trim() || 8765),
    jellyfin: {
      url: trimSlash(required(env, 'JELLYFIN_URL')),
      apiKey: required(env, 'JELLYFIN_API_KEY'),
      username: required(env, 'JELLYFIN_USERNAME'),
    },
    // Discord downloads the cover art itself, so this one must be reachable from the internet
    publicUrl: trimSlash(env.JELLYFIN_PUBLIC_URL?.trim() || ''),
    activityName: env.ACTIVITY_NAME?.trim() || 'Music',
    pollMs: seconds(env, 'POLL_SECONDS', 2),
    keepAliveMs: seconds(env, 'KEEPALIVE_SECONDS', 60),
    pausedMs: seconds(env, 'PAUSED_SECONDS', 30),
  };
}
