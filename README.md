# Yokome

Second-screen Japanese sentence mining for Jellyfin. Watch on the TV and read along on your phone.

**Status:** phase 3, a dictionary. The phone shows a transcript that scrolls in time with the TV, can pause, replay a line and seek, and looks up a word when you tap it. Anki cards come later.

## Run it

Yokome needs a Jellyfin server and an API key for it (Dashboard → API Keys).

```sh
docker build -t yokome .
docker run -p 8080:8080 -v yokome:/data -e JELLYFIN_URL=http://jellyfin:8096 -e JELLYFIN_API_KEY=... yokome
```

Open it on your phone, then play something on the TV.

| Setting | Meaning |
| --- | --- |
| `JELLYFIN_URL` | Address of Jellyfin, as seen from the Yokome server. Required. |
| `JELLYFIN_API_KEY` | Jellyfin API key. It has full admin rights and never leaves the server. Required. |
| `PORT` | Port to listen on. Default `8080`. |
| `DATA_DIR` | Where imported dictionaries are kept. Default `/data` in the container and `./data` elsewhere. User 1000 needs write access, or whichever user you run it as. |
| `LOG_REPORTS` | `true` logs each position report from the TV, to see how a TV app behaves. |

There is no login, and anyone who can open Yokome can control playback and change its dictionaries. Keep Yokome on your home network or behind something that authenticates. Serve it over HTTPS, because Safari only keeps the screen awake on a secure page. If you use a reverse proxy, turn off response buffering for `/api/events`.

## Subtitles

Text tracks work, embedded or as separate files. Image tracks such as PGS do not. The first time an embedded track is opened, Jellyfin has to extract it, which can take a minute or two.

If lines appear early or late, use − and + to shift them. The phone remembers the setting for each TV.

## Controls

The line being said stays large at the top, with the transcript below it. On a computer or a sideways phone they sit side by side. The buttons go to the previous line, replay the current line, pause or play, and go to the next line. Tap a time in the transcript to jump there. Scrolling by hand stops the transcript from following; tap "Back to current line" to resume.

The buttons only appear when the TV app accepts remote control from Jellyfin.

## Dictionaries

Yokome comes without dictionaries. Tap Dictionaries at the top and add the same `.zip` files that Yomitan uses. [Jitendex](https://jitendex.org) is a good free one to start with. It takes about 15 seconds to import and 600 MB of disk space. Definitions, pitch accents and frequencies work. Kanji dictionaries and images do not.

Tap a word in the current line or the transcript to look it up. This pauses the TV, and closing the definition resumes it. Conjugated forms find the dictionary form, and a tap in the middle of a word finds the whole word. If it picked too much, tap the character you want inside the underlined word.

Adding a newer release of a dictionary replaces the old one when only the date in the title differs.

## How sync works

Jellyfin only learns the real position every few seconds, when the TV app reports it. In between, it guesses by adding one second per second. Yokome polls Jellyfin about twice a second while a phone is connected, uses only the positions that come straight from the TV, and runs its own clock in between. A seek or pause made with the TV remote therefore shows up on the phone at the TV's next report: within about 3 seconds for the official Android TV app and 5 for Moonfin. One made from the phone shows up right away, and the TV's next report confirms or corrects it.

## Develop

```sh
npm ci
JELLYFIN_URL=... JELLYFIN_API_KEY=... npm run dev
npm run check && npm test
```

## License

The conjugation rules in [src/server/yomitan](src/server/yomitan) come from [Yomitan](https://github.com/yomidevs/yomitan). The fonts, [Zen Old Mincho](https://github.com/googlefonts/zen-oldmincho), [BIZ UDPGothic](https://github.com/googlefonts/morisawa-biz-ud-gothic), [Klee One](https://github.com/fontworks-fonts/Klee), [Shippori Mincho](https://github.com/fontdasu/ShipporiMincho) and [Zen Maru Gothic](https://github.com/googlefonts/zen-marugothic), use the SIL Open Font License.

GPL-3.0-only. See [LICENSE](LICENSE).
