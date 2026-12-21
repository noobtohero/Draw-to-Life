# Vendored ArUco library

`js-aruco2` (version 2.0.0, MIT licence, https://github.com/damianofalcioni/js-aruco2)
is vendored here because the original package is CommonJS and assigns to `this`
at module scope. Bundlers that rewrite CommonJS to ES modules turn that `this`
into `undefined`, which breaks the library when it runs in the browser.

Only the module boundaries were changed:

| File | Change |
| --- | --- |
| `cv.js` | `var CV = CV \|\| {}; this.CV = CV;` → `const CV = {}; export { CV };` |
| `svd.js` | `var SVD = SVD \|\| {}; this.SVD = SVD;` → `const SVD = {}; export { SVD };` |
| `posit1.js` | `var POS = POS \|\| {}; this.POS = POS;` → `const POS = {}; export { POS };` and `require('./svd')` → `import { SVD } from './svd.js'` |
| `aruco.js` | `var AR = {}; var CV = this.CV \|\| require('./cv').CV; this.AR = AR;` → `import { CV } from './cv.js'; const AR = {}; export { AR };` |

The server side keeps using the published package through `createRequire`, so
the marker rendering and the detection in the browser stay in sync.

To update the vendored copy, apply the same four changes to the matching files
of the upstream package.
