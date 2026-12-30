# Well Log Sim

Well-log interpretation, simulation and inversion in the browser. Open a LAS, DLIS, Excel or CSV file, interpret it, build an earth model, and watch simulated logs redraw while you edit the model.

**Try it:** https://nkanter04.github.io/well-log-sim/

Files stay in your browser. Nothing is uploaded. Your last ten projects are kept in the browser, and any change can be undone. If you have no logs at hand, **File > Open the synthetic example well** opens a calculated well with logs, core, formation pressures and a survey.

This is an independent project, written from scratch as an interactive alternative for students who use UT Austin's UTAPWeLS. It isn't affiliated with or endorsed by UT Austin, and it contains no UTAPWeLS code, artwork, text or data.

## Run

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # unit, physics and speed tests
npm run build
npm run gen:weights  # regenerate the focusing filters after changing their design
```

## What it does

| Window | What you can do |
|---|---|
| Curves and zones | Read LAS 1.2/2.0, DLIS, Excel and CSV, match curves to roles by name and unit, remember names you match by hand, depth shift, filter, splice, normalize, calculate curves from formulas, set zones or load tops. Core, pressure and deviation come from tables or from LAS curves |
| Earth model | Build beds from logs or from a list of boundaries. Drag boundaries. Give each bed rock, shale and fluid volumes |
| Log simulation | Live array induction, laterolog, density, neutron, photoelectric, gamma ray, sonic. Layered-earth induction and LWD, and 2D laterolog on request |
| Petrophysical calculator | Shale volume, porosity, saturation (Archie, laminated, Simandoux, Indonesia, Waxman-Smits, dual water, Juhasz), permeability, net pay, Monte Carlo uncertainty. Parameters can differ by zone |
| Log quality | Flag bad hole, repair a log from the others with a tested error, balance logs between wells |
| Mineral volumes | Mineral volumes from several logs, M-N and matrix density-U plots, clay type from thorium and potassium, organic carbon |
| Water and flushed zone | Rw from SP, flushed-zone saturation, movable hydrocarbon, hydrocarbon density, running totals of hydrocarbon, storage and flow |
| Rock mechanics | Shear estimate, impedance logs, vertical and horizontal stress, pore pressure, rock strength, mud weight limits for vertical wells |
| Crossplots | Neutron-density, Pickett, Thomas-Stieber, Buckles, photoelectric-density, histograms and any two curves. Selected points are shaded on the logs |
| Inversion | Joint inversion of several logs at each depth, bed-by-bed inversion through the tool simulators, and sampling for uncertainty |
| Rock typing | Winland, flow zone indicator and reservoir quality index classes, random-forest prediction, saturation-height, Lorenz plot |
| NMR, Sonic, Invasion | T2 distributions and echo trains, borehole waveforms and coherence, elastic moduli, fluid substitution, two-phase radial invasion |
| Pressure | Fluid gradients, free-water level, drawdown and buildup |
| Pore scale | Generated or micro-CT rock cubes: permeability, formation factor, drainage capillary pressure, resistivity index |
| Multiwell | Correlation panel, pay table, kriged zone maps, oil or gas in place above a contact, 3D view |
| Scripts | Small JavaScript programs on the curves |

Tasks open in their own windows over the log tracks, from the menus, the buttons or the project tree. Windows can be moved, resized, docked or folded away. An interval of operation limits simulations, inversions and plots to part of the well, and track layouts can be saved as templates.

Methods, limits and references are listed in the app under **Help > Methods and references**.

## Accuracy

- `npm test` compares the solvers with closed-form or independent answers, and recovers the example well's known porosity, shale and saturation.
- The layered-earth induction agrees with [empymod](https://github.com/emsig/empymod), an independent open-source solver, in dipping anisotropic layers from 20 kHz to 2 MHz.
- DLIS and Excel readers are tested on files written by other libraries.
- Pore-scale permeability matches the exact slit and duct solutions and published sphere-array drag. The saturation exponent of generated sandstones settles near 2 to 2.5 at low saturation, the same at 96 and 128 voxels a side; steps finer than the voxels are flagged and not fitted.
- The DLIS reader matches dlisio on 200 randomly structured made-up files. It has not yet been tried on a contractor file.
- The live induction is an approximation meant for editing. Its 90-in curve overshoots by about 20 % next to beds about 40 ft thick. Use the layered-earth solution for final comparisons.
- The simulated tools are generic, because the exact designs are private. Expect the right shape and trend, not a contractor's numbers.
- Mineral volumes, SP, flushed-zone and mechanics methods are tested on synthetic data only. Strength, stress and organic carbon need local calibration.
- Nuclear logs come from volumetric mixing and vertical response functions, not particle transport.

## Limits

No LAS 3 or old .xls files. DLIS images and waveforms are skipped. Field maps have no faults. The nuclear tools are fast response functions rather than particle transport.

## Layout

| Path | What |
|---|---|
| `src/las/` | LAS, DLIS, Excel and table reading, curve recognition |
| `src/model/` | Store, wells, project files, example well, link from curves to calculations |
| `src/petro/` | Log calculations, fluids, minerals, elastic, rock typing, surfaces and volumes, pressure tests, formulas |
| `src/physics/` | Tool simulators. `worker.ts` runs the live ones |
| `src/inversion/` | Least squares, sampling, joint and bed-by-bed inversion |
| `src/jobs/` | Worker for long calculations |
| `src/script/` | Script runner, isolated and without network access |
| `src/render/`, `src/ui/` | WebGL2 tracks, plots and panels |
