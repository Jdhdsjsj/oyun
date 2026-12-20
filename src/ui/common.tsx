import { useEffect, useId, useRef, type ReactElement, type ReactNode } from 'react';
import type { Severity } from '../sim/types';
import { IconCheck, IconClose, IconInfo, IconWarn } from './icons';

export type Tone = 'neutral' | 'good' | 'warn' | 'danger' | 'accent';

/** Açık pencerelerin sırası: klavye olaylarını yalnızca en üstteki pencere işler. */
const modalStack: symbol[] = [];

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ModalProps {
  title: string;
  onClose?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** Uyarı niteliğindeki pencereler ekran okuyucuya hemen duyurulur. */
  alert?: boolean;
}

/** Odak tuzağı olan, Esc ile kapanan, klavyeyle kullanılabilen pencere. */
export function Modal({ title, onClose, children, footer, size = 'md', alert = false }: ModalProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = ref.current;
    const first = node?.querySelector<HTMLElement>('[data-autofocus]') ?? node?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? node)?.focus();
    const token = Symbol('modal');
    modalStack.push(token);
    const onKey = (e: KeyboardEvent): void => {
      if (modalStack[modalStack.length - 1] !== token) return;
      if (e.key === 'Escape' && closeRef.current) {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !node) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const head = items[0] as HTMLElement;
      const tail = items[items.length - 1] as HTMLElement;
      if (e.shiftKey && document.activeElement === head) {
        e.preventDefault();
        tail.focus();
      } else if (!e.shiftKey && document.activeElement === tail) {
        e.preventDefault();
        head.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      const at = modalStack.indexOf(token);
      if (at >= 0) modalStack.splice(at, 1);
      previous?.focus();
    };
  }, []);

  return (
    <div className="backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div
        ref={ref} className={`modal modal-${size}`} role={alert ? 'alertdialog' : 'dialog'} aria-modal="true"
        aria-labelledby={titleId} tabIndex={-1}
      >
        <header className="modal-head">
          <h2 id={titleId}>{title}</h2>
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Pencereyi kapat">
              <IconClose />
            </button>
          )}
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

interface ConfirmProps {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'accent';
  onConfirm: () => void;
  onCancel: () => void;
}

export function Confirm({ title, children, confirmLabel, cancelLabel = 'Vazgeç', tone = 'accent', onConfirm, onCancel }: ConfirmProps): ReactElement {
  return (
    <Modal
      title={title} onClose={onCancel} size="sm" alert
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel} data-autofocus>{cancelLabel}</button>
          <button type="button" className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm}>{confirmLabel}</button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

interface MeterProps {
  /** 0–1 (1'in üstü dolu çubuk olarak çizilir). */
  value: number;
  tone?: Tone;
  label: string;
  /** Ekran okuyucu için okunur değer. */
  text?: string;
  /** İkinci, daha soluk bir işaret (ör. hedef çizgisi). 0–1. */
  mark?: number;
}

export function Meter({ value, tone = 'accent', label, text, mark }: MeterProps): ReactElement {
  const v = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  return (
    <div
      className={`meter tone-${tone}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)} aria-valuetext={text}
    >
      <span className="meter-fill" style={{ width: `${v * 100}%` }} />
      {mark !== undefined && <span className="meter-mark" style={{ left: `${Math.max(0, Math.min(1, mark)) * 100}%` }} />}
    </div>
  );
}

export function SeverityIcon({ severity }: { severity: Severity }): ReactElement {
  if (severity === 'success') return <IconCheck />;
  if (severity === 'info') return <IconInfo />;
  return <IconWarn />;
}

export const SEVERITY_LABEL: Record<Severity, string> = {
  info: 'Bilgi',
  success: 'Tamam',
  warn: 'Uyarı',
  danger: 'Kritik',
};

export interface Toast {
  id: number;
  severity: Severity;
  text: string;
}

export function Toasts({ items, onDismiss }: { items: Toast[]; onDismiss: (id: number) => void }): ReactElement {
  return (
    <div className="toasts" role="log" aria-live="polite" aria-label="Bildirimler">
      {items.map((t) => (
        <div key={t.id} className={`toast sev-${t.severity}`}>
          <span className="toast-icon"><SeverityIcon severity={t.severity} /></span>
          <p><span className="sr-only">{SEVERITY_LABEL[t.severity]}: </span>{t.text}</p>
          <button type="button" className="icon-btn icon-btn-sm" onClick={() => onDismiss(t.id)} aria-label="Bildirimi kapat">
            <IconClose />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Klavye kısayolu etiketi. */
export function Key({ children }: { children: ReactNode }): ReactElement {
  return <kbd className="key">{children}</kbd>;
}

/** Tanım listesi satırı: solda etiket, sağda değer. */
export function Row({ label, children, tone }: { label: string; children: ReactNode; tone?: Tone }): ReactElement {
  return (
    <div className={`row${tone ? ` tone-${tone}` : ''}`}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
