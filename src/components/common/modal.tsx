import { create } from 'zustand';
import { ErrorBoundary } from './ErrorBoundary';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { t } from '../../i18n';

/** Einfaches, Promise-basiertes Modal-System. */

interface ModalEntry {
  id: number;
  render: (close: (value: unknown) => void) => ReactNode;
  resolve: (value: unknown) => void;
  canClose?: () => boolean | Promise<boolean>;
  guard?: EditGuard;
}

/** Merkt sich, ob in einem Dialog Text steht, der noch nicht übernommen ist */
export interface EditGuard {
  dirty: boolean;
}

export interface ModalOptions {
  /** Vor dem Schließen per Esc, Klick daneben oder Schließen-Knopf fragen (z. B. ungesicherte Änderungen) */
  canClose?: () => boolean | Promise<boolean>;
  guard?: EditGuard;
}

const useModals = create<{ stack: ModalEntry[] }>(() => ({ stack: [] }));
let counter = 0;

export function openModal<T>(render: (close: (value: T | null) => void) => ReactNode, opts: ModalOptions = {}): Promise<T | null> {
  return new Promise((resolve) => {
    const id = ++counter;
    const entry: ModalEntry = {
      id,
      canClose: opts.canClose,
      guard: opts.guard,
      render: render as ModalEntry['render'],
      resolve: (v) => {
        useModals.setState((s) => ({ stack: s.stack.filter((e) => e.id !== id) }));
        resolve(v as T | null);
      },
    };
    useModals.setState((s) => ({ stack: [...s.stack, entry] }));
  });
}

/**
 * Dialog, in dem man schreibt: Ein Klick daneben oder Esc verwirft den Text nicht ohne Rückfrage,
 * und beim Verlassen der Seite warnt der Browser. Der Dialog setzt `guard.dirty`; „Abbrechen“ ruft `cancel`.
 */
export function openEditor<T>(render: (close: (value: T | null) => void, guard: EditGuard, cancel: () => void) => ReactNode): Promise<T | null> {
  const guard: EditGuard = { dirty: false };
  const canClose = async () =>
    !guard.dirty ||
    confirmDialog({
      title: t("Änderungen verwerfen?"),
      message: t("Der Text wurde noch nicht gespeichert."),
      confirmLabel: t("Verwerfen"),
      danger: true,
    });
  return openModal<T>((close) => render(close, guard, () => void canClose().then((ok) => ok && close(null))), { canClose, guard });
}

/** Steht in einem offenen Dialog Text, der noch nicht übernommen ist? */
export const hasUnsavedEditor = () => useModals.getState().stack.some((e) => e.guard?.dirty);

/** Schließt alle Dialoge (das Projekt, auf das sie sich beziehen, wird geschlossen). */
export function closeAllModals() {
  for (const e of [...useModals.getState().stack].reverse()) e.resolve(null);
}

export function ModalHost() {
  const stack = useModals((s) => s.stack);
  return (
    <>
      {stack.map((e, i) => (
        <ModalFrame
          key={e.id}
          onClose={() => {
            if (!e.canClose) return e.resolve(null);
            void Promise.resolve(e.canClose()).then((ok) => ok && e.resolve(null));
          }}
          top={i === stack.length - 1}
        >
          {/* ein Fehler in einem Dialog betrifft nur diesen Dialog */}
          <ErrorBoundary area="Dialog" compact onReset={() => e.resolve(null)}>
            {e.render(e.resolve)}
          </ErrorBoundary>
        </ModalFrame>
      ))}
    </>
  );
}

function ModalFrame({ children, onClose, top }: { children: ReactNode; onClose: () => void; top: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Esc schließt den obersten Dialog – auch wenn der Fokus außerhalb liegt
  useEffect(() => {
    if (!top) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.menu')) return; // offenes Menü zuerst schließen
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [top, onClose]);
  // Fokusfalle: Tab bleibt im obersten Dialog
  useEffect(() => {
    if (!top) return;
    const onTab = (e: KeyboardEvent) => {
      const el = ref.current;
      if (e.key !== 'Tab' || !el) return;
      const items = Array.from(
        el.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      ).filter((x) => x.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !el.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onTab);
    return () => window.removeEventListener('keydown', onTab);
  }, [top]);
  useEffect(() => {
    // zugänglicher Name aus der Überschrift
    const h = ref.current?.querySelector('.modal-header h2');
    if (h && ref.current) {
      if (!h.id) h.id = `modal-title-${Math.random().toString(36).slice(2, 8)}`;
      ref.current.setAttribute('aria-labelledby', h.id);
    }
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusable =
      el?.querySelector<HTMLElement>('[data-autofocus]') ??
      el?.querySelector<HTMLElement>('.modal-body input, .modal-body textarea, .modal-body select') ??
      el?.querySelector<HTMLElement>('button.primary') ??
      el?.querySelector<HTMLElement>('.modal-body button, .modal-footer button');
    focusable?.focus();
    // Fokus verzögert zurückgeben, damit z. B. ein Enter nicht den auslösenden Button erneut aktiviert
    return () => {
      setTimeout(() => {
        if (prev && document.contains(prev) && (document.activeElement === document.body || !document.activeElement)) prev.focus?.();
      }, 0);
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        // erst das aktive Feld verlassen: Felder, die beim Verlassen speichern (z. B. die
        // Variablentabelle), sollen ihre Eingabe übernehmen, bevor der Dialog verschwindet
        const active = document.activeElement;
        if (active instanceof HTMLElement && ref.current?.contains(active)) active.blur();
        onClose();
      }}
    >
      <div className="modal" ref={ref} role="dialog" aria-modal="true">
        {children}
      </div>
    </div>
  );
}

export function ModalHeader({ title, onClose }: { title: ReactNode; onClose: () => void }) {
  return (
    <div className="modal-header">
      <h2>{title}</h2>
      <button className="icon-btn" onClick={onClose} title={t("Schließen (Esc)")} aria-label={t("Schließen")}>
        <X size={18} />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Standarddialoge                                                     */
/* ------------------------------------------------------------------ */

export interface ConfirmOptions {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return openModal<boolean>((close) => (
    <>
      <ModalHeader title={opts.title} onClose={() => close(false)} />
      <div className="modal-body">{typeof opts.message === 'string' ? <p>{opts.message}</p> : opts.message}</div>
      <div className="modal-footer">
        <button onClick={() => close(false)}>{opts.cancelLabel ?? t("Abbrechen")}</button>
        <button className={opts.danger ? 'danger' : 'primary'} onClick={() => close(true)} data-autofocus>
          {opts.confirmLabel ?? 'OK'}
        </button>
      </div>
    </>
  )).then((v) => v === true);
}

export interface Choice<T extends string> {
  value: T;
  label: string;
  description?: string;
  danger?: boolean;
}

export function choiceDialog<T extends string>(title: string, message: ReactNode, choices: Choice<T>[]): Promise<T | null> {
  return openModal<T>((close) => (
    <>
      <ModalHeader title={title} onClose={() => close(null)} />
      <div className="modal-body">
        {typeof message === 'string' ? <p>{message}</p> : message}
        <div className="choice-list">
          {choices.map((c, i) => (
            <button
              key={c.value}
              className={`choice ${c.danger ? 'danger-outline' : ''}`}
              onClick={() => close(c.value)}
              data-autofocus={i === 0 ? true : undefined}
            >
              <strong>{c.label}</strong>
              {c.description && <span>{c.description}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="modal-footer">
        <button onClick={() => close(null)}>{t("Abbrechen")}</button>
      </div>
    </>
  ));
}

export interface PromptOptions {
  title: string;
  label?: string;
  initial?: string;
  placeholder?: string;
  multiline?: boolean;
  confirmLabel?: string;
}

export function promptDialog(opts: PromptOptions): Promise<string | null> {
  return openModal<string>((close) => <PromptBody opts={opts} close={close} />);
}

function PromptBody({ opts, close }: { opts: PromptOptions; close: (v: string | null) => void }) {
  const [value, setValue] = useState(opts.initial ?? '');
  const id = useId();
  // ohne eigene Beschriftung benennt der Titel des Dialogs das Feld
  const name = opts.label ? { id } : { 'aria-label': opts.title };
  const submit = () => close(value);
  return (
    <>
      <ModalHeader title={opts.title} onClose={() => close(null)} />
      <div className="modal-body">
        {opts.label && (
          <label className="field-label" htmlFor={id}>
            {opts.label}
          </label>
        )}
        {opts.multiline ? (
          <textarea
            {...name}
            data-autofocus
            rows={10}
            value={value}
            placeholder={opts.placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit();
            }}
          />
        ) : (
          <input
            {...name}
            data-autofocus
            value={value}
            placeholder={opts.placeholder}
            onChange={(e) => setValue(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
          />
        )}
      </div>
      <div className="modal-footer">
        <button onClick={() => close(null)}>{t("Abbrechen")}</button>
        <button className="primary" onClick={submit}>
          {opts.confirmLabel ?? 'OK'}
        </button>
      </div>
    </>
  );
}
