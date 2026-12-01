# Resource system (v0.2.0)

## Upstream references

- PopLib resources/resourcemanager.cpp; readwrite/descparser.cpp; graphics/imagefont.cpp.
- WinFish source/SexyAppFramework/ResourceManager.cpp:
  lines 169–207 (resource IDs), 271–379 (image attributes),
  384–440 (font attributes), 445–457 (defaults),
  628–704 (alpha grid/explicit alpha), 850–922 (font loading).
- WinFish source/ImageLib/ImageLib.cpp:1554–1665 (extension probing and automatic alpha).

## Web API

```ts
const source = new DirectoryAssetSource(files); // FileList from webkitdirectory
const loader = createBrowserImageLoader(source, renderer);
const resources = new ResourceManager(loader);
if (!await resources.ParseResourcesFile('properties/resources.xml')) {
  throw new Error(resources.GetErrorText());
}
if (!await resources.LoadResources('Init')) {
  throw new Error(resources.GetErrorText());
}
const image = resources.GetImageThrow('IMAGE_EXAMPLE');
```

`LoadResources`, `LoadImage`, `LoadFont`, `LoadSound` are asynchronous.
Lookups after successful loading are synchronous. Resource group operations are
serialized. Load failure preserves already loaded entries, but does not mark the
group loaded. The caller can retry, or delete resources before trying again.
`!program` resources are skipped by group loading and can be registered with
ReplaceImage/ReplaceFont/ReplaceSound. `!ref:` font references must already be loaded.
Sound entries are parsed; supply a SoundLoader adapter for numeric sound IDs.
No adapter means explicit failure, not silent success.

## Fidelity

- `SetDefaults` persists across groups as in the supplied C++ parser.
- IDs are unique by resource type; resource names are case sensitive.
- Local file paths are matched case-insensitively, as on the original Windows target.
- Supports comments, XML entities, quoted attributes and legacy valueless flags;
  rejects DTDs and external entities. Only resource-manifest XML, not a general parser.
- Resolves rows, cols, anim, framedelay, begindelay, enddelay, perframedelay, framemap.
- Automatic prefix/suffix masks use the blue component as replacement alpha.
  Explicit alpha and alpha grid enforce matching dimensions. Alpha-only assets
  receive the supplied alphacolor (default white). Existing automatic mask
  size mismatches are ignored, matching the native loader.
- Browser decoding currently supports browser-native PNG, JPEG, GIF (first frame)
  and WebP. TGA/J2K/JP2 are diagnosed rather than silently replaced.
- Canvas round trips can differ from the native pixel decoder, particularly
  hidden RGB under transparency and color profiles; real browser comparison is pending.
- ImageFont implements one layer, definitions, glyph rects, widths, offsets,
  baseline, spacing, kerning, and native point size; no multi-layer effects,
  tag selection, scaling, color add/mult, char map, or dynamic point-size updates.
  Unsupported descriptor commands throw with the filename and command.
- Native flags such as nopal, ddsurface, nobits and variant are retained as
  attributes but do not recreate native memory/palette/cache behavior. Images
  are loaded independently, not shared by C++ SharedImageRef.
- `DeleteResources` logically removes group resources; image allocations are
  deliberately retained until `Dispose` because duplicated fonts can share
  images. Stop rendering or clear the stage before disposal. Sound ownership
  and immediate per-group GPU reclamation remain future work.
- This release does not ship game resources.

## Verification

`npm test`: 26 automated tests, including synthetic resource fixtures.
Optional source-based verification (Pillow required):

```sh
python3 tools/check_upstream_fixtures.py ../PopLib-master.zip
```

Verified against the provided archive: 4 groups, 53 resource definitions, all
four shipped font descriptors and their actual atlas pixels parsed and loaded
through a CPU recording-image factory. This is not browser/GPU validation.
The WinFish ZIP has no original game resource manifest or game artwork.

## Background-colored masks

Alpha-only resources load as white RGB plus the decoded alpha channel by design.
Some games use those resources as the alpha of a cropped background, rather than
as drawable white sprites. After loading both resources, call
`await manager.ReplaceImageWithBackgroundMask(maskId, backgroundId, x, y)`.
The derived texture takes RGB from the intersecting background region and alpha
from the decoded mask; draw it at that intersection's top-left corner. The
manager owns both the old and derived images until `Dispose()`. This operation
does not rely on renderer-specific texture readback and works with both renderers.

`composeBackgroundMask` provides the pure RGBA operation for other consumers.
