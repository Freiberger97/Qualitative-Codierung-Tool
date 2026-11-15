import { useLayoutEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import type { ID, QDocument } from '../../model/types';
import { findTimeMarks, formatF4, timeAt } from '../../model/timecodes';
import { useStore } from '../../store/store';
import * as A from '../../store/actions';
import { loadUiPref, saveUiPref } from '../../io/persistence';
import { openModal, ModalHeader, confirmDialog } from '../common/modal';
import { MediaBar, mediaRewind, setMediaRewind } from './MediaBar';
import { t } from '../../i18n';

const ENDS_WITH_MARK = /#\d{1,2}:\d{2}:\d{2}(?:-\d)?#\s*$/;

/**
 * Transkribieren mit Abspieler: F4 Wiedergabe/Pause, F8 Zeitmarke einfügen,
 * F9 Aufnahme an die Cursorposition; Enter setzt auf Wunsch eine Zeitmarke ans Absatzende.
 */
export function openTranscribe(docId: ID) {
  const doc = useStore.getState().project?.documents[docId];
  if (!doc?.media) return;
  const guard = { dirty: false };
  const canClose = async () =>
    !guard.dirty ||
    confirmDialog({
      title: t("Änderungen verwerfen?"),
      message: t("Der Text wurde noch nicht gespeichert."),
      confirmLabel: t("Verwerfen"),
      danger: true,
    });
  void openModal<string>(
    (close) => <Transcribe doc={doc} guard={guard} close={close} cancel={() => void canClose().then((ok) => ok && close(null))} />,
    { canClose },
  ).then((text) => {
    const cur = useStore.getState().project?.documents[docId];
    if (text !== null && cur && text !== cur.text) A.setDocumentText(docId, text);
  });
}

function Transcribe({
  doc,
  guard,
  close,
  cancel,
}: {
  doc: QDocument;
  guard: { dirty: boolean };
  close: (v: string | null) => void;
  cancel: () => void;
}) {
  const [text, setText] = useState(doc.text);
  const [enterMark, setEnterMark] = useState(() => loadUiPref('global', 'transcribeEnterMark', true));
  const [rewind, setRewind] = useState(mediaRewind);
  const player = useRef<HTMLMediaElement | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  guard.dirty = text !== doc.text;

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
    if (e.key === 'F8') {
      e.preventDefault();
      mark();
    } else if (e.key === 'F9') {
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
        <MediaBar doc={doc} onElement={(el) => void (player.current = el)} />
        <div className="transcribe-options small">
          <button className="small" onClick={mark} title={t("Zeitmarke an der Cursorposition einfügen (F8)")}>
            <Clock size={14} /> {t("Zeitmarke (F8)")}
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
            <span>{t("Rücksprung bei F4:")}</span>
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
          {t("F4 Wiedergabe/Pause · F8 Zeitmarke · F9 Aufnahme an die Cursorposition · Sprecher am Absatzanfang, z. B. „I:“ und „B:“. Zeitmarken im f4-Format (#00:01:23-4#) lesen auch f4analyse und MAXQDA.")}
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
