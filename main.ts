// DeFi Token Launch Radar — standalone entrypoint (Node 22, standard library only).
// Reads a sealed snapshot, scores every pre-token protocol, writes board.json and data.js,
// copies dashboard/ and screenshots/ to the output directory, and builds dossier.json.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildRadar, parseSnapshot, boardIssue } from './lib/model.ts';
import { buildDossier, DossierError } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };

/** Extract --name <value> or --name=value from argv, returning fallback if absent. */
function getArg(name: string, fallback: string): string {
  const argv = process.argv.slice(2);
  const idx = argv.indexOf(`--${name}`);
  if (idx >= 0 && idx + 1 < argv.length && !argv[idx + 1]!.startsWith('--')) return argv[idx + 1]!;
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
}

/** Default input: /input/snapshot.json (container) or ./input/snapshot.json (local). */
function resolveInput(inputArg: string): string {
  if (inputArg.endsWith('.json')) return inputArg;
  return join(inputArg, 'snapshot.json');
}

/** Default output: MAKEFUN_OUTPUT_DIR or /output (container) or ./out (local). */
function resolveOutput(outputArg: string): string {
  return outputArg;
}

/** Copy all regular files from srcDir to destDir, skipping dotfiles. */
function copyDir(srcDir: string, destDir: string): string[] {
  if (!existsSync(srcDir)) return [];
  mkdirSync(destDir, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(srcDir)) {
    if (name.startsWith('.')) continue;
    const src = join(srcDir, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(destDir, name));
    copied.push(name);
  }
  return copied;
}

/** Write data.js with window.__RADAR_DATA__ = <radar JSON>; deterministically. */
function writeDataJs(outDir: string, radar: RadarData): void {
  const json = JSON.stringify(radar);
  writeFileSync(join(outDir, 'data.js'), `window.__RADAR_DATA__ = ${json};\n`);
}

function main(): void {
  const inputArg = getArg('input', '/input');
  const inputFile = resolveInput(inputArg);

  if (!existsSync(inputFile)) {
    process.stderr.write(`radar: no snapshot at ${inputFile} — pass --input <snapshot.json|directory> or mount the sealed /input\n`);
    process.exit(2);
  }

  const outputArg = getArg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
  const outDir = resolveOutput(outputArg);

  const snapshotText = readFileSync(inputFile, 'utf8');
  const snapshot = parseSnapshot(snapshotText);
  const { board, radar } = buildRadar(snapshot);

  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    process.stderr.write(`radar: board rejected by gate: ${issue}\n`);
    process.exit(1);
  }

  mkdirSync(outDir, { recursive: true });

  // board.json — deterministic: keys sorted, single trailing newline
  const boardJson = JSON.stringify({ rows: board });
  writeFileSync(join(outDir, 'board.json'), `${boardJson}\n`);

  // data.js — dashboard reads window.__RADAR_DATA__
  writeDataJs(outDir, radar);

  // Copy dashboard/ and screenshots/
  copyDir(join(here, 'dashboard'), join(outDir, 'dashboard'));
  const shots = copyDir(join(here, 'screenshots'), join(outDir, 'screenshots'));

  if (shots.length === 0) {
    process.stderr.write('radar: screenshots/ is empty — at least one screenshot required for the cover\n');
    process.exit(1);
  }

  // Build dossier.json — text_max_bytes shapes the text portion; screenshots add base64 on top
  try {
    const dossierBytes = buildDossier(outDir, {
      text_max_bytes: TEXT_MAX_BYTES,
      screenshots: SCREENSHOT_CAPS,
      dashboard: DASHBOARD_CAPS,
    });
    writeFileSync(join(outDir, 'dossier.json'), Buffer.from(dossierBytes));
  } catch (err) {
    if (err instanceof DossierError) {
      process.stderr.write(`radar: dossier build failed: ${err.message}\n`);
    } else {
      process.stderr.write(`radar: unexpected error building dossier: ${err}\n`);
    }
    process.exit(1);
  }

  process.stdout.write(
    `radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlist, ` +
    `${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live)\n` +
    `radar: wrote ${join(outDir, 'board.json')}, ${join(outDir, 'data.js')}, ` +
    `${join(outDir, 'dashboard')} (3 files), ${join(outDir, 'screenshots')} (${shots.length} images), ` +
    `${join(outDir, 'dossier.json')}\n`,
  );
}

main();