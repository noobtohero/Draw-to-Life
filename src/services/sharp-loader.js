/**
 * Loads the image library on demand.
 *
 * The library is a native dependency, so a deployment without a working
 * installation must not stop the whole application from starting. Importing it
 * lazily keeps the pages reachable and turns a missing library into a readable
 * error on the routes that actually need image processing.
 */
let sharpModule = null;

export async function loadSharp() {
  if (!sharpModule) {
    const module = await import('sharp').catch((error) => {
      throw new Error('The image library "sharp" is not available on this server.', { cause: error });
    });
    sharpModule = module.default ?? module;
  }
  return sharpModule;
}
