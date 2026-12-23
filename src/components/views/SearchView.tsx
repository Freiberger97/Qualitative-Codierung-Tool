import { useEffect, useMemo, useState } from 'react';
import { Search, Tags, FileText } from 'lucide-react';
import type { ID } from '../../model/types';
import { buildSearchRegExp, searchDocuments, expandHit, contextOf, type HitScope, type SearchHit } from '../../model/search';
import { interviewerTester } from '../../model/speakers';
import { WordsPanel } from './WordsPanel';
import { paragraphLabel, splitParagraphs } from '../../model/segments';
import { allDocumentsOrdered } from '../../model/projectOps';
import { openDocument, setPending, setSearch, toast, useStore } from '../../store/store';
import { useProject } from '../../store/derived';
import * as A from '../../store/actions';
import { pickCode, ROOT_CHOICE } from '../common/CodePicker';
import { t as tr, tn, locale } from '../../i18n';

/** Alle Treffer zählen und lassen sich autocodieren; angezeigt werden sie schrittweise */
const HITS_PER_PAGE = 500;

const hitKey = (h: SearchHit) => `${h.documentId}:${h.start}`;

/** Lexikalische Suche über alle Dokumente mit optionaler Autocodierung der Treffer. */
export function SearchView() {
  const project = useProject();
  const { mode, query, submitted, caseSensitive, wholeWord, regex, scope, skipInterviewer, kwic, excluded: excludedKeys } = useStore((s) => s.search);
  const excluded = useMemo(() => new Set(excludedKeys), [excludedKeys]);
  const [limit, setLimit] = useState(HITS_PER_PAGE);
  // neue Suche: wieder von vorn anzeigen
  useEffect(() => setLimit(HITS_PER_PAGE), [submitted, caseSensitive, wholeWord, regex, skipInterviewer]);

  const searchWord = (word: string) => setSearch({ query: word, submitted: word, wholeWord: true, regex: false, excluded: [], kwic: true, mode: 'search' });

  const docs = useMemo(() => allDocumentsOrdered(project), [project]);
  const hits = useMemo(() => {
    if (!submitted) return [];
    const all = searchDocuments(docs, submitted, { caseSensitive, wholeWord, regex });
    if (!skipInterviewer) return all;
    const testers = new Map<ID, (pos: number) => boolean>();
    return all.filter((h) => {
      let t = testers.get(h.documentId);
      if (!t) testers.set(h.documentId, (t = interviewerTester(project, project.documents[h.documentId])));
      return !t(h.start);
    });
  }, [docs, submitted, caseSensitive, wholeWord, regex, skipInterviewer, project]);
  const invalid = regex && !!submitted.trim() && !buildSearchRegExp(submitted, { caseSensitive, wholeWord, regex });
  const paraCache = useMemo(() => new Map<ID, ReturnType<typeof splitParagraphs>>(), [project.documents]);
  const paras = (id: ID) => {
    let p = paraCache.get(id);
    if (!p) paraCache.set(id, (p = splitParagraphs(project.documents[id].text)));
    return p;
  };
  const selectedHits = hits.filter((h) => !excluded.has(hitKey(h)));
  const docCount = new Set(hits.map((h) => h.documentId)).size;

  const autocode = async () => {
    const codeId = await pickCode({
      title: tr("{0} Treffer codieren mit …", [selectedHits.length]),
      hint: tr("Codiert wird jeweils {0}. Überlappende Stellen desselben Codes werden zusammengefasst.", [scope === 'hit' ? tr('das Suchwort') : scope === 'sentence' ? tr('der ganze Satz') : tr('der ganze Absatz')]),
      confirmLabel: tr("Codieren"),
    });
    if (!codeId || codeId === ROOT_CHOICE) return;
    const ranges = selectedHits.map((h) => {
      const [start, end] = expandHit(project.documents[h.documentId].text, h, scope);
      return { documentId: h.documentId, start, end };
    });
    const n = A.applyCodeToRanges(codeId, ranges);
    toast(tr("{0} Stellen mit „{1}“ codiert", [n, project.codes[codeId]?.name]), 'success', { undo: true });
  };

  let lastDoc: ID | null = null;

  return (
    <div className="view">
      <div className="view-toolbar mode-bar">
        <div className="segmented">
          <button className={mode === 'search' ? 'active' : ''} onClick={() => setSearch({ mode: 'search' })}>
            {tr("Textsuche")}
          </button>
          <button className={mode === 'words' ? 'active' : ''} onClick={() => setSearch({ mode: 'words' })}>
            {tr("Wortliste")}
          </button>
        </div>
      </div>
      {mode === 'words' ? (
        <WordsPanel onSearch={searchWord} />
      ) : (
        <>
      <div className="view-toolbar search-toolbar">
        <form
          className="search-form"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch({ submitted: query, excluded: [] });
          }}
        >
          <div className="search-box inline big">
            <Search size={16} />
            <input
              autoFocus
              value={query}
              onChange={(e) => setSearch({ query: e.target.value })}
              placeholder={tr("Suchbegriff(e) – z. B. Kolleg* OR Team")}
              aria-label={tr("Suchbegriff")}
            />
          </div>
          <button type="submit" className="primary small">
            {tr("Suchen")}
          </button>
          <label className="check small">
            <input type="checkbox" checked={caseSensitive} onChange={(e) => setSearch({ caseSensitive: e.target.checked })} />
            <span>{tr("Groß-/Kleinschreibung")}</span>
          </label>
          <label className="check small">
            <input type="checkbox" checked={wholeWord} onChange={(e) => setSearch({ wholeWord: e.target.checked })} />
            <span>{tr("Ganzes Wort")}</span>
          </label>
          <label className="check small">
            <input type="checkbox" checked={regex} onChange={(e) => setSearch({ regex: e.target.checked })} />
            <span>{tr("Regulärer Ausdruck")}</span>
          </label>
          <label className="check small" title={tr("Treffer in Beiträgen mit Interviewer-Kennung (I:, Interviewer:, …) auslassen – Rollen unter Projektmenü → Sprecher")}>
            <input type="checkbox" checked={skipInterviewer} onChange={(e) => setSearch({ skipInterviewer: e.target.checked })} />
            <span>{tr("ohne Interviewer-Beiträge")}</span>
          </label>
        </form>
      </div>
      {submitted && (
        <div className="view-toolbar sub">
          <span className="small">
            <strong>{hits.length.toLocaleString(locale())}</strong> {tr("Treffer in")}{' '} {tn("{0} Dokument", "{0} Dokumenten", docCount)}
            {hits.length > 0 && tr(" · {0} ausgewählt", [selectedHits.length])}
          </span>
          <div className="toolbar-group">
            <div className="segmented" title={tr("Darstellung der Treffer")}>
              <button className={kwic ? '' : 'active'} onClick={() => setSearch({ kwic: false })}>
                {tr("Liste")}
              </button>
              <button className={kwic ? 'active' : ''} onClick={() => setSearch({ kwic: true })} title={tr("Stichwort im Kontext: Suchwort mittig, Kontext links und rechts")}>
                {tr("KWIC")}
              </button>
            </div>
            <label className="inline-field">
              {tr("Umfang")}
              <select value={scope} onChange={(e) => setSearch({ scope: e.target.value as HitScope })}>
                <option value="hit">{tr("nur Suchbegriff")}</option>
                <option value="sentence">{tr("ganzer Satz")}</option>
                <option value="paragraph">{tr("ganzer Absatz")}</option>
              </select>
            </label>
            <button className="small primary" disabled={!selectedHits.length} onClick={autocode}>
              <Tags size={14} /> {tr("Treffer autocodieren …")}
            </button>
          </div>
        </div>
      )}
      <div className="view-scroll" tabIndex={0}>
        {!submitted ? (
          <div className="view-empty">
            <Search size={32} />
            <h2>{tr("Textsuche")}</h2>
            <p className="muted">
              {tr("Durchsuchen Sie alle Dokumente nach Begriffen.")}{' '} <code>*</code> {tr("ist Platzhalter, mehrere Begriffe mit")}{' '} <code>{tr("OR")}</code> {tr("oder")}{' '}
              <code>|</code> {tr("verknüpfen. Treffer lassen sich anklicken (öffnet die Stelle markiert zum Codieren) oder gesammelt autocodieren.")}
            </p>
          </div>
        ) : invalid ? (
          <div className="view-empty">
            <p className="form-error" role="alert">
              {tr('„{0}“ ist kein gültiger regulärer Ausdruck. Häufig fehlt eine schließende Klammer; Sonderzeichen brauchen einen \\ davor.', [submitted])}
            </p>
          </div>
        ) : hits.length === 0 ? (
          <div className="view-empty">
            <p className="muted">{tr('Keine Treffer für „{0}“.', [submitted])}</p>
          </div>
        ) : (
          <div className="hit-list">
            {hits.slice(0, limit).map((h) => {
              const d = project.documents[h.documentId];
              const ctx = contextOf(d.text, h.start, h.end, 70);
              const header =
                h.documentId !== lastDoc ? (
                  <h3 className="seg-group" key={`h-${h.documentId}`}>
                    <FileText size={14} /> {d.name}
                  </h3>
                ) : null;
              lastDoc = h.documentId;
              const key = hitKey(h);
              const on = !excluded.has(key);
              return (
                <div key={key}>
                  {header}
                  <div className={`hit ${on ? '' : 'off'}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => {
                        const next = new Set(excluded);
                        if (on) next.add(key);
                        else next.delete(key);
                        setSearch({ excluded: [...next] });
                      }}
                      aria-label={tr("Treffer auswählen")}
                    />
                    <button
                      className="hit-body"
                      onClick={() => {
                        openDocument(h.documentId, { start: h.start, end: h.end });
                        const [s, e] = expandHit(d.text, h, scope);
                        setPending({ documentId: h.documentId, start: s, end: e });
                      }}
                      title={tr("Im Dokument öffnen und markieren")}
                    >
                      <span className="hit-ref muted">{paragraphLabel(paras(d.id), h.start, h.end)}</span>
                      {kwic ? (
                        <span className="kwic">
                          <span className="kwic-left">
                            <span>{ctx.before}</span>
                          </span>
                          <mark>{ctx.match}</mark>
                          <span className="kwic-right">{ctx.after}</span>
                        </span>
                      ) : (
                        <span className="hit-ctx">
                          {ctx.before}
                          <mark>{ctx.match}</mark>
                          {ctx.after}
                        </span>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
            {hits.length > limit && (
              <button className="link small pad" onClick={() => setLimit(limit + HITS_PER_PAGE)}>
                {tr('weitere {0} anzeigen …', [Math.min(HITS_PER_PAGE, hits.length - limit)])}
              </button>
            )}
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}
