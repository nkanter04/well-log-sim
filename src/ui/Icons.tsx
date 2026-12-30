// Icons drawn for this app, on a 16 by 16 grid.
import type { ReactNode } from "react";

const K = "#222", B = "#1558c0", O = "#c55a11", G = "#2e8b3d", R = "#c62828", Y = "#f6c945";
const line = (d: string, c = K, w = 1.4) => <path d={d} fill="none" stroke={c} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />;
const fill = (d: string, c: string, s?: string) => <path d={d} fill={c} stroke={s} strokeWidth={s ? 1 : undefined} strokeLinejoin="round" />;
const word = (t: string, c = K, size = 7, y = 11) => <text x={8} y={y} textAnchor="middle" fontSize={size} fontWeight={700} fontFamily="Arial, sans-serif" fill={c}>{t}</text>;
const beds = <>{fill("M2 2h12v3H2z", Y)}{fill("M2 5h12v4H2z", "#a9a15a")}{fill("M2 9h12v2H2z", "#6fb7ea")}{fill("M2 11h12v3H2z", Y)}</>;

const ART = {
  save: <>{fill("M2 2h10l2 2v10H2z", "#4f6fae", K)}{fill("M5 2h5v4H5z", "#fff")}{fill("M4 9h8v5H4z", "#fff")}</>,
  open: <>{fill("M1 4h5l1 1h6v2H4l-3 6z", "#e0a83a", K)}{fill("M4 7h11l-3 6H1z", Y, K)}</>,
  import: <>{fill("M3 1h7l3 3v11H3z", "#fff", K)}{line("M8 5v6M5.5 8.5 8 11l2.5-2.5", G, 1.7)}</>,
  export: <>{fill("M3 1h7l3 3v11H3z", "#fff", K)}{line("M8 11V5M5.5 7.5 8 5l2.5 2.5", B, 1.7)}</>,
  undo: line("M4 3 1.5 6 4 9M2 6h7a4 4 0 0 1 0 8H6", B, 1.7),
  redo: line("M12 3l2.5 3L12 9M14 6H7a4 4 0 0 0 0 8h3", B, 1.7),
  well: <>{line("M5 14 7.5 4h1L11 14M5.8 11h4.4M6.5 8h3", K)}{line("M8 1v2M3 14h10", K)}</>,
  addwell: <>{fill("M0 0h16v16H0z", "#ffe96b")}{line("M8 14 10 5h1l2 9M8.8 11h3.4", K)}{line("M4 3v6M1 6h6", G, 2)}</>,
  wells: <>{line("M2 13 4 4l2 9M10 13l2-9 2 9", K)}{line("M4 6c3 2 5-1 8 1M5 10c3 2 4-1 6 1", O)}</>,
  tracks: <>{fill("M1 1h14v14H1z", "#fff", K)}{fill("M1 1h14v3H1z", "#ff8c1a")}{line("M5.7 1v14M10.3 1v14", K, 1)}{line("M3 5l1 3-2 3 1 3", B, 1)}{line("M8 5 7 8l2 3-1 3", R, 1)}{line("M13 5l-1 4 2 3-1 2", G, 1)}</>,
  beds,
  build: <>{beds}{line("M1 5h14M1 9h14M1 11h14", B, 1.2)}</>,
  makeup: <>{fill("M2 2h12v12H2z", "#fff", K)}{fill("M2 2h5v12H2z", Y)}{fill("M7 2h3v12H7z", "#a9a15a")}{fill("M10 2h2v12h-2z", "#6fb7ea")}{fill("M12 2h2v12h-2z", G)}</>,
  table: <>{fill("M1 2h14v12H1z", "#fff", K)}{fill("M1 2h14v3H1z", "#c9c9c9", K)}{line("M1 8h14M1 11h14M6 2v12M10.5 2v12", K, 1)}</>,
  class: <>{fill("M2 2h6v6H2z", R)}{fill("M8 8h6v6H8z", B)}{fill("M8 2h6v6H8z", Y)}{fill("M2 8h6v6H2z", G)}</>,
  edit: <>{line("M3 1l2 4-3 3 3 3-2 4", B)}{fill("M7 13l1-3 5-6 2 2-5 6z", Y, K)}</>,
  quality: <>{line("M2 2l2 4-2 4 2 4", R)}{line("M7 9l2.5 3L14 4", G, 2)}</>,
  calc: <>{fill("M2 1h12v14H2z", "#dfe6ee", K)}{fill("M4 3h8v3H4z", "#b9e0a5", K)}{line("M5 9h.01M8 9h.01M11 9h.01M5 12h.01M8 12h.01M11 12h.01", K, 2)}</>,
  interpret: <>{fill("M2 1h12v14H2z", "#eaf2ff", K)}{word("φSw", B, 6.5, 10.5)}</>,
  minerals: <>{fill("M8 1l6 4-2 8H4L2 5z", "#d9b38c", K)}{line("M8 1 6 6l2 7 2-7zM2 5l4 1 4 0 4-1", K, 0.8)}</>,
  fluids: <>{fill("M8 1c3 4 5 6 5 9a5 5 0 0 1-10 0c0-3 2-5 5-9z", "#5aa9e6", K)}{line("M6 11a2.5 2.5 0 0 0 2.5 2", "#fff")}</>,
  crossplot: <>{line("M2 1v13h13", K)}{[[4, 12], [6, 10], [7, 11], [8, 8], [10, 7], [11, 5], [13, 4], [9, 9]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r={1.2} fill={B} />)}</>,
  hist: <>{line("M2 1v13h13", K)}{fill("M3 10h2.5v3.5H3zM5.5 6H8v7.5H5.5zM8 3h2.5v10.5H8zM10.5 8H13v5.5h-2.5z", B)}</>,
  rocks: <>{fill("M1 1h14v4H1z", Y)}{fill("M1 5h14v3H1z", O)}{fill("M1 8h14v4H1z", G)}{fill("M1 12h14v3H1z", B)}</>,
  mechanics: <>{fill("M5 5h6v6H5z", "#d5c3a0", K)}{line("M8 0v3M8 16v-3M0 8h3M16 8h-3", R, 1.7)}</>,
  pressure: <>{line("M2 1v13h13", K)}{line("M3 3l5 5M8 8l2 6", R, 1.6)}</>,
  resistivity: word("Ω", K, 15, 13.5),
  nuclear: <>{<circle cx={8} cy={8} r={7} fill={Y} stroke={K} />}{line("M4 8h8M8 4v8M5.2 5.2l5.6 5.6M10.8 5.2l-5.6 5.6", K, 1)}{<circle cx={8} cy={8} r={2} fill={K} />}</>,
  sonic: <>{line("M1 8h2l1-4 2 9 2-11 2 11 2-7 1 2h2", B)}</>,
  nmr: <>{line("M1 13c3 0 3-9 5-9s1 6 3 6 2-3 3-3 1 6 3 6", R)}{word("T2", K, 5, 5)}</>,
  invasion: <>{fill("M1 2h14v12H1z", Y)}{fill("M5 2h6v12H5z", "#6fb7ea")}{fill("M7 2h2v12H7z", "#7a5a3a")}</>,
  pores: <>{fill("M1 1h14v14H1z", "#6fb7ea")}{[[4, 4, 3], [11, 5, 3.5], [5, 11, 3.5], [12, 12, 2.7]].map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} fill="#d5c3a0" stroke={K} strokeWidth={0.7} />)}</>,
  invert: <>{line("M2 1v13h13", K)}{line("M3 2c1 7 4 9 11 10", R, 1.7)}{[[4, 6], [7, 10], [11, 11.5]].map(([x, y]) => <circle key={x} cx={x} cy={y} r={1.3} fill="#fff" stroke={K} />)}</>,
  layers: <>{line("M3 2v3h6v4H5v3h7v3", B)}{line("M3 2c0 5 7 3 5 7s4 3 4 6", R, 1.2)}</>,
  script: <>{fill("M1 2h14v12H1z", "#fff", K)}{line("M4 6l2 2-2 2M8 11h4", G)}</>,
  units: <>{word("ft", K, 8, 7)}{word("m", B, 8, 15)}</>,
  help: <>{<circle cx={8} cy={8} r={7} fill={B} />}{word("?", "#fff", 11, 12)}</>,
  pan: line("M8 1v14M1 8h14M8 1 6 3M8 1l2 2M8 15l-2-2M8 15l2-2M1 8l2-2M1 8l2 2M15 8l-2-2M15 8l-2 2", K, 1.3),
  select: fill("M3 1v12l3-3 2 5 2-1-2-5h4z", "#fff", K),
  bounds: line("M1 3h14M1 7h14M1 10h14M1 13h14", B, 1.5),
  addbed: <>{line("M1 11h14", B, 1.6)}{line("M8 1v7M4.5 4.5h7", G, 2)}</>,
  movebed: <>{line("M1 8h14", B, 1.6)}{line("M8 1v5M8 15v-5M6 3l2-2 2 2M6 13l2 2 2-2", K, 1.3)}</>,
  delbed: <>{line("M1 13h14", B, 1.6)}{line("M4.5 2l7 7M11.5 2l-7 7", R, 2)}</>,
  zoomin: <>{<circle cx={6.5} cy={6.5} r={4.5} fill="#dff0ff" stroke={K} strokeWidth={1.3} />}{line("M10 10l4.5 4.5", O, 2)}{line("M4.5 6.5h4M6.5 4.5v4", B)}</>,
  zoomout: <>{<circle cx={6.5} cy={6.5} r={4.5} fill="#dff0ff" stroke={K} strokeWidth={1.3} />}{line("M10 10l4.5 4.5", O, 2)}{line("M4.5 6.5h4", B)}</>,
  zoombox: <>{<rect x={1.5} y={3.5} width={13} height={9} fill="#dff0ff" stroke={B} strokeDasharray="2 1.5" />}{line("M8 5v6M6 7l2-2 2 2M6 9l2 2 2-2", K, 1.2)}</>,
  ioo: <>{line("M1 3h14M1 13h14", G, 2)}{line("M8 5v6M6 7l2-2 2 2M6 9l2 2 2-2", K, 1.2)}</>,
  whole: line("M2 1h12M2 15h12M8 3v10M6 5l2-2 2 2M6 11l2 2 2-2", K, 1.3),
  back: fill("M1 8l6-5v3h8v4H7v3z", "#9aa7b8", K),
  ahead: fill("M15 8 9 3v3H1v4h8v3z", "#9aa7b8", K),
  addtrack: <>{fill("M1 1h7v14H1z", "#fff", K)}{fill("M1 1h7v3H1z", "#ff8c1a")}{line("M12 5v6M9.5 8h5", G, 2)}</>,
  values: <>{line("M4 1l2 5-3 4 2 5", R)}{word("1.2", K, 6, 10)}</>,
  tree: <>{line("M3 2v11h4M3 7h4", K, 1)}{fill("M1 1h4v3H1zM8 5h6v3H8zM8 11h6v3H8z", Y, K)}</>,
  keep: <>{line("M8 1v8M5 6l3 3 3-3M2 11v3h12v-3", K, 1.5)}</>,
} satisfies Record<string, ReactNode>;
export type IconName = keyof typeof ART;
export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }) => <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">{ART[name]}</svg>;
