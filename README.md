# Yokome

Second-screen Japanese sentence mining for Jellyfin. Watch on the TV and read along on your phone.

**Status:** phase 2, a player companion. The phone shows a transcript that scrolls in time with the TV, and can pause, replay a line and seek. Dictionary lookups and Anki cards come later.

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

There is no login, and anyone who can open Yokome can control playback. Keep Yokome on your home network or behind something that authenticates. Serve it over HTTPS, because Safari only keeps the screen awake on a secure page. If you use a reverse proxy, turn off response buffering for `/api/events`.

## Subtitles

Text tracks work, embedded or as separate files. Image tracks such as PGS do not. The first time an embedded track is opened, Jellyfin has to extract it, which can take a minute or two.

If lines appear early or late, use − and + to shift them. The phone remembers the setting for each TV.

## Controls

The buttons go to the previous line, replay the current line, pause or play, and go to the next line. Tap a time in the transcript to jump there. Scrolling by hand stops the transcript from following; tap "Back to current line" to resume.

The buttons only appear when the TV app accepts remote control from Jellyfin.

## How sync works

Jellyfin only learns the real position every few seconds, when the TV app reports it. In between, it guesses by adding one second per second. Yokome polls Jellyfin about twice a second while a phone is connected, uses only the positions that come straight from the TV, and runs its own clock in between. A seek or pause made with the TV remote therefore shows up on the phone at the TV's next report: within about 3 seconds for the official Android TV app and 5 for Moonfin. One made from the phone shows up right away, and the TV's next report confirms or corrects it.

## Develop

```sh
npm ci
JELLYFIN_URL=... JELLYFIN_API_KEY=... npm run dev
npm run check && npm test
```

## License

GPL-3.0-only. See [LICENSE](LICENSE).
