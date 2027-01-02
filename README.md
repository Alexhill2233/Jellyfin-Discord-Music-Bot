# Jellybot

Repository: https://github.com/Alexhill2233/Jellyfin-Discord-Music-Bot

A Discord music bot that plays music from your own [Jellyfin](https://jellyfin.org) server, with a full web control panel. Built with discord.js, sharded, and packaged for Docker and Portainer.

## Features

**Web panel**
- Sidebar layout with Servers, Player, Stats and Help pages; the panel remembers your server and page when you refresh
- Server page: servers the bot is in, plus servers you manage where it can be invited (one-click invite)
- Player: now playing with album art, seekable progress, previous, skip, rewind/forward 10s, pause, stop, volume (0 to 150%), shuffle, repeat (off, song, queue), clear queue
- Audio effects you can toggle live: bass boost, treble, nightcore, vaporwave, 8D, karaoke, normalise
- Search Jellyfin and add songs to the queue or play them next; browse and play playlists; save the queue as a playlist
- Stats: songs played, requests, hours listened, 14-day chart, top songs, top artists and most active requesters per server
- Help page with how it works, every command and every effect
- Profile picture menu with your own theme choice (Aurora, Midnight, Sunset, Forest, Rose), bot settings and log out
- Log in with Discord; you only see servers you share with the bot

**Bot settings (bot owner only)**
- Look: bot name, default theme, custom panel colour, embed colour, logo and favicon
- Audio: Opus bitrate (64 to 384 kbps), default volume, idle time before leaving voice
- Discord status: rotate song and text, song only or text only, activity type, presence (online, idle, do not disturb), custom text with `{panel}` and `{servers}`
- Message titles: rename Now playing, Added to queue, Skipped, Paused and more

**Music requests (optional, Lidarr)**
- Request albums from the Request tab or with `/request` (suggestions appear as you type); Lidarr downloads them for Jellyfin
- The bot owner chooses whether only they or everyone can request. Works alongside Allseerr, because both talk to the same Lidarr

**Discord**
- Rich embeds for every command, with album art, progress bar, volume, loop mode and queue size
- Autocomplete: type `/play` and pick from matching Jellyfin songs as you type; `/playlist` suggests playlists too
- Commands: `/play`, `/playlist`, `/skip`, `/previous`, `/rewind`, `/pause`, `/volume`, `/loop`, `/effect`, `/request`, `/queue`, `/clear`, `/nowplaying`, `/stop`, `/panel`
- Leaves the voice channel after it has been idle for a while

**Audio quality**
- One ffmpeg pass to 48 kHz stereo, then Opus at your chosen bitrate (default 128 kbps) tuned for music with maximum encoder complexity
- Discord limits the real quality to the voice channel's bitrate, so raise it in the channel settings for the best sound

**Under the hood**
- Sharding via `ShardingManager`, so one deployment serves many servers
- Separate queue, volume, loop mode, effects and voice connection per server
- Streams straight from Jellyfin through ffmpeg, with auto-reconnect
- Supports Discord's current voice encryption (DAVE)
- Multi-arch Docker image (amd64 and arm64)

**Not included yet:** autoplay, lyrics, requests through Allseerr's own approval flow. Queues and web logins are kept in memory and reset when the container restarts. Settings and stats are stored in the `jellybot-data` volume.

## Setup

### 1. Create the Discord application
1. Go to the [Discord Developer Portal](https://discord.com/developers/applications) and create an application.
2. **Bot** tab: reset and copy the **token**.
3. **OAuth2** tab: copy the **Client ID** and **Client Secret**.
4. **OAuth2 > Redirects**: add `PUBLIC_URL/callback` (for example `http://192.168.1.50:3000/callback`). It must match your `PUBLIC_URL` exactly.
5. Invite the bot, replacing `CLIENT_ID`:
   `https://discord.com/oauth2/authorize?client_id=CLIENT_ID&scope=bot+applications.commands&permissions=3146752`

### 2. Prepare Jellyfin
Dashboard > API Keys > create a key. Note the username of the Jellyfin user whose library and playlists the bot should use (a dedicated music user is a good idea).

### 3. Get the image
The included GitHub Action builds and publishes `ghcr.io/alexhill2233/jellyfin-discord-music-bot:latest` on every push to `main`. After the first run, open the package on GitHub (Packages > jellyfin-discord-music-bot > Package settings) and set it to **Public**, so Portainer can pull it without logging in.

### 4. Deploy in Portainer
Stacks > Add stack > Web editor, paste this, then fill in the **Environment variables** section below the editor:

```yaml
services:
  jellybot:
    image: ghcr.io/alexhill2233/jellyfin-discord-music-bot:latest
    container_name: jellybot
    restart: unless-stopped
    ports:
      - "3000:3000"
    volumes:
      - jellybot-data:/data
    environment:
      DISCORD_TOKEN: ${DISCORD_TOKEN}
      DISCORD_CLIENT_ID: ${DISCORD_CLIENT_ID}
      DISCORD_CLIENT_SECRET: ${DISCORD_CLIENT_SECRET}
      JELLYFIN_URL: ${JELLYFIN_URL}
      JELLYFIN_API_KEY: ${JELLYFIN_API_KEY}
      JELLYFIN_USERNAME: ${JELLYFIN_USERNAME}
      PUBLIC_URL: ${PUBLIC_URL}
      SHARDS: ${SHARDS:-auto}
      LIDARR_URL: ${LIDARR_URL:-}
      LIDARR_API_KEY: ${LIDARR_API_KEY:-}
      LIDARR_ROOT_FOLDER: ${LIDARR_ROOT_FOLDER:-}
      LIDARR_QUALITY_PROFILE_ID: ${LIDARR_QUALITY_PROFILE_ID:-}
      LIDARR_METADATA_PROFILE_ID: ${LIDARR_METADATA_PROFILE_ID:-}

volumes:
  jellybot-data:
```

The `jellybot-data` volume stores your bot settings and stats, so keep it. To use a different host port, change only the left number in `ports`, for example `"3005:3000"`.

| Variable | Value |
|---|---|
| `DISCORD_TOKEN` | Bot token |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | From the OAuth2 tab |
| `JELLYFIN_URL` | Your Jellyfin address, for example `https://jellyfin.example.com` |
| `JELLYFIN_API_KEY` | Jellyfin API key |
| `JELLYFIN_USERNAME` | Jellyfin user to use |
| `PUBLIC_URL` | Address you open the panel at, for example `https://music.example.com` |
| `SHARDS` | `auto` (default) or a number |
| `LIDARR_URL` | Optional. Address the bot can reach Lidarr at, for example `http://192.168.1.50:8686` |
| `LIDARR_API_KEY` | Optional. Lidarr > Settings > General > API Key |
| `LIDARR_ROOT_FOLDER` | Optional. Defaults to Lidarr's first root folder |
| `LIDARR_QUALITY_PROFILE_ID` / `LIDARR_METADATA_PROFILE_ID` | Optional. Defaults to the first profile of each |

Because the secrets live in Portainer's environment variables, none of them are stored in the compose file or the repo.

**No GitHub image?** Use "Repository" instead of "Web editor" in Portainer, point it at this repo and keep `docker-compose.yml`, which builds the image on the host.

### 5. Use it
Open `PUBLIC_URL`, log in with Discord, pick a server, join a voice channel in Discord (or choose one in the panel), search for a song and press Add. Slash commands work in any server the bot is in.

For HTTPS, put the panel behind a reverse proxy and set `PUBLIC_URL` to the https address. Update the Discord redirect to match.

### Bot settings
The Discord account that owns the bot application (or a member of its team) sees **Bot settings** in the avatar menu. Changes apply straight away to the panel and the Discord status, and within a few seconds to embeds. The new bitrate and effects apply the next time a song starts. Logo and favicon are links to images (https). Other users do not see the settings option and the server refuses their changes.

### Music requests with Lidarr (optional)
Set `LIDARR_URL` and `LIDARR_API_KEY` in Portainer's environment variables, then update the stack. Leave them empty and the Request tab and `/request` stay hidden. The keys are only ever read from the environment, never stored in the repo, the settings file or sent to the browser.

By default only the bot owner can request; change **Who can request albums** in Bot settings to allow everyone in a shared server. If you run Allseerr, its music requests go through the same Lidarr, so both work side by side. New albums appear in Jellyfin after Lidarr downloads them and Jellyfin scans its library.

## Run locally

```bash
cp .env.example .env   # fill it in
docker compose up -d --build
docker compose logs -f
```

## Troubleshooting
- **Login says redirect mismatch:** the Discord redirect and `PUBLIC_URL` must match exactly.
- **Bot joins but is silent:** check the logs for ffmpeg errors, and that the container can reach `JELLYFIN_URL`.
- **"JELLYFIN_USERNAME does not match a user":** check the spelling against the Jellyfin user list.
- **Slash commands missing:** they register at startup and can take a few minutes to appear. Re-invite the bot with the link above if needed.

## Security notes
Anyone who shares a server with the bot can use the panel, browse the chosen Jellyfin user's music and save playlists. Only invite it to servers you trust. Never commit a `.env` file; it is already in `.gitignore`.
