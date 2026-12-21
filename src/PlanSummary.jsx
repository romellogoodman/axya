/**
 * What plotting the selected file will do, from the server's plan: size,
 * time, distances, and anything the driver warned about.
 */

import { formatDistance, formatDuration, formatSize } from "./lib/format.js";

/** The driver's warnings in fewer words; anything unrecognized passes through. */
function plainWarning(message) {
  if (/^Warning \(bounds\)/.test(message)) {
    return "Part of the drawing is outside the plotter’s travel and will be cut off at the edge. Check the document size and the plotter model.";
  }
  if (/^Note \(plain-text\)/.test(message)) {
    return "The file has text that isn’t converted to paths. It won’t be plotted.";
  }
  if (/^Note \(image\)/.test(message)) {
    return "The file has a bitmap image. It won’t be plotted.";
  }
  return message;
}

export function PlanSummary({ plan, loading, error, notes = [] }) {
  if (error) {
    return (
      <p className="notice notice--error" role="alert">
        {error}
      </p>
    );
  }
  if (!plan) {
    return loading ? <p className="panel__note">Planning…</p> : null;
  }
  if (!plan.ok) {
    return (
      <p className="notice notice--error" role="alert">
        This file can’t be plotted. {plan.messages.join(" ")}
      </p>
    );
  }
  const empty = plan.paths.length === 0;
  const warnings = [...plan.messages.map(plainWarning), ...notes];

  return (
    <>
      <dl className="facts">
        <div className="facts__row">
          <dt>Page</dt>
          <dd>
            {formatSize(plan.pageWidthMm, plan.pageHeightMm)}
            {plan.rotated ? ", rotated" : ""}
          </dd>
        </div>
        {!empty && (
          <>
            <div className="facts__row">
              <dt>Time</dt>
              <dd>about {formatDuration(plan.seconds)}</dd>
            </div>
            <div className="facts__row">
              <dt>Drawing</dt>
              <dd>
                {formatDistance(plan.drawM)} in {plan.paths.length}{" "}
                {plan.paths.length === 1 ? "path" : "paths"}
              </dd>
            </div>
            <div className="facts__row">
              <dt>Pen-up travel</dt>
              <dd>{formatDistance(plan.travelM)}</dd>
            </div>
          </>
        )}
      </dl>
      {empty && (
        <p className="notice notice--warning">
          Nothing to plot: no stroked paths
          {plan.layer != null ? ` on layer ${plan.layer}` : ""}.
        </p>
      )}
      {warnings.map((text) => (
        <p key={text} className="notice notice--warning">
          {text}
        </p>
      ))}
    </>
  );
}
