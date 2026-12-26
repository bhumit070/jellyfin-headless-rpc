# jellyfin-headless-rpc

Shows the music you play on [Jellyfin](https://jellyfin.org) as your Discord status, **without a Discord client running
on the server**.

- "Listening to Music" with song, artist, album, year, cover art and a moving progress bar
- Follows song changes, seeking and pausing, whichever device you play on
- Logs in with Discord's normal OAuth, never with your account token (no self-bot)
- One small container: Node.js 24, no dependencies

Only music is shown, not movies or TV.

> [!WARNING]
> It uses Discord's `/users/@me/headless-sessions` API, which Discord does not document. It can change or stop working
> at any time.

## Setup

### 1. Discord application

In the [Discord Developer Portal](https://discord.com/developers/applications):

1. Create an application, for example named `Music`. Copy its **Application ID**.
2. **OAuth2**: add the redirect `https://<your address>/callback` and turn on **Public Client**
   (or keep it off and set `DISCORD_CLIENT_SECRET`).
3. Enable the Social SDK: open <https://discord.com/developers/applications/select/social-sdk/getting-started>, pick the
   application and submit the form. Without this, connecting fails with
   `The requested scope is invalid, unknown, or malformed`.

### 2. Run it

Copy [`.env.example`](.env.example) to `.env` and fill it in, then:

```yaml
services:
  jellyfin-headless-rpc:
    build: https://github.com/bhumit070/jellyfin-headless-rpc.git
    container_name: jellyfin-headless-rpc
    env_file: .env
    restart: unless-stopped
    init: true
    volumes:
      - ./data:/data # the Discord login; must be writable by uid 1000
    ports:
      - "127.0.0.1:8765:8765"
```

> [!IMPORTANT]
> The web page has no login of its own. Put it behind a reverse proxy that asks for one, and don't expose it directly:
> anyone who can open it can connect their own Discord account instead of yours.

### 3. Connect Discord

Open the page and click **Connect Discord**. The login renews itself. If it is ever revoked, the page and the log say so:
click the button again.

## Settings

| Variable | Default | |
|---|---|---|
| `JELLYFIN_URL` | required | Jellyfin as the container reaches it |
| `JELLYFIN_API_KEY` | required | Jellyfin Dashboard → API Keys |
| `JELLYFIN_USERNAME` | required | Only this user's music is shown |
| `JELLYFIN_PUBLIC_URL` | empty | Public Jellyfin URL for cover art, which Discord loads over the internet. Empty = no cover art |
| `DISCORD_APPLICATION_ID` | required | Your Discord application |
| `DISCORD_REDIRECT_URI` | required | `https://<your address>/callback`, exactly as in the application |
| `DISCORD_CLIENT_SECRET` | empty | Only when **Public Client** is off |
| `ACTIVITY_NAME` | `Music` | "Listening to ..." |
| `POLL_SECONDS` | `2` | Seconds between checks of what is playing |
| `KEEPALIVE_SECONDS` | `60` | An unchanged status is sent again after this time |
| `PAUSED_SECONDS` | `30` | A paused song is shown as paused for this long, then the status is cleared until music plays again |
| `PORT` | `8765` | Port of the web page (the image's health check expects 8765) |
| `DATA_DIR` | `/data` in the image | Where the Discord login is stored |

## Troubleshooting

- **`The requested scope is invalid`**: enable the Social SDK (step 1.3).
- **The page shows the song, Discord doesn't**: turn on activity sharing in Discord's settings (Activity Privacy).
- **No cover art**: `JELLYFIN_PUBLIC_URL` must open from the internet, without a VPN or login page in front.
- **A song you only loaded shows as playing**: some players (Finamp) report a new song as paused at 0:00 while it already
  plays, so such a song counts as playing for up to a minute.

## Development

`npm test` runs everything against a fake Discord and Jellyfin; there is nothing to install. Pushing to `master` runs the
tests and publishes the image to `ghcr.io/bhumit070/jellyfin-headless-rpc`.

## Credits

[Neurobox](https://github.com/Sheathed/Neurobox), a browser extension, showed that this API works with a normal OAuth login.

## License

[MIT](LICENSE)
