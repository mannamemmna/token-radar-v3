// token-radar-01 entry — Node 22, standard library only.
//
// Reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>), scores every pre-token
// protocol with the peer-multiple model in lib/model.ts, writes the ranked board to board.json and the
// page's dataset to data.js, copies dashboard/ and screenshots/ beside them, and last writes
// dossier.json with the vendored make.fun library, which is exactly what the gate rebuilds and compares.
//
// Outside the grader's container MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, formatUsd, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: 64 KiB of dashboard source is shown whole, screenshots are capped at 512 KiB. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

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
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}. Fix lib/model.ts and run again.\n`);
  process.exit(1);
}

// The gate's invariants, restated here so a broken model fails loudly and early, not in the scorer.
// Three properties have to hold for the entry to mean anything: every slug appears once, the ranks
// run 1..N with no gap, and the value column never rises as the rank number grows.
const slugs = new Set(board.map((r) => r.slug));
if (slugs.size !== board.length) throw new Error(`token radar: board has ${board.length - slugs.size} duplicate slug(s)`);
for (let i = 0; i < board.length; i++) {
  const row = board[i]!;
  if (row.rank !== i + 1) throw new Error(`token radar: row ${i} is ranked ${row.rank}, not ${i + 1}`);
  if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) {
    throw new Error(
      `token radar: rank ${row.rank} (${row.slug}) is worth ${row.implied_value_usd}, more than rank ${i} (${board[i - 1]!.slug}) at ${board[i - 1]!.implied_value_usd}; a rank may never be outbid by the one below it`,
    );
  }
}
const uncovered = snapshot.watchlist.filter((slug) => !slugs.has(slug));
if (uncovered.length > 0) throw new Error(`token radar: ${uncovered.length} watchlist slug(s) missing from the board: ${uncovered.slice(0, 5).join(', ')}`);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/**
 * Copy one directory's regular files into `to`, skipping names that start with a dot, and drop any
 * stale file left in `to` first: the gate rebuilds `dossier.json` from exactly what sits in /output,
 * so a leftover image from an earlier run would silently join the entry.
 */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(to)) {
    if (name.startsWith('.')) continue;
    const path = join(to, name);
    if (statSync(path).isFile()) rmSync(path, { force: true });
  }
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

const dash = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
if (!dash.includes('index.html')) {
  process.stderr.write(`token radar: dashboard/ has no index.html beside ${dash.length} other file(s)\n`);
  process.exit(1);
}
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS }));

const watchRows = board.filter((r) => r.watchlist).length;
const top = board.slice(0, 3).map((r) => `#${r.rank} ${r.name} ${formatUsd(r.implied_value_usd)}`).join(', ');
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist (${watchRows} rows), ${board.length} rows scored over ${radar.peers.categories.length} peer categories\n` +
    `token radar: total modelled value ${formatUsd(radar.total_implied_usd)}; top ${top}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dash.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
