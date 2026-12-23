import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Headphones, Video, RotateCcw, RotateCw, Maximize2, Minimize2, Link2, Unlock, HardDrive } from 'lucide-react';
import type { QDocument } from '../../model/types';
import { registerPlayer, togglePlay, useMediaUrl } from '../../store/mediaService';
import { loadUiPref, saveUiPref } from '../../io/persistence';
import { linkMediaInteractive } from './mediaActions';
import { mediaKindOf } from '../../model/timecodes';
import type { MediaFileHandle } from '../../io/mediaHandles';
import { t, locale } from '../../i18n';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function mediaRewind(): number {
  return loadUiPref('global', 'mediaRewind', 2);
}
export function setMediaRewind(s: number) {
  saveUiPref('global', 'mediaRewind', s);
}

/**
 * Abspieler für die mit einem Dokument verknüpfte Aufnahme.
 * F4: Wiedergabe/Pause (beim Fortsetzen ein Stück zurück, wie in f4transkript).
 */
export function MediaBar({ doc, extra, onElement }: { doc: QDocument; extra?: ReactNode; onElement?: (el: HTMLMediaElement | null) => void }) {
  const media = doc.media!;
  const { url, state, linkedInPlace, requestAccess } = useMediaUrl(doc.id, true);
  const ref = useRef<HTMLMediaElement | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [rate, setRate] = useState(() => loadUiPref('global', 'mediaRate', 1));
  const [large, setLarge] = useState(() => loadUiPref('global', 'videoLarge', false));
  const [over, setOver] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || !url) return;
    el.playbackRate = rate;
    onElement?.(el);
    const off = registerPlayer(doc.id, el);
    return () => {
      off();
      onElement?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, url]);

  useEffect(() => {
    if (ref.current) ref.current.playbackRate = rate;
  }, [rate]);

  // Tastenkürzel nur im obersten Kontext (Dialog vor Dokument)
  useEffect(() => {
    if (state !== 'ready') return;
    const onKey = (e: KeyboardEvent) => {
      const el = ref.current;
      if (!el || e.key !== 'F4') return;
      const inModal = !!barRef.current?.closest('.modal');
      if (!inModal && document.querySelector('.modal')) return;
      e.preventDefault();
      togglePlay(el, e.shiftKey ? 0 : mediaRewind());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state]);

  const skip = (d: number) => {
    const el = ref.current;
    if (el) el.currentTime = Math.max(0, el.currentTime + d);
  };

  if (state === 'loading') return <div className="media-bar loading muted small">{t("Mediendatei wird geladen …")}</div>;

  // ohne Kopie verknüpft: nach einem Browser-Neustart den Zugriff einmal bestätigen
  if (state === 'permission')
    return (
      <div ref={barRef} className="media-bar missing">
        {media.kind === 'video' ? <Video size={16} /> : <Headphones size={16} />}
        <span className="small">{t("„{0}“ ist ohne Kopie verknüpft. Bitte den Zugriff auf die Datei erlauben.", [media.name])}</span>
        <button className="small primary" onClick={() => void requestAccess()}>
          <Unlock size={14} /> {t("Zugriff erlauben")}
        </button>
      </div>
    );

  if (state === 'missing' || state === 'moved')
    return (
      <div
        ref={barRef}
        className={`media-bar missing ${over ? 'drop' : ''}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false);
          const files = Array.from(e.dataTransfer.files);
          const i = files.findIndex((x) => mediaKindOf(x.name, x.type));
          if (i < 0) return;
          e.preventDefault();
          // Verweis noch während des Ereignisses anfordern (Chrome/Edge) – große Dateien dann ohne Kopie
          const item = Array.from(e.dataTransfer.items).filter((it) => it.kind === 'file')[i] as
            | (DataTransferItem & { getAsFileSystemHandle?: () => Promise<MediaFileHandle | null> })
            | undefined;
          const handle = item?.getAsFileSystemHandle?.().catch(() => null) ?? Promise.resolve(null);
          void handle.then((h) => linkMediaInteractive(doc.id, files[i], h && h.kind === 'file' ? h : null));
        }}
      >
        {media.kind === 'video' ? <Video size={16} /> : <Headphones size={16} />}
        <span className="small">
          {state === 'moved'
            ? t("Die verknüpfte Datei „{0}“ wurde auf dem Rechner nicht mehr gefunden (verschoben oder umbenannt?). Bitte erneut auswählen.", [media.name])
            : t("Die Aufnahme „{0}“ ist in diesem Browser noch nicht vorhanden. Mediendateien werden nicht mit dem Projekt weitergegeben.", [media.name])}
        </span>
        <button className="small primary" onClick={() => void linkMediaInteractive(doc.id)}>
          <Link2 size={14} /> {t("Datei auswählen …")}
        </button>
      </div>
    );

  return (
    <div ref={barRef} className={`media-bar ${media.kind} ${large ? 'large' : ''}`}>
      {linkedInPlace && (
        <span className="media-linked small muted" title={t("Die Aufnahme wird direkt von Ihrem Rechner gelesen, nicht im Browser gespeichert.")}>
          <HardDrive size={13} />
        </span>
      )}
      {media.kind === 'video' ? (
        <video ref={(el) => void (ref.current = el)} src={url ?? undefined} controls preload="metadata" aria-label={t("Aufnahme: {0}", [media.name])} />
      ) : (
        <audio ref={(el) => void (ref.current = el)} src={url ?? undefined} controls preload="metadata" aria-label={t("Aufnahme: {0}", [media.name])} />
      )}
      <div className="media-tools">
        <button className="icon-btn" onClick={() => skip(-5)} title={t("5 Sekunden zurück")} aria-label={t("5 Sekunden zurück")}>
          <RotateCcw size={15} />
        </button>
        <button className="icon-btn" onClick={() => skip(5)} title={t("5 Sekunden vor")} aria-label={t("5 Sekunden vor")}>
          <RotateCw size={15} />
        </button>
        <select
          className="small"
          value={rate}
          aria-label={t("Geschwindigkeit")}
          title={t("Geschwindigkeit")}
          onChange={(e) => {
            const r = Number(e.target.value);
            setRate(r);
            saveUiPref('global', 'mediaRate', r);
          }}
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s.toLocaleString(locale())}×
            </option>
          ))}
        </select>
        {media.kind === 'video' && (
          <button
            className="icon-btn"
            onClick={() => {
              setLarge(!large);
              saveUiPref('global', 'videoLarge', !large);
            }}
            title={large ? t("Video verkleinern") : t("Video vergrößern")}
            aria-label={large ? t("Video verkleinern") : t("Video vergrößern")}
          >
            {large ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        )}
        {extra}
        <span className="muted small media-hint" title={t("F4: Wiedergabe/Pause (setzt beim Fortsetzen etwas zurück; Umschalt+F4 ohne Rücksprung)")}>
          F4 ▶︎/❚❚
        </span>
      </div>
    </div>
  );
}
