/**
 * Resume data in uploaded SVGs. nextdraw stores pause state in an
 * <nd:plotdata> element and refuses a fresh plot of a file that holds it
 * (exiting 0 with nothing plotted), so axya clears it whenever the user
 * starts over or cancels a paused plot.
 */

import fs from "node:fs";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { stripData } from "./driver/run/preview.ts";
import { ResumeStatus } from "./driver/run/status.ts";

export function stripPlotDataText(svgText) {
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  stripData(doc.documentElement);
  return new XMLSerializer().serializeToString(doc);
}

/** Remove resume data from an SVG file in place; no-op if there is none. */
export function stripPlotDataFile(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  if (!text.includes("plotdata")) return;
  fs.writeFileSync(filePath, stripPlotDataText(text));
}

/**
 * The text a fresh plot of this file would run on: the file as it is, or
 * with resume data removed. Plans are cached by this text, so the UI's
 * preview and the plot that follows it must derive it the same way.
 */
export function plannableText(svgText) {
  return svgText.includes("plotdata") ? stripPlotDataText(svgText) : svgText;
}

/**
 * Where a file was paused: pen-down distance in mm, and the layer being
 * plotted (null for all layers). Null if the file holds no paused plot.
 */
export function pausedAt(svgText) {
  if (!svgText.includes("plotdata")) return null;
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const resume = new ResumeStatus();
  resume.readFromSvg(doc.documentElement);
  if (!resume.read || !(resume.old.pause_dist >= 0)) return null;
  const layer = Number(resume.old.layer);
  return {
    mm: resume.old.pause_dist * 25.4,
    layer: Number.isInteger(layer) && layer >= 0 ? layer : null,
  };
}

/** Pen-down distance (mm) at which a file was paused, or null. */
export function pausedAtMm(svgText) {
  return pausedAt(svgText)?.mm ?? null;
}
