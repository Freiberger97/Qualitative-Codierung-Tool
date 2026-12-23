import { useMemo, useState } from 'react';
import { Download, Cloud, List } from 'lucide-react';
import type { ID } from '../../model/types';
import { wordFrequencies, wordsCsv } from '../../model/words';
import { allDocumentsOrdered, sortedGroups } from '../../model/projectOps';
import { codePreorder } from '../../store/derived';
import { useProject } from '../../store/derived';
import { loadUiPref, saveUiPref } from '../../io/persistence';
import { downloadText, exportName } from '../../io/download';
import { PALETTE } from '../../model/colors';
import { t, tn, locale, decimal } from '../../i18n';

interface Prefs {
  groupId: ID | '';
  codeId: ID | '';
  skipInterviewer: boolean;
  stopwords: boolean;
  extra: string;
  minLength: number;
  cloud: boolean;
}
const DEFAULTS: Prefs = { groupId: '', codeId: '', skipInterviewer: true, stopwords: true, extra: '', minLength: 3, cloud: false };

/** Worthäufigkeiten (mit Stoppwörtern, Filtern und Wortwolke); Klick auf ein Wort startet die Textsuche. */
export function WordsPanel({ onSearch }: { onSearch: (word: string) => void }) {
  const project = useProject();
  const [stored, setPrefsState] = useState<Prefs>(() => ({ ...DEFAULTS, ...loadUiPref(project.id, 'words', DEFAULTS) }));
  // gelöschte Codes und Gruppen gelten nicht mehr als Auswahl
  const codeId = project.codes[stored.codeId] ? stored.codeId : '';
  const groupId = project.documentGroups[stored.groupId] ? stored.groupId : '';
  const prefs = useMemo<Prefs>(() => ({ ...stored, codeId, groupId }), [stored, codeId, groupId]);
  const setPrefs = (patch: Partial<Prefs>) => {
    const next = { ...prefs, ...patch };
    setPrefsState(next);
    saveUiPref(project.id, 'words', next);
  };
  const [limit, setLimit] = useState(200);
  const docs = useMemo(() => allDocumentsOrdered(project).filter((d) => !prefs.groupId || d.groupId === prefs.groupId), [project, prefs.groupId]);
  const docIds = useMemo(() => docs.map((d) => d.id), [docs]);
  const { words, total } = useMemo(
    () =>
      wordFrequencies(project, {
        documentIds: docIds,
        codeIds: prefs.codeId ? [prefs.codeId] : undefined,
        skipInterviewer: prefs.skipInterviewer,
        stopwords: prefs.stopwords,
        extraStopwords: prefs.extra.split(/[\s,;]+/).filter(Boolean),
        minLength: prefs.minLength,
      }),
    [project, docIds, prefs],
  );
  const max = words[0]?.count ?? 1;
  const cloudWords = words.slice(0, 80);
  const sortedCloud = useMemo(() => [...cloudWords].sort((a, b) => a.word.localeCompare(b.word, 'de')), [cloudWords]);

  return (
    <div className="words-panel">
      <div className="view-toolbar sub words-filters">
        {sortedGroups(project).length > 0 && (
          <select value={prefs.groupId} onChange={(e) => setPrefs({ groupId: e.target.value })} aria-label={t("Dokumente")}>
            <option value="">{t("Alle Dokumente")}</option>
            {sortedGroups(project).map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}
        <select value={prefs.codeId} onChange={(e) => setPrefs({ codeId: e.target.value })} aria-label={t("Bereich")}>
          <option value="">{t("ganzer Text")}</option>
          {codePreorder(project.codes).map((r) => (
            <option key={r.code.id} value={r.code.id}>
              {t("nur codiert mit:")}{' '} {' '.repeat(r.depth)}
              {r.code.name}
            </option>
          ))}
        </select>
        <label className="check small">
          <input type="checkbox" checked={prefs.skipInterviewer} onChange={(e) => setPrefs({ skipInterviewer: e.target.checked })} />
          <span>{t("ohne Interviewer-Beiträge")}</span>
        </label>
        <label className="check small">
          <input type="checkbox" checked={prefs.stopwords} onChange={(e) => setPrefs({ stopwords: e.target.checked })} />
          <span>{t("Stoppwörter ausblenden")}</span>
        </label>
        <label className="inline-field small">
          {t("min. Länge")}
          <input type="number" min={1} max={20} value={prefs.minLength} onChange={(e) => setPrefs({ minLength: Math.max(1, Number(e.target.value) || 1) })} style={{ width: 52 }} />
        </label>
        <input
          className="extra-stop"
          value={prefs.extra}
          onChange={(e) => setPrefs({ extra: e.target.value })}
          placeholder={t("weitere Stoppwörter, z. B. sagen, Interview")}
          aria-label={t("Weitere Stoppwörter")}
        />
        <div className="segmented">
          <button className={prefs.cloud ? '' : 'active'} onClick={() => setPrefs({ cloud: false })} title={t("Liste")}>
            <List size={14} />
          </button>
          <button className={prefs.cloud ? 'active' : ''} onClick={() => setPrefs({ cloud: true })} title={t("Wortwolke")}>
            <Cloud size={14} />
          </button>
        </div>
        <button
          className="small primary"
          disabled={!words.length}
          onClick={() => downloadText(wordsCsv(project, words, docIds), `${exportName('Worthäufigkeiten', project.name)}.csv`, 'text/csv;charset=utf-8')}
        >
          <Download size={14} /> {t("CSV")}
        </button>
      </div>
      <div className="view-scroll" tabIndex={0}>
        <p className="muted small words-summary">
          {total.toLocaleString(locale())} {t("Wörter gezählt ·")}{' '} {words.length.toLocaleString(locale())} {t("verschiedene · Klick auf ein Wort zeigt alle Stellen")}
        </p>
        {words.length === 0 ? (
          <p className="muted words-summary">{t("Keine Wörter für diese Auswahl.")}</p>
        ) : prefs.cloud ? (
          <div className="word-cloud" aria-label={t("Wortwolke")}>
            {sortedCloud.map((w, i) => (
              <button
                key={w.word}
                className="cloud-word"
                style={{ fontSize: `${12 + 30 * Math.sqrt(w.count / max)}px`, color: PALETTE[i % PALETTE.length] }}
                title={tn("{1}× in {0} Dokument", "{1}× in {0} Dokumenten", w.documents, [w.count])}
                onClick={() => onSearch(w.word)}
              >
                {w.word}
              </button>
            ))}
          </div>
        ) : (
          <table className="words-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t("Wort")}</th>
                <th className="num">{t("Häufigkeit")}</th>
                <th className="num">‰</th>
                <th className="num">{t("Dokumente")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {words.slice(0, limit).map((w, i) => (
                <tr key={w.word}>
                  <td className="muted num">{i + 1}</td>
                  <td>
                    <button className="link" onClick={() => onSearch(w.word)}>
                      {w.word}
                    </button>
                  </td>
                  <td className="num">{w.count}</td>
                  <td className="num muted">{decimal((w.count / total) * 1000, 1)}</td>
                  <td className="num">{w.documents}</td>
                  <td className="bar-cell">
                    <span className="bar" style={{ width: `${(w.count / max) * 100}%` }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!prefs.cloud && words.length > limit && (
          <button className="link small words-summary" onClick={() => setLimit(limit + 300)}>
            {t('weitere {0} anzeigen …', [Math.min(300, words.length - limit)])}
          </button>
        )}
      </div>
    </div>
  );
}
