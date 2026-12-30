import { Section } from "../kit";
import { FUNCTION_NAMES } from "../../petro/expr";

const T = (p: { rows: Array<[string, string]> }) => <table className="tbl kv"><tbody>{p.rows.map(([a, b]) => <tr key={a}><td>{a}</td><td>{b}</td></tr>)}</tbody></table>;

export function HelpPanel() {
  return (
    <div className="prose">
      <Section title="A first interpretation">
        <ol>
          <li>Open a log file from the File menu. Curves are matched to gamma ray, density, neutron, resistivity and so on. Check the table under Logs, Curves used, and choose any that were not found.</li>
          <li>Under Logs, Log quality and bad hole, flag bad hole and repair or leave out what it spoiled before anything else.</li>
          <li>In the Petrophysical calculator (General menu), read shale values from a thick shale, then find Rw in a clean water zone.</li>
          <li>Press Recalculate. Results update as you change a value, and every change can be undone.</li>
          <li>Check it: core porosity, a Pickett plot, and the shale distribution plot.</li>
          <li>Add formation zones under Logs and read net pay. Run Uncertainty before you quote one number.</li>
          <li>In thin beds, use Earth Model, Detect layer boundaries, then an inversion. Compare simulated and measured logs.</li>
        </ol>
      </Section>
      <Section title="Windows, tracks and templates" open={false}>
        <T rows={[
          ["Task windows", "Drag the title to move a window and the lower right corner to resize it. The buttons on the title fold it away, dock it beside the tracks, fill the work area or close it. Open windows are listed at the bottom of the screen."],
          ["Interval of operation (IoO)", "Limits simulations, inversions, crossplots and Quick Info to part of the well. Set it from any window, or drag over the depths with the button under the tracks. Green dashed lines mark it. Interpretation and net pay still cover the whole log."],
          ["Quick Info", "Statistics of the curve chosen in the project tree, and the zone and layer at the cursor."],
          ["Layer buttons", "Select a layer, and add, move or remove a boundary on any track. Hold the pointer on a button to see its name."],
          ["Track settings", "Click a track title or a curve name for its limits, colors and shading."],
          ["Templates", "The + beside Template saves the tracks you see. A template works on other wells: curves are matched by name, then by what they are used for."],
        ]} />
      </Section>
      <Section title="Shale, porosity and saturation" open={false}>
        <T rows={[
          ["Shale volume", "Gamma-ray index with linear, Larionov, Clavier or Stieber transforms. Or neutron-density separation. Or horizontal and vertical resistivity, with a shale value for each direction."],
          ["Porosity", "Shale-corrected density and neutron, averaged as root mean square. The hydrocarbon correction repeats porosity and saturation until both settle, and corrects density for fluid density and neutron for hydrogen content and excavation."],
          ["Archie", "Clean rock, or water salty enough to hide the shale."],
          ["Laminated", "Horizontal resistivity is shale and sandstone in parallel. Archie then applies to the sandstone alone. It has no answer when measured resistivity is above shale resistivity divided by shale volume, because the shale layers alone would conduct more than that. Such samples stay blank and are counted under No Sw, or can use Archie on the log resistivity as an upper limit of Sw."],
          ["Dispersed or mixed", "Simandoux, Indonesia, Juhasz, dual water and Waxman-Smits. Each needs its own shale values."],
          ["Effective and total", "Results give the shale-free part of bulk volume (PHIE, SW) and total values with bound water (PHIT, SWT). Compare core with the matching pair."],
          ["Shale beds", "Saturation is set to 1 where shale is above 90 % or shale-free porosity is below 1 %. The logs cannot resolve it there."],
          ["Hydrocarbon thickness", "Sum of porosity × (1 − Sw) × thickness, in true vertical feet when there is a survey."],
        ]} />
      </Section>
      <Section title="Log quality" open={false}>
        <T rows={[
          ["Bad hole", "Flagged where the hole is much larger than the bit, where the density correction is large, or where the hole size changes quickly. A pad can still read badly in a hole that passes all three."],
          ["Repair", "A straight-line fit to the other logs, learned only from good hole. The error shown comes from depth intervals left out of the fit, one at a time."],
          ["Balancing wells", "Shifts and stretches a log so its low and high values in one interval match those in a reference well. Use it only on an interval you expect to be the same rock in both."],
        ]} />
      </Section>
      <Section title="Minerals, clay and organic carbon" open={false}>
        <T rows={[
          ["Volumes", "Finds the set of volumes, none below zero and adding to one, that best explains the chosen logs. Each log is weighted by its noise. You need at least as many logs as unknown minerals."],
          ["Misfit", "About 1 or less means the logs are explained to within their noise. A good fit does not prove the mineral list is right."],
          ["Fluid", "Pores are filled with one fluid. Gas or light oil near the well shows up as extra porosity or as a poor fit."],
          ["Matrix density and U, M-N", "Both remove most of the porosity effect, so points fall near their minerals. Gas and shale move them. Barite in the mud spoils the photoelectric log."],
          ["Clay type", "Thorium over potassium. The limits are rules of thumb and overlap."],
          ["Organic carbon", "The gap between resistivity and a porosity log, scaled by thermal maturity (LOM). It has meaning in source rock, not in reservoirs. The density-only curve was set up for the Bakken shale."],
        ]} />
      </Section>
      <Section title="Water from SP, flushed zone and totals" open={false}>
        <T rows={[
          ["Rw from SP", "Full SP deflection between shale and a clean, thick water bed, with an ion activity correction for sodium chloride water. Not valid in oil-based mud. Fresh formation water often holds calcium or bicarbonate instead, and then this correction does not fit: take Rw from a water sample or a water zone."],
          ["Flushed-zone saturation", "The same saturation model as the Petrophysical calculator, with filtrate in place of formation water."],
          ["Movable hydrocarbon", "Porosity × (flushed-zone water saturation − deep water saturation). What remains is residual. This is displacement by filtrate, not a recovery factor."],
          ["Hydrocarbon density", "The value that lets density and neutron agree on one porosity, using the flushed-zone saturation. Very sensitive to small log errors, so use the middle of many samples."],
          ["Running totals", "Hydrocarbon thickness, storage and flow capacity added from the base up."],
        ]} />
      </Section>
      <Section title="Mechanics" open={false}>
        <T rows={[
          ["Shear estimate", "Greenberg and Castagna trends for brine-filled rock, mixed by mineral volume, then Gassmann for hydrocarbon."],
          ["Vertical stress", "Weight of the rock above. The density you assume above the first reading usually controls it."],
          ["Pore pressure", "A constant gradient, or Eaton's method from sonic in shale against a normal compaction trend. Eaton misses pressure that did not come from fast burial."],
          ["Horizontal stress", "Rock that cannot widen sideways, plus two tectonic strains to match a leak-off or minifrac test."],
          ["Strength", "Published sonic trends for sandstone, shale and carbonate. Scatter in the source data is wide. Calibrate with core tests."],
          ["Wall failure", "Mohr-Coulomb for a vertical well in linear elastic rock. Do not use it in an inclined well."],
        ]} />
      </Section>
      <Section title="Simulated logs" open={false}>
        <T rows={[
          ["Live resistivity", "Vertical and radial response functions with a skin-effect correction. Fast enough to follow a mouse, approximate across high contrasts."],
          ["Accurate induction", "Full layered-earth solution for coils in dipping, anisotropic beds. No borehole or invasion."],
          ["Laterolog", "Two-dimensional finite-difference solution with borehole and invasion, for a generic dual tool."],
          ["LWD propagation", "Phase and attenuation resistivity in layered, dipping, anisotropic beds."],
          ["Nuclear", "Density, neutron, photoelectric, gamma ray and capture cross section from the rock makeup, smoothed by each tool's vertical response. Not a particle transport simulation, so neutron matrix, gas and shale effects are approximations. Clean sandstone follows the published limestone-to-sandstone chart. A simulator that leaves this matrix effect out reads about 0.05 higher in clean wet sandstone and gives a joint inversion less shale."],
          ["NMR", "Clay, capillary and free-fluid peaks, with hydrocarbon relaxing at its bulk rate. Water-wet rock."],
          ["Sonic", "Monopole waveforms in a fluid-filled hole without a tool, then slowness-time coherence."],
          ["Invasion", "One-dimensional radial two-phase flow with salt mixing. No gravity and a fixed filtrate rate."],
        ]} />
        <p className="hint">Tool designs differ between companies and the exact ones are private. These are generic tools: expect the right shape and trend, and do not expect a match to the last percent with a contractor's simulator.</p>
      </Section>
      <Section title="Inversion and uncertainty" open={false}>
        <T rows={[
          ["Depth by depth", "Damped least squares on log misfit scaled by noise. Quick, but each depth stands alone, so thin beds stay smeared."],
          ["Known shale volume", "Holding the shale volume already calculated leaves two unknowns, so two good logs are enough. Its error is then not part of the reported uncertainty."],
          ["Bed by bed", "The same idea through the tool simulators, which takes shoulder beds and invasion into account. Bed boundaries are fixed."],
          ["Sampling", "Markov chain Monte Carlo around the best fit. Low and High hold 80 % of the samples."],
          ["Misfit", "About 1 means the logs are matched to within their noise. Above 2, the rock description is wrong somewhere: bad hole, another mineral, wrong shale values."],
          ["Net pay uncertainty", "Every run draws one full set of parameters, so errors are shared by all depths. Model choice is not included."],
        ]} />
      </Section>
      <Section title="Core, rock types and pressure" open={false}>
        <T rows={[
          ["Classes", "Best split of log pore-throat radius, flow zone indicator or reservoir quality index."],
          ["Prediction", "Random forest from logs, tested on whole core intervals that were left out."],
          ["Saturation-height", "Leverett J with Sw = Swirr + a·J^b for each class."],
          ["Contacts", "Straight-line fits to pressure against true vertical depth. Density is gradient ÷ 0.433. A single water depth uses the water density set in the Petrophysical calculator."],
          ["Buildup", "Horner for radial flow, spherical time for probes, with the logarithmic derivative."],
        ]} />
      </Section>
      <Section title="Maps and volumes" open={false}>
        <T rows={[
          ["Surfaces", "Kriging through the wells. The depth map can follow a tilted plane between and beyond them. Properties stay within the range the wells show."],
          ["Depths", "Below sea level, from each well's datum and path. Deviated wells are mapped where they meet the zone."],
          ["In place", "Rock above the contact × pay fraction × porosity × (1 − Sw), divided by Bo or Bg. Pay values come from the part of each well above the contact."],
          ["Limits", "No faults, and no layering inside a zone. The mapped uncertainty shows where wells are missing. It is not a calibrated error."],
        ]} />
      </Section>
      <Section title="Pore scale" open={false}>
        <T rows={[
          ["Permeability", "Slow viscous flow through the pore voxels, by a lattice Boltzmann method."],
          ["Formation factor", "Electric current through the connected brine. m = −ln F ÷ ln φ. Grains do not conduct, so clay is not covered."],
          ["Drainage", "Largest spheres that fit and can be reached from one end. Water is never trapped."],
          ["Saturation exponent", "From the brine left at each drainage step, plus a surface film. Generated rocks use about 24 voxels per grain here. Steps with throats under 1.5 voxels in radius miss water held in corners, so they are drawn in gray and left out of the fit."],
        ]} />
      </Section>
      <Section title="Files, units and formulas" open={false}>
        <T rows={[
          ["Opens", "LAS 1.2 and 2.0, DLIS (RP 66 version 1), Excel .xlsx, CSV and text tables, and project files (.wls)."],
          ["DLIS", "Every depth-indexed frame of ordinary curves. Images, waveforms and time-indexed frames are left out."],
          ["Excel", "The table may sit under title lines, with units in the header or on their own row. If several sheets fit, you choose. Save old .xls files as .xlsx first."],
          ["Core and pressure", "Load tables, or let sparse LAS curves such as COREPOR, COREPERM, CORESW and FPRESS become points when the file opens."],
          ["Tops and boundaries", "Tables with one zone or one depth on each line."],
          ["Saves", "LAS with results, CSV tables, plot images, and one project file with every well."],
          ["Depth", "Depths typed in windows are feet. Units, Depth track in meters changes the depth track and the values at the cursor. Files in metres or tenths of an inch are converted when opened, and files logged from the bottom up are turned around."],
          ["Curve names", "Common names from wireline and drilling tools are recognized, with or without units. When you choose a curve yourself, its name is remembered in this browser."],
          ["Tracks shown", "Default shows the logs, the results or the model, whichever suits the window in front. Choose another under Template to keep it."],
          ["Neutron", "Limestone units. Set the curve's own units in the Petrophysical calculator."],
          ["Where data goes", "Nowhere. Everything runs in this browser. Copies of your last ten projects are kept in this browser, and listed on the start page, File, New project. Remove them there. They are not a backup: save a project file for anything that matters."],
          ["Formula functions", FUNCTION_NAMES.join(", ")],
        ]} />
      </Section>
      <Section title="Keys and mouse" open={false}>
        <T rows={[["Drag", "Move along the well"], ["Red bar on the right", "The part of the log on screen. Drag it to move"], ["Wheel, Ctrl+wheel", "Scroll, zoom"], ["Drag a line on the Model track", "Move a layer boundary"], ["Double-click the Model track", "Split a layer"], ["Delete", "Remove the selected layer"], ["Arrows, Page Up, Page Down", "Move along the well"], ["Home, End", "Top and bottom of the log"], ["+ and −", "Zoom"], ["Ctrl+Z, Ctrl+Y", "Undo, redo any change to your work"], ["Ctrl+O, Ctrl+S", "Open, save project. Ctrl+Shift+S saves under a new name"], ["Esc", "Clear selection"]]} />
      </Section>
      <Section title="References" open={false}>
        <ul className="refs">
          {["Archie, 1942, Trans. AIME 146", "Poupon et al., 1954, laminated shaly sandstone; Poupon and Leveaux, 1971, Indonesia equation", "Simandoux, 1963; Waxman and Smits, 1968; Clavier et al., 1984, dual water; Juhasz, 1981", "Larionov, 1969; Stieber, 1970; Clavier et al., 1971, gamma-ray transforms", "Gaymard and Poupon, 1968, neutron-density in hydrocarbon rock", "Thomas and Stieber, 1975, shale distribution", "Doll, 1949; Moran and Kunz, 1962, induction response", "Batzle and Wang, 1992, fluid properties; Gassmann, 1951", "Kimball and Marzetta, 1984, slowness-time coherence", "Leverett, 1941; Brooks and Corey, 1964; Amaefule et al., 1993, flow units; Pittman, 1992, pore-throat radius", "Kansas Geological Survey Open-File Report 95-1a, appendix A, Rw from SP", "Burke et al., 1969, M-N plot", "Passey et al., 1990; Schmoker and Hester, 1983, organic carbon", "Greenberg and Castagna, 1992, shear velocity; Goodway et al., 1997, lambda-rho", "Eaton, 1975, pore pressure; Chang et al., 2006, rock strength; Rickman et al., 2008, brittleness", "Horner, 1951; Bourdet et al., 1989, pressure derivative"].map((r) => <li key={r}>{r}</li>)}
        </ul>
      </Section>
    </div>
  );
}
