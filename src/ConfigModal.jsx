import { useState } from "react";
import { Modal } from "./Modal.jsx";
import { PLOTTER_MODELS } from "./lib/models.js";

/** Schema for the nextdraw.conf.py form. */
const SCHEMA = [
  {
    group: "Hardware",
    fields: [
      {
        key: "model",
        label: "Plotter model",
        type: "select",
        options: Object.entries(PLOTTER_MODELS).map(([v, m]) => ({
          value: Number(v),
          label: `${v} — ${m.name}`,
        })),
      },
      {
        key: "penlift",
        label: "Pen lift servo",
        type: "select",
        options: [
          { value: 1, label: "Default for model" },
          { value: 3, label: "Brushless upgrade" },
        ],
      },
    ],
  },
  {
    group: "Pen",
    fields: [
      {
        key: "pen_pos_up",
        label: "Up position (%)",
        type: "number",
        min: 0,
        max: 100,
      },
      {
        key: "pen_pos_down",
        label: "Down position (%)",
        type: "number",
        min: 0,
        max: 100,
      },
      {
        key: "pen_rate_raise",
        label: "Raise rate (%)",
        type: "number",
        min: 1,
        max: 100,
      },
      {
        key: "pen_rate_lower",
        label: "Lower rate (%)",
        type: "number",
        min: 1,
        max: 100,
      },
      {
        key: "pen_delay_up",
        label: "Delay after raise (ms)",
        type: "number",
        min: -1000,
        max: 10000,
      },
      {
        key: "pen_delay_down",
        label: "Delay after lower (ms)",
        type: "number",
        min: -1000,
        max: 10000,
      },
    ],
  },
  {
    group: "Speed",
    fields: [
      {
        key: "handling",
        label: "Handling mode",
        type: "select",
        options: [
          { value: 1, label: "Technical drawing" },
          { value: 2, label: "Handwriting" },
          { value: 3, label: "Sketching" },
          { value: 4, label: "Constant speed" },
        ],
      },
      {
        key: "speed_pendown",
        label: "Drawing speed (%)",
        type: "number",
        min: 1,
        max: 100,
      },
      {
        key: "speed_penup",
        label: "Travel speed (%)",
        type: "number",
        min: 1,
        max: 100,
      },
      {
        key: "accel",
        label: "Acceleration (%)",
        type: "number",
        min: 1,
        max: 100,
      },
    ],
  },
  {
    group: "Path optimization",
    fields: [
      {
        key: "reordering",
        label: "Path reordering",
        type: "select",
        options: [
          { value: 0, label: "Connect adjoining only" },
          { value: 1, label: "Reorder" },
          { value: 2, label: "Reorder + allow reverse" },
          { value: 4, label: "None (preserve order)" },
        ],
      },
      {
        key: "random_start",
        label: "Randomize closed-path start",
        type: "checkbox",
      },
      { key: "hiding", label: "Hidden-line removal", type: "checkbox" },
      { key: "auto_rotate", label: "Auto-rotate to fit", type: "checkbox" },
    ],
  },
  {
    group: "Copies",
    fields: [
      {
        key: "copies",
        label: "Number of copies",
        type: "number",
        min: 1,
        max: 9999,
      },
      {
        key: "page_delay",
        label: "Delay between copies (s)",
        type: "number",
        min: 0,
        max: 3600,
      },
    ],
  },
];

const NUMBER_FIELDS = SCHEMA.flatMap((section) =>
  section.fields.filter((f) => f.type === "number")
);

/** Why a number field's draft can't be saved, or null if it can. */
function fieldError(f, value) {
  if (value === "" || value == null) return "Enter a number";
  const n = Number(value);
  if (!Number.isFinite(n)) return "Enter a number";
  if (f.min != null && n < f.min) return `At least ${f.min}`;
  if (f.max != null && n > f.max) return `At most ${f.max}`;
  return null;
}

export function ConfigModal({ config, plotting, onSave, onClose }) {
  const [draft, setDraft] = useState({ ...config });

  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const invalid = NUMBER_FIELDS.some((f) => fieldError(f, draft[f.key]));

  const save = () => {
    const out = { ...draft };
    for (const f of NUMBER_FIELDS) out[f.key] = Number(draft[f.key]);
    onSave(out);
  };

  const renderField = (f) => {
    const value = draft[f.key];
    if (f.type === "select") {
      return (
        <select
          className="select"
          value={value ?? ""}
          onChange={(e) => set(f.key, Number(e.target.value))}
        >
          {f.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    if (f.type === "checkbox") {
      return (
        <input
          type="checkbox"
          checked={!!value}
          onChange={(e) => set(f.key, e.target.checked)}
        />
      );
    }
    const error = fieldError(f, value);
    return (
      <>
        <input
          type="number"
          className={`input ${error ? "input--invalid" : ""}`}
          value={value ?? ""}
          min={f.min}
          max={f.max}
          aria-invalid={Boolean(error)}
          onChange={(e) => set(f.key, e.target.value)}
        />
        {error && <span className="form-group__error">{error}</span>}
      </>
    );
  };

  return (
    <Modal title="Plotter configuration" onClose={onClose} wide>
      <div className="config-modal">
        {plotting && (
          <p className="notice">
            A plot is running. Changes apply from the next plot.
          </p>
        )}
        {SCHEMA.map((section) => (
          <div key={section.group} className="config-modal__section">
            <h3 className="config-modal__group">{section.group}</h3>
            <div className="config-modal__fields">
              {section.fields.map((f) => (
                <label
                  key={f.key}
                  className={`form-group ${f.type === "checkbox" ? "form-group--checkbox" : ""}`}
                >
                  {f.type === "checkbox" ? (
                    <>
                      {renderField(f)}
                      <span className="form-group__label">{f.label}</span>
                    </>
                  ) : (
                    <>
                      <span className="form-group__label">{f.label}</span>
                      {renderField(f)}
                    </>
                  )}
                </label>
              ))}
            </div>
          </div>
        ))}
        <div className="config-modal__actions">
          <button className="button button--secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="button button--primary"
            onClick={save}
            disabled={invalid}
          >
            Save
          </button>
        </div>
      </div>
    </Modal>
  );
}
