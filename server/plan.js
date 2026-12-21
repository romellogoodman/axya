/**
 * computePlan: one preview run of the native driver (no serial I/O), reduced
 * to what the server and UI need: the pen-down paths in plot order, in
 * machine coordinates, with nextdraw's time and distance figures and any
 * warnings it raised.
 *
 * This is CPU-bound and can take seconds on a large drawing, so the server
 * calls it through server/planner.js, which runs it in a worker thread.
 */

import { NextDraw } from "./driver/run/nextdraw.ts";

const MM_PER_INCH = 25.4;

/** Preview runs never open a port. */
const NO_PORTS = {
  list: async () => [],
  open: async () => Promise.reject(new Error("preview runs do not connect")),
};

const mm = (inch) => Math.round(inch * MM_PER_INCH * 100) / 100;

/**
 * @param {{svg: string, params: object, options: object}} job
 *   `options` are plot options (mode, layer, and the config file's options).
 */
export async function computePlan({ svg, params, options }) {
  const messages = [];
  const nd = new NextDraw({
    svg,
    params,
    // Preview paths are rendered into the output SVG, which nothing reads.
    options: { ...options, preview: true, rendering: false },
    ports: NO_PORTS,
    // One message per warning or note, its lines joined.
    message: (text) => {
      const joined = text
        .split(/\r\n|\r|\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" ");
      if (joined) messages.push(joined);
    },
  });
  const result = await nd.run();
  const stats = nd.plot_status.stats;

  // The digest holds what one copy draws, after layer selection, clipping to
  // the travel area, auto-rotation, hidden-line removal and reordering.
  const paths = [];
  let downInch = 0;
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  if (nd.digest) {
    for (const layer of nd.digest.layers) {
      for (const path of layer.paths) {
        const vertices = path.subpaths?.[0];
        if (!vertices || vertices.length < 2) continue;
        const flat = new Array(vertices.length * 2);
        for (let i = 0; i < vertices.length; i++) {
          const x = (flat[2 * i] = mm(vertices[i][0]));
          const y = (flat[2 * i + 1] = mm(vertices[i][1]));
          if (x < bounds[0]) bounds[0] = x;
          if (y < bounds[1]) bounds[1] = y;
          if (x > bounds[2]) bounds[2] = x;
          if (y > bounds[3]) bounds[3] = y;
        }
        paths.push(flat);
        downInch += path.length();
      }
    }
  }

  return {
    ok: nd.digest !== null,
    paths,
    /** [minX, minY, maxX, maxY] of the drawing in mm, or null if it is empty. */
    bbox: paths.length ? bounds : null,
    /** Pen-down length of one copy, the denominator for plot progress. */
    downInch,
    downMm: mm(downInch),
    // Totals over everything the preview ran (all copies with random_start).
    drawM: 0.0254 * stats.down_travel_tot,
    travelM: 0.0254 * stats.up_travel_tot,
    seconds: result.time_estimate,
    penLifts: result.pen_lifts,
    // Machine frame: nextdraw swaps the page when it auto-rotates.
    pageWidthMm: mm(nd.rotate_page ? nd.svg_height : nd.svg_width),
    pageHeightMm: mm(nd.rotate_page ? nd.svg_width : nd.svg_height),
    rotated: nd.rotate_page,
    travelWidthMm: mm(nd.bounds[1][0]),
    travelHeightMm: mm(nd.bounds[1][1]),
    messages,
  };
}
