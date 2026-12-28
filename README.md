# Yokome

Second-screen Japanese sentence mining for Jellyfin. Watch on the TV and read along on your phone.

**Status:** phase 1, a sync proof. The phone shows the current subtitle line in time with the TV. Dictionary lookups, playback control and Anki cards come later.

## Run it

Yokome needs a Jellyfin server and an API key for it (Dashboard → API Keys).

```sh
docker build -t yokome .
docker run -p 8080:8080 -e JELLYFIN_URL=http://jellyfin:8096 -e JELLYFIN_API_KEY=... yokome
```

Open it on your phone, then play something on the TV.

| Setting | Meaning |
| --- | --- |
| `JELLYFIN_URL` | Address of Jellyfin, as seen from the Yokome server. Required. |
| `JELLYFIN_API_KEY` | Jellyfin API key. It has full admin rights and never leaves the server. Required. |
| `PORT` | Port to listen on. Default `8080`. |
| `LOG_REPORTS` | `true` logs each position report from the TV, to see how a TV app behaves. |

There is no login. Keep Yokome on your home network or behind something that authenticates. Serve it over HTTPS, because Safari only keeps the screen awake on a secure page. If you use a reverse proxy, turn off response buffering for `/api/events`.

## Subtitles

Text tracks work, embedded or as separate files. Image tracks such as PGS do not. The first time an embedded track is opened, Jellyfin has to extract it, which can take a minute or two.

If lines appear early or late, use − and + to shift them. The phone remembers the setting for each TV.

## How sync works

Jellyfin only learns the real position every few seconds, when the TV app reports it. In between, it guesses by adding one second per second. Yokome polls Jellyfin about twice a second while a phone is connected, uses only the positions that come straight from the TV, and runs its own clock in between. A seek or pause therefore shows up on the phone at the TV's next report: within about 3 seconds for the official Android TV app and 5 for Moonfin.

## Develop

```sh
npm ci
JELLYFIN_URL=... JELLYFIN_API_KEY=... npm run dev
npm run check && npm test
```

## License

GPL-3.0-only. See [LICENSE](LICENSE).
