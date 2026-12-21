/**
 * Sidebar "Manual" panel: pen heights, pen up/down, jog, log.
 */

import { useState } from "react";

/** A percent field that saves when you leave it or press Enter, if it changed. */
function PenHeight({ label, value, onSave }) {
  const [draft, setDraft] = useState(null); // null: showing the saved value
  const shown = draft ?? String(value);
  const commit = () => {
    const n = Number(shown);
    setDraft(null);
    if (shown.trim() === "" || !Number.isFinite(n)) return;
    const clamped = Math.min(100, Math.max(0, Math.round(n)));
    if (clamped !== value) onSave(clamped);
  };
  return (
    <label className="form-group">
      <span className="form-group__label">{label}</span>
      <input
        type="number"
        className="input"
        value={shown}
        min={0}
        max={100}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && e.target.blur()}
      />
    </label>
  );
}

export function ManualPanel({
  config,
  disabled,
  showLog,
  onSavePenPos,
  onPen,
  onOpenJog,
  onToggleLog,
}) {
  return (
    <section className="panel">
      <h2 className="panel__title">Manual</h2>
      {config && (
        <div className="form-row">
          <PenHeight
            label="Pen up (%)"
            value={config.pen_pos_up}
            onSave={(v) => onSavePenPos("pen_pos_up", v)}
          />
          <PenHeight
            label="Pen down (%)"
            value={config.pen_pos_down}
            onSave={(v) => onSavePenPos("pen_pos_down", v)}
          />
        </div>
      )}
      <div className="button-group">
        <button
          className="button button--secondary"
          onClick={() => onPen("up")}
          disabled={disabled}
        >
          Pen up
        </button>
        <button
          className="button button--secondary"
          onClick={() => onPen("down")}
          disabled={disabled}
        >
          Pen down
        </button>
      </div>
      <div className="button-group">
        <button
          className="button button--secondary"
          onClick={onOpenJog}
          disabled={disabled}
        >
          Jog / home
        </button>
        <button className="button button--secondary" onClick={onToggleLog}>
          {showLog ? "Hide log" : "Show log"}
        </button>
      </div>
    </section>
  );
}
