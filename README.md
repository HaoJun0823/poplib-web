# PopLib Web

A TypeScript compatibility layer for classic PopCap-style games. PopLib Web provides a source-guided subset of the PopLib / SexyAppFramework API with browser rendering, local resource loading, widgets, fonts and audio.

[简体中文](README.zh-CN.md) · [WinFish Web](https://github.com/HaoJun0823/winfish-web) · [Architecture](docs/architecture.md) · [API inventory](docs/api-inventory.md)

The primary consumer is WinFish Web. This is a compatibility port, not a complete replacement for every native PopLib API.

## Features

| Area | Implemented |
| --- | --- |
| Core | Math primitives, fixed-step AppBase loop, widget tree, focus and pointer input |
| Graphics | Ordered draw commands, clipping, tinting, additive blending, atlas cels and tiled images |
| Rendering | PixiJS v8 primary backend, Canvas 2D reference backend, recording renderer for tests |
| Resources | Original-style XML manifests, image/alpha-mask loading, bitmap-font descriptors, local directory files |
| Fonts | Unicode fallback using local system fonts, cached high-resolution glyph textures, original Latin metrics |
| Audio | Local OGG/AU samples, Web Audio voice groups and cancellation, intro/loop clips, original MO3 decoding with libopenmpt WASM |

The audio runtime can load its files from a hosted application or accept embedded WASM bytes and a script URL for standalone HTML clients. The existing request-generation, pause and resume behavior is retained.

## Quick start

Requires Node.js 20+ (22 recommended for CI), npm and Git.

```sh
git clone https://github.com/HaoJun0823/poplib-web.git
cd poplib-web
npm ci
npm test
npm run dev
```

Open <http://127.0.0.1:5173/> (or localhost as printed by the dev server). The procedural demo does not need any original game assets. `npm run build` produces ESM JavaScript, `.d.ts` declarations and copies the bundled decoder into `dist/assets/libopenmpt/`.

The package is private to prevent accidental npm publication. Use a pinned Git submodule or a local package dependency; WinFish Web builds the framework before the game.

## Minimal example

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

For a direct browser ESM setup, resolve `poplib-web` to `dist/index.js` with an import map. For CPU inspection, substitute `CanvasReferenceRenderer`; `RecordingRenderer` records the same commands without a GPU.

## Local audio and standalone HTML

`OpenmptMusicPlayer` decodes the player's local MO3 modules through libopenmpt. Call `Prepare()` and `Unlock()` from the application startup flow, with the audio context created during a trusted gesture. The optional fourth constructor argument can be a runtime directory URL (default `/framework/assets/libopenmpt/`) or:

```ts
const runtime = {
  scriptUrl: URL.createObjectURL(new Blob([decoderJs], { type: 'text/javascript' })),
  wasmBytes: new Uint8Array(decoderWasm),
};
const music = new OpenmptMusicPlayer(audioContext, source, onError, runtime);
await music.Prepare();
```

Here `decoderJs` and `decoderWasm` are the bytes of the existing bundled runtime, and `source` is a `DirectoryAssetSource`. Reuse the runtime for the page lifetime. The player streams PCM via Web Audio; resume restarts the current intro/loop segment rather than promising exact sample-position continuity. `BrowserMusicPlayer` remains available for local prepared clips. Stop drawing and dispose of audio, glyph and image resources before destroying the renderer.

## Development and compatibility

```sh
npm test
npm run build
```

Tests cover core draw commands and input, resource parsing, Unicode fallback, audio state transitions and the mock Pixi adapter. They do not replace real browser/GPU/audio acceptance.

- The native API is only partially implemented. Multi-layer fonts, advanced image formats and exact per-draw sampling/clipping remain limited.
- Rotation uses degrees to match the audited SDL backend; other native callers may need a conversion.
- Draw command batches are rebuilt each frame. Benchmark heavy scenes before expanding scope.
- `SexyAppBase` is an alias for `AppBase`, not a guarantee of full native ABI/API compatibility.

See [resources](docs/resources.md), [classic compatibility](docs/classic-compatibility.md), [reference renderer](docs/reference-renderer.md), [roadmap](docs/roadmap.md), and [API inventory](docs/api-inventory.md).

## Provenance and licenses

- [teampopwork/PopLib](https://github.com/teampopwork/PopLib): upstream cross-platform PopCap framework rewrite; Team PopWork modifications under AGPLv3.
- Newly authored web compatibility code: AGPL-3.0-only ([LICENSE](LICENSE)).
- PopCap Games Framework portions: PopCap Games Framework License v1.1 ([LICENSE.popcap](LICENSE.popcap), [NOTICE](NOTICE)).
- Bundled libopenmpt 0.8.10 WebAssembly runtime: BSD-3-Clause and bundled dependency notices, see [LICENSES](LICENSES/README.md).

No original game assets are included. The decoder is a separate browser dependency, not upstream PopLib code. See the license inventory for exact scope.

This product includes portions of the PopCap Games Framework, © 2005–2009 PopCap Games, Inc. All rights reserved. (<http://popcapframework.sourceforge.net/>).
