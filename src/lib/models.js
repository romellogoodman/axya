/**
 * Plotter models and paper sizes, in mm.
 */

/**
 * nextdraw `model` config values → name and travel area. Travel is copied in
 * inches from nextdrawcore/nextdraw_options/models.py (nextdraw 1.x). The
 * preview takes the travel area from the server's plan; this table names the
 * models and sizes the bed before a plan has loaded.
 */
const plotter = (name, xIn, yIn) => ({
  name,
  width: xIn * 25.4,
  height: yIn * 25.4,
});
export const PLOTTER_MODELS = {
  1: plotter("AxiDraw V3 or SE/A4", 11.81, 8.58),
  2: plotter("AxiDraw V3/A3 or SE/A3", 16.93, 11.69),
  3: plotter("AxiDraw V3 XLX", 23.42, 8.58),
  4: plotter("AxiDraw MiniKit", 6.3, 4.0),
  5: plotter("AxiDraw SE/A1", 34.02, 23.39),
  6: plotter("AxiDraw SE/A2", 23.39, 17.01),
  7: plotter("AxiDraw V3/B6", 7.48, 5.51),
  8: plotter("NextDraw 8511", 11.81, 8.58),
  9: plotter("NextDraw 1117", 16.93, 11.69),
  10: plotter("NextDraw 2234", 34.02, 23.39),
};

/** Common paper sizes in mm (landscape: width > height) */
export const PAPER_SIZES = {
  Letter: { width: 279.4, height: 215.9 },
  Legal: { width: 355.6, height: 215.9 },
  Tabloid: { width: 431.8, height: 279.4 },
  A4: { width: 297, height: 210 },
  A3: { width: 420, height: 297 },
  "Arch A": { width: 304.8, height: 228.6 },
  "Arch B": { width: 457.2, height: 304.8 },
};
