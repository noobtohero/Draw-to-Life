// The ArUco library is CommonJS and assigns to `this` at module scope, which
// breaks when a bundler converts it to an ES module. The library is therefore
// vendored as ES modules in `../vendor/aruco`; only the module boundaries were
// changed, the algorithms are the original MIT licensed code.
import { AR } from '../vendor/aruco/aruco.js';
import { POS } from '../vendor/aruco/posit1.js';

export { AR, POS };
