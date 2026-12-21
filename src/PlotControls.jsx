/**
 * The bottom of the sidebar: the one place a plot is started, paused,
 * resumed or ended, with its progress and any error that stopped it.
 */

import { ConfirmButton } from "./ConfirmButton.jsx";
import { formatClock, formatDuration, formatFinishTime } from "./lib/format.js";

export function PlotControls({
  status,
  serverConnected,
  selectedFile,
  selectedLayer,
  plan,
  planLoading,
  elapsed,
  remaining,
  resumePercent,
  onPlot,
  onResumeFile,
  onPause,
  onResume,
  onStop,
  onHome,
  onDismiss,
}) {
  const { state } = status;
  const otherFile =
    status.currentFile && status.currentFile !== selectedFile
      ? status.currentFile
      : null;

  // The last status we heard is stale; offer nothing that needs the server.
  if (!serverConnected) {
    return (
      <div className="plot-controls">
        <button className="button button--primary" disabled>
          Plot
        </button>
        <p className="plot-controls__hint">
          {serverConnected === null
            ? "Connecting to the server…"
            : "Not connected to the server. Controls return when it is back."}
        </p>
      </div>
    );
  }

  if (state === "plotting") {
    const planning = status.phase === "planning";
    return (
      <div className="plot-controls">
        <div className="plot-progress">
          <div className="plot-progress__head">
            <span className="plot-progress__title">
              {planning ? "Preparing…" : `${status.progress}%`}
            </span>
            <span className="plot-progress__file">{status.currentFile}</span>
          </div>
          <div
            className="plot-progress__track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={status.progress}
          >
            <div
              className="plot-progress__bar"
              style={{ width: `${status.progress}%` }}
            />
          </div>
          <div className="plot-progress__times">
            <span>{formatClock(elapsed)} elapsed</span>
            {remaining != null && !planning && (
              <span>
                about {formatDuration(remaining)} left, done{" "}
                {formatFinishTime(remaining)}
              </span>
            )}
          </div>
        </div>
        <button className="button button--primary" onClick={onPause}>
          Pause
        </button>
        <ConfirmButton
          confirmLabel="Click again to stop and discard progress"
          onConfirm={onStop}
        >
          Stop
        </ConfirmButton>
      </div>
    );
  }

  if (state === "paused") {
    return (
      <div className="plot-controls">
        <p className="notice">
          Paused at {status.progress}% of {status.currentFile}. The pen is up
          and the position is saved in the file.
        </p>
        <button
          className="button button--primary"
          onClick={onResume}
          disabled={status.busy}
        >
          Resume
        </button>
        <div className="button-group">
          <button
            className="button button--secondary"
            onClick={onHome}
            disabled={status.busy}
            title="Move the carriage to the home corner. You can still resume."
          >
            Return home
          </button>
          <ConfirmButton
            confirmLabel="Discard progress?"
            onConfirm={onStop}
            disabled={status.busy}
          >
            End plot
          </ConfirmButton>
        </div>
      </div>
    );
  }

  // idle or error
  const canResume = plan?.ok && plan.pausedAtMm != null;
  const ready = plan?.ok && plan.paths.length > 0 && !status.busy;
  let hint = null;
  if (!selectedFile) hint = "Choose a file to plot.";
  else if (!plan && planLoading) hint = "Planning the plot…";
  else if (!plan || !plan.ok) hint = "This file can’t be plotted.";
  else if (plan.paths.length === 0) hint = "There is nothing to plot.";
  else if (status.busy) hint = "Waiting for the plotter to finish moving.";

  return (
    <div className="plot-controls">
      {state === "error" && (
        <div className="notice notice--error" role="alert">
          <strong>
            The plot of {status.currentFile || "the file"} stopped.
          </strong>{" "}
          {status.error}
          <button className="link-button" onClick={onDismiss}>
            Dismiss
          </button>
        </div>
      )}
      {canResume && (
        <>
          <p className="notice">
            This file has a paused plot
            {resumePercent != null ? ` at ${resumePercent}%` : ""}.
          </p>
          <button
            className="button button--primary"
            onClick={onResumeFile}
            disabled={!ready}
          >
            Resume
          </button>
          <ConfirmButton
            confirmLabel="Discard progress and start over?"
            onConfirm={onPlot}
            disabled={!ready}
          >
            Start over
          </ConfirmButton>
        </>
      )}
      {!canResume && (
        <button
          className="button button--primary"
          onClick={onPlot}
          disabled={!ready}
        >
          {selectedLayer != null ? `Plot layer ${selectedLayer}` : "Plot"}
        </button>
      )}
      {hint && <p className="plot-controls__hint">{hint}</p>}
      {otherFile && state === "error" && (
        <p className="plot-controls__hint">
          Select {otherFile} to see whether it can be resumed.
        </p>
      )}
    </div>
  );
}
