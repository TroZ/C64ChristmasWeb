/*
 * vic.js - a model of the C64's VIC-II video chip, as far as the demo uses it.
 *
 * The demo only ever uses VIC bank 0 with the default memory setup:
 *   screen RAM $0400-$07E7, sprite pointers $07F8-$07FF, colour RAM $D800,
 *   the character ROM's upper case / graphics set, sprites in RAM.
 * So the model keeps screen RAM, colour RAM and the 47 VIC registers, and
 * renders whole frames (the demo does no mid-frame raster tricks).
 *
 * Supported: standard / multicolour / extended-colour text, standard and
 * multicolour bitmap (unused by the demo), X/Y fine scroll, 38 column and
 * 24 row modes, 8 sprites with X/Y expansion, multicolour, sprite-to-sprite
 * priority and sprite-behind-background priority.
 *
 * The frame is 384x247 (NTSC): a 320x200 display window inside the border.
 */
(function (X) {
  'use strict';

  // VIC-II colours (same palette as the Halloween 128 port).
  const PALETTE = [
    [0, 0, 0], [255, 255, 255], [136, 0, 0], [170, 255, 238],
    [204, 68, 204], [0, 204, 85], [0, 0, 170], [238, 238, 119],
    [221, 136, 85], [102, 68, 0], [255, 119, 119], [51, 51, 51],
    [119, 119, 119], [170, 255, 102], [0, 136, 255], [187, 187, 187],
  ];
  const FRAME_W = 384, FRAME_H = 247;
  const DISP_X = 32, DISP_Y = 23;      // display window position in the frame
  const PAL32 = PALETTE.map(([r, g, b]) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0);

  // NTSC timing (6567R8): 263 lines of 65 cycles.
  const LINES = 263, CYCLES_PER_LINE = 65;
  const FIRST_DISPLAY_LINE = 51;       // raster line of display row 0 (Y scroll 3)

  const vic = {
    PALETTE, FRAME_W, FRAME_H, DISP_X, DISP_Y, LINES, CYCLES_PER_LINE,
    regs: new Uint8Array(64),
    screen: new Uint8Array(1024),   // $0400-$07FF (the last 8 bytes are sprite pointers)
    color: new Uint8Array(1024),    // $D800-$DBFF (low nibble)
    charRom: null,                  // 2048 bytes: upper case / graphics set incl. reversed
    /** Sprite data for a sprite pointer value (block number), or null. */
    spriteData: () => null,
  };

  /** Power-on register values the demo relies on. */
  vic.reset = function () {
    vic.regs.fill(0);
    vic.regs[0x11] = 0x1b;  // text mode, display on, 25 rows, Y scroll 3
    vic.regs[0x16] = 0xc8;  // 40 columns, X scroll 0
    vic.regs[0x18] = 0x15;  // screen $0400, character ROM
    vic.regs[0x20] = 14; vic.regs[0x21] = 6;
    vic.screen.fill(0);
    vic.screen.fill(32, 0, 1000);
    vic.color.fill(14);
  };

  /**
   * CPU cycles left per frame after VIC DMA (bad lines and sprite fetches),
   * used to turn the 6502's cycle counts into real time.
   */
  vic.cpuCyclesPerFrame = function () {
    let stolen = 0;
    const r = vic.regs;
    if (r[0x11] & 0x10) stolen += 25 * 40;                 // bad lines
    for (let n = 0; n < 8; n++) {
      if (r[0x15] & (1 << n)) stolen += ((r[0x17] >> n) & 1 ? 42 : 21) * 2;
    }
    return LINES * CYCLES_PER_LINE - stolen;
  };

  // Per-frame scratch buffers
  const gfxCol = new Uint8Array(320 * 200);
  const gfxFg = new Uint8Array(320 * 200);
  const sprCol = new Int8Array(FRAME_W * FRAME_H);
  const sprNum = new Int8Array(FRAME_W * FRAME_H);

  function renderGraphics() {
    const r = vic.regs;
    const bmm = r[0x11] & 0x20, ecm = r[0x11] & 0x40, mcm = r[0x16] & 0x10;
    const xs = r[0x16] & 7, ys = r[0x11] & 7;
    const bg = [r[0x21] & 15, r[0x22] & 15, r[0x23] & 15, r[0x24] & 15];
    const rom = vic.charRom, scr = vic.screen, colr = vic.color;
    for (let y = 0; y < 200; y++) {
      const gy = y + 3 - ys;
      for (let x = 0; x < 320; x++) {
        const gx = x - xs;
        let c = bg[0], fg = 0;
        if (gx >= 0 && gy >= 0 && gy < 200) {
          const cell = (gy >> 3) * 40 + (gx >> 3);
          const sc = scr[cell], cr = colr[cell] & 15;
          if (bmm) {
            c = bg[0];   // bitmap modes: the demo never uses them; bitmap memory not modelled
          } else {
            const ch = ecm ? sc & 63 : sc;
            const byte = rom ? rom[ch * 8 + (gy & 7)] : 0;
            if (mcm && (cr & 8)) {
              const pair = (byte >> (6 - (gx & 6))) & 3;
              c = pair === 0 ? bg[0] : pair === 1 ? bg[1] : pair === 2 ? bg[2] : cr & 7;
              fg = pair >= 2 ? 1 : 0;
            } else {
              const bit = (byte >> (7 - (gx & 7))) & 1;
              c = bit ? cr : (ecm ? bg[sc >> 6] : bg[0]);
              fg = bit;
            }
          }
        }
        gfxCol[y * 320 + x] = c;
        gfxFg[y * 320 + x] = fg;
      }
    }
  }

  // Sprite pixels are worked out for the whole frame (sprites show in the border too).
  function renderSprites() {
    const r = vic.regs;
    sprCol.fill(-1);
    sprNum.fill(-1);
    const en = r[0x15];
    if (!en) return;
    const m0 = r[0x25] & 15, m1 = r[0x26] & 15;
    for (let n = 7; n >= 0; n--) {            // sprite 0 has the highest priority: drawn last
      if (!(en & (1 << n))) continue;
      const data = vic.spriteData(vic.screen[0x3f8 + n]);
      if (!data) continue;
      const sx = r[n * 2] | (((r[0x10] >> n) & 1) << 8), sy = r[n * 2 + 1];
      const xe = (r[0x1d] >> n) & 1, ye = (r[0x17] >> n) & 1, mc = (r[0x1c] >> n) & 1;
      const col = r[0x27 + n] & 15;
      for (let line = 0; line < 21 << ye; line++) {
        const row = line >> ye;
        const raster = (sy + 1 + line) & 255;
        const fy = raster - FIRST_DISPLAY_LINE + DISP_Y;
        if (fy < 0 || fy >= FRAME_H) continue;
        for (let px = 0; px < 24 << xe; px++) {
          const p = px >> xe;
          const byte = data[row * 3 + (p >> 3)];
          let c = -1;
          if (mc) {
            const pair = (byte >> (6 - (p & 6))) & 3;
            c = pair === 1 ? m0 : pair === 2 ? col : pair === 3 ? m1 : -1;
          } else if ((byte >> (7 - (p & 7))) & 1) c = col;
          if (c < 0) continue;
          const fx = sx - 24 + px + DISP_X;
          if (fx < 0 || fx >= FRAME_W) continue;
          sprCol[fy * FRAME_W + fx] = c;
          sprNum[fy * FRAME_W + fx] = n;
        }
      }
    }
  }

  /** Render the current state into an ImageData-like {data} of FRAME_W x FRAME_H RGBA. */
  vic.render = function (img) {
    const out = new Uint32Array(img.data.buffer, img.data.byteOffset, FRAME_W * FRAME_H);
    const r = vic.regs;
    const border = PAL32[r[0x20] & 15];
    const den = r[0x11] & 0x10;
    if (den) renderGraphics();
    renderSprites();
    // Visible window: 38 column / 24 row modes widen the border.
    const csel = r[0x16] & 8, rsel = r[0x11] & 8;
    const wx0 = csel ? 0 : 7, wx1 = csel ? 320 : 311, wy0 = rsel ? 0 : 4, wy1 = rsel ? 200 : 196;
    for (let fy = 0; fy < FRAME_H; fy++) {
      const y = fy - DISP_Y;
      const yIn = den && y >= wy0 && y < wy1;
      for (let fx = 0; fx < FRAME_W; fx++) {
        const x = fx - DISP_X;
        const i = fy * FRAME_W + fx;
        if (!yIn || x < wx0 || x >= wx1) { out[i] = border; continue; }  // border covers sprites
        const g = y * 320 + x;
        const s = sprCol[i];
        out[i] = PAL32[s >= 0 && !(gfxFg[g] && ((r[0x1b] >> sprNum[i]) & 1)) ? s : gfxCol[g]];
      }
    }
  };

  vic.reset();
  X.vic = vic;
})(globalThis.XMAS = globalThis.XMAS || {});
