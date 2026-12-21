import { useEffect, useState } from "react";
import { Modal } from "./Modal.jsx";

const STEPS = [1, 10, 50];
const ARROWS = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

/**
 * Manual carriage control. Arrow keys jog too, unless a field has focus.
 * One move at a time: the pad is disabled while the plotter is working.
 */
export function JogPad({ onJog, onPen, onHome, busy, onClose }) {
  const [step, setStep] = useState(10);
  const valid = Number.isFinite(step) && step > 0 && step <= 1000;
  const blocked = busy || !valid;

  useEffect(() => {
    const onKey = (e) => {
      const dir = ARROWS[e.key];
      if (!dir || blocked || e.repeat) return;
      if (e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      onJog(dir[0] * step, dir[1] * step);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [blocked, step, onJog]);

  const btn = (label, name, dx, dy) => (
    <button
      className="jog-pad__btn"
      disabled={blocked}
      aria-label={`Move ${name} ${step} mm`}
      onClick={() => onJog(dx * step, dy * step)}
    >
      {label}
    </button>
  );

  return (
    <Modal title="Manual control" onClose={onClose}>
      <div className="jog-pad">
        <div className="jog-pad__grid">
          <div />
          {btn("↑", "away from you", 0, -1)}
          <div />
          {btn("←", "left", -1, 0)}
          <button
            className="jog-pad__btn jog-pad__btn--home"
            disabled={busy}
            onClick={onHome}
            aria-label="Return to home"
            title="Return to home"
          >
            ⌂
          </button>
          {btn("→", "right", 1, 0)}
          <div />
          {btn("↓", "toward you", 0, 1)}
          <div />
        </div>

        <div className="form-group">
          <label htmlFor="jog-step">Step (mm)</label>
          <div className="jog-pad__steps">
            {STEPS.map((s) => (
              <button
                key={s}
                className={`layer-chips__chip ${step === s ? "layer-chips__chip--active" : ""}`}
                onClick={() => setStep(s)}
              >
                {s}
              </button>
            ))}
            <input
              id="jog-step"
              type="number"
              className="input"
              value={Number.isFinite(step) ? step : ""}
              min={0.1}
              max={1000}
              step={0.1}
              onChange={(e) =>
                setStep(e.target.value === "" ? NaN : Number(e.target.value))
              }
            />
          </div>
        </div>

        <div className="button-group">
          <button
            className="button button--secondary"
            disabled={busy}
            onClick={() => onPen("up")}
          >
            Pen up
          </button>
          <button
            className="button button--secondary"
            disabled={busy}
            onClick={() => onPen("down")}
          >
            Pen down
          </button>
        </div>

        <p className="panel__note">
          {busy
            ? "Moving…"
            : "Jogging moves where the next plot starts. Return home (⌂) to reset it. Arrow keys work too."}
        </p>
      </div>
    </Modal>
  );
}
