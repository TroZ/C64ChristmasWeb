// Minimal NMOS 6502 core + disassembler (documented opcodes; illegal ones throw).
export const MODES = {};
const T = {};
function op(code, mn, mode, cyc) { T[code] = { mn, mode, cyc }; }
const defs = `
ADC 69 imm 2,65 zp 3,75 zpx 4,6D abs 4,7D abx 4,79 aby 4,61 izx 6,71 izy 5
AND 29 imm 2,25 zp 3,35 zpx 4,2D abs 4,3D abx 4,39 aby 4,21 izx 6,31 izy 5
ASL 0A acc 2,06 zp 5,16 zpx 6,0E abs 6,1E abx 7
BCC 90 rel 2
BCS B0 rel 2
BEQ F0 rel 2
BIT 24 zp 3,2C abs 4
BMI 30 rel 2
BNE D0 rel 2
BPL 10 rel 2
BRK 00 imp 7
BVC 50 rel 2
BVS 70 rel 2
CLC 18 imp 2
CLD D8 imp 2
CLI 58 imp 2
CLV B8 imp 2
CMP C9 imm 2,C5 zp 3,D5 zpx 4,CD abs 4,DD abx 4,D9 aby 4,C1 izx 6,D1 izy 5
CPX E0 imm 2,E4 zp 3,EC abs 4
CPY C0 imm 2,C4 zp 3,CC abs 4
DEC C6 zp 5,D6 zpx 6,CE abs 6,DE abx 7
DEX CA imp 2
DEY 88 imp 2
EOR 49 imm 2,45 zp 3,55 zpx 4,4D abs 4,5D abx 4,59 aby 4,41 izx 6,51 izy 5
INC E6 zp 5,F6 zpx 6,EE abs 6,FE abx 7
INX E8 imp 2
INY C8 imp 2
JMP 4C abs 3,6C ind 5
JSR 20 abs 6
LDA A9 imm 2,A5 zp 3,B5 zpx 4,AD abs 4,BD abx 4,B9 aby 4,A1 izx 6,B1 izy 5
LDX A2 imm 2,A6 zp 3,B6 zpy 4,AE abs 4,BE aby 4
LDY A0 imm 2,A4 zp 3,B4 zpx 4,AC abs 4,BC abx 4
LSR 4A acc 2,46 zp 5,56 zpx 6,4E abs 6,5E abx 7
NOP EA imp 2
ORA 09 imm 2,05 zp 3,15 zpx 4,0D abs 4,1D abx 4,19 aby 4,01 izx 6,11 izy 5
PHA 48 imp 3
PHP 08 imp 3
PLA 68 imp 4
PLP 28 imp 4
ROL 2A acc 2,26 zp 5,36 zpx 6,2E abs 6,3E abx 7
ROR 6A acc 2,66 zp 5,76 zpx 6,6E abs 6,7E abx 7
RTI 40 imp 6
RTS 60 imp 6
SBC E9 imm 2,E5 zp 3,F5 zpx 4,ED abs 4,FD abx 4,F9 aby 4,E1 izx 6,F1 izy 5
SEC 38 imp 2
SED F8 imp 2
SEI 78 imp 2
STA 85 zp 3,95 zpx 4,8D abs 4,9D abx 5,99 aby 5,81 izx 6,91 izy 6
STX 86 zp 3,96 zpy 4,8E abs 4
STY 84 zp 3,94 zpx 4,8C abs 4
TAX AA imp 2
TAY A8 imp 2
TSX BA imp 2
TXA 8A imp 2
TXS 9A imp 2
TYA 98 imp 2`;
for (const line of defs.trim().split('\n')) {
  const [mn, rest] = [line.slice(0, 3), line.slice(4)];
  for (const part of rest.split(',')) {
    const [c, m, cy] = part.trim().split(' ');
    op(parseInt(c, 16), mn, m, +cy);
  }
}
export const OPS = T;
const LEN = { imp: 1, acc: 1, imm: 2, zp: 2, zpx: 2, zpy: 2, izx: 2, izy: 2, rel: 2, abs: 3, abx: 3, aby: 3, ind: 3 };
export function oplen(code) { const o = T[code]; return o ? LEN[o.mode] : 1; }
const h2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const h4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
export function disasm(read, pc, labels = {}) {
  const code = read(pc); const o = T[code];
  if (!o) return { len: 1, text: `.byte $${h2(code)}` };
  const b1 = read((pc + 1) & 0xffff), b2 = read((pc + 2) & 0xffff), w = b1 | (b2 << 8);
  const L = (a) => labels[a] || '$' + h4(a);
  let s;
  switch (o.mode) {
    case 'imp': s = ''; break;
    case 'acc': s = 'A'; break;
    case 'imm': s = `#$${h2(b1)}`; break;
    case 'zp': s = `$${h2(b1)}`; break;
    case 'zpx': s = `$${h2(b1)},X`; break;
    case 'zpy': s = `$${h2(b1)},Y`; break;
    case 'izx': s = `($${h2(b1)},X)`; break;
    case 'izy': s = `($${h2(b1)}),Y`; break;
    case 'rel': s = L((pc + 2 + ((b1 ^ 0x80) - 0x80)) & 0xffff); break;
    case 'abs': s = L(w); break;
    case 'abx': s = L(w) + ',X'; break;
    case 'aby': s = L(w) + ',Y'; break;
    case 'ind': s = `(${L(w)})`; break;
  }
  return { len: LEN[o.mode], text: o.mn + (s ? ' ' + s : ''), op: o, operand: o.mode === 'rel' ? (pc + 2 + ((b1 ^ 0x80) - 0x80)) & 0xffff : w };
}

export class CPU {
  constructor(bus) { this.bus = bus; this.a = this.x = this.y = 0; this.sp = 0xff; this.pc = 0; this.p = 0x24; this.cycles = 0; }
  rd(a) { return this.bus.read(a & 0xffff); }
  wr(a, v) { this.bus.write(a & 0xffff, v & 0xff); }
  push(v) { this.wr(0x100 | this.sp, v); this.sp = (this.sp - 1) & 0xff; }
  pop() { this.sp = (this.sp + 1) & 0xff; return this.rd(0x100 | this.sp); }
  nz(v) { this.p = (this.p & 0x7d) | (v & 0x80) | ((v & 0xff) === 0 ? 2 : 0); return v & 0xff; }
  irq(vec = 0xfffe) {
    if (this.p & 4) return false;
    this.push(this.pc >> 8); this.push(this.pc & 0xff); this.push((this.p & ~0x10) | 0x20);
    this.p |= 4; this.pc = this.rd(vec) | (this.rd(vec + 1) << 8); this.cycles += 7; return true;
  }
  nmi() { this.push(this.pc >> 8); this.push(this.pc & 0xff); this.push((this.p & ~0x10) | 0x20); this.p |= 4; this.pc = this.rd(0xfffa) | (this.rd(0xfffb) << 8); this.cycles += 7; }
  step() {
    const pc = this.pc, code = this.rd(pc), o = T[code];
    if (!o) throw new Error(`illegal opcode $${h2(code)} at $${h4(pc)}`);
    let addr = 0, extra = 0;
    const b1 = this.rd(pc + 1);
    switch (o.mode) {
      case 'imp': case 'acc': this.pc = pc + 1; break;
      case 'imm': addr = pc + 1; this.pc = pc + 2; break;
      case 'zp': addr = b1; this.pc = pc + 2; break;
      case 'zpx': addr = (b1 + this.x) & 0xff; this.pc = pc + 2; break;
      case 'zpy': addr = (b1 + this.y) & 0xff; this.pc = pc + 2; break;
      case 'izx': { const z = (b1 + this.x) & 0xff; addr = this.rd(z) | (this.rd((z + 1) & 0xff) << 8); this.pc = pc + 2; break; }
      case 'izy': { const base = this.rd(b1) | (this.rd((b1 + 1) & 0xff) << 8); addr = (base + this.y) & 0xffff; if ((base & 0xff00) !== (addr & 0xff00)) extra = 1; this.pc = pc + 2; break; }
      case 'rel': addr = (pc + 2 + ((b1 ^ 0x80) - 0x80)) & 0xffff; this.pc = pc + 2; break;
      case 'abs': addr = b1 | (this.rd(pc + 2) << 8); this.pc = pc + 3; break;
      case 'abx': { const base = b1 | (this.rd(pc + 2) << 8); addr = (base + this.x) & 0xffff; if ((base & 0xff00) !== (addr & 0xff00)) extra = 1; this.pc = pc + 3; break; }
      case 'aby': { const base = b1 | (this.rd(pc + 2) << 8); addr = (base + this.y) & 0xffff; if ((base & 0xff00) !== (addr & 0xff00)) extra = 1; this.pc = pc + 3; break; }
      case 'ind': { const ptr = b1 | (this.rd(pc + 2) << 8); addr = this.rd(ptr) | (this.rd((ptr & 0xff00) | ((ptr + 1) & 0xff)) << 8); this.pc = pc + 3; break; }
    }
    this.pc &= 0xffff;
    let cyc = o.cyc;
    const readOps = { ADC: 1, AND: 1, CMP: 1, EOR: 1, LDA: 1, LDX: 1, LDY: 1, ORA: 1, SBC: 1 };
    if (extra && readOps[o.mn]) cyc++;
    const br = (cond) => { if (cond) { cyc += ((this.pc & 0xff00) !== (addr & 0xff00)) ? 2 : 1; this.pc = addr; } };
    const rmw = (f) => { if (o.mode === 'acc') this.a = f(this.a); else this.wr(addr, f(this.rd(addr))); };
    switch (o.mn) {
      case 'ADC': { const m = this.rd(addr); this.adc(m); break; }
      case 'SBC': { const m = this.rd(addr); this.sbc(m); break; }
      case 'AND': this.a = this.nz(this.a & this.rd(addr)); break;
      case 'ORA': this.a = this.nz(this.a | this.rd(addr)); break;
      case 'EOR': this.a = this.nz(this.a ^ this.rd(addr)); break;
      case 'ASL': rmw((v) => { this.p = (this.p & ~1) | (v >> 7); return this.nz(v << 1); }); break;
      case 'LSR': rmw((v) => { this.p = (this.p & ~1) | (v & 1); return this.nz(v >> 1); }); break;
      case 'ROL': rmw((v) => { const c = this.p & 1; this.p = (this.p & ~1) | (v >> 7); return this.nz((v << 1) | c); }); break;
      case 'ROR': rmw((v) => { const c = this.p & 1; this.p = (this.p & ~1) | (v & 1); return this.nz((v >> 1) | (c << 7)); }); break;
      case 'BCC': br(!(this.p & 1)); break; case 'BCS': br(this.p & 1); break;
      case 'BEQ': br(this.p & 2); break; case 'BNE': br(!(this.p & 2)); break;
      case 'BMI': br(this.p & 0x80); break; case 'BPL': br(!(this.p & 0x80)); break;
      case 'BVC': br(!(this.p & 0x40)); break; case 'BVS': br(this.p & 0x40); break;
      case 'BIT': { const m = this.rd(addr); this.p = (this.p & 0x3d) | (m & 0xc0) | ((m & this.a) ? 0 : 2); break; }
      case 'BRK': this.pc = (pc + 2) & 0xffff; this.push(this.pc >> 8); this.push(this.pc & 0xff); this.push(this.p | 0x30); this.p |= 4; this.pc = this.rd(0xfffe) | (this.rd(0xffff) << 8); break;
      case 'CLC': this.p &= ~1; break; case 'SEC': this.p |= 1; break;
      case 'CLD': this.p &= ~8; break; case 'SED': this.p |= 8; break;
      case 'CLI': this.p &= ~4; break; case 'SEI': this.p |= 4; break;
      case 'CLV': this.p &= ~0x40; break;
      case 'CMP': this.cmp(this.a, this.rd(addr)); break;
      case 'CPX': this.cmp(this.x, this.rd(addr)); break;
      case 'CPY': this.cmp(this.y, this.rd(addr)); break;
      case 'DEC': this.wr(addr, this.nz(this.rd(addr) - 1)); break;
      case 'INC': this.wr(addr, this.nz(this.rd(addr) + 1)); break;
      case 'DEX': this.x = this.nz(this.x - 1); break; case 'DEY': this.y = this.nz(this.y - 1); break;
      case 'INX': this.x = this.nz(this.x + 1); break; case 'INY': this.y = this.nz(this.y + 1); break;
      case 'JMP': this.pc = addr; break;
      case 'JSR': { const r = (pc + 2) & 0xffff; this.push(r >> 8); this.push(r & 0xff); this.pc = addr; break; }
      case 'RTS': this.pc = ((this.pop() | (this.pop() << 8)) + 1) & 0xffff; break;
      case 'RTI': this.p = (this.pop() & ~0x10) | 0x20; this.pc = this.pop() | (this.pop() << 8); break;
      case 'LDA': this.a = this.nz(this.rd(addr)); break;
      case 'LDX': this.x = this.nz(this.rd(addr)); break;
      case 'LDY': this.y = this.nz(this.rd(addr)); break;
      case 'STA': this.wr(addr, this.a); break;
      case 'STX': this.wr(addr, this.x); break;
      case 'STY': this.wr(addr, this.y); break;
      case 'NOP': break;
      case 'PHA': this.push(this.a); break; case 'PHP': this.push(this.p | 0x30); break;
      case 'PLA': this.a = this.nz(this.pop()); break; case 'PLP': this.p = (this.pop() & ~0x10) | 0x20; break;
      case 'TAX': this.x = this.nz(this.a); break; case 'TAY': this.y = this.nz(this.a); break;
      case 'TXA': this.a = this.nz(this.x); break; case 'TYA': this.a = this.nz(this.y); break;
      case 'TSX': this.x = this.nz(this.sp); break; case 'TXS': this.sp = this.x; break;
    }
    this.cycles += cyc;
    return cyc;
  }
  cmp(r, m) { const d = r - m; this.p = (this.p & ~1) | (d >= 0 ? 1 : 0); this.nz(d); }
  adc(m) {
    const c = this.p & 1;
    if (this.p & 8) {
      let lo = (this.a & 0xf) + (m & 0xf) + c; let hi = (this.a >> 4) + (m >> 4);
      if (lo > 9) { lo += 6; hi++; }
      const bin = this.a + m + c;
      this.p = (this.p & 0x3d) | ((bin & 0xff) ? 0 : 2);
      this.p = (this.p & 0x7f) | ((hi << 4) & 0x80);
      this.p = (this.p & ~0x40) | ((~(this.a ^ m) & (this.a ^ (hi << 4)) & 0x80) ? 0x40 : 0);
      if (hi > 9) hi += 6;
      this.p = (this.p & ~1) | (hi > 15 ? 1 : 0);
      this.a = ((hi << 4) | (lo & 0xf)) & 0xff;
    } else {
      const r = this.a + m + c;
      this.p = (this.p & ~0x41) | (r > 255 ? 1 : 0) | ((~(this.a ^ m) & (this.a ^ r) & 0x80) ? 0x40 : 0);
      this.a = this.nz(r);
    }
  }
  sbc(m) {
    if (this.p & 8) {
      const c = this.p & 1; const bin = this.a - m - (1 - c);
      let lo = (this.a & 0xf) - (m & 0xf) - (1 - c); let hi = (this.a >> 4) - (m >> 4);
      if (lo < 0) { lo -= 6; hi--; } if (hi < 0) hi -= 6;
      this.p = (this.p & ~0x41) | (bin >= 0 ? 1 : 0) | (((this.a ^ m) & (this.a ^ bin) & 0x80) ? 0x40 : 0);
      this.nz(bin);
      this.a = ((hi << 4) | (lo & 0xf)) & 0xff;
    } else this.adc(m ^ 0xff);
  }
}
