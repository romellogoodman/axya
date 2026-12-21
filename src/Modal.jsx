import { useEffect, useRef } from "react";

export function Modal({ title, onClose, children, wide = false }) {
  const contentRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Move focus into the dialog, and back to where it was on close.
  useEffect(() => {
    const previous = document.activeElement;
    contentRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  return (
    <div className="modal" onClick={onClose}>
      <div
        ref={contentRef}
        className={`modal__content ${wide ? "modal__content--wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal__header">
          <h2 className="modal__title">{title}</h2>
          <button className="modal__close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="modal__body">{children}</div>
      </div>
    </div>
  );
}
