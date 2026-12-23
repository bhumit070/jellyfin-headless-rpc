# jellyfin-headless-rpc

Shows the music you play on Jellyfin as your Discord status ("Listening to Music"), **without a Discord client running
on the server**. Node.js 24, no dependencies.

It polls Jellyfin's `/Sessions` and sends the current track to Discord's `/users/@me/headless-sessions` with a normal
OAuth login (scopes `openid sdk.social_layer_presence`), never with your account token.

> Discord does not document `headless-sessions`: it can change or stop working at any time.
> The approach was learned from [Neurobox](https://github.com/Sheathed/Neurobox).

## Setup

1. In your [Discord application](https://discord.com/developers/applications) → **OAuth2**: add your
   `https://<this service>/callback` as a redirect and turn on **Public Client** (or set `DISCORD_CLIENT_SECRET`).
2. Copy `.env.example` to `.env` and fill it in.
3. Run `ghcr.io/bhumit070/jellyfin-headless-rpc` with `/data` on a volume that uid 1000 can write (it holds the Discord login).
4. Put the web page (port 8765) behind a reverse proxy **with a login**: it has none of its own.
5. Open the page and click **Connect Discord**.

The login renews itself. If it is ever revoked, the log and the page say so: click the button again.

## Development

`npm test` runs everything against a fake Discord and Jellyfin. Pushing to `master` runs the tests and publishes
`ghcr.io/bhumit070/jellyfin-headless-rpc:latest`.
