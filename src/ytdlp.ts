/** Thin yt-dlp wrapper: metadata, existing captions, and best-audio download. */

import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { arch, platform } from "node:os";
import { join } from "node:path";
import { cacheDir, ensureDownloaded, exists, sha256File } from "./cache.js";
import { toPath } from "./local.js";
import { type Deadline, isRunnable, run } from "./proc.js";
import type { AuthOptions, VideoInfo } from "./types.js";

const RELEASE_BASE = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";

/** The release asset that matches this machine. */
function releaseAsset(): string {
  switch (platform()) {
    case "darwin":
      return "yt-dlp_macos";
    case "win32":
      return "yt-dlp.exe";
    default:
      return arch() === "arm64" ? "yt-dlp_linux_aarch64" : "yt-dlp_linux";
  }
}

/**
 * yt-dlp publishes a SHA2-256SUMS file with every release. Verifying against
 * it means a corrupted or substituted binary is rejected rather than chmod'd
 * +x and executed.
 */
async function publishedChecksum(asset: string, releaseBase = RELEASE_BASE): Promise<string | undefined> {
  try {
    const response = await fetch(`${releaseBase}/SHA2-256SUMS`, { redirect: "follow" });
    if (!response.ok) return undefined;
    for (const line of (await response.text()).split("\n")) {
      const [digest, name] = line.trim().split(/\s+/);
      if (name === asset && digest && /^[a-f0-9]{64}$/i.test(digest)) return digest.toLowerCase();
    }
  } catch {
    // Unreachable checksums shouldn't block an otherwise working download.
  }
  return undefined;
}

// The promise, not the path: concurrent first calls must share one download.
let resolving: Promise<string> | undefined;

/**
 * Find yt-dlp: an explicit path, then `ANYTRANSCRIPT_YTDLP`, then PATH,
 * then a copy downloaded into our cache. Resolving lazily rather than at
 * install time keeps `npm install` offline-safe while still letting `npx`
 * work on a machine that has never seen yt-dlp.
 */
export async function resolveYtDlp(
  explicit?: string,
  onProgress?: (message: string) => void,
): Promise<string> {
  if (explicit) return explicit;
  if (process.env.ANYTRANSCRIPT_YTDLP) return process.env.ANYTRANSCRIPT_YTDLP;

  resolving ??= locateYtDlp(onProgress);
  try {
    return await resolving;
  } catch (error) {
    // Don't pin a failed download: the next call should be able to retry it.
    resolving = undefined;
    throw error;
  }
}

async function locateYtDlp(onProgress?: (message: string) => void): Promise<string> {
  if (await isRunnable("yt-dlp")) return "yt-dlp";

  const asset = releaseAsset();
  const sha256 = await publishedChecksum(asset);
  return ensureDownloaded(`${RELEASE_BASE}/${asset}`, cacheDir("bin", asset), {
    mode: 0o755,
    ...(sha256 ? { sha256 } : {}),
    onProgress,
    label: "yt-dlp",
  });
}

export interface UpdateYtDlpResult {
  path: string;
  version: string;
  source: "env" | "system" | "cached";
  updated: boolean;
}

export interface UpdateYtDlpOptions extends Deadline {
  onProgress?: (message: string) => void;
  /** Override the release base URL (used in offline tests). */
  releaseBase?: string;
}

/**
 * Refresh the cached yt-dlp binary to the latest upstream release, verified
 * against upstream SHA2-256SUMS. Leaves user-managed (`ANYTRANSCRIPT_YTDLP`
 * or `yt-dlp` on PATH) binaries untouched and reports their version instead.
 */
export async function updateYtDlp(options: UpdateYtDlpOptions = {}): Promise<UpdateYtDlpResult> {
  const { onProgress, releaseBase = RELEASE_BASE, ...limits } = options;
  const versionOf = async (bin: string) => (await run(bin, ["--version"], limits)).stdout.trim();

  if (process.env.ANYTRANSCRIPT_YTDLP) {
    const path = process.env.ANYTRANSCRIPT_YTDLP;
    return { path, version: await versionOf(path), source: "env", updated: false };
  }
  if (await isRunnable("yt-dlp")) {
    return { path: "yt-dlp", version: await versionOf("yt-dlp"), source: "system", updated: false };
  }

  const asset = releaseAsset();
  const dest = cacheDir("bin", asset);
  const sha256 = await publishedChecksum(asset, releaseBase);

  if (sha256 && (await exists(dest)) && (await sha256File(dest)) === sha256) {
    return { path: dest, version: await versionOf(dest), source: "cached", updated: false };
  }

  await ensureDownloaded(`${releaseBase}/${asset}`, dest, {
    mode: 0o755,
    force: true,
    ...(sha256 ? { sha256 } : {}),
    onProgress,
    label: "yt-dlp",
  });
  resolving = undefined;
  return { path: dest, version: await versionOf(dest), source: "cached", updated: true };
}

/**
 * Resolve cookie authentication: explicit options take precedence over
 * `ANYTRANSCRIPT_COOKIES` / `ANYTRANSCRIPT_COOKIES_FROM_BROWSER`.
 */
export function resolveAuth(auth: AuthOptions = {}): AuthOptions {
  if (auth.cookiesFromBrowser || auth.cookiesFile) {
    return {
      ...(auth.cookiesFromBrowser ? { cookiesFromBrowser: auth.cookiesFromBrowser } : {}),
      ...(auth.cookiesFile ? { cookiesFile: toPath(auth.cookiesFile) } : {}),
    };
  }
  const cookiesFile = process.env.ANYTRANSCRIPT_COOKIES?.trim() || undefined;
  const cookiesFromBrowser = process.env.ANYTRANSCRIPT_COOKIES_FROM_BROWSER?.trim() || undefined;
  return {
    ...(cookiesFromBrowser ? { cookiesFromBrowser } : {}),
    ...(cookiesFile ? { cookiesFile: toPath(cookiesFile) } : {}),
  };
}

function authArgs(auth: AuthOptions): string[] {
  const { cookiesFromBrowser, cookiesFile } = resolveAuth(auth);
  const args: string[] = [];
  if (cookiesFromBrowser) args.push("--cookies-from-browser", cookiesFromBrowser);
  if (cookiesFile) args.push("--cookies", cookiesFile);
  return args;
}

function targetArgs(url: string, infoJsonPath?: string): string[] {
  return infoJsonPath ? ["--load-info-json", infoJsonPath] : [url];
}

const BASE_ARGS = ["--no-warnings", "--no-progress", "--ignore-config"];

export interface CaptionTracks {
  /** Human-authored subtitle language codes advertised by yt-dlp. */
  manual: Set<string>;
  /** Auto-generated caption language codes advertised by yt-dlp. */
  auto: Set<string>;
}

export interface ExtractedInfo {
  info: VideoInfo;
  /** Present when yt-dlp included `subtitles` or `automatic_captions` keys. */
  captions?: CaptionTracks;
}

function collectLangKeys(field: unknown): Set<string> {
  const keys = new Set<string>();
  if (field && typeof field === "object" && !Array.isArray(field)) {
    for (const [code, entries] of Object.entries(field as Record<string, unknown>)) {
      if (Array.isArray(entries) && entries.length > 0) keys.add(code);
    }
  }
  return keys;
}

/**
 * Fetch metadata once and optionally persist the raw JSON to `infoJsonPath` so
 * subsequent caption/audio/video steps can pass `--load-info-json` without
 * hitting the platform webpage or API again.
 */
export async function extractInfo(
  bin: string,
  url: string,
  auth: AuthOptions,
  limits: Deadline = {},
  infoJsonPath?: string,
): Promise<ExtractedInfo> {
  const { stdout } = await run(
    bin,
    [...BASE_ARGS, "--no-playlist", "--dump-single-json", "--skip-download", ...authArgs(auth), url],
    limits,
  );

  const raw = JSON.parse(stdout) as Record<string, unknown>;
  if (infoJsonPath) await writeFile(infoJsonPath, stdout, "utf8");

  const info: VideoInfo = {
    id: String(raw.id ?? "unknown"),
    title: (raw.title as string) || "untitled",
    uploader: (raw.uploader as string) ?? null,
    duration: typeof raw.duration === "number" ? raw.duration : null,
    webpageUrl: (raw.webpage_url as string) || url,
    extractor: (raw.extractor_key as string) || (raw.extractor as string) || "unknown",
  };

  if ("subtitles" in raw || "automatic_captions" in raw) {
    return {
      info,
      captions: {
        manual: collectLangKeys(raw.subtitles),
        auto: collectLangKeys(raw.automatic_captions),
      },
    };
  }
  return { info };
}

export async function getInfo(
  bin: string,
  url: string,
  auth: AuthOptions,
  limits: Deadline = {},
): Promise<VideoInfo> {
  return (await extractInfo(bin, url, auth, limits)).info;
}

async function findFile(dir: string, matches: (name: string) => boolean): Promise<string | null> {
  const names = await readdir(dir);
  const hit = names.find(matches);
  return hit ? join(dir, hit) : null;
}

/**
 * Subtitle language codes to try in order. YouTube often lists a video's
 * original auto-captions under `<lang>-orig` and uses `<lang>` for
 * auto-translated tracks, which frequently fail with `HTTP Error 429: Too
 * Many Requests`. Trying `<lang>-orig` first fetches the original track
 * directly without hitting the rate-limited translation endpoint.
 */
export function candidateSubLangs(lang: string): string[] {
  const trimmed = lang.trim();
  if (!trimmed || trimmed.includes(",") || trimmed.endsWith("-orig")) {
    return [trimmed || "en"];
  }
  return [`${trimmed}-orig`, trimmed];
}

const SUB_LANG_PATTERN = /[,*?[\]^$()+|\\]/;

/**
 * Narrow `candidateSubLangs(lang)` using the caption tracks yt-dlp already
 * reported in `--dump-single-json`. Skips redundant yt-dlp invocations when
 * a platform exposes no captions (Instagram, TikTok) or lacks `<lang>-orig`,
 * and prefers a manual track in `<lang>` over auto-generated `<lang>-orig`.
 */
export function selectCaptionLangs(lang: string, captions?: CaptionTracks): string[] {
  const candidates = candidateSubLangs(lang);
  if (!captions) return candidates;
  if (captions.manual.size === 0 && captions.auto.size === 0) return [];

  const trimmed = lang.trim() || "en";
  if (trimmed === "all" || trimmed.startsWith("-") || SUB_LANG_PATTERN.test(trimmed)) {
    return candidates;
  }

  const manualByLower = new Map<string, string>();
  for (const code of captions.manual) manualByLower.set(code.toLowerCase(), code);
  const autoByLower = new Map<string, string>();
  for (const code of captions.auto) autoByLower.set(code.toLowerCase(), code);

  const matched: string[] = [];
  const add = (code?: string) => {
    if (code && !matched.includes(code)) matched.push(code);
  };

  // Manual captions win over auto-generated `<lang>-orig` when both exist.
  add(manualByLower.get(trimmed.toLowerCase()));
  for (const candidate of candidates) {
    const key = candidate.toLowerCase();
    add(manualByLower.get(key));
    add(autoByLower.get(key));
  }
  return matched;
}

export interface FetchCaptionsOptions extends AuthOptions, Deadline {
  captionsOnly?: boolean;
  onProgress?: (message: string) => void;
  /** Saved `--dump-single-json` path to pass via `--load-info-json`. */
  infoJsonPath?: string;
  /** Pre-filtered language codes to try; skips yt-dlp completely when empty. */
  subLangs?: string[];
}

/** The line of a yt-dlp failure that says what went wrong: its `ERROR:` line. */
export function summarizeCommandError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const lines = error.message
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const errorLine = lines.find((line) => /^ERROR:/i.test(line));
  return errorLine ?? lines[0] ?? error.message;
}

/**
 * Pull existing (human or auto-generated) captions, returning the .vtt path
 * or null when the video has none — the common case for Instagram and TikTok.
 */
export async function fetchCaptions(
  bin: string,
  url: string,
  workdir: string,
  lang: string,
  options: FetchCaptionsOptions = {},
): Promise<string | null> {
  const { captionsOnly = false, onProgress, infoJsonPath, subLangs, signal, timeoutMs, ...auth } = options;
  const candidates = subLangs ?? candidateSubLangs(lang);
  if (candidates.length === 0) return null;
  let lastError: unknown;

  for (const subLang of candidates) {
    try {
      await run(bin, [
        ...BASE_ARGS,
        "--skip-download",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        subLang,
        "--sub-format",
        "vtt",
        "--convert-subs",
        "vtt",
        "-o",
        join(workdir, "%(id)s.%(ext)s"),
        ...authArgs(auth),
        ...targetArgs(url, infoJsonPath),
      ], { signal, timeoutMs });
    } catch (error) {
      // A cancelled or stalled request says nothing about whether captions
      // exist, so it must not quietly turn into a Whisper run.
      if (signal?.aborted || (error instanceof Error && error.name === "TimeoutError")) throw error;
      lastError = error;
    }

    const vtt = await findFile(workdir, (name) => name.endsWith(".vtt"));
    if (vtt) return vtt;
  }

  if (lastError) {
    if (captionsOnly) throw lastError;
    onProgress?.(
      `caption download failed for "${lang}" (${summarizeCommandError(lastError)}); falling back to audio transcription...`,
    );
  }

  return null;
}

export type AudioFormat = "wav16" | "mp3";

/**
 * Download the best audio track. whisper.cpp only reads 16 kHz mono, and the
 * hosted APIs charge by upload size, so the caller picks which one it needs.
 */
export async function downloadAudio(
  bin: string,
  url: string,
  workdir: string,
  format: AudioFormat,
  auth: AuthOptions,
  limits: Deadline = {},
  infoJsonPath?: string,
): Promise<string> {
  const ext = format === "wav16" ? "wav" : "mp3";
  const formatArgs =
    format === "wav16"
      ? ["--audio-format", "wav", "--postprocessor-args", "ffmpeg:-ar 16000 -ac 1"]
      : ["--audio-format", "mp3", "--audio-quality", "192K"];

  await run(bin, [
    ...BASE_ARGS,
    "-f",
    "bestaudio/best",
    "-x",
    ...formatArgs,
    "-o",
    join(workdir, "%(id)s.%(ext)s"),
    ...authArgs(auth),
    ...targetArgs(url, infoJsonPath),
  ], limits);

  const audio = await findFile(workdir, (name) => name.endsWith(`.${ext}`));
  if (!audio) throw new Error(`yt-dlp reported success but no .${ext} landed in ${workdir}`);
  return audio;
}

/**
 * Download the whole video, picture and sound, as `<dir>/<name>.mp4`. The
 * highest resolution wins, then H.264 at that resolution, so a 1080p video
 * may arrive as VP9 in MP4 (browsers and VLC play it, QuickTime doesn't).
 * A file already there from an earlier run is kept, not downloaded again.
 */
export async function downloadVideo(
  bin: string,
  url: string,
  dir: string,
  name: string,
  auth: AuthOptions,
  limits: Deadline = {},
  infoJsonPath?: string,
): Promise<string> {
  await mkdir(dir, { recursive: true });
  await run(bin, [
    ...BASE_ARGS,
    "--no-playlist",
    "-f",
    "bv*+ba/b",
    "-S",
    "res,vcodec:h264,acodec:m4a",
    "--merge-output-format",
    "mp4",
    "-o",
    join(dir, `${name}.%(ext)s`),
    ...authArgs(auth),
    ...targetArgs(url, infoJsonPath),
  ], limits);

  const done = (file: string) => file.startsWith(`${name}.`) && !/\.(part|ytdl|temp)$|\.f\d+\./.test(file);
  const video = (await findFile(dir, (file) => file === `${name}.mp4`)) ?? (await findFile(dir, done));
  if (!video) throw new Error(`yt-dlp reported success but no video named ${name}.* landed in ${dir}`);
  return video;
}

export async function cleanup(...paths: (string | null | undefined)[]): Promise<void> {
  await Promise.all(paths.filter((p): p is string => Boolean(p)).map((p) => rm(p, { force: true })));
}
