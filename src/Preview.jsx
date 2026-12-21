/**
 * Canvas preview of the plotter bed, in machine coordinates (mm, home at the
 * top left): the travel area, the paper guide, the document page, and the
 * paths exactly as the driver will draw them (from the server's plan).
 *
 * Two stacked canvases keep a long plot cheap to follow. The base layer holds
 * everything static and is redrawn only when the plan or the layout changes;
 * the progress layer is drawn incrementally, adding just the newly drawn
 * stretch each time the pen-down distance advances.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { buildGeometry, positionAt, traceRange } from "./lib/geometry.js";

const COLORS = {
  bed: "#fbfbfa",
  bedEdge: "#cfcfcb",
  paper: "#ffffff",
  paperEdge: "#d8d8d6",
  margin: "#c8c8c6",
  page: "#b9c7d8",
  ink: "#2d2d2d",
  pending: "#c2c2be",
};

const PAD = 32;

function prepare(canvas, size) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(size.width * dpr);
  const h = Math.round(size.height * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/** Map mm to CSS pixels: bed, paper and page all fit inside the padding. */
function layout(size, extentW, extentH) {
  const availW = size.width - PAD * 2;
  const availH = size.height - PAD * 2;
  if (availW <= 0 || availH <= 0) return null;
  const scale = Math.min(availW / extentW, availH / extentH);
  return {
    scale,
    ox: PAD + (availW - extentW * scale) / 2,
    oy: PAD + (availH - extentH * scale) / 2,
  };
}

export function Preview({
  plan,
  loading,
  travelWidthMm,
  travelHeightMm,
  paperWidthMm,
  paperHeightMm,
  marginMm = 0,
  doneMm = 0,
  active = false,
  showPen = false,
  hasFile = false,
  isDragging,
  onUploadClick,
}) {
  const containerRef = useRef(null);
  const baseRef = useRef(null);
  const progressRef = useRef(null);
  const drawnRef = useRef({ key: null, mm: 0 });
  const [size, setSize] = useState({ width: 0, height: 0 });

  const geometry = useMemo(() => buildGeometry(plan), [plan]);
  const bedW = plan?.travelWidthMm || travelWidthMm;
  const bedH = plan?.travelHeightMm || travelHeightMm;
  const pageW = plan?.pageWidthMm || 0;
  const pageH = plan?.pageHeightMm || 0;

  const view = useMemo(
    () =>
      layout(
        size,
        Math.max(bedW, paperWidthMm || 0, pageW, 1),
        Math.max(bedH, paperHeightMm || 0, pageH, 1)
      ),
    [size, bedW, bedH, paperWidthMm, paperHeightMm, pageW, pageH]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Base layer: bed, paper guide, page outline, every path.
  useEffect(() => {
    const canvas = baseRef.current;
    if (!canvas || !view) return;
    const ctx = prepare(canvas, size);
    const { scale, ox, oy } = view;
    ctx.clearRect(0, 0, size.width, size.height);

    // Paper guide: where a sheet of the chosen size sits, from the home corner.
    if (paperWidthMm > 0 && paperHeightMm > 0) {
      ctx.fillStyle = COLORS.paper;
      ctx.strokeStyle = COLORS.paperEdge;
      ctx.lineWidth = 1;
      ctx.fillRect(ox, oy, paperWidthMm * scale, paperHeightMm * scale);
      ctx.strokeRect(ox, oy, paperWidthMm * scale, paperHeightMm * scale);
      const mw = paperWidthMm - 2 * marginMm;
      const mh = paperHeightMm - 2 * marginMm;
      if (marginMm > 0 && mw > 0 && mh > 0) {
        ctx.strokeStyle = COLORS.margin;
        ctx.setLineDash([1, 4]);
        ctx.strokeRect(
          ox + marginMm * scale,
          oy + marginMm * scale,
          mw * scale,
          mh * scale
        );
        ctx.setLineDash([]);
      }
    } else {
      ctx.fillStyle = COLORS.bed;
      ctx.fillRect(ox, oy, bedW * scale, bedH * scale);
    }

    // Travel area: the pen cannot leave this rectangle.
    ctx.strokeStyle = COLORS.bedEdge;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(ox, oy, bedW * scale, bedH * scale);
    ctx.setLineDash([]);

    // The document's page, as the plotter places it.
    if (pageW > 0 && pageH > 0) {
      ctx.strokeStyle = COLORS.page;
      ctx.lineWidth = 1;
      ctx.strokeRect(ox, oy, pageW * scale, pageH * scale);
    }

    // Home corner.
    ctx.fillStyle = COLORS.bedEdge;
    ctx.beginPath();
    ctx.arc(ox, oy, 3, 0, Math.PI * 2);
    ctx.fill();

    if (geometry) {
      ctx.save();
      ctx.translate(ox, oy);
      ctx.scale(scale, scale);
      ctx.lineWidth = 1.25 / scale;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      // With progress to show, undrawn paths recede and drawn ones are ink.
      ctx.strokeStyle = active ? COLORS.pending : COLORS.ink;
      ctx.stroke(geometry.all);
      ctx.restore();
    }
  }, [
    geometry,
    view,
    size,
    bedW,
    bedH,
    pageW,
    pageH,
    paperWidthMm,
    paperHeightMm,
    marginMm,
    active,
  ]);

  // Progress layer: the drawn part, extended as doneMm advances.
  useEffect(() => {
    const canvas = progressRef.current;
    if (!canvas || !view) return;
    const drawn = drawnRef.current;
    const key = `${size.width}x${size.height}:${view.scale}:${view.ox}:${view.oy}`;
    const target = active && geometry ? doneMm : 0;
    const restart =
      drawn.key !== key || drawn.geometry !== geometry || target < drawn.mm;
    const ctx = prepare(canvas, size);
    if (restart) {
      ctx.clearRect(0, 0, size.width, size.height);
      drawn.key = key;
      drawn.geometry = geometry;
      drawn.mm = 0;
    }
    if (!geometry || target <= drawn.mm) return;
    ctx.save();
    ctx.translate(view.ox, view.oy);
    ctx.scale(view.scale, view.scale);
    ctx.lineWidth = 1.5 / view.scale;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = COLORS.ink;
    ctx.beginPath();
    traceRange(ctx, geometry, drawn.mm, target);
    ctx.stroke();
    ctx.restore();
    drawn.mm = target;
  }, [geometry, view, size, doneMm, active]);

  const pen = showPen && geometry && view ? positionAt(geometry, doneMm) : null;
  const isEmpty = !hasFile;

  return (
    <div
      className={`preview ${isDragging ? "preview--dragging" : ""}`}
      ref={containerRef}
    >
      <canvas ref={baseRef} className="preview__canvas" />
      <canvas
        ref={progressRef}
        className="preview__canvas preview__canvas--overlay"
      />
      {pen && (
        <div
          className="preview__pen"
          style={{
            transform: `translate(${view.ox + pen.x * view.scale}px, ${view.oy + pen.y * view.scale}px)`,
          }}
        />
      )}
      {view && (
        <div className="preview__caption">
          Travel {Math.round(bedW)} × {Math.round(bedH)} mm · home at top left
        </div>
      )}
      {hasFile && loading && !isDragging && (
        <div className="preview__note" role="status">
          Planning…
        </div>
      )}
      {isEmpty && !isDragging && (
        <div className="preview__empty">
          <p className="preview__empty-text">Drop an SVG here to plot it</p>
          <button className="button button--secondary" onClick={onUploadClick}>
            Choose from library
          </button>
        </div>
      )}
      {isDragging && <div className="preview__drop-overlay">Drop SVG here</div>}
    </div>
  );
}
