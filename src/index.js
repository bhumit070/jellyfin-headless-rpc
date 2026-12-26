import { setTimeout as sleep } from 'node:timers/promises';
import { loadConfig } from './config.js';
import { createDiscord } from './discord.js';
import { createJellyfin } from './jellyfin.js';
import { createPresence } from './presence.js';
import { createStore } from './store.js';
import { createWeb } from './web.js';

const config = loadConfig();
const discord = createDiscord(config.discord, createStore(config.dataDir));
const presence = createPresence({
  jellyfin: createJellyfin(config.jellyfin),
  discord,
  options: {
    clientId: config.discord.clientId,
    activityName: config.activityName,
    publicUrl: config.publicUrl,
    keepAliveMs: config.keepAliveMs,
    pausedMs: config.pausedMs,
  },
});

const web = createWeb({ discord, presence }).listen(config.port);

const stopping = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => stopping.abort());

console.info(`Watching the music of ${config.jellyfin.username} on ${config.jellyfin.url}`);
while (!stopping.signal.aborted) {
  await presence.tick();
  await sleep(config.pollMs, undefined, { signal: stopping.signal }).catch(() => {});
}
web.close();
web.closeAllConnections();
await presence.stop().catch((error) => console.error(`Can't clear the status: ${error.message}`));
console.info('Stopped');
