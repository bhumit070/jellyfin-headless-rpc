import { buildActivity } from './activity.js';
import { LoginRequiredError } from './discord.js';

const SEEK_TOLERANCE_MS = 4_000;
const LOADING_MS = 60_000;
const LOADING_POSITION_MS = 2_000;
const MIN_WRITE_GAP_MS = 4_000;
const JELLYFIN_GRACE_MS = 30_000;
const LOGIN_CHECK_MS = 5_000;
const MAX_BACKOFF_MS = 5 * 60_000;

// Compares what Jellyfin plays with what Discord shows and sends only the differences.
export function createPresence({ jellyfin, discord, options, log = console, now = Date.now }) {
  let track = null;
  let startedAt = 0;
  let loadingUntil = 0;
  let pausedSince = -Infinity; // null = playing; -Infinity = nothing played yet, so a paused song is not shown
  let shown = null; // activity JSON on Discord; null = nothing
  let cleared = false; // false at start: a crashed run may have left a session behind
  let lastWrite = -Infinity;
  let blockedUntil = 0;
  let failures = 0;
  let jellyfinDownSince = null;
  let lastProblem = '';
  let lastTick = now();

  function problem(message) {
    if (message !== lastProblem) log.error(message);
    lastProblem = message;
  }

  // Some players (Finamp) report a new song as paused at 0:00 and say only up to 40 seconds later that it
  // plays. Such a song counts as playing for a minute, unless it was already playing before.
  function isLoading(next) {
    if (!next.paused || next.positionMs >= LOADING_POSITION_MS) loadingUntil = 0;
    else if (next.id !== track?.id) loadingUntil = now() + LOADING_MS;
    return now() < loadingUntil;
  }

  // Players report their position only every few seconds, so the start time is worked out when the
  // reported position changes, and small differences are ignored.
  function follow(reported) {
    const next = { ...reported, paused: reported.paused && !isLoading(reported) };
    const candidate = now() - next.positionMs;
    const continues = track && next.id === track.id && !next.paused && !track.paused;
    if (!continues) startedAt = candidate;
    else if (next.positionMs !== track.positionMs && Math.abs(candidate - startedAt) > SEEK_TOLERANCE_MS) {
      startedAt = candidate;
    }
    track = next;
    // Not restarted by another paused song: idle players can take turns
    pausedSince = next.paused ? (pausedSince ?? now()) : null;
  }

  function stopFollowing() {
    track = null;
    pausedSince = -Infinity;
  }

  // Players left open keep reporting a paused song for hours
  const isIdle = () => pausedSince !== null && now() - pausedSince >= options.pausedMs;

  async function readJellyfin() {
    try {
      const next = await jellyfin.currentTrack();
      if (jellyfinDownSince !== null) log.info('Jellyfin is reachable again');
      jellyfinDownSince = null;
      if (next) follow(next);
      else stopFollowing();
    } catch (error) {
      if (jellyfinDownSince === null) log.error(`Can't read Jellyfin: ${error.message}`);
      jellyfinDownSince ??= now();
      if (now() - jellyfinDownSince > JELLYFIN_GRACE_MS) stopFollowing();
    }
  }

  async function writeDiscord() {
    const time = now();
    if (time < blockedUntil || time - lastWrite < MIN_WRITE_GAP_MS) return;
    const activity = track && !isIdle() && buildActivity(track, startedAt, options);
    const wanted = activity ? JSON.stringify(activity) : null;
    if (!wanted && cleared) return;
    if (wanted && wanted === shown && time - lastWrite < options.keepAliveMs) return;

    try {
      if (activity) {
        cleared = false;
        await discord.setActivity(activity);
        if (wanted !== shown) log.info(`Showing: ${activity.details} | ${activity.state ?? ''}`);
      } else {
        await discord.clearActivity();
        cleared = true;
        if (shown) log.info('Status cleared');
      }
      shown = wanted;
      lastWrite = now();
      failures = 0;
      lastProblem = '';
    } catch (error) {
      if (error instanceof LoginRequiredError) {
        problem(`${error.message}: open the web page and connect Discord`);
        blockedUntil = now() + LOGIN_CHECK_MS;
        return;
      }
      failures += 1;
      blockedUntil = now() + (error.retryAfterMs ?? Math.min(5_000 * 2 ** (failures - 1), MAX_BACKOFF_MS));
      problem(`Can't update Discord: ${error.message}`);
    }
  }

  return {
    async tick() {
      await readJellyfin();
      await writeDiscord();
      lastTick = now();
    },
    status() {
      const activity = shown && JSON.parse(shown);
      const showing = activity && [activity.details, activity.state].filter(Boolean).join(' · ');
      return { showing, problem: lastProblem, lastTick };
    },
    async stop() {
      if (!cleared) await discord.clearActivity();
    },
  };
}
