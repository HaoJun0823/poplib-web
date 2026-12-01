# Optional Canvas2D reference backend

PixiJS is still the primary backend. `CanvasReferenceRenderer` is an opt-in
browser reference renderer implementing the same draw command interface.
It uses browser Canvas 2D for rectangles, lines, image source rectangles,
tint, mirroring, rotation, clipping and additive blending. Resource loading
now accepts a structural `BrowserImageRenderer` interface rather than a
concrete PixiRenderer class.

Its intended use is to isolate simulation and asset compatibility issues from
Pixi texture/GPU problems, or inspect a built game when Pixi dependencies cannot
be fetched. It is not a claim of exact native or GPU pixel equivalence. The
TypeScript build and 31 existing automated tests pass. Live browser testing
was attempted but localhost navigation was blocked by the environment.
The fallback has not been verified visually in a browser.
