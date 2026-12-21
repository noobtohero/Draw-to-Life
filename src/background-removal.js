// Chooses how an opaque drawing's paper background is removed:
// ML segmentation first (mode "auto"), with the paper-colour heuristic as a
// deterministic fallback if the model cannot load, times out or returns junk.
import { BACKGROUND_REMOVAL_MODE, BACKGROUND_REMOVAL_MODES } from './config.js';
import { removePaperBackground } from './image-service.js';
import { removeBackgroundWithMl } from './ml-background-removal.js';

export async function removeBackgroundForExperience(sourceBuffer, options = {}) {
  const mode = options.mode ?? BACKGROUND_REMOVAL_MODE ?? BACKGROUND_REMOVAL_MODES.auto;
  if (!Object.values(BACKGROUND_REMOVAL_MODES).includes(mode)) {
    throw new Error(`Unknown background removal mode: ${mode}`);
  }
  const mlRemover = options.mlRemover ?? removeBackgroundWithMl;
  const heuristicRemover = options.heuristicRemover ?? removePaperBackground;

  if (mode === BACKGROUND_REMOVAL_MODES.heuristic) {
    return heuristicRemover(sourceBuffer);
  }
  try {
    return await mlRemover(sourceBuffer);
  } catch (error) {
    if (mode === BACKGROUND_REMOVAL_MODES.ml) throw error;
    console.warn(`ML background removal unavailable; using paper heuristic: ${error?.message ?? error}`);
    return heuristicRemover(sourceBuffer);
  }
}
