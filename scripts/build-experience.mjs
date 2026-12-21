// Child-process entry point for building one uploaded experience.
// Usage: node scripts/build-experience.mjs <experience-id>
import { buildExperience } from '../src/experience-builder.js';
import { isValidExperienceId } from '../src/experience-store.js';

const id = process.argv[2];
if (!isValidExperienceId(id)) {
  console.error('Usage: node scripts/build-experience.mjs <experience-id>');
  process.exit(1);
}

let lastLoggedDecile = -1;
try {
  await buildExperience(id, {
    onProgress: (percent) => {
      const decile = Math.floor(percent / 10);
      if (decile > lastLoggedDecile) {
        lastLoggedDecile = decile;
        console.log(`  ${Math.min(100, decile * 10)}%`);
      }
    },
  });
  console.log(`Experience ${id} ready`);
} catch (error) {
  console.error(error?.stack ?? String(error));
  process.exit(1);
}
