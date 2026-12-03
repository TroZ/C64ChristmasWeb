/*
 * demo.js - "Seasons Greetings from Commodore" (Commodore 64, 1983),
 * ported from the original 6502 machine code and BASIC driver.
 *
 * The original is a BASIC program ("COMMODORE DEMO") that loads two machine
 * code files and then, for each carol, calls a scene routine and plays the
 * song note by note from BASIC, pausing with empty FOR...NEXT loops. After
 * every note it calls the scene's animation hook (snow falling, flame
 * flickering, Santa flying...). See docs/COMMODORE-DEMO.bas and
 * docs/disassembly.asm; original addresses are given in [brackets].
 *
 * Every routine is a generator that yields the CPU cycles the original code
 * would take (see shared/c64/clock.js), so timing follows the real machine.
 * Cycle counts are worked out from the 6502 code, per loop iteration.
 */
(function (X) {
  'use strict';
  const { vic, sid, clock, assets } = X;
  const S = vic.screen;      // screen RAM $0400 (1000 cells + sprite pointers at 1016)
  const C = vic.color;       // colour RAM $D800
  const V = vic.regs;        // VIC-II registers $D000
  const SPRPTR = 0x3f8;      // sprite pointers $07F8 = S[SPRPTR + n]

  const sidW = (reg, val) => sid.write(reg, val & 255, clock.time);

  vic.charRom = assets.chargen;
  vic.spriteData = (p) => assets.sprites[p] || null;

  // ---------------------------------------------------------------------------
  // BASIC timing. These are estimates for C64 BASIC V2 (in CPU cycles); an empty
  // FOR...NEXT iteration is calibrated from bench64 (40468 "NEXT I" loops take
  // 60 s on an NTSC C64; "NEXT" without a variable name on the same line is a
  // little quicker).
  // ---------------------------------------------------------------------------
  const BASIC = {
    NEXT: 1300,       // one iteration of FOR Y=1 TO J:NEXT
    FOR: 1500,        // FOR Y=1 TO J (set up the loop)
    SYS_VAR: 1500,    // SYS(S1) / SYS(S2)
    SYS_NUM: 2300,    // SYS51973 (parsing a 5 digit number)
    IF: 900,          // IFK>0THEN
    LOOP_TEST: 2800,  // IFPEEK(MARK)=0THEN860 (incl. searching for line 860)
    POKE: 1800,       // POKE address,value
    GOSUB: 1200,      // GOSUB 800 / RETURN, assignments in lines 5x0
    PRINT: 1500,
  };
  X.BASIC_COST = BASIC;

  // ---------------------------------------------------------------------------
  // Random numbers: the original reads SID voice 3's noise output ($D41B).
  // A 23-bit LFSR like the SID's noise generator stands in for it.
  // ---------------------------------------------------------------------------
  let lfsr = 0x7ffff8;
  function rnd() {
    for (let i = 0; i < 8; i++) {
      const b = ((lfsr >> 22) ^ (lfsr >> 17)) & 1;
      lfsr = ((lfsr << 1) | b) & 0x7fffff;
    }
    return lfsr & 0xff;
  }
  X.seedRandom = (seed) => { lfsr = (seed & 0x7fffff) || 0x7ffff8; };

  // ---------------------------------------------------------------------------
  // The original's variables, with the values they have on disk. They are not
  // reset when the demo loops, just like on the C64.
  // ---------------------------------------------------------------------------
  const st = {
    // intro snow
    flakesPerRow: 0,      // [$C650] new flakes per falling step
    windFlakes: 12,       // [$C64F] flakes blown in from the left per wind step
    groundChar: 0,        // [$CAD6] character piled up on the bottom row
    burstFlakes: 1,       // [$C7B4]
    settleSteps: 16,      // [$C9E4]
    cutoff: 0,            // [$CAD2/3] filter cutoff (11 bits)
    // the intro's step engine [$C9FF]: counters / switches
    steps: 0,             // [$CA00] steps left to run
    snowSteps: 0,         // [$CA08] steps that also make snow fall
    fallsPerStep: 0,      // [$CA15] extra falls per step
    windSteps: 0,         // [$CA28] steps with wind
    sweepUpSteps: 0,      // [$CA32] steps that raise the filter cutoff
    sweepUpRate: 0,       // [$CA52] cutoff increments per step - 1
    sweepDownSteps: 0,    // [$CA65]
    sweepDownRate: 0,     // [$CA88]
    stepDelay: 0,         // [$CA9E] switch: delay after each step
    stepDelayLen: 0,      // [$CAA8] its length
    // delays
    delayLong: 8,         // [$C322] delay1 length (x 256 loops)
    delayShortLo: 1,      // [$C3A2] delay2: first pass
    delayShortHi: 8,      // [$C3A7] delay2: passes
    // screen effects
    spiralChar: 0xa0,     // [$C517] character the spiral fills with
    revealFill: 0,        // [$C1E2] 0 = picture, $FF = random colour blocks, else block colour
    revealCount: 1000,    // [$C1E3/4] cells per random reveal call
    probeDir: 0,          // [$C1EA] alternates the search direction for a free cell
    snowColumn: 27,       // [$C65C] index into SNOW_COLUMNS
    snowFlakes: 5,        // [$C651] flakes per scene snow step
    savedD011: 0x1b,      // [$C65D]
    savedD016: 0xc8,      // [$C65E]
    // per-note hooks
    hook: null,           // [$CB05] JMP target called from BASIC after each note
    rudolphPhase: 0,      // [$98AB]
    sleigh: [0, 0],       // [$9AC8/9, $9ACA/B] X of reindeer and of sleigh (9 bits)
    salesLine: 0,         // [$9690] offset in SALES_TEXT
    salesFlash: 0,        // [$9693] colour of the price line
  };
  X.state = st;

  // Picture being drawn by the reveal effects [$C0BA]
  let picture = null;
  const drawn = new Uint8Array(1000);  // the original kept this in bit 7 of the picture's colours

  // A counter in the style the original uses for its hooks:
  //   LDA #n / BEQ act / DEC n / BPL skip / act: n = reload ...
  class Every {
    constructor(value, reload) { this.value = value; this.reload = reload; }
    tick() {
      if (this.value !== 0) {
        this.value = (this.value - 1) & 255;
        if (this.value < 128) return false;
      }
      this.value = this.reload;
      return true;
    }
  }
  const counters = {
    village: new Every(0x00, 0xff),       // [$CB4B, $CB54]
    candle: new Every(0x00, 0xff),        // [$CCCD, $CCD6]
    kid2: new Every(0x40, 0xff),          // [$CDD2, $CDDB]
    kid1: new Every(0x01, 0xff),          // [$CDF9, $CE02]
    snowman: new Every(0x00, 0xff),       // [$CE18, $CE21]
    tree: new Every(0x00, 0xff),          // [$CF46, $CF4F]
    sales: new Every(0x02, 0xff),         // [$9575, $9586]
  };

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  /** Delay loop [$C31C]: about delayLong x 256 x 9 cycles. */
  function* delayLong(n = st.delayLong) {
    if (n === 0) { yield 17; return; }
    yield 20 + 2294 + 9 * n - 1 + (n - 1) * 2303;
  }

  /** Delay loop [$C3A1]: delayShortLo + 256 x (delayShortHi - 1) loops. */
  function* delayShort() {
    const lo = st.delayShortLo, hi = st.delayShortHi;
    if (hi === 0) { yield 17; return; }
    yield 14 + (lo || 256) * 9 - 1 + (hi - 1) * (9 + 2303) + 8 + 6;
  }

  /** Silence voices [$CBBC]: writes PEEK(0) ($2F, the 6510 port direction register). */
  function silence() {
    for (const r of [0x00, 0x01, 0x02, 0x07, 0x08, 0x0e, 0x0f]) sidW(r, 0x2f);
    return 60;
  }

  /** KERNAL PRINT CHR$(147): clear the screen. */
  function* clearScreen() {
    S.fill(32, 0, 1000);
    C.fill(textColor, 0, 1000);
    yield 18000;
  }
  let textColor = 14;   // $0286, the KERNAL's current text colour

  /** KERNAL PLOT + CHROUT: print one PETSCII character at (row, col). */
  function printAt(row, col, petscii) {
    let sc = -1;
    if (petscii >= 0x20 && petscii < 0x40) sc = petscii;
    else if (petscii >= 0x40 && petscii < 0x60) sc = petscii - 0x40;
    if (sc >= 0) {
      const i = row * 40 + col;
      if (i >= 0 && i < 1000) { S[i] = sc; C[i] = textColor; }
    }
    return 400;   // PLOT ~150 + CHROUT ~250 cycles
  }

  // ---------------------------------------------------------------------------
  // INTRO: snow and the Commodore logo [$C660]
  // ---------------------------------------------------------------------------

  /** Filter cutoff registers from st.cutoff [$C998]. */
  function setCutoff() {
    const lo = st.cutoff & 255, hi = st.cutoff >> 8;
    sidW(0x15, lo << 5);
    sidW(0x16, (hi << 5) | (lo >> 3));
    return 70;
  }

  /**
   * One step of falling snow in the intro [$C2E4 -> $CAB8, $C2EE, $C2B2]:
   * flakes reaching the bottom pile up, every row moves down one line, and a
   * new row of random flakes appears at the (hidden) top.
   */
  function* introSnowFall() {
    let cycles = 11 + 9 + 5 + 459;
    for (let x = 40; x >= 0; x--) {              // row 23 -> pile on row 24
      if (S[0x397 + x] !== 32) { S[0x3bf + x] = st.groundChar; cycles += 22; } else cycles += 14;
    }
    S.copyWithin(40, 0, 920);                    // rows 0-22 down to 1-23
    cycles += 13706;
    V[0x11] &= 0xf8;
    S.fill(32, 0, 40);
    yield cycles;
    cycles = 0;
    for (let n = 0; n !== st.flakesPerRow; n = (n + 1) & 255) {
      cycles += 10;
      let r;
      while ((r = rnd() & 0x3f) >= 40) cycles += 11;
      S[r] = 0x2e;
      cycles += 10 + 19;
    }
    yield cycles + 11;
    yield* delayLong();
  }

  /**
   * Wind [$C381]: every row except the bottom one moves right one column,
   * and new flakes blow in at the left edge [$C335].
   */
  function* introWind() {
    for (let row = 23; row >= 0; row--) S.copyWithin(row * 40 + 1, row * 40, row * 40 + 39);
    V[0x16] &= 0xf8;
    for (let row = 24; row >= 0; row--) S[row * 40] = 32;
    let cycles = 19344 + 3 + 20 + 825;
    for (let n = 0; n !== st.windFlakes; n = (n + 1) & 255) {
      cycles += 10;
      let r;
      while ((r = rnd() & 0x3e) >= 0x30) cycles += 11;
      S[(r >> 1) * 40] = 0x2e;
      cycles += 10 + 37;
    }
    yield cycles + 11;
    yield* delayShort();
  }

  /** 16-bit increment / the original's slightly odd decrement of the cutoff. */
  function cutoffUp() { st.cutoff = (st.cutoff + 1) & 0xffff; }
  function cutoffDown() {
    let lo = st.cutoff & 255, hi = st.cutoff >> 8;
    lo = (lo - 1) & 255;
    if (lo === 0) { lo = 255; hi = (hi - 1) & 255; }   // DEC lo / BNE / DEC lo / DEC hi
    st.cutoff = (hi << 8) | lo;
  }

  /**
   * The intro's step engine [$C9FF]. Each step can make snow fall, blow wind,
   * sweep the wind sound's filter up or down, and wait. The counters in `st`
   * say for how many of the remaining steps each part runs.
   */
  function* runSteps() {
    while (st.steps !== 0) {
      st.steps--;
      yield 13;
      if (st.snowSteps) {
        const save = st.fallsPerStep;
        for (;;) {
          yield 9;
          yield* introSnowFall();
          if (!st.fallsPerStep) break;
          st.fallsPerStep--;
          yield 11;
        }
        st.fallsPerStep = save;
        st.snowSteps = (st.snowSteps - 1) & 255;
        yield 14;
      }
      if (st.windSteps) { yield 12; yield* introWind(); st.windSteps--; }
      if (st.sweepUpSteps) {
        const save = st.sweepUpRate;
        let n = 0, finished = false;
        for (;;) {
          if (st.cutoff === 0x180) break;          // at the top: leaves the counters as they are
          cutoffUp(); n++;
          if (st.sweepUpRate === 0) { finished = true; break; }
          st.sweepUpRate--;
        }
        if (finished) { st.sweepUpSteps--; st.sweepUpRate = save; }
        yield 20 + n * 31;
      }
      if (st.sweepDownSteps) {
        const save = st.sweepDownRate;
        let n = 0;
        for (;;) {
          if (st.cutoff !== 0x4b) cutoffDown();
          n++;
          if (st.sweepDownRate === 0) break;
          st.sweepDownRate--;
        }
        st.sweepDownSteps--; st.sweepDownRate = save;
        yield 20 + n * 30;
      }
      yield setCutoff();
      if (st.stepDelay) { yield 28; yield* delayLong(st.stepDelayLen); }
      yield 3;
    }
    yield 5;
    checkpoint('step');
  }

  /** [$C9E3]: let the snow settle for st.settleSteps steps. */
  function* settle() {
    st.steps = st.snowSteps = st.settleSteps;
    yield* runSteps();
  }

  /** [$C7B3]: burstFlakes steps with that many new flakes each, then let them fall. */
  function* snowBurst() {
    st.flakesPerRow = st.burstFlakes;
    st.steps = st.burstFlakes; st.snowSteps = st.burstFlakes;
    yield* runSteps();
    st.flakesPerRow = 0;
    yield* settle();
  }

  /** [$C9BE] more snow (doubles, up to 37 flakes per row) / [$C9D2] less snow. */
  function* moreSnow() {
    st.flakesPerRow = Math.min(st.flakesPerRow * 2, 0x25);
    yield* settle();
  }
  function* lessSnow() {
    const n = (st.flakesPerRow - 6) & 255;
    st.flakesPerRow = n & 0x80 ? 3 : n;
    yield* settle();
  }

  // The logo parts rise out of the snow one pixel at a time.
  const raiseLogoTop = () => { V[0x0b]--; V[0x0d]--; };     // [$C8E9] sprites 5 and 6
  const raiseLogoBase = () => { V[0x07]--; V[0x09]--; };    // [$C8D6] sprites 3 and 4

  function* intro() {
    V[0x20] = 0; V[0x21] = 0;
    yield* clearScreen();
    // Wind: filtered noise on voice 1 (band pass, voice 3 off, volume 15)
    sidW(0x17, 0x01); sidW(0x18, 0xaf); sidW(0x04, 0x80);
    sidW(0x00, 0x10); sidW(0x01, 0x27); sidW(0x05, 0xd3); sidW(0x06, 0xfe);
    st.cutoff = 0x004b;
    yield setCutoff();
    yield 400;                                    // [$C223] row address table
    // [$C256] voice 3 noise for random numbers; 24 rows / 38 columns, no scroll;
    // colour RAM white (all but the last cell)
    sidW(0x12, 0x80); sidW(0x0f, 0x14);
    st.savedD011 = V[0x11]; V[0x11] &= 0xf0;
    st.savedD016 = V[0x16]; V[0x16] &= 0xf0;
    C.fill(1, 0, 999);
    yield 15000;

    // The Commodore logo: 7 sprites, behind the snow
    st.groundChar = 0x6f;
    for (let n = 0; n < 7; n++) S[SPRPTR + n] = 0x84 + n;
    const pos = [[0x86, 0x7f], [0xb4, 0x81], [0xb4, 0x7d], [0xb4, 0x84], [0x86, 0x7f], [0x18, 0xe2], [0x28, 0xe2]];
    pos.forEach(([x, y], n) => { V[n * 2] = x; V[n * 2 + 1] = y; });
    V[0x10] = 0x40;
    V[0x27] = 6; V[0x28] = 6; V[0x29] = 2;
    V[0x2a] = 1; V[0x2b] = 1; V[0x2c] = 1; V[0x2d] = 1;
    V[0x1b] = 0xff; V[0x1c] = 0; V[0x1d] = 0xff; V[0x17] = 0x07;
    yield 300;

    st.delayLong = 0xff;
    yield* delayLong(); yield* delayLong();       // one second of silence
    st.snowSteps = 0; st.windSteps = 0; st.sweepDownSteps = 0;
    st.fallsPerStep = 0; st.sweepUpRate = 0; st.sweepDownRate = 0;
    st.stepDelay = 2; st.stepDelayLen = 2;
    sidW(0x04, 0x81);                             // the wind starts
    for (let i = 0; i < 4; i++) yield* delayLong();
    st.steps = 0xff; st.sweepUpSteps = 0xff;      // wind rises
    yield* runSteps();
    st.stepDelayLen = 4;
    st.steps = 0x8f; st.sweepDownSteps = 0xff; st.sweepUpSteps = 0;   // and falls
    yield* runSteps();

    // First flakes
    st.delayLong = 8; st.delayShortHi = 8;
    st.stepDelayLen = 0;
    st.burstFlakes = 1;
    yield* snowBurst(); yield* snowBurst(); yield* snowBurst();
    st.settleSteps = 0x0e; yield* snowBurst();
    st.settleSteps = 0x0b; yield* snowBurst();
    st.burstFlakes++; yield* snowBurst();
    st.settleSteps = 0x07; yield* snowBurst();
    st.burstFlakes++; yield* snowBurst();
    st.settleSteps = 0x03; yield* snowBurst();
    // Heavier snow
    st.settleSteps = 0x10;
    st.flakesPerRow = 2;
    yield* moreSnow(); yield* settle(); yield* moreSnow(); yield* moreSnow(); yield* moreSnow();
    // Snowstorm with wind; the top of the logo appears
    st.groundChar = 0x79;
    V[0x15] |= 0x60;
    st.delayShortLo = 1; st.delayShortHi = 1;
    st.sweepUpRate = 0x10; st.sweepDownRate = 0x10;
    st.sweepUpSteps = 0xff; st.sweepDownSteps = 0;
    st.windSteps = 0xff; st.snowSteps = 0xff;
    st.groundChar = 0x62;
    yield* settle();
    raiseLogoTop();
    st.fallsPerStep = 0; st.snowSteps = 0xff;
    st.groundChar = 0x79;
    yield* settle();
    st.sweepUpRate = 0x20;
    st.steps = 0x20;
    st.groundChar = 0x62;
    st.snowSteps = 0xff;
    raiseLogoTop();
    yield* runSteps();
    st.groundChar = 0xf8;
    st.fallsPerStep = 1;
    st.sweepUpSteps = 0; st.sweepDownSteps = 0xc8;
    raiseLogoTop();
    yield* settle();
    st.windSteps = 0;
    yield* settle();
    V[0x15] |= 0x07;                              // the C= logo
    yield* settle();
    V[0x15] = 0x7f;
    raiseLogoBase();
    st.groundChar = 0xf7;
    raiseLogoTop();
    yield* lessSnow();
    raiseLogoBase();
    st.fallsPerStep = 0;
    yield* lessSnow();
    st.groundChar = 0xe3;
    raiseLogoBase();
    yield* lessSnow();
    raiseLogoTop();
    yield* lessSnow();
    // The snow eases off [$C8F8]
    st.burstFlakes = 3; st.settleSteps = 3;
    st.fallsPerStep = 0;
    yield* snowBurst(); yield* snowBurst();
    st.burstFlakes--; st.settleSteps = 7; yield* snowBurst();
    st.burstFlakes--; yield* snowBurst();
    st.settleSteps = 0x0b; yield* snowBurst();
    st.settleSteps = 0x0e; yield* snowBurst();
    st.burstFlakes = 1; yield* snowBurst(); yield* snowBurst();
    st.settleSteps = 0x10;
    yield* settle();
    sidW(0x04, 0x80);                             // wind stops
    st.delayLong = 0xff;
    textColor = 1;
    for (const [row, col, text] of [[6, 11, 'SEASONS GREETINGS'], [18, 12, 'FROM COMMODORE']]) {
      for (let i = 0; i < text.length; i++) yield printAt(row, col + i, text.charCodeAt(i));
    }
    for (let i = 0; i < 4; i++) yield* delayLong();
    V[0x15] = 0x1f;
    yield* clearScreen();
    yield* delayLong(); yield* delayLong();
  }

  // ---------------------------------------------------------------------------
  // Screen effects shared by the carol scenes
  // ---------------------------------------------------------------------------

  /** Copy a picture cell to the screen [$C5C9], then a short delay. */
  function* drawCell(col, row) {
    const i = row * 40 + col;
    S[i] = picture.chars[i]; C[i] = picture.colors[i];
    yield 221;                              // [$C5C9] 194 + the edge loops around it
    yield* delayShort();
  }

  /** Put the spiral's character in a cell [$C503], then a short delay. */
  function* fillCell(col, row) {
    S[row * 40 + col] = st.spiralChar;
    yield 87;
    yield* delayShort();
  }

  /**
   * Reveal the picture as a rectangle growing from the centre [$C521].
   * Rows grow one per ring, columns one per ring plus one every other ring.
   */
  function* revealFromCenter() {
    let wide = 0, top = 12, bottom = 12, left = 19, right = 20;
    let first = true;
    for (;;) {
      if (!first) {
        // left and right edges, top to bottom / bottom to top [$C53B]
        let l = left, r = right, t = top, b = bottom;
        for (;;) {
          yield* drawCell(l, t);
          if (wide) yield* drawCell(l - 1, t);
          yield* drawCell(r, b);
          if (wide) yield* drawCell(r + 1, b);
          if (t === bottom) break;
          t++; b--;
        }
        if (top === 0 && left === 0) return;
        top--; bottom++;
        if (wide) { left--; right++; wide--; } else wide = 1;
      }
      first = false;
      // top and bottom edges [$C59A]
      let l = left, r = right;
      for (;;) {
        yield* drawCell(l, bottom);
        yield* drawCell(r, top);
        if (l === right) break;
        l++; r--;
      }
      left--; right++;
    }
  }

  /** Fill the screen with st.spiralChar in a spiral from the edges inwards [$C443]. */
  function* spiral() {
    let wide = 0, top = 0, bottom = 24, left = 0, right = 39;
    for (;;) {
      // left and right edges [$C458]
      let l = left, r = right, t = top, b = bottom;
      for (;;) {
        yield* fillCell(l, t);
        if (wide) yield* fillCell(l + 1, t);
        yield* fillCell(r, b);
        if (wide) yield* fillCell(r - 1, b);
        if (t === bottom) break;
        t++; b--;
      }
      left++; right--;
      if (wide) { left++; right--; wide--; } else wide = 1;
      // bottom and top edges [$C4AC]
      l = left; r = right;
      for (;;) {
        yield* fillCell(l, bottom);
        yield* fillCell(r, top);
        if (top === 12 && left === 19) return;
        if (l === right) break;
        l++; r--;
      }
      top++; bottom--;
    }
  }

  /**
   * Draw st.revealCount random cells [$C0C5]: the picture (revealFill 0) or
   * coloured blocks. A cell already drawn is skipped by searching left or
   * right (alternately) for a free one.
   */
  function* revealRandom() {
    sidW(0x12, 0x80); sidW(0x0f, 0x14);
    yield 20;
    for (let count = 0; count !== st.revealCount;) {
      st.probeDir = (st.probeDir + 1) & 255;
      let hi = rnd() & 3, lo = rnd();
      let cycles = 18;
      for (;;) {
        if (hi === 3 && lo >= 0xe8) { lo = 0; hi = 0; cycles += 12; } else cycles += hi === 3 ? 9 : 5;
        cycles += 46 + 18;
        if (!drawn[hi * 256 + lo]) break;
        cycles += 20;
        if (st.probeDir & 1) {
          if (++lo === 256) { lo = 0; hi++; }
        } else if (--lo < 0) {
          lo = 255;
          if (--hi < 0) { lo = 0xe7; hi = 3; }
        }
      }
      const i = hi * 256 + lo;
      drawn[i] = 1;
      if (st.revealFill === 0) { S[i] = picture.chars[i]; C[i] = picture.colors[i]; cycles += 13 + 52 + 27; }
      else {
        S[i] = 0xa0;
        C[i] = st.revealFill === 0xff ? rnd() & 15 : st.revealFill;
        cycles += 13 + 52 + 22;
      }
      count++;
      yield cycles + 31;
    }
  }

  /** [$C0C2]: forget which cells were drawn, then reveal. */
  function* revealRandomFresh() {
    drawn.fill(0);
    yield 44000;
    yield* revealRandom();
  }

  /** Copy the whole picture to the screen [$C062], a row at a time. */
  function* drawPicture() {
    for (let row = 0; row < 25; row++) {
      for (let i = row * 40; i < row * 40 + 40; i++) { S[i] = picture.chars[i]; C[i] = picture.colors[i]; }
      yield 40 * 87;
    }
  }

  /** [$CBD4]: random reveal of most of the picture, then the rest at once. */
  function* dissolveIn() {
    silence();
    sidW(0x18, 0x80);
    st.revealFill = 0; st.revealCount = 0x3d0;
    yield 100;
    yield* revealRandomFresh();
    yield* drawPicture();
  }

  /** [$CC00]: cover the screen with random blocks in two colours, 5 at a time. */
  function* blockStorm(rounds, color1, color2) {
    st.revealCount = 5;
    sidW(0x18, 0x80);
    drawn.fill(0);
    yield 44000;
    for (let n = rounds; n > 0; n--) {
      st.revealFill = color1; yield* revealRandom();
      st.revealFill = color2; yield* revealRandom();
    }
  }

  /** [$CBF2] */
  function* growPicture() {
    st.delayShortLo = 3; st.delayShortHi = 1;
    yield* revealFromCenter();
  }

  const SNOW_COLUMNS = [0x02, 0x1e, 0x27, 0x11, 0x18, 0x0a, 0x23, 0x05, 0x1c, 0x0f, 0x00, 0x20, 0x12, 0x16,
    0x24, 0x0b, 0x01, 0x1d, 0x07, 0x1f, 0x14, 0x0d, 0x1a, 0x04, 0x26, 0x09, 0x13];   // [$C428]
  const isSky = (c) => c === 0x2e || c === 0x20;

  /**
   * Snow in the carol scenes [$C3BA]: each flake moves down a row where the
   * cell below is sky (space or another flake), and snowFlakes new ones
   * appear on the top row, in columns taken in turn from SNOW_COLUMNS.
   */
  function* sceneSnow() {
    let cycles = 8;
    for (let row = 24; row >= 1; row--) {
      const dst = row * 40, src = dst - 40;
      const srcPage = (src & 255) + 0x00, dstPage = dst & 255;   // ($0400 + x) & 255 = x & 255
      cycles += 50 + 7 - 1;
      for (let y = 39; y >= 0; y--) {
        const c = S[src + y];
        cycles += (srcPage + y > 255 ? 1 : 0);
        if (!isSky(c)) { cycles += 21; continue; }
        const d = S[dst + y];
        cycles += (dstPage + y > 255 ? 1 : 0);
        // cycle counts of the four compare-and-branch paths [$C3D7-$C3F0]
        if (c === 0x2e) cycles += d === 0x2e ? 35 : d === 0x20 ? 38 : 31;
        else cycles += d === 0x2e ? 38 : d === 0x20 ? 41 : 34;
        if (isSky(d)) S[dst + y] = c;
      }
    }
    S.fill(32, 0, 40);
    cycles += 443 + 6;
    for (let n = 0; n !== st.snowFlakes; n++) {
      if (st.snowColumn === 0) { st.snowColumn = 27; cycles += 1; }
      st.snowColumn--;
      S[SNOW_COLUMNS[st.snowColumn]] = 0x2e;
      cycles += 46;
    }
    yield cycles + 16;
  }

  /** Restore the normal 25 x 40 screen after the intro. */
  function restoreScreen() {
    V[0x11] = st.savedD011;
    V[0x16] = st.savedD016;
  }

  // ---------------------------------------------------------------------------
  // The scenes. Each sets up the picture and sprites and installs its hook.
  // ---------------------------------------------------------------------------

  /** GOOD CHRISTIAN MEN REJOICE: snowy village [$CB08] */
  function* goodChristian() {
    yield silence();
    restoreScreen();
    st.delayShortLo = 4; st.delayShortHi = 1;
    picture = assets.screens.village;
    V[0x15] = 0;
    yield* revealFromCenter();
    counters.village.reload = 0;
    st.hook = function* () { if (counters.village.tick()) yield* sceneSnow(); yield 20; };
  }

  /** JINGLE BELLS: Christmas tree with twinkling lights [$CE60] */
  function* jingleBells() {
    restoreScreen();
    picture = assets.screens.tree;
    V[0x15] = 0;
    yield* growPicture();
    V[0x21] = 0; V[0x10] = 0; V[0x1b] = 0; V[0x1c] = 0x01;
    S[SPRPTR] = 0xac;
    for (let n = 1; n < 7; n++) S[SPRPTR + n] = 0xad;
    const pos = [[0xa5, 0x2a], [0xa8, 0x50], [0x8a, 0x82], [0xc1, 0x8f], [0x64, 0xad], [0x96, 0xbb], [0xdc, 0xbb]];
    pos.forEach(([x, y], n) => { V[n * 2] = x; V[n * 2 + 1] = y; });
    V[0x17] = 0xff; V[0x1d] = 0xff;
    for (let n = 0; n < 6; n++) V[0x27 + n] = 4;
    V[0x25] = 0x0e; V[0x26] = 0x0a;
    counters.tree.reload = 0;
    st.hook = function* () {                      // [$CF45] lights on / off
      if (counters.tree.tick()) {
        const d = S[SPRPTR + 1] === 0xad ? 1 : -1;
        for (let n = 1; n < 7; n++) S[SPRPTR + n] += d;
      }
      yield 60;
    };
    V[0x15] = 0x7f;
    yield 400;
  }

  /** SILENT NIGHT: candle with a flickering flame [$CC40] */
  function* silentNight() {
    restoreScreen();
    yield silence();
    st.delayShortLo = 1; st.delayShortHi = 1;
    picture = assets.screens.candle;
    V[0x15] = 0; V[0x10] = 0; V[0x1c] = 0; V[0x21] = 0; V[0x1b] = 0xff;
    S[SPRPTR] = 0xb4; S[SPRPTR + 1] = 0xc1;
    V[0x00] = 0xb1; V[0x02] = 0xb1; V[0x01] = 0x41; V[0x03] = 0x41;
    V[0x17] = 0xff; V[0x1d] = 0;
    V[0x27] = 8; V[0x28] = 7;
    counters.candle.reload = 0;
    st.hook = function* () {                      // [$CCCC] flame: 13 frames
      if (counters.candle.tick()) {
        if (S[SPRPTR] === 0xc0) { S[SPRPTR] = 0xb4; S[SPRPTR + 1] = 0xc1; } else { S[SPRPTR]++; S[SPRPTR + 1]++; }
      }
      yield 60;
    };
    yield 300;
    yield* blockStorm(0x63, 5, 2);                // green and red blocks
    V[0x15] = 0x03;
    yield* dissolveIn();
  }

  /** RUDOLPH THE RED-NOSED REINDEER: Santa's sleigh over the city [$9800] */
  function* rudolph() {
    restoreScreen();
    picture = assets.screens.city;
    V[0x15] = 0; V[0x21] = 0; V[0x10] = 0; V[0x1b] = 0xff; V[0x1c] = 0;
    resetSleighSprites();
    V[0x00] = 0;
    V[0x04] = V[0x06] = V[0x02];
    V[0x27] = 2; V[0x28] = 9; V[0x29] = 1; V[0x2a] = 2;
    V[0x25] = 0; V[0x26] = 0;
    st.hook = rudolphHook;
    st.sleigh = [0, 0];
    st.rudolphPhase = 0;
    yield 600;
    yield* growPicture();
  }

  function resetSleighSprites() {
    S[SPRPTR] = 0x94; S[SPRPTR + 1] = 0x91; S[SPRPTR + 2] = 0x97; S[SPRPTR + 3] = 0x95;
    V[0x01] = V[0x03] = 0x3b; V[0x05] = V[0x07] = 0x3a;
    V[0x17] = 0; V[0x1d] = 0;
  }

  const allSleighY = (d) => { for (const r of [1, 3, 5, 7]) V[r] = (V[r] + d) & 255; };

  /**
   * [$98AA] Small sleigh flies right across the sky, sinking slowly; then a big
   * (expanded) sleigh flies back left, rising; then a few notes' pause.
   * Sprites 0/1: reindeer (0 = second frame layer), 2/3: sleigh.
   */
  function* rudolphHook() {
    const ph = st.rudolphPhase;
    if (ph !== 0 && ph !== 0xff) { st.rudolphPhase--; yield* sceneSnow(); return; }
    const sl = st.sleigh;
    if (ph === 0) {
      sl[0] += 8;
      if (sl[0] >= 256 || sl[0] >= 0x1e) {
        if (sl[0] < 256 && (sl[1] & 255) === 0) sl[1] = (sl[1] & 0x100) | (sl[0] - 0x1e);
        sl[1] += 8;
      }
      if (V[0x15] === 0) V[0x15] = 3;
      if (sl[0] >= 256) V[0x10] |= 0x03;
      V[0x00] = V[0x02] = sl[0] & 255;
      if (sl[1] >= 256) V[0x10] |= 0x0c;
      V[0x04] = V[0x06] = sl[1] & 255;
      V[0x15] = 0x0f;
      S[SPRPTR + 1] = S[SPRPTR + 1] === 0x93 ? 0x91 : S[SPRPTR + 1] + 1;
      if (S[SPRPTR + 3] === 0x96) { V[0x15] &= 0xfe; S[SPRPTR + 3] = 0x95; } else { S[SPRPTR + 3]++; V[0x15] |= 1; }
      allSleighY(+1);
      yield 400;
      if (sl[1] >= 256 && (sl[1] & 255) >= 0x70) {
        // turn round: big sleigh, flying left
        st.rudolphPhase = 0xff;
        V[0x17] = 0xff; V[0x1d] = 0xff;
        sl[0] = (sl[0] & 0x100) | 0x58;
        V[0x01] = V[0x03] = 0x56; V[0x05] = V[0x07] = 0x54;
        sl[1] = (sl[1] & 0x100) | 0x94;
        S[SPRPTR + 1] = 0x98; S[SPRPTR] = 0x9b; S[SPRPTR + 3] = 0x9c; S[SPRPTR + 2] = 0x9e;
      }
      yield* sceneSnow();
      return;
    }
    // ph === 0xff: flying left
    sl[0] = Math.max(0, sl[0] - 0x0b);
    if (sl[0] === 0) V[0x15] = 0x0c;
    else {
      if (sl[0] < 256) V[0x10] &= 0x0c;
      V[0x00] = V[0x02] = sl[0] & 255;
    }
    sl[1] = Math.max(0, sl[1] - 0x0b);
    if (sl[1] === 0) {
      V[0x15] = 0;
      st.sleigh = [0, 0];
      st.rudolphPhase = 5;
      resetSleighSprites();
      yield 300;
      yield* sceneSnow();
      return;
    }
    if (sl[1] < 256) V[0x10] &= 0x03;
    V[0x04] = V[0x06] = sl[1] & 255;
    S[SPRPTR + 1] = S[SPRPTR + 1] === 0x9a ? 0x98 : S[SPRPTR + 1] + 1;
    if (S[SPRPTR + 3] === 0x9d) { V[0x15] &= 0xfe; S[SPRPTR + 3] = 0x9c; } else { S[SPRPTR + 3]++; V[0x15] |= 1; }
    allSleighY(-1);
    yield 400;
    yield* sceneSnow();
  }

  /** ANGELS WE HAVE HEARD ON HIGH: stained glass window [$CB5E] */
  function* angels() {
    st.hook = function* () { yield 6; };          // no animation
    picture = assets.screens.window;
    V[0x15] = 0;
    yield* dissolveIn();
  }

  /** FROSTY THE SNOWMAN: children playing in the snow [$CD10] */
  function* frosty() {
    restoreScreen();
    picture = assets.screens.snowman;
    V[0x15] = 0;
    yield* growPicture();
    V[0x21] = 0; V[0x10] = 0; V[0x1b] = 0; V[0x1c] = 0x03;
    S[SPRPTR] = 0xda; S[SPRPTR + 1] = 0xd6; S[SPRPTR + 2] = 0xce; S[SPRPTR + 3] = 0xd2;
    const pos = [[0x57, 0xbe], [0xa0, 0xc7], [0x8a, 0x6f], [0x8a, 0x98]];
    pos.forEach(([x, y], n) => { V[n * 2] = x; V[n * 2 + 1] = y; });
    V[0x17] = 0xff; V[0x1d] = 0xff;
    V[0x27] = 7; V[0x28] = 2; V[0x29] = 9; V[0x2a] = 1;
    V[0x25] = 0x0e; V[0x26] = 0x0a;
    counters.kid2.reload = 2;
    counters.kid1.reload = 0;
    counters.snowman.reload = 0;
    st.hook = function* () {                      // [$CDD1]
      if (counters.kid2.tick()) {                 // snowman (sprites 2+3), every 3rd note
        if (S[SPRPTR + 3] === 0xd5) { S[SPRPTR + 3] = 0xd2; S[SPRPTR + 2] = 0xce; } else { S[SPRPTR + 3]++; S[SPRPTR + 2]++; }
      }
      if (counters.kid1.tick()) S[SPRPTR] = S[SPRPTR] === 0xdd ? 0xda : S[SPRPTR] + 1;
      yield 60;
      if (counters.snowman.tick()) {
        S[SPRPTR + 1] = S[SPRPTR + 1] === 0xd9 ? 0xd6 : S[SPRPTR + 1] + 1;
        yield* sceneSnow();
      }
    };
    st.delayShortLo = 1; st.delayShortHi = 1;
    V[0x15] = 0x0f;
    counters.kid2.value = 0x40;
    yield 600;
  }

  // [$95E6] Sales pitch text: row, column, PETSCII text (one line per hook call).
  const SALES_TEXT = [
    [2, 12, 'THE COMMODORE 64'],
    [6, 11, '\x0f 64K MEMORY'],
    [8, 11, '\x0f 16 COLORS'],
    [10, 11, '\x0f HI-RES GRAPHICS'],
    [12, 11, '\x0f SPRITE ANIMATION'],
    [14, 11, '\x0f SOUND SYNTHESIS'],
    [16, 11, '\x0f CP/M OPTION'],
    [20, 8, 'THE PERFECT HOLIDAY GIFT'],
    [22, 15, 'ONLY $595'],
  ];

  /** The sales pitch [$9500]: spiral clear, then one line of text every 11 notes. */
  function* salesPitch() {
    restoreScreen();
    V[0x15] = 0; V[0x21] = 0; V[0x10] = 0;
    st.delayShortLo = 8; st.delayShortHi = 1;
    st.spiralChar = 0x20;
    yield silence();
    yield* spiral();
    V[0x1b] = 0x13; V[0x1c] = 0;     // (A happens to hold $13 after the spiral)
    st.salesLine = 0; st.salesFlash = 0;
    textColor = 1;
    counters.sales.reload = 0x0a;
    counters.sales.value = 2;
    st.hook = salesHook;
    yield 300;
  }

  function* salesHook() {             // [$9574]
    let cycles = 30;
    const c = counters.sales;
    if (c.value === 0xff) { /* all printed */ }
    else if (c.value !== 0) c.value--;
    else {
      c.value = c.reload;
      const line = SALES_TEXT[st.salesLine];
      if (line) {
        const [row, col, text] = line;
        for (let i = 0; i < text.length; i++) cycles += printAt(row, col + i, text.charCodeAt(i)) + 40;
        st.salesLine++;
      }
      if (!SALES_TEXT[st.salesLine]) {
        // the $FF end marker is seen on the call after the last line
        st.salesLine = SALES_TEXT.length;
        if (!line) c.value = 0xff;
      }
    }
    // flash the price line (row 22, plus the cell before it)
    C.fill(st.salesFlash, 879, 920);
    st.salesFlash = st.salesFlash ? 0 : 1;
    yield cycles + 41 * 11 + 20;
  }

  /** The end [$CB96]: spiral clear and a pause. */
  function* theEnd() {
    yield silence();
    V[0x15] = 0;
    st.delayShortLo = 8; st.delayShortHi = 1;
    st.spiralChar = 0x20;
    yield* spiral();
    st.delayLong = 0xff;
    yield* delayLong(); yield* delayLong();
  }

  // ---------------------------------------------------------------------------
  // The music player [$5868-$58F0]
  // ---------------------------------------------------------------------------
  const player = { song: null, pos: 0, gate: [0, 0, 0], end: false };

  /** SYS(S1): play SID writes up to the next note ($40: gates on) or the end ($7F). */
  function playStep() {
    const p = player, s = p.song;
    let cycles = 20;
    p.end = false;
    for (;;) {
      const c = s[p.pos++];
      if (c === 0x7f) { p.end = true; return cycles + 40; }
      if (c === 0x40) {
        sidW(0x04, p.gate[0]); sidW(0x0b, p.gate[1]); sidW(0x12, p.gate[2]);
        p.pos++;
        return cycles + 80;
      }
      const v = s[p.pos++];
      if (c === 0x04) p.gate[0] = v;
      else if (c === 0x0b) p.gate[1] = v;
      else if (c === 0x12) p.gate[2] = v;
      else sidW(c, v);
      cycles += 82;
    }
  }

  /** SYS(S2): gates off (the notes go into release). */
  function releaseStep() {
    const g = player.gate;
    sidW(0x04, g[0] & 0xfe); sidW(0x0b, g[1] & 0xfe); sidW(0x12, g[2] & 0xfe);
    return 45;
  }

  // ---------------------------------------------------------------------------
  // The BASIC driver, lines 19-880 (lines 17-18 load the machine code)
  // ---------------------------------------------------------------------------

  const forNext = (n) => BASIC.FOR + BASIC.NEXT * Math.max(1, n);

  /** Lines 800-880: play a song note by note; J and K are the note and release pauses. */
  function* carol(song, J, K) {
    checkpoint('ready');
    yield BASIC.GOSUB;
    sidW(0x04, 0); yield BASIC.POKE;
    sidW(0x0b, 0); yield BASIC.POKE;
    sidW(0x12, 0); yield BASIC.POKE;
    sidW(0x18, 10); yield BASIC.POKE;
    yield forNext(501);                     // FORY=0TO500:NEXT
    player.song = song; player.pos = 0;
    yield 2 * BASIC.POKE;
    player.gate = [0, 0, 0];
    yield BASIC.GOSUB + 3 * BASIC.POKE;
    do {
      yield BASIC.SYS_VAR + playStep();
      checkpoint('note');
      yield forNext(J);
      yield BASIC.IF;
      if (K > 0) {
        yield BASIC.SYS_VAR + releaseStep();
        yield forNext(K);
        yield BASIC.SYS_NUM;
        yield* st.hook();
      }
      yield BASIC.LOOP_TEST;
    } while (!player.end);
    yield forNext(J * 2 + 1);               // FORY=0TOJ*2:NEXTY
    yield BASIC.GOSUB;
  }

  // Hooks for the page (scene names) and the tests (checkpoints).
  let sceneName = '';
  const checkpoint = (kind) => { if (X.onCheckpoint) X.onCheckpoint(kind, sceneName); };
  const scene = (name) => { sceneName = name; if (X.onScene) X.onScene(name); checkpoint('scene'); };

  /** The whole program, from line 20 (the screen is already black, line 19). */
  function* program() {
    V[0x20] = 0; V[0x21] = 0;
    textColor = 1;
    const songs = assets.songs;
    for (;;) {
      yield 4 * BASIC.PRINT;
      sidW(0x18, 0); yield BASIC.POKE;
      scene('Seasons Greetings'); yield BASIC.SYS_NUM; yield* intro();
      scene('Good Christian Men Rejoice'); yield BASIC.SYS_NUM; yield* goodChristian();
      yield* carol(songs.goodChristian, 94, 20);
      scene('Jingle Bells'); yield BASIC.SYS_NUM; yield* jingleBells();
      yield* carol(songs.jingleBells, 88, 25);
      scene('Silent Night'); yield BASIC.SYS_NUM; yield* silentNight();
      yield* carol(songs.silentNight, 120, 30);
      scene('Rudolph the Red-Nosed Reindeer'); yield BASIC.SYS_NUM; yield* rudolph();
      yield* carol(songs.rudolph, 35, 80);
      scene('Angels We Have Heard on High'); yield BASIC.SYS_NUM; yield* angels();
      yield* carol(songs.angels, 129, 15);
      scene('Frosty the Snowman'); yield BASIC.SYS_NUM; yield* frosty();
      yield* carol(songs.frosty, 62, 40);
      scene('The Commodore 64'); yield BASIC.SYS_NUM; yield* salesPitch();
      yield* carol(songs.salesPitch, 112, 15);
      scene('end'); yield BASIC.SYS_NUM; yield* theEnd();
      checkpoint('done');
      yield 3 * BASIC.IF;                   // 700 IF PEEK(40959)=1 ... / 750 CLR:GOTO20
    }
  }

  /** Program state before line 20, as the C64 would be after loading. */
  function init() {
    vic.reset();
    V[0x20] = 0; V[0x21] = 0;
    S.fill(32, 0, 1000);
  }

  // Optional profiling for tools/profile.js: inclusive seconds per routine.
  if (X.PROFILE) {
    const p = X.PROFILE;
    const wrap = (name, f) => function* (...a) {
      const t0 = clock.time, c0 = clock.cycles;
      yield* f(...a);
      const s = (p[name] = p[name] || { calls: 0, t: 0, cycles: 0 });
      s.calls++; s.t += clock.time - t0; s.cycles += clock.cycles - c0;
    };
    introSnowFall = wrap('introSnowFall', introSnowFall);
    introWind = wrap('introWind', introWind);
    delayLong = wrap('delayLong', delayLong);
    delayShort = wrap('delayShort', delayShort);
    sceneSnow = wrap('sceneSnow', sceneSnow);
    revealRandom = wrap('revealRandom', revealRandom);
    revealFromCenter = wrap('revealFromCenter', revealFromCenter);
    drawCell = wrap('drawCell', drawCell);
    spiral = wrap('spiral', spiral);
    fillCell = wrap('fillCell', fillCell);
    drawPicture = wrap('drawPicture', drawPicture);
  }

  X.demo = { program, init, scenes: { intro, goodChristian, jingleBells, silentNight, rudolph, angels, frosty, salesPitch, theEnd } };
})(globalThis.XMAS = globalThis.XMAS || {});
