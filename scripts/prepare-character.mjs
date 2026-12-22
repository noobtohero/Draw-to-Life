// Converts a paper drawing (photo or scan) into a transparent character PNG.
// Usage: npm run prepare-character -- --input path/to/drawing.png [--output storage/characters/dino.png]
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { MARKER_CHARACTER, SAMPLE_DRAWING } from '../src/config.js';
import { removePaperBackground } from '../src/image-service.js';

function parseArgs(argv) {
  const args = { input: SAMPLE_DRAWING, output: MARKER_CHARACTER, overrides: {}, debugMask: null };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === '--input' && value) { args.input = path.resolve(value); i += 1; }
    else if (key === '--output' && value) { args.output = path.resolve(value); i += 1; }
    else if (key === '--low' && value) { args.overrides.lowDistance = Number(value); i += 1; }
    else if (key === '--high' && value) { args.overrides.highDistance = Number(value); i += 1; }
    else if (key === '--max-dimension' && value) { args.overrides.maxDimension = Number(value); i += 1; }
    else if (key === '--paper' && value) {
      const hex = value.replace('#', '');
      if (!/^[0-9a-fA-F]{6}$/.test(hex)) throw new Error(`Invalid --paper colour: ${value}`);
      args.overrides.paperColor = {
        r: Number.parseInt(hex.slice(0, 2), 16),
        g: Number.parseInt(hex.slice(2, 4), 16),
        b: Number.parseInt(hex.slice(4, 6), 16),
      };
      i += 1;
    }
    else if (key === '--debug-mask') { args.debugMask = path.resolve(value); i += 1; }
    else throw new Error(`Unknown or incomplete argument: ${key}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const { buffer, maskBuffer, stats } = await removePaperBackground(args.input, args.overrides);

await mkdir(path.dirname(args.output), { recursive: true });
await writeFile(args.output, buffer);
if (args.debugMask) {
  await mkdir(path.dirname(args.debugMask), { recursive: true });
  await writeFile(args.debugMask, maskBuffer);
}

const { r, g, b } = stats.paperColor;
console.log(`Character written: ${path.relative(process.cwd(), args.output)} (${stats.width}x${stats.height})`);
console.log(`Estimated paper colour: rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`);
console.log(`Erased/padded area share: ${(stats.erasedFraction * 100).toFixed(1)}%`);
if (args.debugMask) console.log(`Mask preview written: ${path.relative(process.cwd(), args.debugMask)}`);
