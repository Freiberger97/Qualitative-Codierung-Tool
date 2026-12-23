import { create } from 'zustand';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Kontextmenüs und Dropdown-Menüs. */

export type MenuItem =
  | {
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      onClick: () => void;
      danger?: boolean;
      disabled?: boolean;
    }
  | { divider: true }
  | { header: string }
  | { custom: (close: () => void) => ReactNode };

interface MenuState {
  open: { x: number; y: number; items: MenuItem[]; minWidth?: number } | null;
}

const useMenu = create<MenuState>(() => ({ open: null }));

/** Woher das Menü geöffnet wurde: Dorthin geht der Fokus beim Schließen zurück */
let opener: HTMLElement | null = null;

export function openMenu(pos: { x: number; y: number }, items: MenuItem[], minWidth?: number) {
  const active = document.activeElement;
  // ein Untermenü (z. B. Farben) ersetzt das Menü – der Auslöser bleibt derselbe
  if (active instanceof HTMLElement && active !== document.body && !active.closest('.menu')) opener = active;
  else if (!useMenu.getState().open && active === document.body) opener = null;
  useMenu.setState({ open: { ...pos, items, minWidth } });
}

export function openMenuAt(el: HTMLElement, items: MenuItem[], align: 'left' | 'right' = 'left') {
  const r = el.getBoundingClientRect();
  openMenu({ x: align === 'left' ? r.left : r.right, y: r.bottom + 4 }, items, align === 'right' ? -1 : undefined);
}

let closedAt = -Infinity;

export function closeMenu() {
  if (useMenu.getState().open) {
    closedAt = performance.now();
    const active = document.activeElement;
    if (opener?.isConnected && (!active || active === document.body || active.closest('.menu'))) opener.focus({ preventScroll: true });
  }
  useMenu.setState({ open: null });
}

/** true, wenn eben erst ein Menü geschlossen wurde – derselbe Fingertipp soll dann nicht gleich das nächste öffnen */
export const menuJustClosed = (ms = 400) => performance.now() - closedAt < ms;

export function MenuHost() {
  const open = useMenu((s) => s.open);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !ref.current) {
      setPos(null);
      return;
    }
    const el = ref.current;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left = open.minWidth === -1 ? open.x - w : open.x;
    let top = open.y;
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
    if (top + h > window.innerHeight - 8) top = Math.max(8, open.y - h - 8);
    setPos({ left: Math.max(8, left), top });
  }, [open]);

  // erst wenn das Menü sichtbar ist – ausgeblendete Elemente nehmen keinen Fokus an
  useLayoutEffect(() => {
    if (pos) ref.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus({ preventScroll: true });
  }, [pos]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu();
      }
      const stops = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])') ?? []);
      const i = stops.indexOf(document.activeElement as HTMLElement);
      const go = (k: number) => {
        e.preventDefault();
        stops[(k + stops.length) % stops.length]?.focus();
      };
      if (e.key === 'Tab') {
        // Einfache Menüs schließt Tab; bei eigenen Inhalten (Farbwahl) wandert es darin im Kreis
        if (stops.some((s) => !s.classList.contains('menu-item'))) go(e.shiftKey ? Math.max(i, 0) - 1 : i + 1);
        else {
          e.preventDefault();
          closeMenu();
        }
        return;
      }
      const inText = document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'text';
      if (e.key === 'ArrowDown' || (e.key === 'ArrowRight' && !inText)) go(i + 1);
      else if (e.key === 'ArrowUp' || (e.key === 'ArrowLeft' && !inText)) go(Math.max(i, 0) - 1);
      else if (e.key === 'Home' && !inText) go(0);
      else if (e.key === 'End' && !inText) go(-1);
    };
    const onScroll = () => closeMenu();
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      ref={ref}
      className="menu"
      role="menu"
      style={{ left: pos?.left ?? open.x, top: pos?.top ?? open.y, visibility: pos ? 'visible' : 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {open.items.map((item, i) => {
        if ('divider' in item) return <div key={i} className="menu-divider" />;
        if ('header' in item)
          return (
            <div key={i} className="menu-header">
              {item.header}
            </div>
          );
        if ('custom' in item) return <div key={i}>{item.custom(closeMenu)}</div>;
        return (
          <button
            key={i}
            role="menuitem"
            className={`menu-item ${item.danger ? 'danger' : ''}`}
            disabled={item.disabled}
            onClick={() => {
              closeMenu();
              item.onClick();
            }}
          >
            <span className="menu-icon">{item.icon}</span>
            <span className="menu-label">{item.label}</span>
            {item.shortcut && <kbd>{item.shortcut}</kbd>}
          </button>
        );
      })}
    </div>
  );
}
