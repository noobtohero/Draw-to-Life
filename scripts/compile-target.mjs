// Compiles a marker image into MindAR's .mind target format.
// Runs MindAR's OfflineCompiler in Node: no browser, no headless Chromium.
// The target image is capped at TARGET_MAX_DIMENSION because feature extraction
// runs on pure-JS TensorFlow in this environment.
import path from 'node:path';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import sharp from 'sharp';
import { loadImage } from 'canvas';
import { OfflineCompiler } from 'mind-ar/src/image-target/offline-compiler.js';
import { MARKER_SOURCE, MARKER_TARGET, TARGET_MAX_DIMENSION } from '../src/config.js';

function parseArgs(argv) {
  const args = { input: MARKER_SOURCE, output: MARKER_TARGET, max: TARGET_MAX_DIMENSION };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === '--input' && value) { args.input = path.resolve(value); i += 1; }
    else if (key === '--output' && value) { args.output = path.resolve(value); i += 1; }
    else if (key === '--max' && value) { args.max = Number.parseInt(value, 10); i += 1; }
    else throw new Error(`Unknown or incomplete argument: ${key}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const relative = (p) => path.relative(process.cwd(), p);

const started = Date.now();
// Normalize the target image once: the compiled pixels and the printed card must
// come from the same source, so we feed MindAR the exact resized version.
const normalized = await sharp(args.input)
  .rotate()
  .resize({ width: args.max, height: args.max, fit: 'inside', withoutEnlargement: true })
  .png()
  .toBuffer();
const metadata = await sharp(normalized).metadata();
const image = await loadImage(normalized);

console.log(`Compiling ${relative(args.input)} (${metadata.width}x${metadata.height}) -> ${relative(args.output)}`);

const compiler = new OfflineCompiler();
let lastDecile = -1;
await compiler.compileImageTargets([image], (percent) => {
  const decile = Math.floor(percent / 10);
  if (decile > lastDecile) {
    lastDecile = decile;
    console.log(`  ${Math.min(100, decile * 10)}%`);
  }
});

const exported = compiler.exportData();
await mkdir(path.dirname(args.output), { recursive: true });
await writeFile(args.output, Buffer.from(exported));

const { size } = await stat(args.output);
const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(`Target written: ${relative(args.output)} (${(size / 1024).toFixed(0)} KB) in ${seconds}s`);
console.log(`Target dimensions: ${metadata.width}x${metadata.height}`);
