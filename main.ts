// Fallow, a token-radar-01 entry (Node 22, standard library only, no network).
//
// main.ts reads the sealed snapshot at /input/snapshot.json (or --input), ranks protocols that record
// no token with the model in lib/model.ts, and writes /output/board.json, /output/data.js, a copy of
// dashboard/ and screenshots/, and /output/dossier.json from vendor/makefun-board.ts.
//
// Implied value is TVL times five snapshot-derived factors, in this order:
//   size curve (Theil-Sen of listed peers' mcap/TVL on log TVL, CEX excluded),
//   category premium (category residual blended into the family, or the global curve when the family is thin),
//   seasoning (days since listed_at),
//   momentum (7-day TVL change versus the category median, shocks damped),
//   chain factor (geometric mean of per-chain residuals, shrunk by priced-peer support).
// Listed protocols price the curve and are not ranked. Every row carries a rationale, a confidence
// score, and a farm plan with amounts, gas, and a hold. The page recomputes the same product from
// the stored factors; this file checks that product again after a JSON round trip.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { closeSync, lstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditBoard, boardIssue, buildRadar, dataScript, impliedFromParts, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';
import { DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES, DossierError, PLAIN_NAME, type DossierCaps } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
// Three more of the scorer's limits (gate.json's dossier_max_bytes and screenshots.max_long_side and min_short_side)
// that buildDossier does not check: main.ts checks them after it writes the dossier. The grader hands this program no
// reference/, so they are copied here; keep them equal to gate.json's.
const DOSSIER_GATE_MAX_BYTES = 1_572_864;
const SCREENSHOT_PIXELS = { max_long_side: 1440, min_short_side: 800 };

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`fallow: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`fallow: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}
for (const row of board) {
  const back = impliedFromParts(row.tvl_usd, JSON.parse(JSON.stringify(row.parts)));
  if (back !== row.implied_value_usd) {
    process.stderr.write(`fallow: ${row.slug} implied ${row.implied_value_usd} does not match its factors (${back})\n`);
    process.exit(1);
  }
}
try {
  auditBoard(board);
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`fallow: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`fallow: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
const caps: DossierCaps = { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } };
try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  // buildDossier stops at its first refusal; print every one, each path with the cap it is over, and exit 1. The
  // grader keeps a run's output from you, so a local run is where you read this before you submit.
  process.stderr.write(`fallow: ${refusalReport(out, caps, err)}\n`);
  process.exit(1);
}
// The scorer also refuses a dossier over dossier_max_bytes and a screenshot past its pixel limits: name each one here,
// where you can read it (the grader keeps a run's output from you), and exit 1 as the scorer would fail the entry.
const scorerPast = gateRefusals(out);
if (scorerPast.length > 0) {
  process.stderr.write(`fallow: ${scorerPast.join('\n')}\n`);
  process.exit(1);
}

process.stdout.write(
  `fallow: ${radar.model_version}, ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows ` +
    `(${radar.counts.above_floor} above the floor off-list, ${radar.counts.below_floor} below, ${radar.counts.comps} comps, slope ${radar.fit.slope.toFixed(4)})\n` +
    `fallow: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);

// ---- dossier refusals: this block is the same in every make.fun dashboard kit's main.ts ----

/**
 * Every refusal buildDossier would make of `dir` under `caps`, one line each, where buildDossier itself stops at the
 * first: a cap (`dossier cap:`) with the path over it and what was measured, a count or bytes, or another rule a file
 * breaks (`dossier:`). It reads only directory listings and each screenshot's first 8 bytes.
 */
function dossierRefusals(dir: string, caps: DossierCaps): string[] {
  const found: string[] = [];
  const n = (v: number): string => v.toLocaleString('en-US');
  const isDirectory = (path: string): boolean => {
    try {
      return lstatSync(path).isDirectory();
    } catch {
      return false;
    }
  };

  // dashboard/, walked as buildDossier walks it: its plain files counted and their sizes summed; a dot-directory is not entered.
  const dashDir = join(dir, 'dashboard');
  const files: { path: string; bytes: number }[] = [];
  let walked = false;
  if (!isDirectory(dashDir)) found.push('dossier: dashboard/ is missing or not a directory (the page and its source are what the judge reads)');
  else {
    walked = true;
    const stack = [''];
    while (stack.length > 0) {
      const rel = stack.pop()!;
      for (const e of readdirSync(rel === '' ? dashDir : join(dashDir, rel), { withFileTypes: true })) {
        const path = rel === '' ? e.name : `${rel}/${e.name}`;
        if (e.isDirectory()) {
          if (e.name.startsWith('.')) {
            found.push(`dossier: dashboard/${path}/ is a dot-directory (no name under dashboard/ starts with .)`);
            walked = false;
          } else stack.push(path);
        } else if (e.isFile()) {
          if (!PLAIN_NAME.test(e.name)) {
            found.push(`dossier: dashboard/${path}: a file's name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
            walked = false;
          }
          files.push({ path, bytes: lstatSync(join(dashDir, path)).size });
        } else {
          found.push(`dossier: dashboard/${path} is a symbolic link or special file (dashboard/ holds plain files and directories only)`);
          walked = false;
        }
      }
    }
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const maxFiles = caps.dashboard?.max_files ?? Infinity;
    const maxBytes = caps.dashboard?.max_bytes ?? Infinity;
    if (files.length > maxFiles) {
      const names = files.slice(0, 10).map((f) => f.path);
      found.push(`dossier cap: dashboard/ has ${n(files.length)} files (max ${n(maxFiles)}): ${names.join(', ')}${files.length > 10 ? `, and ${n(files.length - 10)} more` : ''}`);
    }
    const total = files.reduce((sum, f) => sum + f.bytes, 0);
    if (total > maxBytes) {
      const largest = [...files].sort((a, b) => b.bytes - a.bytes).slice(0, 3).map((f) => `dashboard/${f.path} (${n(f.bytes)} bytes)`);
      found.push(`dossier cap: dashboard/'s files come to ${n(total)} bytes (max ${n(maxBytes)}); the largest: ${largest.join(', ')}`);
    }
  }

  // screenshots/: its plain files whose names do not start with '.', in name order, as buildDossier reads them.
  const shotsDir = join(dir, 'screenshots');
  const maxShots = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDirectory(shotsDir)) found.push('dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)');
  else {
    const shots = readdirSync(shotsDir, { withFileTypes: true })
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    if (shots.length === 0) found.push('dossier: screenshots/ holds no image (the first by name is the cover)');
    if (shots.length > maxShots) found.push(`dossier cap: screenshots/ has ${n(shots.length)} files (max ${n(maxShots)}): ${shots.join(', ')}`);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of shots) {
      const path = join(shotsDir, name);
      if (!PLAIN_NAME.test(name)) found.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
      const bytes = lstatSync(path).size;
      if (bytes > maxShotBytes) found.push(`dossier cap: screenshots/${name} is ${n(bytes)} bytes (max ${n(maxShotBytes)})`);
      const head = Buffer.alloc(8);
      const fd = openSync(path, 'r');
      try {
        readSync(fd, head, 0, 8, 0);
      } finally {
        closeSync(fd);
      }
      if (!head.equals(png) && !(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)) {
        found.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images)`);
      }
    }
  }

  // The text opens with the Dashboard block, a line per file: it and the cut line must fit text_max_bytes.
  if (walked) {
    const block = ['## Dashboard', '', `Files: ${files.length} (${files.reduce((sum, f) => sum + f.bytes, 0)} bytes)`, ...files.map((f) => `- ${f.path} (${f.bytes} bytes)`), '', '## Source', '', ''].join('\n');
    const blockBytes = Buffer.byteLength(block) + Buffer.byteLength(`[Cut at ${caps.text_max_bytes} bytes: 0 files and 0 bytes left out.]\n`);
    if (blockBytes > caps.text_max_bytes) {
      found.push(`dossier cap: the text's Dashboard block, a line for each of dashboard/'s ${n(files.length)} files, and the cut line come to ${n(blockBytes)} bytes (text_max_bytes ${n(caps.text_max_bytes)})`);
    }
  }
  return found;
}

/** What main.ts prints on stderr when buildDossier refuses: every refusal dossierRefusals finds, then buildDossier's own words. */
function refusalReport(dir: string, caps: DossierCaps, err: Error): string {
  let found: string[] = [];
  try {
    found = dossierRefusals(dir, caps);
  } catch {
    // A file that went away mid-walk: buildDossier's own words below still name what it refused.
  }
  if (found.length === 0) return `no dossier.json written: ${err.message}`;
  return [
    `no dossier.json written: buildDossier refuses this entry (${found.length === 1 ? '1 reason' : `${found.length} reasons`}):`,
    ...found.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join('\n');
}

// ---- scorer limits: token-radar-01's own, past the caps buildDossier checks ----

/**
 * Each scorer limit the written entry in `dir` is past, under a line naming dossier.json, or none: the dossier's bytes
 * over DOSSIER_GATE_MAX_BYTES, and each screenshot (in name order, as the scorer reads them) whose long side is over
 * SCREENSHOT_PIXELS.max_long_side or whose short side is under min_short_side, its size from the PNG's IHDR or the
 * JPEG's frame header. Each screenshot is read whole: buildDossier has already held each to SCREENSHOT_CAPS.max_bytes.
 * The scorer checks each image's whole structure besides, so passing here is no promise.
 */
function gateRefusals(dir: string): string[] {
  const n = (v: number): string => v.toLocaleString('en-US');
  const found: string[] = [];
  const dossier = join(dir, 'dossier.json');
  const dossierBytes = statSync(dossier).size;
  if (dossierBytes > DOSSIER_GATE_MAX_BYTES) {
    found.push(`gate cap: dossier.json is ${n(dossierBytes)} bytes (dossier_max_bytes ${n(DOSSIER_GATE_MAX_BYTES)}): its screenshots are in it as base64, so smaller screenshots fit`);
  }
  const shotsDir = join(dir, 'screenshots');
  const names = readdirSync(shotsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
  for (const name of names) {
    const size = pictureSize(readFileSync(join(shotsDir, name)));
    if (size === null) {
      found.push(`gate: screenshots/${name} has no pixel size where the scorer reads one (a PNG's IHDR, first; a JPEG's frame header, before its first scan)`);
      continue;
    }
    const long = Math.max(size.width, size.height);
    const short = Math.min(size.width, size.height);
    if (long > SCREENSHOT_PIXELS.max_long_side) {
      found.push(`gate cap: screenshots/${name} is ${size.width}x${size.height} pixels: its long side, ${n(long)}, is over max_long_side ${n(SCREENSHOT_PIXELS.max_long_side)}`);
    }
    if (short < SCREENSHOT_PIXELS.min_short_side) {
      found.push(`gate cap: screenshots/${name} is ${size.width}x${size.height} pixels: its short side, ${n(short)}, is under min_short_side ${n(SCREENSHOT_PIXELS.min_short_side)}`);
    }
  }
  if (found.length === 0) return [];
  return [`wrote ${dossier}, but the scorer refuses this entry (${found.length === 1 ? '1 reason' : `${found.length} reasons`}):`, ...found.map((line) => `  ${line}`)];
}

/** A PNG's or a JPEG's width and height in pixels from its first bytes, or null when they are neither. */
function pictureSize(b: Uint8Array): { width: number; height: number } | null {
  const u16 = (at: number): number => (b[at]! << 8) | b[at + 1]!;
  const u32 = (at: number): number => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length >= 24 && png.every((v, i) => b[i] === v) && String.fromCharCode(...b.subarray(12, 16)) === 'IHDR') return { width: u32(16), height: u32(20) };
  if (b.length < 3 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  // A JPEG: its segments walked to the first frame header (SOF0 to SOF15 but DHT, JPG and DAC).
  let at = 2;
  while (at + 9 <= b.length && b[at] === 0xff) {
    const m = b[at + 1]!;
    if (m === 0xff) at += 1;
    else if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) at += 2;
    else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: u16(at + 7), height: u16(at + 5) };
    else if (m === 0xd9 || m === 0xda) return null;
    else at += 2 + u16(at + 2);
  }
  return null;
}
