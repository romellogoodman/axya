import { useEffect, useState } from "react";

/**
 * A button for actions that can't be undone: the first click arms it and
 * changes its label, a second click within a few seconds confirms.
 */
export function ConfirmButton({
  children,
  confirmLabel,
  onConfirm,
  className = "button button--secondary",
  disabled = false,
}) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return undefined;
    const id = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(id);
  }, [armed]);

  return (
    <button
      className={armed ? "button button--danger" : className}
      disabled={disabled}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
    >
      {armed ? confirmLabel : children}
    </button>
  );
}
