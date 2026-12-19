// Builds the generated assets for an uploaded drawing experience:
// transparent character PNG, theme derived from the character, unified
// artwork (character + secret tracking marker), and the compiled MindAR target.
// Runs in a child process (see experience-queue.js) because MindAR's pure-JS
// feature extraction takes tens of seconds.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { loadImage } from 'canvas';
import { OfflineCompiler } from 'mind-ar/src/image-target/offline-compiler.js';
import { EXPERIENCE_STATUS, SOURCE_KINDS } from './config.js';
import { experiencePaths, getExperience, updateExperience } from './experience-store.js';
import { removeBackgroundForExperience } from './background-removal.js';
import { createTargetArtworkPng, markerLabelFromId, markerSeedFromId } from './marker-service.js';
import { extractThemeFromCharacter } from './theme-service.js';

const GENERIC_PREPARE_ERROR = 'We could not prepare this drawing. Please try uploading it again.';
const NO_FOREGROUND_ERROR = 'No drawing was detected on the paper. Try a darker drawing or a more even photo.';

// Error messages that are safe and useful to show to the uploader.
function publicErrorMessage(error) {
  if (error?.name === 'ExperienceValidationError') return error.message;
  if (typeof error?.message === 'string' && error.message.startsWith('No foreground detected')) {
    return NO_FOREGROUND_ERROR;
  }
  return GENERIC_PREPARE_ERROR;
}

function reportProgress(percent, onProgress) {
  if (typeof onProgress === 'function') onProgress(Math.max(0, Math.min(100, percent)));
}

export async function compileMarkerTarget(markerPng, onProgress) {
  const image = await loadImage(markerPng);
  const compiler = new OfflineCompiler();
  await compiler.compileImageTargets([image], (percent) => {
    reportProgress(percent, onProgress);
  });
  reportProgress(100, onProgress);
  return Buffer.from(compiler.exportData());
}

export async function buildExperience(id, {
  onProgress,
  compileTarget = compileMarkerTarget,
  removeBackground = removeBackgroundForExperience,
} = {}) {
  const record = await getExperience(id);
  if (!record) throw new Error('Experience not found');
  const paths = experiencePaths(id);

  await updateExperience(id, { status: EXPERIENCE_STATUS.preparing, error: null });

  try {
    const source = await readFile(paths.drawing);

    let characterBuffer;
    if (record.sourceKind === SOURCE_KINDS.transparent) {
      characterBuffer = source;
    } else {
      ({ buffer: characterBuffer } = await removeBackground(source));
    }
    await mkdir(path.dirname(paths.character), { recursive: true });
    await writeFile(paths.character, characterBuffer);
    const theme = await extractThemeFromCharacter(characterBuffer);

    // The marker file is now the unified target artwork: character blended
    // into the themed tracking pattern, compiled and printed as one image.
    const markerPng = await createTargetArtworkPng({
      seed: markerSeedFromId(id),
      label: markerLabelFromId(id),
      theme,
      characterImage: characterBuffer,
    });
    await mkdir(path.dirname(paths.marker), { recursive: true });
    await writeFile(paths.marker, markerPng);

    const metadata = await sharp(markerPng).metadata();
    const target = await compileTarget(markerPng, (percent) => reportProgress(percent, onProgress));
    await mkdir(path.dirname(paths.target), { recursive: true });
    await writeFile(paths.target, target);

    return await updateExperience(id, {
      status: EXPERIENCE_STATUS.ready,
      error: null,
      targetAspect: metadata.width / metadata.height,
      theme,
    });
  } catch (error) {
    try {
      await updateExperience(id, {
        status: EXPERIENCE_STATUS.failed,
        error: publicErrorMessage(error),
        targetAspect: null,
      });
    } catch {
      // The record may have disappeared; preserve the original build error.
    }
    throw error;
  }
}
