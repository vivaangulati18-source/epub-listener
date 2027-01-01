# EPUB Listener

A personal web app that turns EPUB books into audiobooks on an iPhone. The speech is made on
the phone itself: no account, no API key, no server, and books never leave the device.

Books, voices, listening and storage all work without a connection once the voice has been downloaded.

## Set up on a Chromebook

1. Turn on Linux: **Settings → About ChromeOS → Developers → Linux development environment → Set up**.
2. Open the **Terminal** app, choose **penguin**, and install Node.js 22 and Git:

   ```bash
   sudo apt update && sudo apt install -y git curl
   ```

   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
   ```

3. Download the project. Replace `YOUR-NAME` and `YOUR-REPO`:

   ```bash
   git clone https://github.com/YOUR-NAME/YOUR-REPO.git epub-listener && cd epub-listener && npm ci
   ```

4. Start it, then open the address it prints in Chrome:

   ```bash
   npm run dev
   ```

Run the automated tests:

```bash
npm test
```

## Publish it

Every push to the `main` branch is tested and published by `.github/workflows/deploy.yml`.

1. On GitHub, open the repository's **Settings → Pages**, and set **Source** to **GitHub Actions**.
   You only do this once.
2. Push a change, or open **Actions → Test and publish → Run workflow**.
3. After a minute or two the app is at `https://YOUR-NAME.github.io/YOUR-REPO/`.

On GitHub's free plan, Pages needs a **public** repository. The code is then visible to anyone, but
your books, ratings and recordings are not: they are only ever stored on your phone.

## Put it on the iPhone's Home Screen

1. Open the address in **Safari**.
2. Tap **Share**, then **Add to Home Screen**, then **Add**.

Safari and the Home Screen app keep **separate storage**. Books, audio and voices in one do not appear
in the other, so pick one and stay with it.

## How it works

| Part | Where |
| --- | --- |
| The voice models, with exact versions and sizes | `src/engine/models.ts` |
| `TTSEngine`, the interface every model sits behind | `src/engine/types.ts` |
| Phonon, through its makers' library | `src/engine/phonon.ts` |
| Kitten, Kokoro and Supertonic, through ONNX Runtime | `src/engine/onnx.ts`, `onnx.worker.ts` |
| The library (the main page) | `src/library.ts`, `src/books/shelf.ts` |
| Opening EPUBs: zip, chapters, clean text | `src/epub/` |
| Preparing text: numbers, names, dialogue, pauses | `src/speech/speakable.ts`, `dialogue.ts`, `plan.ts` |
| Making audio: queue, voice, joins, resuming | `src/speech/preparer.ts`, `voicebox.ts`, `narrate.ts`, `finish.ts` |
| Storage: limits, clean-up, settings | `src/storage-ui.ts`, `src/books/room.ts`, `src/settings.ts` |
| Turning pages, and scrolling | `src/ui/pager.ts`, `src/ui/reading-view.ts` |
| How chapters and the player open and close | `src/ui/motion.ts` |
| Reading and listening settings, auto-scroll | `src/preferences.ts`, `src/preferences-ui.ts`, `src/ui/auto-scroll.ts` |
| Playing: places, chapters, sleep timer, lock screen | `src/player/` |
| Compressing and saving audio | `src/audio/`, `src/books/tracks.ts` |
| The Voices screen and its window | `src/studio.ts` |
| Voice settings and presets, saved voices | `src/voice/settings.ts`, `library.ts` |
| Pauses and tone, applied while audio is made | `src/voice/pauses.ts`, `tone.ts` |
| The voice test from phase 1 (`test.html`) | `src/test-page.ts`, `src/bench/` |
| Offline use, and multi-core processing on GitHub Pages | `public/sw.js` |

Each model is loaded by itself in a worker, which is closed before the next one starts. Where WebGPU
and WebAssembly can both run, both are timed on the same text and the faster one is used. If
that one stops producing speech, the app says so and uses the other. Downloads carry on after a dropped
connection. All
recordings are brought to the same loudness, since louder voices otherwise seem better.

## Books

- EPUB 2 and 3. Files are read piece by piece, one page at a time, so large books do not fill the memory.
- Pages are treated as untrusted. Only plain text is taken from them, their scripts never run, and the
  library page has a security policy that stops it contacting any other site.
- Left out of the text: page and line numbers, footnote markers and footnotes, and Project Gutenberg's license.
- Unticked at first, but available: cover, title, copyright, contents, notes and index pages.
- DRM-protected books are recognised and refused. The app does not remove DRM.
- The tests build their own small EPUBs. No books are kept in this repository.

## Audio

- Chapters are spoken sentence by sentence and saved in pieces of up to about 40 seconds. If the app is closed,
  it carries on from the last saved piece. A finished chapter becomes a single .m4a file.
- Sound is mono AAC at about 48 kbps, roughly 22 MB an hour, made by the encoder built into iOS. The first piece is
  played back silently and compared with the original. If AAC fails that check, Opus is tried; if both fail,
  the app says so.
- Text in quotation marks is read by the dialogue voice, except short quoted phrases and titles. Choose
  "Same as the narrator" on a book's page for one voice.
- Voices are matched in volume, and the silence between pieces is set by the app, not left to the voice model.
- **The app must stay open with the screen on while it prepares chapters.** iOS pauses web apps in the background.
- Names the voice gets wrong can be respelled under Pronunciations.

## Screens

- Four tabs: Home (the current book and the ones waiting), Library, Voices and Settings (Reading, Listening, Pronunciations and Storage).
- A chapter is shown as pages to turn, by a swipe or a tap at either side, or as one long page: Settings, Reading, Reading view.
  A tap in the middle hides the buttons. The page after the last one has the chapter's audio.
- The pencil on a book's page changes its title and cover. The originals stay in the file, and can be brought back.
- Tapping a voice, a ready-made mix or a saved voice always opens a window over Voices, with its sample, its controls and saving.
- The look is always dark: flat neutral greys, one soft blue, serif headings, and a glass bar of tabs. The colours are at the top of `src/style.css`.
- Reading settings (text size, font, spacing, margins, indent, page shade, text colour and brightness, auto-scroll) apply to
  chapters only. The “Aa” button in a chapter opens them too.
  The bar is hidden in the player and while reading.
- A chapter and the player grow out of what was tapped, and shrink back into it. With Reduce Motion on, or before iOS 18, they simply appear.
- A book keeps playing on every screen. Playing a sample under Voices pauses it. Samples and chapters share one
  copy of the voice and take turns, so chapters are still being made meanwhile.

## Playing

- Everything goes through one ordinary `<audio>` element. A finished chapter is a single file, so it keeps
  playing with the screen locked without any help from the app.
- A chapter that is not ready yet starts playing from its first sentences, and changes to the finished file during a pause.
- The next chapter starts by itself. iOS may refuse this while the phone is locked; the place is kept, and Play carries on.
- With the phone locked, a chapter that is still being made may stop where the voice had got to.

## Reading

- A chapter's text can be read as well as heard. There is one place for both: Play starts
  from the paragraph last read, and the text opens at the paragraph last heard.
- While a chapter plays, its text follows the voice and brightens the paragraph being spoken. Scrolling by hand stops that.
- Without audio for that paragraph, audio is made from there on. The part before it is made only when asked for.
- Audio made before this was added has no paragraph times, so in those chapters the place is estimated.

## Storage

- Everything is kept in IndexedDB, which can save a chapter's piece and its record in one step, so a crash never leaves half
  of one. The voice is in the browser's cache; places and settings are in localStorage, which saves at once.
- Reading ahead never makes audio count as heard.
- A chapter's audio is deleted when it has been heard to the end. This can be turned off under Storage.
- Audio is limited to 300 MB unless changed. At the limit, chapters behind the listener make room. Those still
  ahead are never deleted without asking; the app stops preparing extra chapters and says so. Play still works.
- If the phone is full, the app clears what has been heard and tries again. If that is not enough, it says so.
- If iOS clears audio, it is made again from the same place. If it clears a book, add the same file again.
- Changing voices affects chapters prepared from then on. The book's page offers to make the others again.

## The chosen voice

Phase 1 was a blind test of ten voices on an iPhone 16 Plus with iOS 26. Kitten TTS 2 Nano's Vincent won:
5 of 5 for naturalness, about 6 times faster than real time, and 10% slower after 15 minutes of work.

The model has ten English voices. Each is a table of numbers, so two can be blended by averaging their
tables. Pace is set in the model. Pauses are lengthened or shortened only where the voice is already
quiet, so words are never cut.

## Models considered and left out

Checked in December 2026.

| Model | Why not |
| --- | --- |
| Pocket TTS | Phonon builds on it, is about half the size, and streams the same way. |
| Phonon 40M | Its license is non-commercial, and its download needs a login, which a web page cannot do. |
| Kitten TTS 0.8 Nano and Mini | Replaced by Kitten TTS 2, which is tested here. |
| NeuTTS Mini 1 | Small enough (about 80 MB), but its download needs a login and it has its own license. No web version was found. |
| ZONOS3-Mini, Kitten TTS 2 (1.7B) and larger models | Too large for a web page on a phone (about 490 MB and up). |

## Known limits

- Speech is only made while the app is open with the screen on. iOS pauses web pages in the background.
- AirPods: taking one out pauses the book and putting it back asks the app to play. iOS puts a silent web app to sleep within seconds,
  and it then misses that (WebKit bug 243258), so `src/player/standby.ts` plays silence for up to 10 minutes after a pause that did not
  come from the app's own button. It can be turned off in Settings → Listening.
- Battery: the voice runs on two threads, because each extra one costs more power than the time it saves (processor time per second of
  speech, measured on a desktop: 0.36 s with one, 0.43 s with two, 0.52 s with three). Nothing is drawn while the phone is locked, and
  `src/ui/rest.ts` turns the page black while chapters are made and nobody is touching the phone.
- ONNX Runtime reserves 4 GB of shared memory, which iPhones may refuse (“RangeError: Out of memory”), above all after a reload or a
  second start. The voice needs under 200 MB, so `scripts/copy-runtime.mjs` makes the limit adjustable, and `src/speech/voicebox.ts` asks
  for 512 MB, then less.
- iOS can close a page that uses too much memory, without an error. The app notices on the next launch.
- Before iOS 27, only Phonon can try WebGPU; Supertonic needs a feature that iOS 27 added. Kokoro and Kitten
  always use WebAssembly: Kokoro's WebGPU version is 325 MB and is reported to crash iPhone Safari, and
  Kitten's file has a step that WebGPU cannot do.
- iOS may delete a website's saved data when space is short.
- English only.

## Licenses

| Component | License |
| --- | --- |
| Phonon 31M model and voices, `phonon-tts` | Apache 2.0; the library is MIT or Apache 2.0 |
| Kitten TTS 2 Mini and Nano | Apache 2.0 |
| Kokoro 82M | Apache 2.0 |
| Supertonic 3 (community-compressed) | OpenRAIL-M: free to use, with a list of banned harmful uses |
| `uccharan` phonemizer, including misaki and CMU dictionary data | Apache 2.0, BSD-2-Clause |
| ONNX Runtime Web | MIT |

No GPL phonemizer (espeak-ng) is used. Models are downloaded from Hugging Face to the phone; they are
not part of this repository. `public/lockscreen-test.m4a` is synthetic speech, made with Kitten TTS 2
Nano from the original story in `src/passages.ts`.
