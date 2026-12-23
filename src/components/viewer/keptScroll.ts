import { useLayoutEffect, type RefObject } from 'react';

/** Leseposition je Dokument, damit sie beim Wechsel der Ansicht oder des Dokuments erhalten bleibt */
const positions = new Map<string, number>();

export function useKeptScroll(ref: RefObject<HTMLElement | null>, key: string, ready: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !ready) return;
    const kept = positions.get(key);
    if (kept) el.scrollTop = kept;
    const save = () => void positions.set(key, el.scrollTop);
    el.addEventListener('scroll', save, { passive: true });
    return () => el.removeEventListener('scroll', save);
  }, [ref, key, ready]);
}
