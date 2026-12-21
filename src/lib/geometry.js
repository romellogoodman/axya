/**
 * Plan geometry for the preview canvas.
 *
 * A plan's paths arrive as flat [x0, y0, x1, y1, …] arrays in mm, in the
 * order the plotter draws them. buildGeometry adds what drawing needs: one
 * Path2D of everything, each path's running pen-down distance (so "the first
 * N mm" can be drawn as progress), and the drawing's bounding box.
 */

export function buildGeometry(plan) {
  if (!plan?.paths?.length) return null;
  const paths = plan.paths;
  const all = new Path2D();
  // ends[i]: pen-down distance at the end of path i.
  const ends = new Float64Array(paths.length);
  let total = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let p = 0; p < paths.length; p++) {
    const pts = paths[p];
    all.moveTo(pts[0], pts[1]);
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i];
      const y = pts[i + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (i > 0) {
        all.lineTo(x, y);
        total += Math.hypot(x - pts[i - 2], y - pts[i - 1]);
      }
    }
    ends[p] = total;
  }
  return { paths, all, ends, total, bbox: { minX, minY, maxX, maxY } };
}

/** Index of the path that pen-down distance `mm` falls in (clamped). */
function pathAt(geometry, mm) {
  const { ends } = geometry;
  let lo = 0;
  let hi = ends.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ends[mid] < mm) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Trace the part of the drawing between pen-down distances `fromMm` and
 * `toMm` into `ctx` (the caller strokes it). Returns the pen position at
 * `toMm`, or null if the range is empty.
 */
export function traceRange(ctx, geometry, fromMm, toMm) {
  const { paths, ends } = geometry;
  toMm = Math.min(toMm, geometry.total);
  if (!(toMm > fromMm)) return null;
  let pen = null;

  for (let p = pathAt(geometry, fromMm); p < paths.length; p++) {
    const pts = paths[p];
    let d = p > 0 ? ends[p - 1] : 0; // distance at the current vertex
    if (d >= toMm) break;
    let started = false;
    for (let i = 2; i < pts.length; i += 2) {
      const x0 = pts[i - 2];
      const y0 = pts[i - 1];
      const x1 = pts[i];
      const y1 = pts[i + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      const next = d + len;
      if (next > fromMm && d < toMm && len > 0) {
        const a = Math.max(0, (fromMm - d) / len);
        const b = Math.min(1, (toMm - d) / len);
        if (!started) {
          ctx.moveTo(x0 + (x1 - x0) * a, y0 + (y1 - y0) * a);
          started = true;
        }
        pen = { x: x0 + (x1 - x0) * b, y: y0 + (y1 - y0) * b };
        ctx.lineTo(pen.x, pen.y);
      }
      d = next;
      if (d >= toMm) break;
    }
  }
  return pen;
}

/** Pen position at pen-down distance `mm`, or null before the first path. */
export function positionAt(geometry, mm) {
  if (!(mm > 0)) return null;
  const { paths, ends } = geometry;
  mm = Math.min(mm, geometry.total);
  const p = pathAt(geometry, mm);
  const pts = paths[p];
  let d = p > 0 ? ends[p - 1] : 0;
  for (let i = 2; i < pts.length; i += 2) {
    const len = Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
    if (d + len >= mm && len > 0) {
      const t = (mm - d) / len;
      return {
        x: pts[i - 2] + (pts[i] - pts[i - 2]) * t,
        y: pts[i - 1] + (pts[i + 1] - pts[i - 1]) * t,
      };
    }
    d += len;
  }
  return { x: pts[pts.length - 2], y: pts[pts.length - 1] };
}
