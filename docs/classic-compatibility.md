# Classic WinFish compatibility milestone

## Changes

- ResourceManifest accepts unquoted attribute values in addition to normal XML,
  as required by the original game's resources.xml.
- Resource animation maps accept -1 as a non-drawing sentinel.
- ButtonWidget, ButtonListener, DialogButton and HyperlinkWidget support the
  original image-backed control conventions and basic pointer capture.
- WidgetManager refreshes hover at the actual pointer-up position, before sending
  the button release. A release outside the widget does not activate it.
- BrowserSoundManager uses local object URLs for sound files and converts Sun AU
  G.711 mu-law audio to signed PCM WAV. The actual game archive uses mono mu-law
  AU for 15 effects and OGG for the remaining sounds.

## Verified

31 framework automated tests pass. The separate winfish-web repository's
optional original-resource audit passed 326/326 definitions (images/fonts
decoded with Pillow; sound file existence checked), all 15 AU files converted,
and classic title-to-selector recording-renderer navigation.

## Boundaries

- Image/GPU output is still unverified in real PixiJS/browser execution in the
  build environment. The PixiJS dependency was not available in the npm cache.
- The control implementation covers the states used by the first screens; it
  does not yet reproduce full focus, keyboard navigation, native dialogs,
  alpha transitions for all controls, or editing widgets.
- The sound adapter uses HTMLAudioElement, not a full emulation of the original
  BASS or SoundInstance API. Browser decoding and playback still need testing.
- MO3 module music, full audio mixing, looping and native audio behavior remain
  pending.
- The original assets and source archives are never bundled.
