import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { ensureDownloaded, IntegrityError } from "../dist/cache.js";
import { updateYtDlp } from "../dist/ytdlp.js";

const PAYLOAD = Buffer.from("the bytes an upstream would serve");
const REAL_SHA = createHash("sha256").update(PAYLOAD).digest("hex");
const WRONG_SHA = "0".repeat(64);

let hits = 0;
let server;
let origin;
let dir;

before(async () => {
  server = createServer((req, res) => {
    if (req.url === "/artifact.bin") return void res.end(PAYLOAD);
    if (req.url === "/counted.bin") {
      hits += 1;
      // Slow enough that every concurrent caller arrives mid-download.
      return void setTimeout(() => res.end(PAYLOAD), 50);
    }
    res.statusCode = 404;
    res.end("not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}/artifact.bin`;
  dir = await mkdtemp(join(tmpdir(), "anytranscript-test-"));
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});

test("a download matching its checksum lands in place", async () => {
  const dest = join(dir, "good.bin");
  await ensureDownloaded(origin, dest, { sha256: REAL_SHA });
  assert.ok(existsSync(dest));
});

test("accepts an uppercase checksum", async () => {
  const dest = join(dir, "upper.bin");
  await ensureDownloaded(origin, dest, { sha256: REAL_SHA.toUpperCase() });
  assert.ok(existsSync(dest));
});

test("a checksum mismatch is rejected and leaves nothing behind", async () => {
  const dest = join(dir, "bad.bin");
  await assert.rejects(
    () => ensureDownloaded(origin, dest, { sha256: WRONG_SHA, label: "test artifact" }),
    IntegrityError,
  );
  assert.equal(existsSync(dest), false, "the rejected file must not be left in place");
  const leftovers = (await readdir(dir)).filter((name) => name.startsWith("bad.bin") && name.endsWith(".part"));
  assert.deepEqual(leftovers, [], "the partial file must be cleaned up");
});

test("no checksum still downloads — verification is opt-in per artifact", async () => {
  const dest = join(dir, "unverified.bin");
  await ensureDownloaded(origin, dest);
  assert.ok(existsSync(dest));
});

test("an already-cached file is not re-fetched", async () => {
  const dest = join(dir, "cached.bin");
  await ensureDownloaded(origin, dest, { sha256: REAL_SHA });
  // A wrong checksum would throw if this re-downloaded rather than short-circuiting.
  await ensureDownloaded(origin, dest, { sha256: WRONG_SHA });
  assert.ok(existsSync(dest));
});

test("an HTTP error surfaces as a plain failure, not an integrity failure", async () => {
  const dest = join(dir, "missing.bin");
  await assert.rejects(
    () => ensureDownloaded(origin.replace("artifact.bin", "missing.bin"), dest, { sha256: REAL_SHA }),
    (error) => error instanceof Error && !(error instanceof IntegrityError) && /HTTP 404/.test(error.message),
  );
  assert.equal(existsSync(dest), false);
});

test("concurrent calls for the same file share one download", async () => {
  const url = origin.replace("artifact.bin", "counted.bin");
  const dest = join(dir, "shared.bin");
  const paths = await Promise.all(
    Array.from({ length: 5 }, () => ensureDownloaded(url, dest, { sha256: REAL_SHA, mode: 0o755 })),
  );
  assert.equal(hits, 1, "five parallel callers must trigger exactly one request");
  assert.deepEqual(new Set(paths), new Set([dest]));
  assert.equal((await stat(dest)).mode & 0o777, 0o755, "mode is applied before the file appears");
});

test("updateYtDlp verifies SHA2-256SUMS, skips when up to date, and atomically replaces when newer", async () => {
  const { platform, arch } = await import("node:os");
  const { readFile } = await import("node:fs/promises");
  const asset =
    platform() === "darwin"
      ? "yt-dlp_macos"
      : platform() === "win32"
        ? "yt-dlp.exe"
        : arch() === "arm64"
          ? "yt-dlp_linux_aarch64"
          : "yt-dlp_linux";

  let version = "2099.01.01";
  let downloads = 0;
  const scriptFor = (v) => Buffer.from(`#!/bin/sh\necho "${v}"\n`);
  const updateServer = createServer((req, res) => {
    const body = scriptFor(version);
    const sha = createHash("sha256").update(body).digest("hex");
    if (req.url === "/SHA2-256SUMS") return void res.end(`${sha}  ${asset}\n`);
    if (req.url === `/${asset}`) {
      downloads += 1;
      return void res.end(body);
    }
    res.statusCode = 404;
    res.end("not found");
  });
  await new Promise((resolve) => updateServer.listen(0, "127.0.0.1", resolve));
  const releaseBase = `http://127.0.0.1:${updateServer.address().port}`;

  const cacheRoot = join(dir, "ytdlp-update-cache");
  const prevEnv = {
    XDG_CACHE_HOME: process.env.XDG_CACHE_HOME,
    ANYTRANSCRIPT_YTDLP: process.env.ANYTRANSCRIPT_YTDLP,
    PATH: process.env.PATH,
  };
  try {
    process.env.XDG_CACHE_HOME = cacheRoot;
    delete process.env.ANYTRANSCRIPT_YTDLP;
    // Exclude any system yt-dlp on PATH so we test the managed cache path.
    process.env.PATH = "/bin:/usr/bin";

    const first = await updateYtDlp({ releaseBase });
    assert.equal(first.source, "cached");
    assert.equal(first.updated, true);
    assert.equal(first.version, "2099.01.01");
    assert.equal(downloads, 1);

    // Same upstream hash: no second download.
    const same = await updateYtDlp({ releaseBase });
    assert.equal(same.updated, false);
    assert.equal(same.version, "2099.01.01");
    assert.equal(downloads, 1);

    // Newer upstream release: replaces atomically.
    version = "2099.02.02";
    const newer = await updateYtDlp({ releaseBase });
    assert.equal(newer.updated, true);
    assert.equal(newer.version, "2099.02.02");
    assert.equal(downloads, 2);
    assert.match(await readFile(newer.path, "utf8"), /2099\.02\.02/);
  } finally {
    await new Promise((resolve) => updateServer.close(resolve));
    if (prevEnv.XDG_CACHE_HOME === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = prevEnv.XDG_CACHE_HOME;
    if (prevEnv.ANYTRANSCRIPT_YTDLP === undefined) delete process.env.ANYTRANSCRIPT_YTDLP;
    else process.env.ANYTRANSCRIPT_YTDLP = prevEnv.ANYTRANSCRIPT_YTDLP;
    process.env.PATH = prevEnv.PATH;
  }
});
