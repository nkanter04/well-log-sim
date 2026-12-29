// DLIS (API RP 66 version 1) reader: frames of scalar channels from every logical
// file on the storage unit. Each frame becomes one set of curves.
import type { LasCurve, LasFile, LasHeaderItem } from "./las";

export interface DlisFrame { file: number; name: string; las: LasFile; samples: number; top: number; base: number; skipped: string[] }

type Val = number | string | ObName;
interface ObName { origin: number; copy: number; id: string }
interface Attr { label: string; count: number; code: number; units: string; value: Val[] }
interface Obj { name: ObName; at: Map<string, Attr> }
const key = (o: ObName) => `${o.origin}/${o.copy}/${o.id}`;
const LATIN = new TextDecoder("latin1");

/** Bytes used by each fixed-size representation code. */
const SIZE: Record<number, number> = { 1: 2, 2: 4, 3: 8, 4: 12, 5: 4, 6: 4, 7: 8, 8: 16, 9: 24, 10: 8, 11: 16, 12: 1, 13: 2, 14: 4, 15: 1, 16: 2, 17: 4, 21: 8, 26: 1 };

class Cursor {
  b: Uint8Array;
  v: DataView;
  p = 0;
  constructor(b: Uint8Array) {
    this.b = b;
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  get left() { return this.b.length - this.p; }
  str(n: number) { const s = LATIN.decode(this.b.subarray(this.p, this.p + n)); if (n > this.left) throw new RangeError(); this.p += n; return s; }
  u8() { return this.v.getUint8(this.p++); }
  uvari() {
    const a = this.u8();
    if (a < 0x80) return a;
    if (a < 0xc0) return ((a & 0x3f) << 8) | this.u8();
    this.p += 3;
    return (a & 0x3f) * 2 ** 24 + (this.v.getUint32(this.p - 4) & 0xffffff);
  }
  ident() { return this.str(this.u8()); }
  obname(): ObName { return { origin: this.uvari(), copy: this.u8(), id: this.ident() }; }
  read(code: number): Val {
    const { v } = this, p = this.p, n = SIZE[code];
    if (n) this.p += n;
    switch (code) {
      case 1: { const w = v.getInt16(p); return ((w >> 4) / 2048) * 2 ** (w & 15); }
      case 2: case 3: case 4: case 10: return v.getFloat32(p);
      case 5: { const w = v.getUint32(p), m = (w & 0xffffff) / 2 ** 24; return (w >>> 31 ? -1 : 1) * m * 16 ** (((w >>> 24) & 127) - 64); }
      case 6: {
        // VAX order: bytes 2 1 4 3.
        const w = ((v.getUint8(p + 1) << 24) | (v.getUint8(p) << 16) | (v.getUint8(p + 3) << 8) | v.getUint8(p + 2)) >>> 0, e = (w >>> 23) & 255;
        return e ? (w >>> 31 ? -1 : 1) * (0.5 + (w & 0x7fffff) / 2 ** 24) * 2 ** (e - 128) : w >>> 31 ? NaN : 0;
      }
      case 7: case 8: case 9: case 11: return v.getFloat64(p);
      case 12: return v.getInt8(p);
      case 13: return v.getInt16(p);
      case 14: return v.getInt32(p);
      case 15: case 26: return v.getUint8(p);
      case 16: return v.getUint16(p);
      case 17: return v.getUint32(p);
      case 18: case 22: return this.uvari();
      case 19: case 27: return this.ident();
      case 20: return this.str(this.uvari());
      case 21: { const b = (i: number) => v.getUint8(p + i), z = (x: number) => String(x).padStart(2, "0"); return `${1900 + b(0)}-${z(b(1) & 15)}-${z(b(2))} ${z(b(3))}:${z(b(4))}`; }
      case 23: return this.obname();
      case 24: { this.ident(); return this.obname(); }
      case 25: { this.ident(); const o = this.obname(); this.ident(); return o; }
      default: throw new Error(`data code ${code} is not part of the format`);
    }
  }
}

/** Sets of objects: channel, frame, parameter and origin tables. */
function readSet(body: Uint8Array): { type: string; repeat: boolean; objects: Obj[] } {
  const c = new Cursor(body);
  const d0 = c.u8();
  if (d0 >> 5 < 5) throw new Error("a table without a set header");
  const type = d0 & 0x10 ? c.ident() : "";
  if (d0 & 8) c.ident();
  const attribute = (d: number, base?: Attr): Attr => {
    const a: Attr = base ? { ...base } : { label: "", count: 1, code: 19, units: "", value: [] };
    if (d & 0x10) a.label = c.ident();
    if (d & 8) a.count = c.uvari();
    if (d & 4) a.code = c.u8();
    if (d & 2) a.units = c.ident();
    if (d & 8 && !(d & 1)) a.value = a.value.slice(0, a.count);
    if (d & 1) a.value = Array.from({ length: a.count }, () => c.read(a.code));
    return a;
  };
  const tpl: Attr[] = [], fixed: Attr[] = [];
  while (c.left && c.b[c.p] >> 5 !== 3) {
    const d = c.u8();
    (d >> 5 === 2 ? fixed : tpl).push(attribute(d)); // invariant attributes are not repeated in objects
  }
  const objects: Obj[] = [];
  while (c.left) {
    if (c.u8() >> 5 !== 3) throw new Error("a damaged table");
    const o: Obj = { name: c.obname(), at: new Map([...fixed, ...tpl].map((a) => [a.label, a])) };
    for (let i = 0; c.left && c.b[c.p] >> 5 !== 3; i++) {
      const d = c.u8(), t = tpl[i];
      if (!t) throw new Error("a damaged table");
      if (d >> 5 === 0) o.at.delete(t.label);
      else o.at.set(t.label, attribute(d, t));
    }
    objects.push(o);
  }
  return { type, repeat: d0 >> 5 === 5, objects };
}

/** Tape image files wrap every block in 12-byte marks: kind, previous mark, next mark (little-endian). */
function withoutTapeMarks(b: Uint8Array): Uint8Array {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), next = (p: number) => v.getUint32(p + 8, true);
  if (b.length < 96 || v.getUint32(0, true) !== 0 || v.getUint32(4, true) !== 0 || next(0) <= 12 || !/^V1\.\d\d/.test(LATIN.decode(b.subarray(16, 21)))) return b;
  const parts: Uint8Array[] = [];
  for (let p = 0; p + 12 <= b.length && v.getUint32(p, true) === 0; ) {
    const q = next(p);
    if (q <= p) break;
    parts.push(b.subarray(p + 12, Math.min(q, b.length)));
    p = q;
  }
  const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
  let o = 0;
  for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}

/** Logical records, joined from their segments. Encrypted ones come without a body. */
function* records(raw: Uint8Array): Generator<{ table: boolean; type: number; body: Uint8Array | null }> {
  const b = withoutTapeMarks(raw);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 80;
  if (!/^\s*\d+\s*V1\.\d\d/.test(LATIN.decode(b.subarray(0, 9)))) {
    // Some files lack the storage label or have a tape image header before it.
    const at = LATIN.decode(b.subarray(0, 4096)).search(/V1\.\d\dRECORD/);
    if (at >= 4) p = at - 4 + 80;
    else if (b[2] === 0xff && b[3] === 1) p = 0;
    else throw new Error("this is not a DLIS file (RP 66 version 1)");
  }
  let parts: Uint8Array[] = [];
  while (p + 4 <= b.length) {
    const len = v.getUint16(p);
    if (b[p + 2] !== 0xff || len < 20) {
      if (b.subarray(p).every((x) => x === 0)) return; // padded tail
      throw new Error("the file is damaged");
    }
    const end = Math.min(b.length, p + len);
    for (let q = p + 4; q + 4 <= end; ) {
      const n = v.getUint16(q), at = b[q + 2], type = b[q + 3];
      if (n < 4 || q + n > end) {
        if (end === b.length) return; // cut-off file: keep what came before
        throw new Error("the file is damaged");
      }
      let last = q + n - (at & 4 ? 2 : 0) - (at & 2 ? 2 : 0);
      if (at & 1) last -= b[last - 1];
      if (!(at & 0x40)) parts = [];
      if (at & 0x10) { if (!(at & 0x20)) yield { table: !!(at & 0x80), type, body: null }; }
      else parts.push(b.subarray(q + 4, last));
      if (!(at & 0x20) && parts.length) {
        let body = parts[0];
        if (parts.length > 1) {
          body = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
          let o = 0;
          for (const x of parts) { body.set(x, o); o += x.length; }
        }
        yield { table: !!(at & 0x80), type, body };
        parts = [];
      }
      q += n;
    }
    p += len;
  }
}

const first = (o: Obj | undefined, label: string) => o?.at.get(label)?.value[0];
const text = (v: Val | undefined) => (v === undefined ? "" : typeof v === "object" ? v.id : String(v).trim());
/** Values that stand for "no reading". */
const isNull = (x: number) => x === -9999 || x === -999 || x === -9999.25 || Math.abs(x + 999.25) < 1e-3;
/** Index unit to feet. */
function toFeet(u: string): number {
  const m = /^\s*([\d.]+)?(?:\s*\/\s*([\d.]+))?\s*([a-z]+)\s*$/i.exec(u);
  const k = ({ m: 3.28084, meter: 3.28084, meters: 3.28084, metre: 3.28084, metres: 3.28084, dm: 0.328084, cm: 0.0328084, mm: 0.00328084, in: 1 / 12, inch: 1 / 12, inches: 1 / 12, ft: 1, f: 1, foot: 1, feet: 1 } as Record<string, number>)[m?.[3].toLowerCase() ?? ""];
  return k ? (k * Number(m?.[1] ?? 1)) / Number(m?.[2] ?? 1) : NaN;
}

export function readDlis(buf: ArrayBuffer): DlisFrame[] {
  interface Fr { o: Obj; ch: Array<{ o: Obj; code: number; n: number; data: number[] }>; ok: boolean }
  interface Logical { origin?: Obj; params: Obj[]; channels: Map<string, Obj>; frames: Map<string, Fr>; objs: Obj[] }
  const files: Logical[] = [];
  let cur: Logical | null = null, locked = false;
  const bind = (l: Logical) => {
    for (const o of l.objs.splice(0)) {
      const ch = (o.at.get("CHANNELS")?.value ?? []).map((n) => l.channels.get(key(n as ObName)));
      const list = ch.filter((c): c is Obj => !!c).map((c) => ({ o: c, code: Number(first(c, "REPRESENTATION-CODE") ?? 2), n: (c.at.get("DIMENSION")?.value ?? [1]).reduce<number>((a, x) => a * Number(x), 1), data: [] as number[] }));
      l.frames.set(key(o.name), { o, ch: list, ok: list.length === ch.length && list.length > 0 && list.every((c) => c.code >= 1 && c.code <= 27 && c.n >= 0) });
    }
  };
  for (const r of records(new Uint8Array(buf))) {
    if (!r.body) { locked ||= !r.table; continue; }
    if (r.table) {
      if (r.type === 0) files.push((cur = { params: [], channels: new Map(), frames: new Map(), objs: [] }));
      if (!cur || r.type > 5) continue;
      let s: ReturnType<typeof readSet>;
      // Curves cannot be read without the channel and frame tables; the rest is extra.
      try { s = readSet(r.body); } catch (e) { if (r.type === 3 || r.type === 4) throw new Error("the file is damaged", { cause: e }); continue; }
      if (s.repeat) continue; // an exact copy of an earlier table
      if (s.type === "ORIGIN") cur.origin ??= s.objects[0];
      else if (s.type === "PARAMETER") cur.params.push(...s.objects);
      else if (s.type === "CHANNEL") for (const o of s.objects) cur.channels.set(key(o.name), o);
      else if (s.type === "FRAME") cur.objs.push(...s.objects);
      continue;
    }
    if (r.type !== 0 || !cur) continue;
    if (cur.objs.length) bind(cur);
    const c = new Cursor(r.body);
    const fr = cur.frames.get(key(c.obname()));
    if (!fr?.ok) continue;
    c.uvari(); // frame number
    if (!c.left) continue;
    try {
      const row = fr.ch.map((h) => {
        const n = SIZE[h.code];
        if (h.n === 1) return c.read(h.code);
        if (n) c.p += n * h.n;
        else for (let i = 0; i < h.n; i++) c.read(h.code);
        return NaN;
      });
      if (c.left < 0) continue;
      row.forEach((x, i) => fr.ch[i].data.push(typeof x === "number" ? x : NaN));
    } catch (e) {
      if (!(e instanceof RangeError)) throw e; // a short last row is dropped
    }
  }
  const out: DlisFrame[] = [];
  files.forEach((l, k) => {
    const item = (mnemonic: string, v: Val | undefined, description: string): LasHeaderItem => ({ mnemonic, unit: "", value: text(v), description });
    const og = l.origin;
    const well = [item("WELL", first(og, "WELL-NAME"), "Well name"), item("COMP", first(og, "COMPANY"), "Company"), item("FLD", first(og, "FIELD-NAME"), "Field"), item("SRVC", first(og, "PRODUCER-NAME"), "Service company"), item("DATE", first(og, "CREATION-TIME"), "Date recorded")].filter((h) => h.value);
    const params = l.params.map((o) => ({ mnemonic: o.name.id, unit: o.at.get("VALUES")?.units ?? "", value: (o.at.get("VALUES")?.value ?? []).slice(0, 4).map(text).join(" "), description: text(first(o, "LONG-NAME")) }));
    for (const fr of l.frames.values()) {
      const n = fr.ch[0]?.data.length ?? 0;
      if (!n || fr.ch[0].n !== 1) continue;
      const spacing = fr.o.at.get("SPACING");
      const kind = text(first(fr.o, "INDEX-TYPE")).toUpperCase();
      const unit = text(first(fr.ch[0].o, "UNITS")) || spacing?.units || "";
      const ft = toFeet(unit);
      if (!Number.isFinite(ft) || /TIME|DRIFT/.test(kind)) continue; // not recorded against depth
      // Without an index type the rows are only counted, unless the first channel is plainly a depth.
      if (!kind && !/DEP|^INDEX$|^T?[MV]D$/i.test(fr.ch[0].o.name.id)) continue;
      const order = Uint32Array.from({ length: n }, (_, i) => i).filter((i) => Number.isFinite(fr.ch[0].data[i])).sort((a, b) => fr.ch[0].data[a] - fr.ch[0].data[b]);
      const used = new Set<string>();
      const curves: LasCurve[] = fr.ch.filter((c) => c.n === 1).map((c, i) => {
        let m = i ? c.o.name.id : "DEPT";
        for (let j = 2; used.has(m); j++) m = `${c.o.name.id}_${j}`;
        used.add(m);
        const data = Float64Array.from(order, (j) => { const x = c.data[j]; return i === 0 ? x * ft : isNull(x) ? NaN : x; });
        return { mnemonic: m, unit: i ? text(first(c.o, "UNITS")) : "F", description: text(first(c.o, "LONG-NAME")), data };
      });
      if (curves.length < 2) continue;
      const d = curves[0].data;
      out.push({ file: k + 1, name: fr.o.name.id, samples: d.length, top: d[0], base: d[d.length - 1], skipped: fr.ch.filter((c) => c.n > 1).map((c) => c.o.name.id), las: { version: [], well, params, other: "", curves, nullValue: -999.25, wrap: false } });
    }
  });
  if (!out.length) throw new Error(locked && !files.some((l) => [...l.frames.values()].some((fr) => fr.ch[0]?.data.length)) ? "the curves in this DLIS file are encrypted" : "no depth-indexed curves found in this DLIS file");
  return out;
}

/** One value in a given representation code, for tests. */
export const decode = (code: number, bytes: number[]) => new Cursor(Uint8Array.from(bytes)).read(code);
