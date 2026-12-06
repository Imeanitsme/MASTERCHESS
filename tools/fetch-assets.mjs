/**
 * Downloads chess.com boards and pieces from
 * https://github.com/GiorgioMegrelli/chess.com-boards-and-pieces (branch v2.x)
 * into ./boards and ./pieces/<set>.
 *
 * Usage: node tools/fetch-assets.mjs
 */
import { mkdir, writeFile, access } from "node:fs/promises";
import { dirname, join } from "node:path";

const REPO_RAW =
  "https://raw.githubusercontent.com/GiorgioMegrelli/chess.com-boards-and-pieces/v2.x/";
const ROOT = process.cwd();

const BOARDS = [
  "4fs27", "6m5lc", "8_bit", "9rdwe", "bases", "bju81", "blue", "brown",
  "bubblegum", "burled_wood", "checkers", "dark_wood", "dash", "g715q",
  "glass", "graffiti", "icy_sea", "light", "lolz", "marble", "metal",
  "my2xa", "neon", "newspaper", "ohdxn", "orange", "parchment", "purple",
  "red", "sand", "sky", "stone", "tan", "tournament", "translucent",
  "walnut", "z4m3d",
];

const SETS = [
  "3d_chesskid", "3d_plastic", "3d_staunton", "3d_wood", "8_bit", "8qetl",
  "alpha", "bases", "book", "bubblegum", "ca09k", "cases", "classic",
  "club", "condal", "dash", "ejgfv", "game_room", "glass", "gothic",
  "graffiti", "icy_sea", "light", "lolz", "luca", "marble", "maya",
  "metal", "modern", "nature", "neo_wood", "neon", "newspaper", "ocean",
  "sky", "space", "tigers", "tournament", "vintage", "wood",
];

const PIECE_NAMES = [
  "bb", "bk", "bn", "bp", "bq", "br", "wb", "wk", "wn", "wp", "wq", "wr",
];

const jobs = [];
for (const b of BOARDS) {
  jobs.push({ url: `${REPO_RAW}boards/${b}.png`, dest: join(ROOT, "boards", `${b}.png`) });
}
for (const s of SETS) {
  for (const n of PIECE_NAMES) {
    jobs.push({
      url: `${REPO_RAW}pieces/${s}/${n}.png`,
      dest: join(ROOT, "pieces", s, `${n}.png`),
    });
  }
}
jobs.push({ url: `${REPO_RAW}default-config.json`, dest: join(ROOT, "tools", "default-config.json") });

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function download(job, attempts = 4) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(job.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      await mkdir(dirname(job.dest), { recursive: true });
      await writeFile(job.dest, buf);
      return buf.length;
    } catch (err) {
      if (i === attempts - 1) throw new Error(`${job.url}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
}

let done = 0;
let failed = 0;
let bytes = 0;
const errors = [];
const CONCURRENCY = 12;
const queue = jobs.slice();

async function worker() {
  for (;;) {
    const job = queue.shift();
    if (!job) return;
    try {
      if (await exists(job.dest)) {
        done++;
        continue;
      }
      bytes += await download(job);
    } catch (err) {
      failed++;
      errors.push(String(err.message || err));
    }
    done++;
    if (done % 50 === 0) {
      console.log(`progress: ${done}/${jobs.length} files, ${(bytes / 1048576).toFixed(1)} MB`);
    }
  }
}

console.log(`downloading ${jobs.length} files from ${REPO_RAW}`);
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log(`finished: ${done} done, ${failed} failed, ${(bytes / 1048576).toFixed(1)} MB written`);
if (errors.length) {
  console.log("errors:");
  for (const e of errors.slice(0, 20)) console.log("  " + e);
  process.exitCode = 1;
}
