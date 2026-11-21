import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Clock, History } from 'lucide-react';
import type { ID, QDocument } from '../../model/types';
import { findTimeMarks, formatF4, timeAt } from '../../model/timecodes';
import { useStore } from '../../store/store';
import * as A from '../../store/actions';
import { loadUiPref, saveUiPref } from '../../io/persistence';
import { openModal, ModalHeader, confirmDialog } from '../common/modal';
import { MediaBar, mediaRewind, setMediaRewind } from './MediaBar';
import { activePlayer, seekMedia, togglePlay } from '../../store/mediaService';
import { MOD } from '../keys';
import { t, locale } from '../../i18n';

const ENDS_WITH_MARK = /#\d{1,2}:\d{2}:\d{2}(?:-\d)?#\s*$/;

/* ------------------------------------------------------------------ */
/* Entwurf: Ungespeicherte Arbeit übersteht Neuladen, Absturz und Schließen */
/* ------------------------------------------------------------------ */

interface Draft {
  text: string;
  /** Prüfsumme des Dokumenttexts, auf dem der Entwurf beruht */
  base: string;
  at: string;
}

const draftKey = (projectId: string, docId: ID) => `qualicode:transcribeDraft:${projectId}:${docId}`;

/** schnelle Prüfsumme (FNV-1a) – nur um zu erkennen, ob sich der Text geändert hat */
function checksum(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${s.length}:${(h >>> 0).toString(36)}`;
}

export function loadDraft(projectId: string, docId: ID): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(projectId, docId));
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}
function saveDraft(projectId: string, docId: ID, text: string, baseText: string) {
  try {
    localStorage.setItem(draftKey(projectId, docId), JSON.stringify({ text, base: checksum(baseText), at: new Date().toISOString() } satisfies Draft));
  } catch {
    /* Speicher voll oder gesperrt – dann eben ohne Entwurf */
  }
}
function clearDraft(projectId: string, docId: ID) {
  try {
    localStorage.removeItem(draftKey(projectId, docId));
  } catch {
    /* ignorieren */
  }
}


/**
 * Transkribieren mit Abspieler: F4 oder Esc Wiedergabe/Pause, F8 oder Strg/⌘+J
 * Zeitmarke einfügen, F9 oder Strg/⌘+K Aufnahme an die Cursorposition; Enter
 * setzt auf Wunsch eine Zeitmarke ans Absatzende. Die Alternativen ohne
 * Funktionstasten sind für Laptops und Macs gedacht (dort meist nur mit Fn).
 */
export function openTranscribe(docId: ID) {
  const project = useStore.getState().project;
  const doc = project?.documents[docId];
  if (!project || !doc?.media) return;
  const projectId = project.id;
  const guard = { dirty: false };
  // Abspieler im Dokument anhalten; der Editor beginnt an derselben Stelle und gibt sie beim Schließen zurück
  const outer = activePlayer(docId);
  const position = { t: outer?.currentTime ?? 0 };
  outer?.pause();
  const canClose = async () =>
    !guard.dirty ||
    confirmDialog({
      title: t("Änderungen verwerfen?"),
      message: t("Der Text wurde noch nicht gespeichert."),
      confirmLabel: t("Verwerfen"),
      danger: true,
    });
  void openModal<string>(
    (close) => (
      <Transcribe
        projectId={projectId}
        doc={doc}
        guard={guard}
        position={position}
        close={close}
        cancel={() => void canClose().then((ok) => ok && close(null))}
      />
    ),
    { canClose },
  ).then((text) => {
    // gespeichert oder bewusst verworfen: Entwurf wird nicht mehr gebraucht
    clearDraft(projectId, docId);
    const cur = useStore.getState().project?.documents[docId];
    if (text !== null && cur && text !== cur.text) A.setDocumentText(docId, text);
    // nach dem Abbau des Editors: Abspieler im Dokument auf die letzte Position setzen (ohne abzuspielen)
    setTimeout(() => seekMedia(docId, position.t, false), 0);
  });
}

function Transcribe({
  projectId,
  doc,
  guard,
  position,
  close,
  cancel,
}: {
  projectId: string;
  doc: QDocument;
  guard: { dirty: boolean };
  position: { t: number };
  close: (v: string | null) => void;
  cancel: () => void;
}) {
  const [text, setText] = useState(doc.text);
  const [draft, setDraft] = useState<Draft | null>(() => {
    const d = loadDraft(projectId, doc.id);
    return d && d.text !== doc.text ? d : null;
  });
  const [enterMark, setEnterMark] = useState(() => loadUiPref('global', 'transcribeEnterMark', true));
  const [rewind, setRewind] = useState(mediaRewind);
  const player = useRef<HTMLMediaElement | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  guard.dirty = text !== doc.text;

  // Entwurf laufend sichern (verzögert); ohne Änderungen gibt es keinen Entwurf
  const latest = useRef(text);
  latest.current = text;
  useEffect(() => {
    if (draft) return; // erst entscheiden: wiederherstellen oder verwerfen
    const id = setTimeout(() => {
      if (text !== doc.text) saveDraft(projectId, doc.id, text, doc.text);
      else clearDraft(projectId, doc.id);
    }, 700);
    return () => clearTimeout(id);
  }, [text, draft, projectId, doc.id, doc.text]);

  // Tab schließen oder neu laden mit ungesichertem Text: sofort sichern und nachfragen
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (latest.current === doc.text) return;
      saveDraft(projectId, doc.id, latest.current, doc.text);
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [projectId, doc.id, doc.text]);

  useLayoutEffect(() => {
    if (caret.current !== null && area.current) {
      area.current.selectionStart = area.current.selectionEnd = caret.current;
      caret.current = null;
    }
  }, [text]);

  const insert = (s: string) => {
    const el = area.current;
    if (!el) return;
    const a = el.selectionStart;
    const b = el.selectionEnd;
    setText(text.slice(0, a) + s + text.slice(b));
    caret.current = a + s.length;
  };
  const now = () => player.current?.currentTime ?? 0;
  const mark = () => {
    const el = area.current;
    const before = el ? text.slice(0, el.selectionStart) : text;
    insert(`${before && !/\s$/.test(before) ? ' ' : ''}${formatF4(now())} `);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Esc spielt im Editor ab/hält an (wie oTranscribe) – der Dialog schließt über die Knöpfe
      e.preventDefault();
      e.stopPropagation();
      if (player.current) togglePlay(player.current, mediaRewind());
    } else if (e.key === 'F8' || (mod && e.code === 'KeyJ')) {
      e.preventDefault();
      mark();
    } else if (e.key === 'F9' || (mod && e.code === 'KeyK')) {
      e.preventDefault();
      const el = player.current;
      if (el) el.currentTime = timeAt(findTimeMarks(text), e.currentTarget.selectionStart);
    } else if (e.key === 'Enter' && enterMark && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && player.current) {
      const el = e.currentTarget;
      const lineStart = text.lastIndexOf('\n', el.selectionStart - 1) + 1;
      const line = text.slice(lineStart, el.selectionStart);
      if (!line.trim() || ENDS_WITH_MARK.test(line)) return; // normale neue Zeile
      e.preventDefault();
      insert(`${/\s$/.test(line) ? '' : ' '}${formatF4(now())}\n`);
    }
  };

  return (
    <>
      <ModalHeader title={t("Transkribieren: {0}", [doc.name])} onClose={cancel} />
      <div className="modal-body transcribe">
        {draft && (
          <div className="hint warn small transcribe-draft" role="status">
            <History size={14} />
            <span>
              {t("Ungesicherter Entwurf vom {0} gefunden.", [new Date(draft.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })])}{' '}
              {draft.base !== checksum(doc.text) && t("Der Dokumenttext wurde seitdem geändert; beim Wiederherstellen wird er durch den Entwurf ersetzt.")}
            </span>
            <button
              className="small primary"
              onClick={() => {
                setText(draft.text);
                setDraft(null);
              }}
            >
              {t("Wiederherstellen")}
            </button>
            <button
              className="small"
              onClick={() => {
                clearDraft(projectId, doc.id);
                setDraft(null);
              }}
            >
              {t("Verwerfen")}
            </button>
          </div>
        )}
        <MediaBar
          doc={doc}
          onElement={(el) => {
            player.current = el;
            if (!el) return;
            // an der Stelle des Abspielers im Dokument beginnen; Position laufend merken
            const start = () => {
              if (position.t > 0) el.currentTime = position.t;
            };
            if (el.readyState >= 1) start();
            else el.addEventListener('loadedmetadata', start, { once: true });
            el.addEventListener('timeupdate', () => void (position.t = el.currentTime));
          }}
        />
        <div className="transcribe-options small">
          <button className="small" onClick={mark} title={t("Zeitmarke an der Cursorposition einfügen (F8 oder {0}J)", [MOD])}>
            <Clock size={14} /> {t("Zeitmarke")}
          </button>
          <label className="check">
            <input
              type="checkbox"
              checked={enterMark}
              onChange={(e) => {
                setEnterMark(e.target.checked);
                saveUiPref('global', 'transcribeEnterMark', e.target.checked);
              }}
            />
            <span>{t("Enter setzt eine Zeitmarke ans Absatzende")}</span>
          </label>
          <label className="check">
            <span>{t("Rücksprung beim Fortsetzen:")}</span>
            <select
              className="small"
              value={rewind}
              onChange={(e) => {
                setRewind(Number(e.target.value));
                setMediaRewind(Number(e.target.value));
              }}
            >
              {[0, 1, 2, 3, 5].map((s) => (
                <option key={s} value={s}>
                  {t("{0} s", [s])}
                </option>
              ))}
            </select>
          </label>
        </div>
        <textarea
          ref={area}
          data-autofocus
          className="mono transcribe-text"
          rows={18}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label={t("Transkript")}
          placeholder={t("I: Erste Frage …\nB: Antwort …")}
        />
        <p className="small muted">
          {t("Esc oder F4 Wiedergabe/Pause · {0}J oder F8 Zeitmarke · {0}K oder F9 Aufnahme an die Cursorposition · Sprecher am Absatzanfang, z. B. „I:“ und „B:“. Zeitmarken im f4-Format (#00:01:23-4#) lesen auch f4analyse und MAXQDA.", [MOD])}{' '}
          {t("Ungespeicherter Text wird als Entwurf in diesem Browser aufbewahrt.")}
        </p>
      </div>
      <div className="modal-footer">
        <button onClick={cancel}>{t("Abbrechen")}</button>
        <button className="primary" onClick={() => close(text.replace(/\s+$/, ''))}>
          {t("Speichern")}
        </button>
      </div>
    </>
  );
}
