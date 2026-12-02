import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "../buttons/Button";

interface ConfirmationDialogProps {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmationDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
}: ConfirmationDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    function onClose() {
      if (open) onCancel();
    }
    dlg.addEventListener("close", onClose);
    return () => dlg.removeEventListener("close", onClose);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <dialog ref={ref} aria-labelledby="dialog-title">
      <h2 id="dialog-title">{title}</h2>
      <div className="dialog-body">{body}</div>
      <div className="dialog-actions">
        <Button onClick={onConfirm}>{confirmLabel}</Button>
        {cancelLabel !== confirmLabel ? (
          <Button variant="alt" onClick={onCancel}>
            {cancelLabel}
          </Button>
        ) : null}
      </div>
    </dialog>
  );
}
