#!/usr/bin/env node
// Stands in for yt-dlp so the CLI can be driven end to end offline. It knows
// captioned videos, `v=nocaps` (like Instagram), `v=dead` (unavailable), and
// `v=igblock` (Instagram anonymous rate-limit login redirect).
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
if (process.env.FAKE_YTDLP_LOG) {
  appendFileSync(process.env.FAKE_YTDLP_LOG, `${JSON.stringify(args)}\n`);
}
if (args.includes("--version")) {
  console.log("2099.01.01");
  process.exit(0);
}

const infoIdx = args.indexOf("--load-info-json");
const loaded = infoIdx >= 0 ? JSON.parse(readFileSync(args[infoIdx + 1], "utf8")) : null;
const url = loaded ? loaded.webpage_url : args.at(-1);
const id = loaded ? loaded.id : (new URL(url).searchParams.get("v") ?? "x");

if (id === "dead") {
  console.error(`ERROR: [youtube] ${id}: Video unavailable`);
  process.exit(1);
}
if (id === "igblock") {
  console.error(
    `ERROR: [Instagram] ${id}: The webpage request was redirected to the login page. ` +
      "You have exceeded the rate-limit for accessing posts anonymously. " +
      "Use --cookies-from-browser or --cookies for the authentication.",
  );
  process.exit(1);
}

if (args.includes("--dump-single-json")) {
  const noCaps = id === "nocaps";
  console.log(
    JSON.stringify({
      id,
      title: `Talk ${id}`,
      uploader: "Fake",
      duration: 75,
      webpage_url: url,
      extractor_key: noCaps ? "Instagram" : "Youtube",
      subtitles: noCaps ? {} : { en: [{ ext: "vtt", url: "https://example.invalid/en.vtt" }] },
      automatic_captions: {},
    }),
  );
} else if (args.includes("--write-subs")) {
  const template = args[args.indexOf("-o") + 1];
  const vtt = `WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nhello from ${id}\n\n00:01:05.000 --> 00:01:08.000\nthe end\n`;
  writeFileSync(template.replace("%(id)s.%(ext)s", `${id}.en.vtt`), vtt);
} else if (args.includes("-x")) {
  const template = args[args.indexOf("-o") + 1];
  const ext = args[args.indexOf("--audio-format") + 1] ?? "wav";
  writeFileSync(template.replace("%(id)s.%(ext)s", `${id}.${ext}`), JSON.stringify(["16000", "pcm_s16le", "-vn"]));
} else if (args.includes("--merge-output-format")) {
  const template = args[args.indexOf("-o") + 1];
  writeFileSync(template.replace("%(ext)s", "mp4"), `video of ${id}`);
} else {
  console.error("fake yt-dlp: unexpected call");
  process.exit(3);
}
