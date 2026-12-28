// Formula calculator. Parses expressions over curve names without eval.
//   sqrt((NPHI^2 + DPHI^2)/2)      if(GR > 75, NaN, RHOB)      "AT90 (raw)" * 2
export type Lookup = (name: string) => Float64Array | undefined;
type Node = (i: number) => number;

const FN: Record<string, (...a: number[]) => number> = {
  sqrt: Math.sqrt, log10: Math.log10, log: Math.log10, ln: Math.log, exp: Math.exp, abs: Math.abs,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, min: Math.min, max: Math.max, pow: Math.pow, round: Math.round,
  clip: (x, a, b) => Math.min(b, Math.max(a, x)), if: (c, a, b) => (c ? a : b), isnan: (x) => (Number.isNaN(x) ? 1 : 0),
};
export const FUNCTION_NAMES = Object.keys(FN);

export function compile(src: string, look: Lookup): { at: Node; curves: string[] } {
  const tk = src.match(/\s+|\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[A-Za-z_][\w.:]*|"[^"]+"|<=|>=|==|!=|&&|\|\||[-+*/^(),<>]|./g)?.filter((t) => t.trim()) ?? [];
  let p = 0;
  const curves = new Set<string>();
  const peek = () => tk[p];
  const eat = (t: string) => {
    if (tk[p] !== t) throw new Error(tk[p] ? `Expected "${t}" but found "${tk[p]}"` : `Expected "${t}" at the end`);
    p++;
  };
  const LEVELS: Array<Record<string, (a: number, b: number) => number>> = [
    { "||": (a, b) => (a || b ? 1 : 0) },
    { "&&": (a, b) => (a && b ? 1 : 0) },
    { "<": (a, b) => +(a < b), ">": (a, b) => +(a > b), "<=": (a, b) => +(a <= b), ">=": (a, b) => +(a >= b), "==": (a, b) => +(a === b), "!=": (a, b) => +(a !== b) },
    { "+": (a, b) => a + b, "-": (a, b) => a - b },
    { "*": (a, b) => a * b, "/": (a, b) => a / b },
  ];
  const level = (l: number): Node => {
    if (l === LEVELS.length) return unary();
    let a = level(l + 1);
    while (peek() !== undefined && Object.hasOwn(LEVELS[l], peek())) {
      const f = LEVELS[l][tk[p++]];
      const x = a;
      const b = level(l + 1);
      a = (i) => f(x(i), b(i));
    }
    return a;
  };
  const unary = (): Node => {
    if (peek() === "-") {
      p++;
      const a = unary();
      return (i) => -a(i);
    }
    const base = atom();
    if (peek() === "^") {
      p++;
      const e = unary();
      return (i) => Math.pow(base(i), e(i));
    }
    return base;
  };
  const atom = (): Node => {
    const t = tk[p++];
    if (t === undefined) throw new Error("The formula ends too early");
    if (t === "(") {
      const a = level(0);
      eat(")");
      return a;
    }
    if (/^[\d.]/.test(t)) {
      const v = Number(t);
      if (Number.isNaN(v)) throw new Error(`"${t}" is not a number`);
      return () => v;
    }
    const quoted = t.startsWith('"');
    if (!quoted && peek() === "(") {
      const f = Object.hasOwn(FN, t.toLowerCase()) ? FN[t.toLowerCase()] : undefined;
      if (!f) throw new Error(`Unknown function "${t}"`);
      p++;
      const args = [level(0)];
      while (peek() === ",") {
        p++;
        args.push(level(0));
      }
      eat(")");
      return (i) => f(...args.map((a) => a(i)));
    }
    if (!quoted && /^nan$/i.test(t)) return () => NaN;
    if (!quoted && /^pi$/i.test(t)) return () => Math.PI;
    if (!quoted && !/^[A-Za-z_]/.test(t)) throw new Error(`Unexpected "${t}"`);
    const name = quoted ? t.slice(1, -1) : t;
    const c = look(name);
    if (!c) throw new Error(`No curve named "${name}"`);
    curves.add(name);
    return (i) => c[i];
  };
  const at = level(0);
  if (p < tk.length) throw new Error(`Unexpected "${tk[p]}"`);
  return { at, curves: [...curves] };
}
export function evaluate(src: string, n: number, look: Lookup): Float64Array {
  const { at } = compile(src, look);
  return Float64Array.from({ length: n }, (_, i) => {
    const v = at(i);
    return Number.isFinite(v) ? v : NaN;
  });
}
