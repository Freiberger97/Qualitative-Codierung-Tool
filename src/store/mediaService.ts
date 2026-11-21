import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { loadMediaEntry, onMediaChange } from '../io/mediaStore';
import { handleAccess, type MediaFileHandle } from '../io/mediaHandles';

/**
 * Verbindung zwischen Abspielern (MediaBar) und dem Rest der Oberfläche:
 * Springen an eine Zeit, aktuelle Abspielposition je Dokument.
 */

interface PlayerEntry {
  el: HTMLMediaElement;
}

const players = new Map<string, PlayerEntry[]>(); // je Dokument; der zuletzt angemeldete ist aktiv
const pendingSeek = new Map<string, { t: number; play: boolean; until?: number | null }>();
const times = new Map<string, number | null>(); // null = noch nicht abgespielt
const timeListeners = new Set<() => void>();

const emitTime = () => timeListeners.forEach((fn) => fn());

export function registerPlayer(docId: string, el: HTMLMediaElement): () => void {
  const entry: PlayerEntry = { el };
  const list = players.get(docId) ?? [];
  list.push(entry);
  players.set(docId, list);
  const onTime = () => {
    if (activePlayer(docId) !== el) return;
    times.set(docId, el.currentTime);
    emitTime();
  };
  el.addEventListener('timeupdate', onTime);
  el.addEventListener('seeked', onTime);
  const seek = pendingSeek.get(docId);
  if (seek) {
    pendingSeek.delete(docId);
    applySeek(el, seek.t, seek.play, seek.until);
  }
  return () => {
    el.removeEventListener('timeupdate', onTime);
    el.removeEventListener('seeked', onTime);
    const l = players.get(docId) ?? [];
    const rest = l.filter((e) => e !== entry);
    if (rest.length) players.set(docId, rest);
    else {
      players.delete(docId);
      times.delete(docId);
      emitTime();
    }
  };
}

export function activePlayer(docId: string): HTMLMediaElement | null {
  const l = players.get(docId);
  return l?.length ? l[l.length - 1].el : null;
}

const stopAt = new WeakMap<HTMLMediaElement, () => void>();

function applySeek(el: HTMLMediaElement, t: number, play: boolean, until?: number | null) {
  stopAt.get(el)?.();
  const go = () => {
    el.currentTime = Math.max(0, t);
    if (play) void el.play().catch(() => undefined);
    if (play && until != null && until > t) {
      // am Segmentende anhalten
      const onTime = () => {
        if (el.currentTime >= until) {
          el.pause();
          off();
        }
      };
      // springt jemand aus dem Segment heraus, gilt der Haltepunkt nicht mehr
      const onSeek = () => {
        if (el.currentTime < t - 0.5 || el.currentTime > until) off();
      };
      const off = () => {
        el.removeEventListener('timeupdate', onTime);
        el.removeEventListener('seeking', onSeek);
        el.removeEventListener('pause', off);
        stopAt.delete(el);
      };
      el.addEventListener('timeupdate', onTime);
      el.addEventListener('seeking', onSeek);
      setTimeout(() => el.addEventListener('pause', off), 0);
      stopAt.set(el, off);
    }
  };
  if (el.readyState >= 1) go();
  else el.addEventListener('loadedmetadata', go, { once: true });
}

/** An eine Zeit springen; ist der Abspieler noch nicht da, geschieht es beim Öffnen. */
export function seekMedia(docId: string, t: number, play = true, until?: number | null): boolean {
  const el = activePlayer(docId);
  if (el) {
    applySeek(el, t, play, until);
    return true;
  }
  pendingSeek.set(docId, { t, play, until });
  return false;
}

export function togglePlay(el: HTMLMediaElement, rewind: number) {
  if (el.paused) {
    if (rewind > 0 && el.currentTime > 0) el.currentTime = Math.max(0, el.currentTime - rewind);
    void el.play().catch(() => undefined);
  } else el.pause();
}

export function mediaTime(docId: string): number | null {
  return times.get(docId) ?? null;
}

/** Abgeleiteter Wert aus der Abspielzeit; neu gezeichnet wird nur, wenn er sich ändert. */
const subscribeTime = (fn: () => void) => {
  timeListeners.add(fn);
  return () => {
    timeListeners.delete(fn);
  };
};

export function useMediaDerived<T>(docId: string, derive: (t: number | null) => T): T {
  return useSyncExternalStore(subscribeTime, () => derive(mediaTime(docId)));
}

/**
 * none: keine Aufnahme verknüpft · missing: Datei nicht im Browser · moved: verknüpfte Datei
 * auf dem Rechner nicht mehr gefunden · permission: Zugriff muss bestätigt werden
 */
export type MediaState = 'none' | 'loading' | 'missing' | 'moved' | 'permission' | 'ready';

export interface MediaUrl {
  url: string | null;
  state: MediaState;
  /** ohne Kopie verknüpft (Datei liegt auf dem Rechner) */
  linkedInPlace: boolean;
  /** Zugriff auf die verknüpfte Datei erbitten (nur nach einem Klick möglich) */
  requestAccess: () => Promise<void>;
}

/** Objekt-URL der Aufnahme eines Dokuments – aus dem Browser oder als Verweis auf die Datei auf dem Rechner. */
export function useMediaUrl(docId: string, linked: boolean): MediaUrl {
  const [res, setRes] = useState<{ url: string | null; state: MediaState; linkedInPlace: boolean }>({
    url: null,
    state: linked ? 'loading' : 'none',
    linkedInPlace: false,
  });
  const [version, setVersion] = useState(0);
  const handleRef = useRef<MediaFileHandle | null>(null);
  useEffect(() => onMediaChange((id) => id === docId && setVersion((v) => v + 1)), [docId]);
  useEffect(() => {
    if (!linked) {
      setRes({ url: null, state: 'none', linkedInPlace: false });
      return;
    }
    let alive = true;
    let url: string | null = null;
    setRes({ url: null, state: 'loading', linkedInPlace: false });
    void (async () => {
      const entry = await loadMediaEntry(docId);
      if (!alive) return;
      if (!entry) return setRes({ url: null, state: 'missing', linkedInPlace: false });
      let blob: Blob;
      if (entry instanceof Blob) blob = entry;
      else {
        handleRef.current = entry.handle;
        const access = await handleAccess(entry.handle);
        if (!alive) return;
        if (access !== 'granted') return setRes({ url: null, state: 'permission', linkedInPlace: true });
        try {
          blob = await entry.handle.getFile();
        } catch {
          if (alive) setRes({ url: null, state: 'moved', linkedInPlace: true });
          return;
        }
      }
      if (!alive) return;
      url = URL.createObjectURL(blob);
      setRes({ url, state: 'ready', linkedInPlace: !(entry instanceof Blob) });
    })();
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [docId, linked, version]);
  const requestAccess = useCallback(async () => {
    const h = handleRef.current;
    if (h && (await handleAccess(h, true)) === 'granted') setVersion((v) => v + 1);
  }, []);
  return { ...res, requestAccess };
}
