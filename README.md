# Well Log Sim

A fast, browser-based well-log simulator for formation evaluation. You build an earth model and the simulated logs redraw live while you edit it.

**Try it:** https://nkanter04.github.io/well-log-sim/

It's an independent, from-scratch project, written as a faster, more interactive alternative for students who use UT Austin's UTAPWeLS. It isn't affiliated with or endorsed by UT Austin and contains no UTAPWeLS code. v0.1 covers resistivity and induction logs. Nuclear, sonic, NMR, invasion and inversion modules are planned.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit + physics + speed tests
npm run gen:weights  # regenerate precomputed focusing filters after changing the design
```

## What's in v0.1 (the live tier)

- **Earth model:** horizontal beds, each with Rt, Rxo and invasion radius ri, plus a borehole (Rm, diameter).
  - Drag boundaries in the Model track.
  - Double-click the Model track to split a bed; press Del to remove the selected bed.
  - Undo and redo with Ctrl+Z / Ctrl+Y.
- **Array induction (AI 10/20/30/60/90 in):** software-focused combinations of 12 two-coil Doll (Born) responses.
  - Borehole-corrected.
  - Each curve uses depth filters designed for a 2-ft vertical resolution.
  - The far-field 1/z² tail is cancelled (Σ w·L = 0).
  - Weights are precomputed in `src/physics/weights.json`.
- **Unfocused 2-coil sonde:** included for teaching, with optional first-order skin effect at 20 kHz.
- **Laterolog (deep/shallow):** radial pseudo-geometric factor plus Gaussian vertical averaging.
- **LAS 2.0:** import field logs to overlay on the simulated curves; export the simulated and model curves.
- **Performance:**
  - The physics runs in a Web Worker; about 15 ms per full re-simulation at 2,000 samples.
  - Curves are drawn with WebGL2 instanced line segments.
  - Edits never block the UI thread.

## Known limits of the live tier

These are approximations. The 90-in curve overshoots by about 20% next to beds about 40 ft thick. The laterolog ignores borehole effects. Dipping beds, anisotropy and exact EM physics come with the rigorous 1D (Hankel-transform) and 2D (axisymmetric finite-difference) solvers, which are planned in Rust/WebAssembly.

## Layout

| Path | What |
|---|---|
| `src/las/` | LAS 2.0 reader/writer |
| `src/model/` | Earth-model types, Zustand store with undo |
| `src/physics/dollKernel.ts` | Tabulated cumulative Doll geometric factors |
| `src/physics/arrayInduction.ts` | Focusing-filter design |
| `src/physics/live.ts` | Live-tier simulation |
| `src/physics/worker.ts`, `client.ts` | Worker and request coalescing |
| `src/render/lineRenderer.ts` | WebGL2 line renderer |
| `src/ui/` | React UI |
