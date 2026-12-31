# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

<!--
  Keep an "Unreleased" section at the top and add entries to it as you merge.
  At release time, rename it to the version and date, then start a fresh
  Unreleased block. Sections, in this order, omitting any that are empty:

  ### Added        new capability
  ### Changed      behaviour that differs from the last release
  ### Deprecated   still works, will be removed
  ### Removed      gone as of this release
  ### Fixed        a defect that is no longer present
  ### Security     anything with a security consequence

  Write entries for the person upgrading, not for the person who wrote the
  patch: say what changes for them, and what they have to do about it.
-->

## [Unreleased]

## [1.3.1] - 2026-12-31

1.3.0 was tagged but never reached npm, so this is the first version you can
install with everything listed under 1.3.0.

### Added

- The skill uses a connected remote transcript tool when the local one isn't
  available, such as in Claude chat, and says what must stay on your computer.

### Fixed

- The Claude Code plugin starts again. It pinned 1.3.0, which npm didn't have.

## [1.3.0] - 2026-12-07

Transcribe video and audio files on your computer, save a video and still
frames from it, cut yt-dlp site extractions to one per video, and add cookie
env defaults and `ant update`.

### Added

- **Transcribe video and audio files on your computer**, not only links:
  `ant ~/Downloads/IMG_2509.MOV -o notes.md`. Any file ffmpeg reads works
  (`.mov`, `.mp4`, `.m4a`, `.mp3`, `.wav`...), given as a plain, relative,
  `~/`, quoted or `file://` path. The MCP tools take a file path in `url` and
  `urls` too, and so does a bulk list. A missing file, a folder, an empty file
  or a file with no audio track exits 1 and says which.
- **Save the video itself, and still frames from it**, for studying how a
  video looks: `ant video <url> --frames -d refs` saves `refs/<name>.mp4` and
  a still at each scene change in `refs/<name>-frames/`, with `frames.json`
  naming each frame's time. `--every 5` takes one every 5 seconds instead, and
  `--max-frames` caps the count (default 60). A file on this computer gets
  frames without being copied. In the library: `saveVideo()` and
  `extractFrames()`.
- **For agents: a `save_video` MCP tool** that does the same and returns the
  video's path and every frame with its time. The plugin's skill uses it when
  you ask for a video, or for stills to copy a style or layout.
- **`ant update`** refreshes the cached `yt-dlp` binary to the latest upstream
  release, verified against `SHA2-256SUMS` before replacing the existing copy.
- **Default cookie env vars**: `ANYTRANSCRIPT_COOKIES` (path to a Netscape
  `cookies.txt`) and `ANYTRANSCRIPT_COOKIES_FROM_BROWSER` apply automatically
  when no cookie flag or tool argument is passed.
- **MCP `cookiesFile` argument** on `transcribe`, `transcribe_many`, and
  `save_video` so agents can use a scoped `cookies.txt` instead of a full
  browser profile.

### Changed

- **One site extraction per video instead of up to four.** Metadata from
  `--dump-single-json` is inspected up front and reused via `--load-info-json`:
  platforms with no captions (such as Instagram and TikTok) skip caption
  lookups entirely, and audio/video downloads no longer re-fetch the webpage or
  API — cutting anonymous rate-limit hits and startup time.
- **Bulk runs stop hammering a site-wide login wall.** When a site rejects
  anonymous requests with a login-page rate-limit redirect, remaining queued
  URLs for that site fail fast into `failed.txt` while other sites keep running.
- **Clearer Instagram rate-limit hints and plugin skill guidance**, distinguishing
  anonymous login-redirect rate limits from private videos and YouTube HTTP 429s.
- Runs with a Whisper model already downloaded no longer look up its checksum
  online first.

### Fixed

- A file macOS won't let your terminal read (often in Downloads, Desktop or
  Documents) now stops straight away with `can't read <path>` and where to
  turn access on, instead of an ffmpeg error after the run starts.
- `-o` and `--json` create missing folders. `ant <url> -o notes/talk.md`
  used to transcribe the whole video, then fail with `ENOENT` when `notes/`
  didn't exist.

## [1.2.0] - 2026-11-19

Transcripts arrive as Markdown documents you can open in Claude Code or
Codex, and links are forgiving about quotes.

### Changed

- **The `transcribe` tool now saves a Markdown document by default**, in
  `transcripts/` in your working folder, so you can open it in Claude Code or
  Codex. Pass `save: false` for no file. Both tools also return `link`, a
  Markdown link to each saved file.
- The plugin works in Codex too:
  `codex plugin marketplace add iankiku/anytranscript`, then
  `codex plugin add anytranscript@anytranscript`.
- The CLI names every saved file by its full path: the `-o` and `--json`
  messages, the bulk progress lines, and the file list on stdout.
- The plugin's skill tells agents to save transcripts in your working folder,
  never a temporary one, and to give you the full path.
- The plugin pins the exact package version it runs, as Anthropic's plugin
  directory requires.

### Fixed

- Links are tidied before use: quotes (straight or curly), `url=`, spaces, `<...>`
  and a trailing full stop are dropped, and `youtube.com/...` gets `https://`.
  Anything that still isn't a web link stops with exit code 1 and says why,
  before anything is downloaded. A bad line in a list is listed in
  `failed.txt` and isn't retried.

## [1.1.0] - 2026-11-17

Shorter command, more ways to save a transcript, whole lists of videos at
once, and tools that agents can call directly. Nothing existing breaks.

### Added

- **`ant`**, a short name for the command. `anytranscript` still works.
  Apache Ant also installs an `ant` command; where both exist, the first on
  your `PATH` wins.
- **Save as a file.** `-o notes.md` picks the format from the file name:
  Markdown, CSV, Excel (`.xlsx`), SRT or VTT subtitles, JSON or text. `-f`
  picks it directly. Markdown starts with the title, link and length, then
  timestamped paragraphs that link to that moment on YouTube.
- **Excel and Google Sheets.** `.xlsx` files have a Transcript tab (one row
  per caption, times as numbers) and a Video tab. Text is always stored as
  text, never as a formula.
- **Timestamps.** `-t` prints one `[mm:ss] text` line per caption.
- **Many videos at once.** `ant -i urls.txt -d notes -f md` saves one file per
  video, plus `index.csv` (and `index.xlsx` with `-f xlsx`) and `failed.txt`.
  It runs 3 videos at a time (`-j`), waits between requests to the same site
  (`--delay`), backs off when a site blocks it, retries only temporary
  errors (`--retries`), and stops stuck downloads (`--timeout`). Run the same
  command again to carry on where it stopped; Ctrl-C keeps finished files.
- **For agents: `ant mcp`**, an MCP server in the same package, with two
  tools, `transcribe` and `transcribe_many`. They return the transcript with
  timestamps, the video's details, and the full path of every saved file.
- **For agents: a Claude Code plugin.**
  `claude plugin marketplace add iankiku/anytranscript`, then
  `claude plugin install anytranscript@anytranscript`.
- **For library users:** `formatTranscript()`, `renderTranscript()`,
  `transcribeMany()`, `runTasks()`, `isRetryable()`, `serveMcp()`, and
  `signal` and `timeoutMs` options on `transcribe()`.

### Changed

- Giving more than one URL now transcribes them all. Before, everything
  after the first was ignored.
- `-o <file>` now ends the file with a newline, like stdout already did.
- Local Whisper runs one video at a time per process, since it already uses
  every core. `ANYTRANSCRIPT_WHISPER_JOBS` raises the limit.

### Fixed

- Several runs starting at once on a fresh machine could download yt-dlp or
  a Whisper model into the same half-written file. They now share one
  download.
- Two local Whisper runs started in the same millisecond could read each
  other's output.
- A caption request that timed out turned into a full Whisper run instead of
  stopping.

## [1.0.2] - 2026-10-19

### Fixed

- YouTube videos with only auto-generated captions could fail with `HTTP Error
  429: Too Many Requests` instead of returning a transcript. YouTube stores a
  video's original auto-captions under `<lang>-orig` (for example `en-orig`)
  and reserves `<lang>` for auto-translated tracks, which are heavily
  rate-limited. Caption lookup now tries `<lang>-orig` first and falls back to
  `<lang>`, and if caption download still fails, it falls through to Whisper
  audio transcription instead of crashing the run (unless `--captions-only` is
  set).

### Changed

- Error messages from `yt-dlp` and `ffmpeg` now include plain-English hints on
  how to recover — for example, passing `--cookies-from-browser chrome` or
  `--whisper-only` when rate-limited (HTTP 429), passing browser cookies when a
  video requires sign-in, or installing `ffmpeg` when audio extraction fails.

## [1.0.1] - 2026-09-27

### Fixed

- `dist/cli.js` wasn't marked executable after a plain `tsc` build. It didn't
  surface locally (`npm link` and repeated `npx` runs reuse a cache entry that
  was already executable from an earlier build), but it could break a fresh
  global install or a cold `npx` run on some setups. `npm run build` now
  `chmod +x`'s it as part of the build step.

### Changed

- Broadened discoverability on npm and GitHub: the package description and
  keywords now name the underlying tech people actually search for (Whisper,
  whisper.cpp, yt-dlp, VTT) and the use cases this gets built into (agent
  tooling, RAG, LLM pipelines). Added matching GitHub topics, a repo
  description, and a homepage link. No behavior change.

## [1.0.0] - 2026-09-22

First public release. The tool existed as a private Python script before this;
that history is not covered here.

### Added

- `anytranscript <url>` — transcripts from Instagram, TikTok, YouTube, and
  anything else yt-dlp reaches. Platform captions when they exist, Whisper
  speech-to-text when they don't.
- Collapses the rolling-display duplication in auto-generated captions, which
  otherwise inflates a transcript by roughly 3×.
- Timestamped segments via `--json`, on both the caption and Whisper paths.
- Three Whisper backends behind `--backend`: local whisper.cpp, OpenAI, and
  Groq, with `auto` preferring whatever is available.
- Typed library API — `transcribe()`, plus `vttToText` / `vttToSegments` for
  callers that already have a `.vtt`.
- yt-dlp and Whisper model weights resolve and download on first use, so
  `npm install` stays offline-safe and `npx` works on a cold machine.

### Security

- Downloaded binaries and model weights are verified against upstream SHA-256
  checksums — yt-dlp's published `SHA2-256SUMS`, and Hugging Face's
  `x-linked-etag` — before being moved into the cache or made executable. A
  mismatch discards the download and fails loudly.
- No runtime dependencies, so the package carries no transitive supply-chain
  surface of its own.

[Unreleased]: https://github.com/iankiku/anytranscript/compare/v1.3.1...HEAD
[1.3.1]: https://github.com/iankiku/anytranscript/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/iankiku/anytranscript/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/iankiku/anytranscript/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/iankiku/anytranscript/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/iankiku/anytranscript/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/iankiku/anytranscript/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/iankiku/anytranscript/releases/tag/v1.0.0
