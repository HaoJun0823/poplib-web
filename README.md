# PopLib Web

## Provenance and upstream

- **This archive:** `poplib-web` v0.5.0 (commit `4a84386`), published at
  https://github.com/HaoJun0823/poplib-web.
- **Upstream framework:** [teampopwork/PopLib](https://github.com/teampopwork/PopLib) —
  the cross-platform PopCap SexyAppFramework rewrite (AGPLv3, with Team PopWork's
  modifications and additions under AGPLv3).
- **PopCap origin:** portions of the PopCap Games Framework © 2005-2009 PopCap Games,
  Inc. remain under the PopCap Games Framework License v1.1 (`LICENSE.popcap`,
  `NOTICE`).
- **Bundled decoder:** `assets/libopenmpt/` contains the official precompiled
  libopenmpt 0.8.10 WebAssembly runtime (BSD-3-Clause, with minimp3 / miniz /
  stb_vorbis notices in `LICENSES/libopenmpt/`). It powers `OpenmptMusicPlayer`
  and replaces the BASS-based MO3 playback of the original native framework.
  It is a new dependency, not part of upstream teampopwork/PopLib.
- **License:** AGPL-3.0-only for newly authored port code (`LICENSE`); full scope
  in `LICENSES/README.md`. No original game assets are included.

TypeScript-first experimental compatibility layer for the supplied Team PopWork PopLib
source, with a PixiJS v8 backend. Outputs JavaScript ESM and TypeScript declarations.
This is a compatibility port for classic game preservation, not a complete port.
The project follows upstream AGPLv3 and the PopCap Games Framework License v1.1.
See LICENSE, LICENSE.popcap and LICENSES/README.md for scope.

## 运行

Requires Node.js 20+ and npm.

```sh
npm install
npm test
npm run dev
```

Open http://localhost:5173/ for the procedural sprite / widget demo.
No original game assets are required. `npm run build` emits `dist/index.js` and
`dist/index.d.ts`. The ZIP includes a built `dist/` snapshot so you can inspect the JS.
PixiJS 8.23.0 and TypeScript 5.8.3 are pinned in package.json; run npm install to create
the lockfile. The development server binds only to localhost.

## Example

```ts
import * as PIXI from 'pixi.js';
import { AppBase, PixiRenderer, Widget, Graphics, Color } from 'poplib-web';

class Board extends Widget {
  override Draw(g: Graphics) {
    g.SetColor(new Color(0x78c4bb));
    g.FillRect(0, 0, 120, 60);
  }
}

const renderer = await PixiRenderer.create(PIXI, 640, 480);
document.body.appendChild(renderer.canvas);
const app = new AppBase(renderer);
const board = new Board();
board.Resize(0, 0, 640, 480);
app.mWidgetManager.AddWidget(board);
app.BindInput(renderer.canvas);
app.Start();
```

Import from `./dist/index.js` when using the standalone files, or configure your
bundler/package workspace for `poplib-web` imports.

## Git

The `main` branch carries the original archive history. The repository is published at
https://github.com/HaoJun0823/poplib-web:

```sh
git clone https://github.com/HaoJun0823/poplib-web.git
```

## Current boundaries

- Core unit tests cover rectangles, colors, frame timing, graphics commands, widget
  traversal, basic input and the fixed-step loop.
- The Pixi adapter has a mock-object test, **not** a real GPU/browser integration test.
  The build environment has no cached Pixi dependency; install it locally before running the demo.
- ResourceManager now parses original-style manifests, loads images, merges alpha masks,
  and reads the single-layer ImageFont descriptor dialect. See docs/resources.md.
- Basic image controls and local OGG/AU sound loading have been added. AU mu-law is decoded to PCM WAV.
- Multi-layer fonts, scaling/tag selection, TGA/JPEG2000 decoding, full audio playback validation,
  MemoryImage, modal focus, keyboard, saving, and full API parity are pending.
- Per-draw nearest/linear sampling and advanced clipping precision still require fidelity tests.
- Rotation follows the supplied SDL backend's degree convention. Older SexyAppFramework
  call sites may need a radians-to-degrees compatibility shim. Verify against WinFish.
- Command batches are rebuilt each frame; optimize pooling/caching before heavy games.
- The `SexyAppBase` export is an alias for `AppBase`, not a guarantee of old API compatibility.
- WinFish source was consulted for the API compatibility audit; no original game resources are included.
- Tiled DrawImageBox, Font, single-layer AtlasFont and colored WriteString are implemented.
- The project is community-preservation oriented; AGPL does not prohibit commercial use.
- `private: true` prevents accidental npm publication. See `LICENSES/README.md` for
  upstream acknowledgments and licensing caveats.

See [architecture](docs/architecture.md), [API inventory](docs/api-inventory.md), and [classic compatibility](docs/classic-compatibility.md).

## Upstream acknowledgment

This product includes portions of the PopCap Games Framework, © 2005-2009 PopCap Games, Inc.
All rights reserved. (http://popcapframework.sourceforge.net/).

## Reference backend

An optional `CanvasReferenceRenderer` is provided for offline browser inspection. PixiJS remains the primary renderer. See [reference renderer](docs/reference-renderer.md) for limitations.


## Audio adapters (v0.4.0)

The local resource layer now exports `WebAudioSoundManager` for
decoded sample buffers, 32 bounded voices, master gain, semitone
pitch, short-delay scheduling and group cancellation. Use `Unlock`
from a trusted browser gesture, `SetPaused` and `StopGroup` to
cancel pending effects, and `Dispose` to close the context.

The existing `BrowserSoundManager` remains a media-element
fallback with pitch, master volume and cancellation. The generic
`BrowserMusicPlayer` accepts local intro/loop clip paths, handles
autoplay retry and preserves position on pause. It does not
decode tracker formats itself. `AppBase.ResetTiming` clears the
fixed-step backlog for host focus/visibility changes.

The new unit tests use injected audio doubles; actual audible
browser acceptance remains pending.


## Unicode font fallback (v0.5.0)

`UnicodeFallbackFont` decorates an existing Font with a supplied
`UnicodeGlyphProvider`, preserving whole Latin runs and native
metrics. `BrowserGlyphCache` rasterizes non-ASCII characters using
local system fonts into renderer-owned textures, reusing glyphs
by character, size and outline. It works with both browser
renderers. Use `ResourceManager.SetFontDecorator` to opt in;
call the cache's `Dispose` after stopping drawing and before
destroying the renderer. No font data is bundled. The supplied
tests use injected providers/Canvas doubles; real browser
system-font and GPU acceptance remains separate.

## v0.6.0 — Browser feedback

Preserves the official libopenmpt WASM distribution and its separate licenses. `OpenmptMusicPlayer` recreates its gain node after pause and rejects stale async loads. The fallback font uses 2x glyph rasterization with logical dimensions, and pointer capture is canceled on window blur. DirectoryAssetSource accepts an optional map of authorized File handles to relative paths. See the added lifecycle tests. Real browser audio and typography remain acceptance items.
