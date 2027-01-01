# Yokome

> [!WARNING]
> This is a vibe-coded project for my needs only. 

Second-screen Japanese sentence mining for [Jellyfin](https://jellyfin.org). Watch on the TV, follow the Japanese subtitles on your phone or computer, tap a word to look it up, and turn it into an Anki card.

![Yokome on a computer: the current line and the transcript on the left, the definition of the tapped word on the right](docs/desktop.webp)

<p>
  <img src="docs/phone.webp" width="32%" alt="On a phone: the current line, the transcript below it, and buttons to go back, replay, pause and go on">
  <img src="docs/phone-word.webp" width="32%" alt="A tapped word underlined in the line, with its definition and an Add to Anki button">
  <img src="docs/phone-fonts.webp" width="32%" alt="The list of five Japanese fonts to choose from">
</p>

- **In sync.** The transcript follows the player, and you can pause, replay a line or jump to another one from it.
- **Your dictionaries.** Yokome reads the same dictionary files as [Yomitan](https://github.com/yomidevs/yomitan), and finds the dictionary form of conjugated words.
- **Save now, look up later.** Put a line aside without pausing, and go through them after the episode.
- **Cards in one tap.** A card gets the word, its meaning, the line, the sound of that line and a picture.
- **Self-hosted.** Your phone only talks to Yokome, which keeps the Jellyfin and Anki keys to itself.

**Status:** all of the above works. No new features are being added for now.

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
| `ANKI_URL` | Address of [AnkiConnect](https://ankiweb.net/shared/info/2055492159), such as `http://anki:8765`. Without it, there are no card buttons. |
| `ANKI_API_KEY` | The `apiKey` in AnkiConnect's settings, if you set one. |
| `ANKI_DECK` | Where new cards go. Default `Japanese::Mining`. It is made if it doesn't exist. |
| `ANKI_NOTE_TYPE` | The note type for new cards. Default `Yokome`. |
| `ANKI_COPY_FROM` | The note type to copy if that one doesn't exist yet. Default `Kaishi 1.5k`. |
| `BAZARR_URL`, `BAZARR_API_KEY` | Where Bazarr is, to find missing subtitles. Off unless both are set. |
| `WORD_AUDIO` | `true` to add a recording of the word to each card, from JapanesePod101. The word and its reading are sent there. Off by default. |
| `ANKI_FIELDS` | Other field names, as JSON such as `{"word":"Expression","audio":"SentenceAudio"}`. The names on the left are `word`, `reading`, `meaning`, `wordFurigana`, `sentence`, `sentenceFurigana`, `audio`, `wordAudio`, `picture`, `source`, `pitch` and `frequency`. |
| `ANKI_SYNC` | `true` syncs Anki with AnkiWeb one minute after the last new card. |
| `PREPARE_LIBRARY` | Hours such as `1-7` in which to prepare the subtitles of the whole library. Off by default. See [Subtitles](#subtitles). |
| `TZ` | Time zone for those hours, such as `Europe/Berlin`. Default UTC. |
| `LOG_REPORTS` | `true` logs each position report from the TV, to see how a TV app behaves. |

There is no login, and anyone who can open Yokome can control playback, change its dictionaries and add Anki cards. Keep Yokome on your home network or behind something that authenticates. Serve it over HTTPS, because Safari only keeps the screen awake on a secure page. If you use a reverse proxy, turn off response buffering for `/api/events`.

These set how the page starts out. What somebody then picks in a browser is remembered there and wins over them.

| Setting | What it does |
| --- | --- |
| `DEFAULT_THEME` | `blackboard` (the default), `latte`, `frappe`, `macchiato` or `mocha`. |
| `DEFAULT_FONT` | `blackboard` (the default), `textbook`, `novel`, `clear` or `round`. |
| `AUTO_FOLLOW` | `false` to ask which video to show instead of showing the only one. Default `true`. |
| `KEYBOARD_SHORTCUTS` | `false` to turn the keys off. Default `true`. This one can't be changed in the browser. |
| `SIDE_PANEL` | `false` to start with the panel beside the script closed. Default `true`. |
| `LISTENING_MODE` | `true` to start with the lines hidden until tapped. Default `false`. |
| `SCENE_FRAME` | `true` to show the moment of the current line in place of the episode picture. Default `false`. |
| `MARK_WORDS` | `true` to underline words you have not studied in Anki. Default `false`. |

## Subtitles

Text tracks work, embedded or as separate files. Image tracks such as PGS do not. The first time an embedded track is opened, Jellyfin has to read the whole video file to extract it, which can take a minute or two. It keeps the result.

To shorten that wait, Yokome asks for the Japanese track as soon as a video starts, even when nobody has Yokome open, and for the next episode two minutes later. With `PREPARE_LIBRARY`, it also goes through the library at night, one file at a time with a rest after each, and only while nothing is playing. That reads every file with an embedded Japanese track once, so expect a lot of traffic between Jellyfin and your storage.

If lines appear early or late, use − and + to shift them. The phone remembers the setting for each TV.

## Controls

When only one video is playing, Yokome shows it by itself. Tap "Stop" to leave it, for example when somebody else is watching; nothing is shown again until you pick it from the list. Untick "Auto-follow" to always be asked first. The browser remembers that choice. Stop and Auto-follow never pause or change what is playing.

The line being said stays large at the top, with the transcript below it. On a computer or a sideways phone they sit side by side. The buttons go to the previous line, replay the current line, pause or play, and go to the next line. Tap a line in the transcript, or its time, to play from there. Scrolling by hand stops the transcript from following; tap "Back to current line" to resume.

Drag the short bar under the current line to make its area taller or smaller. On a wide screen, the bar in the middle changes the width of the two halves. A double click on a bar puts it back. The browser remembers both.

The buttons only appear when the TV app accepts remote control from Jellyfin.

On a computer, the keyboard works too:

| Key | Does |
| --- | --- |
| `j` or `l` | Next line |
| `k` or `h` | Previous line |
| `r` | Replay line |
| Space | Pause or play |
| `f` | Back to current line |
| `s` | Hide or show the side panel |
| `b` | Listening mode |
| `m` | Save line for later |
| `[` `]` | Show lines earlier or later |
| Esc | Close a definition |
| ⌘ ? on a Mac, Ctrl ? elsewhere | Show this list |

The "?" at the bottom right of the window opens the same list.

Tick "Listening" to practise by ear: the lines are blurred until you tap one, and a second tap looks a word up.

To keep watching without stopping for every word, tap the bookmark to save the current line. Nothing pauses, and a second tap takes it out again. "Saved lines" at the top lists them by video. Tap one to go back and play it while that video is on, then look up its words as usual. In listening mode the list is blurred too. The browser keeps the last 500.

The words you look up are listed beside the script on a computer or tablet, and the browser keeps the last 200. Tap one to see it again, or ▶ to play its line while that video is on. "Add to Anki" is only offered for words looked up since the page was opened.

On a computer or tablet, "Hide panel" gives the script the whole width. Definitions then open over it.

"Style" has the fonts and the themes: the green blackboard, or one of the four [Catppuccin](https://catppuccin.com) flavours.

## Dictionaries

Yokome comes without dictionaries. Tap Dictionaries at the top and add the same `.zip` files that Yomitan uses. [Jitendex](https://jitendex.org) is a good free one to start with. It takes about 15 seconds to import and 600 MB of disk space. Definitions, pitch accents and frequencies work. Kanji dictionaries and images do not.

Tap a word in the current line or the transcript to look it up. This pauses the TV, and closing the definition resumes it. If the word is in another line of the transcript, the TV moves to that line. Conjugated forms find the dictionary form, and a tap in the middle of a word finds the whole word. If it picked too much, tap the character you want inside the underlined word.

Adding a newer release of a dictionary replaces the old one when only the date in the title differs.

## Anki cards

Tap "Add to Anki" in a definition. The card gets the word, its reading and meaning, the line with the word marked, the Japanese sound of that line, and a picture from the middle of it. The button says "In Anki" once Yokome has made a card for the word, and mentions it if the note type it copied already has one.

The first card makes the deck and the note type. The note type is a copy, so changing how it looks doesn't affect the one it came from. [Kaishi 1.5k](https://github.com/donkuri/Kaishi) works without more settings. For another one, set `ANKI_COPY_FROM` and `ANKI_FIELDS`.

Clips are cut from the original file through Jellyfin with ffmpeg. A 4K file can need several hundred MB of memory for a moment.

The picture in the side panel can follow the current line: tick it under "Style". Each new line has ffmpeg read the video over the network, one picture at a time, so it is off unless you want it.

On a computer or tablet, "Today's cards" in the side panel lists what Yokome added since Anki's day began. "Undo" deletes that card, along with any reviews of it.

## Words you haven't studied

With "Underline words you haven't studied in Anki" ticked under "Style", words get a dotted underline unless their card, in the Yokome or Kaishi note type, has been studied at least once. It needs Anki and a dictionary. Particles and other very short kana are left alone, and since Japanese has no spaces, some words will be split wrongly. The list of studied words is read every five minutes at most.

## Missing subtitles

Set `BAZARR_URL` and `BAZARR_API_KEY`, and a video without Japanese subtitles gets a "Find Japanese subtitles" button. [Bazarr](https://www.bazarr.media) searches, and Yokome asks Jellyfin to rescan until the track turns up. Bazarr must manage the video through Sonarr or Radarr, and have a provider with Japanese subtitles set up.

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

The show in the screenshots is made up. The definitions in them come from [Jitendex](https://jitendex.org) (CC BY-SA 4.0).

GPL-3.0-only. See [LICENSE](LICENSE).
