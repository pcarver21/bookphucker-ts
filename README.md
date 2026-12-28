# bookphucker-ts

Download books you own from **bookwalker.jp** as page images.

It logs in to your BookWalker account in a real Chrome window, opens the book in BookWalker's
web reader, steps through every page, and saves each one as a PNG. Ready for use with OCR
tooling such as [Mokuro](https://github.com/kha-white/mokuro).

**Japan store only**: the Taiwan store is not supported.

> **Based on [fuckBookWalker](https://github.com/VermiIIi0n/fuckBookWalker) by
> [VermiIIi0n](https://github.com/VermiIIi0n).** This is a TypeScript port of its JP module. All
> credit for working out how to drive BookWalker's reader goes to the original project. See
> [Credits](#credits).

## Quick start

1. Install [Google Chrome](https://www.google.com/chrome/) if you don't have it.
2. Download the binary for your system from the
   [latest release](https://github.com/pcarver21/bookphucker-ts/releases/latest):

   | System                | File                                                |
   | --------------------- | --------------------------------------------------- |
   | macOS (Apple Silicon) | `bookphucker-darwin-arm64`                          |
   | macOS (Intel)         | `bookphucker-darwin-x64`                            |
   | Windows               | `bookphucker-windows-x64.exe`                       |
   | Linux                 | `bookphucker-linux-x64` / `bookphucker-linux-arm64` |

3. Start the web UI from a terminal, in the folder you downloaded the file to. It's a command-line
   program, so double-clicking it won't open the web UI. Use the name of the file you downloaded:

   **macOS**

   ```bash
   xattr -d com.apple.quarantine bookphucker-darwin-arm64   # first time only
   chmod +x bookphucker-darwin-arm64                        # first time only
   ./bookphucker-darwin-arm64 web
   ```

   The binaries aren't signed, so without the `xattr` line macOS says Apple could not verify the file.

   **Linux**

   ```bash
   chmod +x bookphucker-linux-x64                           # first time only
   ./bookphucker-linux-x64 web
   ```

   **Windows**

   ```bash
   .\bookphucker-windows-x64.exe web
   ```

4. A Chrome window opens. Log in to bookwalker.jp there, then paste a book URL into the web UI.

Prefer running from source? See below.

## Requirements (running from source)

- **Node.js 20 or newer** (developed on 22)
- **Google Chrome** installed. The tool drives your installed Chrome; it does not download a
  browser.
- A bookwalker.jp account that owns the book.

## Install from source

```bash
git clone https://github.com/pcarver21/bookphucker-ts.git
cd bookphucker-ts
npm install
```

## Usage

```bash
npm start -- <book> [<book> ...] [--overwrite]
```

(`npx tsx src/index.ts <book> ...` does the same thing.)

`<book>` is either a book UUID or a bookwalker.jp URL containing one:

```bash
npm start -- f8113053-542a-4dab-a9a0-8244ce8c1132
npm start -- https://bookwalker.jp/de<uuid>/
npm start -- <uuid-1> <uuid-2>          # several books in one run, one login
```

Where to find the UUID: it's the 36-character id in the book's URL on bookwalker.jp
(`xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`). Only the last 36 characters of what you pass are used.

| Option        | Effect                                                                                                                                                |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--overwrite` | Re-download pages that already exist. Without it, existing pages are skipped, so an interrupted run can be resumed by running the same command again. |

### Interfaces

```bash
npm start                  # interactive terminal menu (download, settings, open web UI)
npm start -- <book> ...    # direct download, as above
npm run web                # local web UI (binds to 127.0.0.1 only)
```

### Building the executable

Needs [Bun](https://bun.sh) for the build step only.

```bash
npm run build:bin          # builds the web UI, embeds it, writes dist/bookphucker
./dist/bookphucker web
```

The binary still needs Google Chrome installed on the machine. Config and the
browser profile live in `~/.config/bookphucker/` (override with `BOOKPHUCKER_HOME`); pages are
saved to `~/bookphucker/` unless you change the output folder in Settings.

### First run

1. If there is no config file yet, the CLI asks whether to create one and for
   your username and password. Pressing Enter at both leaves them empty (manual login).
2. A Chrome window opens. If credentials are empty, **log in by hand in that window**. You have
   3 minutes. Solve any CAPTCHA there too.
3. Once logged in, the tool opens the book, switches to the reader tab, and starts saving pages.
   Progress prints as `Downloading n/total`.

You're logged in again for each batch of books. Several logins within a short period often produce a
CAPTCHA, so download books together in one batch where you can.

## Output

```
~/bookphucker/
  <title>/
    meta.json        {"uuid": "...", "title": "...", "authors": ["..."]}
    001.png
    002.png
    ...
    307.png
```

- Pages download into a folder named after the book title (`/` and `\` replaced with `_`). A
  different book with the same title gets `<title> (2)`.
- You can rename the folder to something like `doraemon_v01`. In the web UI, click a book's name at
  any time; if it's still downloading, the new name is applied when it finishes, and the queue never
  waits for you. In the terminal you're asked after each book (Enter keeps the title). If the name is
  taken you're asked before anything is replaced; in the web UI, a name used by another book in the
  list is refused. Characters unsafe in file names become `_`.
- In the web UI, if one book in a batch fails, the rest still download. In the terminal the run stops.
- Pages are matched by the title folder, so downloading a renamed book again starts from scratch.
- One file per **spread** as the reader counts them, which is one page for most manga.
- File names are zero-padded to the width of the total, so a 307-page book is `001.png`…`307.png`
  and a 95-page book is `01.png`…`95.png`. They sort correctly in any file manager or image
  viewer.
- Images are PNG, sized by `viewerSize` (default 920×1440), including any white margin the
  reader draws around the page.

The output folder is configurable (`outputDir`, or Settings in either UI).

## Configuration

`~/.config/bookphucker/config.json`. It's created when you save Settings, or when you agree to it on
your first `npm start -- <book>`. Anything missing from it uses the default. For example:

```json
{
  "headless": false,
  "username": null,
  "password": null,
  "viewerSize": [920, 1440],
  "userAgent": null,
  "outputDir": "/Users/you/manga"
}
```

| Key                     | Default         | Meaning                                                                                                                                                                            |
| ----------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `headless`              | `false`         | Run Chrome without a visible window. Keep `false` if you may need to log in or solve a CAPTCHA. If `true` and a CAPTCHA shows up, you're asked whether to reopen a visible window. |
| `username` / `password` | `null`          | BookWalker login. **Stored in plain text.** Leave `null` to log in by hand for each batch.                                                                         |
| `viewerSize`            | `[920, 1440]`   | Browser viewport in pixels. Controls the size of the saved page images. The default is a portrait shape, like a single page.                                                       |
| `userAgent`             | `null`          | Override Chrome's user agent. Normally leave unset.                                                                                                                                |
| `outputDir`             | `~/bookphucker` | Where book folders are saved. Use an absolute path; `~` is not expanded.                                                                                                           |

### Logging in and CAPTCHAs

If `username` and `password` are set (in `config.json`, or Settings in either UI), they are typed
into the login form for you. Leave them empty to log in by hand in the Chrome window.

If BookWalker shows a reCAPTCHA, the tool stops and asks you to solve it yourself in a visible
browser window (in headless mode it asks whether to reopen one). CAPTCHA solving is deliberately
not automated: it would mean a paid third-party solver and would likely violate BookWalker's terms.

Chrome closes after each batch and BookWalker's login doesn't carry over, so **you're logged in again
for each batch**. Logging in several times within a short period often produces a CAPTCHA. To avoid
that, add all your books at once instead of in separate batches: a batch needs only one login.

### Where browser data lives

The browser keeps its own profile (cookies and so on) in `~/.config/bookphucker/profile`. You can
delete that folder to clear it while the app isn't running.

## How it works

1. **Login** (`src/login.ts`): loads the profile page; if you're not logged in, goes through the
   member login form (types credentials, or waits for you) until the `bwmember` cookie appears.
2. **Book page** (`src/download.ts`): opens the book's page, reads title and authors, accepts the
   GDPR banner if shown, and clicks **Read**, which opens the reader in a new tab.
3. **Reader control:** BookWalker's reader exposes a JavaScript object (`NFBR`). The tool uses it
   to read the total number of spreads and to jump to each one.
4. **Capture:** for each spread it waits for the reader's loading overlays to clear, copies the
   reader's `<canvas>` to a PNG, and retries (up to 30 times, 0.3 s apart) if the image is blank or
   identical to one of the last two captures, which means the canvas hasn't redrawn yet.
5. **Errors:** on a failure it writes `error.html` and `error.png` (see
   [Troubleshooting](#troubleshooting)). If BookWalker reports `ERROR998` (account open in a reader
   elsewhere), it logs out, logs in again, and retries once.

Source layout:

| File              | Role                                                        |
| ----------------- | ----------------------------------------------------------- |
| `src/index.ts`    | Command line, argument parsing, browser launch, retry logic |
| `src/config.ts`   | config loading, data/output paths                           |
| `src/login.ts`    | Login, session check, logout                                |
| `src/download.ts` | Book page, reader control, page capture                     |

## Troubleshooting

**A CAPTCHA appears / login times out.** Keep `headless` at `false`, log in in the window, and
finish within 3 minutes. Several logins within a short period often cause this, and each batch logs in
once, so put your books in one batch.

**`ReferenceError: NFBR is not defined`.** Either the reader hasn't finished loading, or
BookWalker changed the reader. The reader's internals are minified names (`NFBR.a6G`, `a2u.r8q`,
`viewera6e`, `a6l`) that change when BookWalker rebuilds the reader. They're all in
`src/download.ts`; update them there. Note that page-side code must run in the page's _main_
JavaScript world, which is not the default. `inReader()` in `download.ts` handles
that — use it for anything that touches `NFBR`.

**Stuck waiting for the loading overlay.** The idle overlays (`.loading`) are `display: block`
but `visibility: hidden` and 0×0; the check in `waitForLoading` relies on that. If BookWalker
changes how they're hidden, update the check.

**`Potentially repeated page N` warning.** The canvas looked identical to a recent page after 30
retries. Check that page; re-run with `--overwrite` to redo everything, or delete just that file
and run again to redo only it.

**Error 998.** Close the book in any other browser or device. The tool retries once on its own.

**`error.html` / `error.png`.** Written to the current folder when a run fails. Both capture the
_book page_ tab, not the reader tab, so they won't show what the reader was doing.

## Development

```bash
npm run build      # type-check only (tsc --noEmit)
npm start -- <uuid>
```

There are no automated tests; verify changes by downloading a book and checking the pages.

To work on the web UI without Chrome, a login or real downloads, use fake mode:

```bash
npm run web:fake   # simulated downloads, on port 3000
npm run dev:web    # optional, in a second terminal: hot reload
```

It prints a list of special UUIDs that trigger specific cases (failure, CAPTCHA prompt, long title,
slow download and so on). Settings and fake books go to a temp folder, not your real ones.

### Releasing

Bump `version` in `package.json`, then push a matching tag:

```bash
git tag v0.2.0
git push origin v0.2.0
```

The [Release workflow](.github/workflows/release.yml) builds binaries for macOS, Linux and Windows
and attaches them to a GitHub Release.

## Credits

This project wouldn't exist without
**[fuckBookWalker](https://github.com/VermiIIi0n/fuckBookWalker)** by
**[VermiIIi0n](https://github.com/VermiIIi0n)**. The login flow, the approach of driving
BookWalker's reader through its `NFBR` object, and the canvas-capture-with-retry logic are all
ported from its `jp.py`. If this tool is useful to you, please go star the original.

What this port adds: a TypeScript/Node codebase, an interactive terminal menu, a local web UI,
standalone binaries, and folder renaming after each book.

Browser automation uses [patchright](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright).

## License

[MIT](LICENSE). The original fuckBookWalker is also MIT licensed, and its copyright notice is kept
in the LICENSE file as that license requires.

## Legal

For personal use with books you've purchased. Respect BookWalker's terms of service and your local
copyright law. Don't redistribute downloaded pages.

This project is not affiliated with, endorsed by, or connected to BookWalker or KADOKAWA.
