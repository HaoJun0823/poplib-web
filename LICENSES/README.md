# License scope

This project follows the upstream PopLib licensing arrangement.
New TypeScript port code, to the extent the contributors have rights to license
it, is licensed under GNU AGPL version 3 only (see ../LICENSE).
Team PopWork modifications and additions remain under AGPL version 3.
Portions originating in the PopCap Games Framework remain subject to the
complete PopCap Games Framework License v1.1 (see ../LICENSE.popcap).
Retain applicable copyright and attribution notices in source and binary
distribution. The upstream third-party inventory is preserved in ../NOTICE
for provenance; it does not mean every listed native library is shipped here.

## Bundled libopenmpt WebAssembly runtime

`../assets/libopenmpt/` contains the official precompiled libopenmpt 0.8.10
WebAssembly build (https://lib.openmpt.org/libopenmpt/download/). It is licensed
under BSD-3-Clause (see `libopenmpt/license.txt`) and includes minimp3, miniz and
stb_vorbis, whose notices are preserved in `libopenmpt/`. This runtime decodes
MO3 modules in the browser for `OpenmptMusicPlayer`; it is a new dependency and
was not part of upstream teampopwork/PopLib or the PopCap framework.

This is an unofficial preservation and educational project, not affiliated
with PopCap or Team PopWork. The project is intended for non-profit community
maintenance, but this intent does not impose a noncommercial restriction on
rights granted by the licenses. AGPL permits commercial redistribution.

This product includes portions of the PopCap Games Framework, © 2005-2009 PopCap Games, Inc.
All rights reserved. (http://popcapframework.sourceforge.net/).

Upstream: https://github.com/teampopwork/PopLib
Copyright 2025 Team PopWork (upstream modifications and additions).

A complete file-level provenance and license-compatibility audit is still
required before public distribution. No original game assets are included.
