import { useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAnchoredBubble } from "../hooks/useAnchoredBubble";
import { useLocale } from "../lib/locale";
import "../styles/confirmAction.css";

interface ConfirmActionProps {
  children: ReactNode;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  className: string;
  label?: string;
  disabled?: boolean;
  onConfirm: () => void;
}

export function ConfirmAction({ children, title, description, confirmLabel, className, label, disabled, onConfirm }: ConfirmActionProps) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useAnchoredBubble(open, trigger, panel, cancel, setOpen, disabled);

  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };

  return <>
    <button type="button" ref={trigger} className={className} disabled={disabled} aria-label={label}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(!open)}>{children}</button>
    {open && createPortal(
      <div ref={panel} className="confirm-action" id={id} role="dialog"
        aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}>
        <strong id={`${id}-title`}>{title}</strong>
        <div className="confirm-action-description" id={`${id}-description`}>{description}</div>
        <div className="confirm-action-buttons">
          <button type="button" ref={cancel} className="btn btn-soft btn-sm" onClick={close}>{t("取消", "Cancel")}</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={disabled} onClick={() => {
            close();
            onConfirm();
          }}>{confirmLabel}</button>
        </div>
      </div>, document.body
    )}
  </>;
}
