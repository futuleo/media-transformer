import { useEffect, useId, useRef, type FormEvent, type ReactNode } from "react";

/**
 * Modal dialog built on the native <dialog> element. Mount it only while open so form state
 * resets on every open. The browser provides the focus trap, inert background, and Escape key;
 * this wrapper restores focus to the opener and blocks dismissal while a request is running.
 * Mark the element that should receive initial focus with `data-autofocus`.
 */
export function Dialog({
  title,
  description,
  onClose,
  onSubmit,
  busy = false,
  footer,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  onSubmit: () => void;
  busy?: boolean;
  footer: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!busy) onSubmit();
  }

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      aria-busy={busy}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClose={() => {
        // A second Escape can close the dialog natively; keep it open while a request runs.
        if (busy) {
          if (ref.current && !ref.current.open) ref.current.showModal();
        } else {
          onClose();
        }
      }}
      onMouseDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const startedOnBackdrop = pressedBackdrop.current;
        pressedBackdrop.current = false;
        if (event.target === event.currentTarget && startedOnBackdrop && !busy) onClose();
      }}
    >
      <form className="dialog__form" onSubmit={handleSubmit}>
        <header className="dialog__header">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description ? <p id={descriptionId}>{description}</p> : null}
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close dialog"
            onClick={onClose}
            disabled={busy}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <div className="dialog__body">{children}</div>
        <footer className="dialog__footer">{footer}</footer>
      </form>
    </dialog>
  );
}
