// Child-process entry point for generating the optional AI idle animation.
// Usage: node scripts/animate-experience.mjs <experience-id>
import { generateExperienceAnimation } from '../src/animation-service.js';
import { isValidExperienceId } from '../src/experience-store.js';

const id = process.argv[2];
if (!isValidExperienceId(id)) {
  console.error('Usage: node scripts/animate-experience.mjs <experience-id>');
  process.exit(1);
}

try {
  const started = Date.now();
  await generateExperienceAnimation(id);
  console.log(`AI animation ready for ${id} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
} catch (error) {
  console.error(error?.stack ?? String(error));
  process.exit(1);
}
