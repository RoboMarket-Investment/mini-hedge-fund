# Vendored libraries

Everything here is served from localhost by `hedgefund/server.py`. The page loads nothing from a CDN.

## three.js 0.187.0

| file | what it is |
|------|------------|
| `three.module.min.js` | three.js r187 core as one minified ES module |
| `three.LICENSE.txt` | the MIT license shipped in the npm package, copied unchanged |

- Source: npm package `three@0.187.0` (https://registry.npmjs.org/three/-/three-0.187.0.tgz), project https://github.com/mrdoob/three.js
- License: MIT, Copyright 2010-2026 three.js authors (see `three.LICENSE.txt`). The `@license` header is kept inline at the top of the bundle.
- How it was built: release 0.187.0 no longer ships `build/three.module.min.js`; its `build/three.module.js` imports `./three.core.js`.
  The two files were joined and minified into one self-contained module with esbuild 0.21.5:

  ```
  esbuild package/build/three.module.js --bundle --format=esm --minify --target=es2020 --legal-comments=inline --outfile=three.module.min.js
  ```

  Input SHA-256: `three.module.js` 104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341,
  `three.core.js` 613e370f76638fdef83926642bf256dc9615684922de1ce1f63a8583e5d78578.
  The module exports the same names as `three.module.js` (`import * as THREE from './vendor/three.module.min.js'`).
- No addons (OrbitControls, Line2, ...) are vendored. If one is added later, rewrite its `from 'three'` import to
  `./three.module.min.js` and list it here.
