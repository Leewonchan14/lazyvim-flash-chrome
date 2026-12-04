# Vendored browser libraries

Pinned UMD/IIFE builds copied from npm. Loaded locally; no runtime CDN or remote code.

- `preact.umd.js`, `preact-hooks.umd.js` — preact 10.27.2 (MIT), hooks 10.27.2 (MIT).
- `htm.umd.js` — htm 3.1.1 (MIT).
- `tabbable.umd.js` — tabbable 6.2.0 (MIT), exposes `globalThis.tabbable`.
- License texts: `LICENSE.preact`, `LICENSE.htm`, `LICENSE.tabbable`.

Used by the options page UI and the link-hint candidate collector. Vendor builds are tracked so the
extension still loads without a build step.
