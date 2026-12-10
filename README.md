This is a recreation in HTML / JavaScript of Commodore's 1983 Christmas demo for the
Commodore 64, "Seasons Greetings from Commodore" (the disk image is in `orig/`).

This was mostly converted by Claude.

Unlike the Halloween 128 conversion, the Classic version is a line-by-line port of the
original program: the BASIC driver and its machine-code scenes are rewritten as readable
JavaScript and checked against the original code running in a 6502 emulator. The pictures,
sprites, music data and random snow match the original exactly at every checked point, and
the timing stays within a quarter of a second over the whole 4½-minute program.

## Versions

| Folder | Version | Status |
|---|---|---|
| `classic/` | Faithful recreation of the original C64 program | Done |
| `enhanced/` | Your own music, no border, new animations and scenes | Done |

## To run

Play it online at **https://troz.github.io/C64ChristmasWeb/**. The online Enhanced version
plays the original music; to use your own, download the project and add songs (see below).

Or open `index.html` in a modern web browser (uses canvas and Web Audio) and pick a version,
or open `classic/index.html` directly. Click or press Enter to start; the demo then loops.

Keys: **M** mute, **F** fullscreen.

The picture is the full NTSC frame including the border (384×247), shown with the 0.75:1
pixel shape of a US TV set, as large as the window allows.

## The Enhanced version

- The picture fills the window, without the C64's border.
- Each scene after the intro plays a song from your own music and lasts until it ends. Put
  music in `songs/` and run the script there (see `songs/README.txt`). A bar under the
  picture has play/pause, next, the song's time and title, and a playlist editor; the
  playlist is kept in the browser. Without a song list the original music plays.
- The sales pitch is gone.
- New animations: the intro shows the logo of the browser you are using (or Commodore's), then
  a random one each time round (Commodore, Chrome, Firefox, Edge,
  Opera, Safari) with snow piling up on it; window lights go off and on in the village and
  the city; the tree's lights blink in three patterns; wax drips down the candle; the star
  above the angel twinkles.
- Four new scenes, drawn with the C64's characters and sprites: children sledding down a
  hill, a menorah whose candles are lit one by one, a snowball fight between the two
  children from the Frosty scene, and a yule log fire roaring in a brick fireplace. Without a
  song list they borrow one of the original carols, with at least two scenes between a
  carol's own scene and the new scene that borrows it.

Keys: **Space** pause, **N** next song, **P** playlist, **M** mute, **F** fullscreen.

## What the original does

The disk holds a BASIC program, `COMMODORE DEMO`, and two machine-code files. The BASIC
program shows "PLEASE WAIT" while it loads the other two files, then starts the intro; there
is no precalculation, so this version starts directly with the intro.
The intro is about 8 seconds of wind over a black screen before the snow starts falling on
the Commodore logo. Then come six carols, each with its own picture and animation, and the
sales pitch:

1. Good Christian Men Rejoice (village)
2. Jingle Bells (tree)
3. Silent Night (candle)
4. Rudolph the Red-Nosed Reindeer (city, Santa's sleigh)
5. Angels We Have Heard on High (stained glass window)
6. Frosty the Snowman (snowman, children)
7. "The Commodore 64 ... only $595"

BASIC plays the music one note at a time from tables of SID register values, with empty
FOR...NEXT loops for the note lengths, and calls a machine-code routine after each note to
animate the scene. The Classic version keeps that structure.

## How the timing works

Each ported routine is a JavaScript generator that yields the number of 6502 cycles the
original code would have used. A virtual clock turns cycles into time like an NTSC C64:
1.0227 MHz, less the cycles the VIC-II takes for bad lines and sprites, less the 60 Hz
KERNAL interrupt. BASIC statements are given fixed costs, calibrated from measured C64 BASIC
speed ([bench64](https://github.com/scruss/bench64)). SID register writes are timestamped
with the same clock and played by a software SID in an AudioWorklet, so the music keeps the
original's rhythm, including its unevenness.

## Project layout

```
index.html        landing page
classic/          the Classic version (classic/js/demo.js is the ported program)
enhanced/         the Enhanced version (its own copy of the program, plus music, playlist, logos)
songs/            your music for the Enhanced version, and the scripts that list it
shared/c64/       virtual C64: VIC-II renderer, SID sound chip, clock
shared/data/      assets.js: pictures, sprites, songs and character set (generated)
shared/ui/        page controls and styles
docs/             detokenized BASIC listing and disassembly of the machine code
orig/             the original disk image
tools/            asset extractor, 6502 test harness, comparison, renderer, tests
```

## Tests and tools

The tools run headlessly with [Deno](https://deno.com):

```
deno task test      # run all tests
deno task compare   # compare the port with the original, checkpoint by checkpoint
deno task render    # contact sheets of frames in tools/output/ (add --orig for the original)
deno task extract   # regenerate shared/data/assets.js from the disk image
deno task release 1.0   # build dist/C64ChristmasWeb-1.0.zip for a release
```

The tests run the original program in a 6502 emulator (`tools/harness/`) next to the port
and compare the screen, colours, sprites and VIC-II and SID registers at about 1,200
checkpoints (every scene, every note, and every step of the intro), as well as the timing.
They also check the extracted data against the disk image, and the SID, VIC-II and clock
models on their own.

## Releases

A release zip holds only what is needed to run it: `index.html`, this README, the licence,
`classic/`, `enhanced/`, `shared/` and the `songs/` scripts (not `docs/`, `tools/` or
`orig/`). `deno task release <version>` builds it with `git archive` from the last commit,
so uncommitted changes, your own songs and the generated playlist files are never in it,
and the Mac playlist script stays executable. Attach it to a GitHub release, for example
`gh release create v1.0 dist/C64ChristmasWeb-1.0.zip`; GitHub adds the full source as well.
The complete project, with the tools and tests, is at https://github.com/TroZ/C64ChristmasWeb.

## Licence

The code is under the MIT licence (see `LICENSE`). That does not cover the original demo's
content or the C64 character ROM, below.

## Credits

The original demo is © 1983 Commodore. The character set in `shared/data/assets.js` comes
from the C64 character ROM (taken from the [VICE](https://vice-emu.sourceforge.io/) ROM set).
