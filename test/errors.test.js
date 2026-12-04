import assert from "node:assert/strict";
import { test } from "node:test";
import { CommandError } from "../dist/proc.js";
import { candidateSubLangs, resolveAuth, selectCaptionLangs } from "../dist/ytdlp.js";
import { NoCaptionsError } from "../dist/transcribe.js";

test("candidateSubLangs tries <lang>-orig before <lang> for plain language codes", () => {
  assert.deepEqual(candidateSubLangs("en"), ["en-orig", "en"]);
  assert.deepEqual(candidateSubLangs("es"), ["es-orig", "es"]);
  assert.deepEqual(candidateSubLangs("en-orig"), ["en-orig"]);
  assert.deepEqual(candidateSubLangs("en,de"), ["en,de"]);
});

test("CommandError includes HTTP 429 rate-limit hint", () => {
  const err = new CommandError(
    "yt-dlp",
    1,
    "ERROR: Unable to download video subtitles for 'en': HTTP Error 429: Too Many Requests\n",
  );
  assert.match(err.message, /HTTP Error 429/);
  assert.match(err.message, /Hint: Rate-limited by the platform/);
  assert.match(err.message, /--cookies-from-browser/);
  assert.match(err.message, /--whisper-only/);
});

test("CommandError includes authentication hint on login-walled errors", () => {
  const err = new CommandError(
    "yt-dlp",
    1,
    "ERROR: [Instagram] Sign in to confirm your age or login required\n",
  );
  assert.match(err.message, /Hint: This video requires authentication/);
  assert.match(err.message, /--cookies-from-browser chrome/);
});

test("CommandError includes ffmpeg hint when ffmpeg is missing", () => {
  const err = new CommandError(
    "yt-dlp",
    1,
    "ERROR: Postprocessing: ffprobe and ffmpeg not found. Please install or provide the path\n",
  );
  assert.match(err.message, /Hint: ffmpeg is required/);
});

test("selectCaptionLangs skips caption calls when metadata has no tracks and prefers manual over auto", () => {
  const tracks = (manual = [], auto = []) => ({ manual: new Set(manual), auto: new Set(auto) });
  assert.deepEqual(selectCaptionLangs("en", tracks()), []);
  assert.deepEqual(selectCaptionLangs("en", tracks(["live_chat"], ["es"])), []);
  assert.deepEqual(selectCaptionLangs("en", tracks(["en"], ["en-orig", "en"])), ["en", "en-orig"]);
  assert.deepEqual(selectCaptionLangs("en", tracks([], ["en-orig", "en"])), ["en-orig", "en"]);
  assert.deepEqual(selectCaptionLangs("en", tracks([], ["en"])), ["en"]);
  assert.deepEqual(selectCaptionLangs("en,de", tracks([], ["en"])), ["en,de"]);
  assert.deepEqual(selectCaptionLangs("en", undefined), ["en-orig", "en"]);
});

test("resolveAuth falls back to ANYTRANSCRIPT_COOKIES* env vars without mixing explicit flags", () => {
  const saved = {
    file: process.env.ANYTRANSCRIPT_COOKIES,
    browser: process.env.ANYTRANSCRIPT_COOKIES_FROM_BROWSER,
  };
  try {
    process.env.ANYTRANSCRIPT_COOKIES = "/tmp/env-cookies.txt";
    process.env.ANYTRANSCRIPT_COOKIES_FROM_BROWSER = "firefox";
    assert.deepEqual(resolveAuth(), { cookiesFile: "/tmp/env-cookies.txt", cookiesFromBrowser: "firefox" });
    assert.deepEqual(resolveAuth({ cookiesFromBrowser: "chrome" }), { cookiesFromBrowser: "chrome" });
    assert.deepEqual(resolveAuth({ cookiesFile: "/tmp/cli-cookies.txt" }), { cookiesFile: "/tmp/cli-cookies.txt" });
  } finally {
    if (saved.file === undefined) delete process.env.ANYTRANSCRIPT_COOKIES;
    else process.env.ANYTRANSCRIPT_COOKIES = saved.file;
    if (saved.browser === undefined) delete process.env.ANYTRANSCRIPT_COOKIES_FROM_BROWSER;
    else process.env.ANYTRANSCRIPT_COOKIES_FROM_BROWSER = saved.browser;
  }
});

test("CommandError includes dedicated hint for Instagram anonymous rate-limit redirect", () => {
  const err = new CommandError(
    "yt-dlp",
    1,
    "ERROR: [Instagram] DgXsS_MBrys: The webpage request was redirected to the login page. " +
      "You have exceeded the rate-limit for accessing posts anonymously. Use --cookies-from-browser or --cookies for the authentication.\n",
  );
  assert.match(err.message, /Hint: Anonymous access was rate-limited and redirected to a login page/);
  assert.match(err.message, /--cookies <cookies\.txt>/);
  assert.match(err.message, /ANYTRANSCRIPT_COOKIES/);
  assert.match(err.message, /ant update/);
});

test("NoCaptionsError explains how to fall back to Whisper", () => {
  const err = new NoCaptionsError("https://example.com/v");
  assert.match(err.message, /--captions-only/);
  assert.match(err.message, /Whisper/);
});
