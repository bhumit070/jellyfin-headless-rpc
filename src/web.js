import { createServer } from 'node:http';

const HEALTHY_MS = 90_000;
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page({ user, showing, problem, error }) {
  const lines = [
    error && `<p class="bad">${escapeHtml(error)}</p>`,
    `<p>Discord: ${user ? `connected as <b>${escapeHtml(user)}</b>` : '<b>not connected</b>'}</p>`,
    user && `<p>Status: ${showing ? `<b>${escapeHtml(showing)}</b>` : 'nothing playing'}</p>`,
    problem && user && `<p class="bad">${escapeHtml(problem)}</p>`,
    `<a href="/login">${user ? 'Connect again' : 'Connect Discord'}</a>`,
  ];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Jellyfin → Discord</title>
<meta name="viewport" content="width=device-width"><style>
:root{color-scheme:light dark}body{font:16px/1.5 system-ui;max-width:32rem;margin:15vh auto;padding:0 1rem}
a{display:inline-block;padding:.5rem 1rem;border-radius:.4rem;background:#5865f2;color:#fff;text-decoration:none}
.bad{color:#d33}</style></head><body><h1>Jellyfin → Discord</h1>${lines.filter(Boolean).join('\n')}</body></html>`;
}

export function createWeb({ discord, presence, log = console, now = Date.now }) {
  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const html = (status, extra) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
      res.end(page(extra));
    };
    const redirect = (location) => {
      res.writeHead(302, { location, 'cache-control': 'no-store' });
      res.end();
    };
    const status = async () => ({ ...presence.status(), user: await discord.currentUser() });

    if (req.method !== 'GET') {
      res.writeHead(405).end();
    } else if (url.pathname === '/healthz') {
      const alive = now() - presence.status().lastTick < HEALTHY_MS;
      res.writeHead(alive ? 200 : 503).end(alive ? 'ok' : 'stalled');
    } else if (url.pathname === '/') {
      html(200, await status());
    } else if (url.pathname === '/login') {
      redirect(await discord.startLogin());
    } else if (url.pathname === '/callback') {
      try {
        const user = await discord.finishLogin(url.searchParams);
        log.info(`Logged in to Discord as ${user}`);
        redirect('/');
      } catch (error) {
        log.error(`Discord login failed: ${error.message}`);
        html(400, { ...(await status()), error: `Login failed: ${error.message}` });
      }
    } else {
      res.writeHead(404).end('Not found');
    }
  }

  return createServer((req, res) => {
    handle(req, res).catch((error) => {
      log.error(`Web page error: ${error.message}`);
      if (!res.headersSent) res.writeHead(500);
      res.end('Internal error');
    });
  });
}
