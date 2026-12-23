import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createDiscord, LoginRequiredError } from '../src/discord.js';
import { createStore } from '../src/store.js';

// One fake server plays both Discord and Jellyfin
let server, base, dir, fake;
before(async () => {
  server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const reply = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(status === 204 ? undefined : JSON.stringify(body));
    };
    if (req.url === '/Sessions') {
      return req.headers.authorization === 'MediaBrowser Token="key"' ? reply(200, fake.sessions) : reply(401, {});
    }
    if (req.url === '/oauth2/token') {
      const form = Object.fromEntries(new URLSearchParams(raw));
      fake.tokenCalls.push(form);
      if (fake.revoked) return reply(400, { error: 'invalid_grant' });
      fake.access = `access${fake.tokenCalls.length}`;
      return reply(200, { access_token: fake.access, refresh_token: `refresh${fake.tokenCalls.length}`, expires_in: 604800 });
    }
    if (req.headers.authorization !== `Bearer ${fake.access}`) return reply(401, { message: '401: Unauthorized' });
    if (req.url === '/oauth2/userinfo') return reply(200, { sub: '1', preferred_username: 'tester' });
    const body = JSON.parse(raw);
    if (req.url.endsWith('/delete')) {
      fake.deleted.push(body.token);
      return reply(204);
    }
    if (body.token && body.token !== fake.session) return reply(404, { message: 'Unknown Session' });
    fake.session ??= `session${fake.sent.length}`;
    fake.sent.push(body);
    reply(200, { token: fake.session, activities: body.activities });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(async (t) => {
  fake = { sessions: [], tokenCalls: [], sent: [], deleted: [], access: null, session: null, revoked: false };
  dir = await mkdtemp(join(tmpdir(), 'rpc-test-'));
  const made = dir;
  t.after?.(() => rm(made, { recursive: true, force: true }));
});

const client = () => {
  const store = createStore(dir);
  return { store, discord: createDiscord({ clientId: 'app', clientSecret: '', redirectUri: 'http://localhost/cb', apiUrl: base }, store) };
};
async function login({ discord }) {
  const url = new URL(await discord.startLogin());
  const user = await discord.finishLogin(new URLSearchParams({ code: 'c', state: url.searchParams.get('state') }));
  return { url, user };
}

test('login: PKCE matches, wrong state is refused, token file is private', async () => {
  const c = client();
  await c.discord.startLogin();
  await assert.rejects(c.discord.finishLogin(new URLSearchParams('code=c&state=bad')), /another login attempt/);
  const { url, user } = await login(c);
  assert.equal(user, 'tester');
  const { code_verifier } = fake.tokenCalls[0];
  assert.equal(url.searchParams.get('code_challenge'), createHash('sha256').update(code_verifier).digest('base64url'));
  assert.equal((await stat(join(dir, 'tokens.json'))).mode & 0o777, 0o600);
});

test('a rejected access token is refreshed once and the call repeated', async () => {
  const c = client();
  await login(c);
  fake.access = 'something else';
  await c.discord.setActivity({ name: 'x' });
  assert.equal(fake.tokenCalls[1].refresh_token, 'refresh1');
  assert.equal(fake.sent.length, 1);
});

test('an expiring token is refreshed; a revoked login asks for a new one only once', async () => {
  const c = client();
  await login(c);
  const tokens = await c.store.read('tokens');
  await c.store.write('tokens', { ...tokens, expiresAt: Date.now() + 1000 });
  await c.discord.setActivity({ name: 'x' });
  assert.equal((await c.store.read('tokens')).refreshToken, 'refresh2');
  fake.access = 'revoked';
  fake.revoked = true;
  await assert.rejects(c.discord.setActivity({ name: 'x' }), LoginRequiredError);
  await assert.rejects(c.discord.setActivity({ name: 'x' }), LoginRequiredError);
  assert.equal(fake.tokenCalls.length, 3);
});

test('an expired session is replaced', async () => {
  const c = client();
  await login(c);
  await c.discord.setActivity({ name: 'x' });
  fake.session = 'new';
  await assert.doesNotReject(async () => {
    fake.session = null;
    await c.store.write('session', { token: 'old' });
    await c.discord.setActivity({ name: 'y' });
  });
  assert.equal(fake.sent.at(-1).token, undefined);
});

test('whole service: waits for login, shows the song, clears on stop', async () => {
  fake.sessions = [{
    UserName: 'me', PlayState: { PositionTicks: 0 },
    NowPlayingItem: { Id: 'i', Name: 'Stand By Me', Type: 'Audio', Artists: ['Ben E. King'], RunTimeTicks: 1_792_000_000 },
  }];
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const site = `http://127.0.0.1:${port}`;
  const get = (path) => fetch(site + path, { redirect: 'manual' });
  const child = spawn(process.execPath, ['src/index.js'], {
    env: {
      ...process.env, DISCORD_APPLICATION_ID: 'app', DISCORD_API_URL: base, DATA_DIR: dir, JELLYFIN_URL: base,
      JELLYFIN_API_KEY: 'key', JELLYFIN_USERNAME: 'me', POLL_SECONDS: '0.1', PORT: String(port),
      DISCORD_REDIRECT_URI: `${site}/callback`,
    },
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const until = async (check) => {
    for (let i = 0; i < 150; i++) { if (check()) return; await sleep(100); }
    assert.fail(`timed out; output:\n${output}`);
  };
  try {
    await until(() => output.includes('Discord login needed'));
    assert.match(await (await get('/')).text(), /not connected/);
    assert.equal((await get('/callback?code=c&state=%3Cscript%3E')).status, 400);
    const denied = await (await get('/callback?error=%3Cscript%3E')).text();
    assert.doesNotMatch(denied, /<script>/);
    const authorize = new URL((await get('/login')).headers.get('location'));
    assert.equal(authorize.searchParams.get('redirect_uri'), `${site}/callback`);
    const back = await get(`/callback?code=c&state=${authorize.searchParams.get('state')}`);
    assert.equal(back.headers.get('location'), '/');
    await until(() => fake.sent.length > 0);
    assert.equal(fake.sent[0].activities[0].details, 'Stand By Me');
    await sleep(200);
    assert.match(await (await get('/')).text(), /connected as <b>tester<\/b>[^]*Stand By Me/);
    assert.equal((await get('/healthz')).status, 200);
    assert.equal((await get('/nope')).status, 404);
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    assert.equal((await exited)[0], 0);
    assert.deepEqual(fake.deleted, [fake.session]);
  } finally {
    child.kill('SIGKILL');
  }
});
