# Saturn Patcher

A web patcher for Loren Vanderbilt III's Sega Saturn ports. Drop in a disc image of your own copy of the original game (or of each of its discs) and download
the Saturn disc (ISO or BIN, and CUE, in a zip with a README). Everything happens in your browser: your files are never uploaded, and this
repo holds no game data.

| Game | Original |
|---|---|
| Sewer Shark (`?game=sewershark`) | Sewer Shark for the 3DO |
| Night Trap (`?game=nighttrap`) | Night Trap for the 3DO, both discs |

It reads CHD (version 5: LZMA, deflate and FLAC, not Zstandard), BIN/CUE and ISO images.

## How it fits together

- `index.html` is the page. `?game=<id>` picks the game; with no game it lists them.
- `patcher.js` is the engine: it opens the disc image, finds the files on a 3DO disc, puts the Saturn disc together piece by piece
  (it never holds the whole disc in memory) and makes the zip. Everything made is checked by CRC-32, the whole disc too.
- `chd.js` reads CHD files.
- `games.js` holds each game's wording. Edit it by hand.
- `games/<id>/convert.js` makes the port's own files (script, pictures, sounds) from the original disc's.
- `games/<id>/patchdata.js` is one release's data: the port's program, the Saturn disc's own sectors, checksums and positions. The game's
  `tools/release.py` writes it; don't edit it.
- `tools/satpatcher.py` is what each game's `release.py` imports (this repo sits next to theirs). It also makes the page for one
  game as a single HTML file that works offline.

## Testing

Needs Node 22 or later. It patches each disc image given and compares the result with our own build, byte for byte:

```
node tools/test.js sewershark ../ss-saturn/saturn/game/sewershark.iso "Sewer Shark (USA).chd"
node tools/test.js nighttrap ../nt-saturn/out/sdcard/NIGHTTRAP "Night Trap (Disc 1).bin" "Night Trap (Disc 2).bin"
```
