import { useMemo, useState } from 'react';
import { Search, Tags, FileText } from 'lucide-react';
import type { ID } from '../../model/types';
import { searchDocuments, expandHit, contextOf, type HitScope, type SearchHit } from '../../model/search';
import { interviewerTester } from '../../model/speakers';
import { WordsPanel } from './WordsPanel';
import { paragraphLabel, splitParagraphs } from '../../model/segments';
import { allDocumentsOrdered } from '../../model/projectOps';
import { openDocument, setPending, toast } from '../../store/store';
import { useProject } from '../../store/derived';
import * as A from '../../store/actions';
import { pickCode, ROOT_CHOICE } from '../common/CodePicker';
import { t as tr } from '../../i18n';

const hitKey = (h: SearchHit) => `${h.documentId}:${h.start}`;

/** Lexikalische Suche über alle Dokumente mit optionaler Autocodierung der Treffer. */
export function SearchView() {
  const project = useProject();
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [scope, setScope] = useState<HitScope>('sentence');
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [skipInterviewer, setSkipInterviewer] = useState(false);
  const [mode, setMode] = useState<'search' | 'words'>('search');
  const [kwic, setKwic] = useState(false);

  const searchWord = (word: string) => {
    setQuery(word);
    setSubmitted(word);
    setWholeWord(true);
    setRegex(false);
    setExcluded(new Set());
    setKwic(true);
    setMode('search');
  };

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
      hint: tr("Codiert wird jeweils {0}. Überlappende Stellen desselben Codes werden zusammengefasst.", [scope === 'hit' ? 'das Suchwort' : scope === 'sentence' ? 'der ganze Satz' : 'der ganze Absatz']),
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
          <button className={mode === 'search' ? 'active' : ''} onClick={() => setMode('search')}>
            {tr("Textsuche")}
          </button>
          <button className={mode === 'words' ? 'active' : ''} onClick={() => setMode('words')}>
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
            setSubmitted(query);
            setExcluded(new Set());
          }}
        >
          <div className="search-box inline big">
            <Search size={16} />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr("Suchbegriff(e) – z. B. Kolleg* OR Team")}
              aria-label={tr("Suchbegriff")}
            />
          </div>
          <button type="submit" className="primary small">
            {tr("Suchen")}
          </button>
          <label className="check small">
            <input type="checkbox" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} />
            <span>{tr("Groß-/Kleinschreibung")}</span>
          </label>
          <label className="check small">
            <input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} />
            <span>{tr("Ganzes Wort")}</span>
          </label>
          <label className="check small">
            <input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} />
            <span>{tr("Regulärer Ausdruck")}</span>
          </label>
          <label className="check small" title={tr("Treffer in Beiträgen mit Interviewer-Kennung (I:, Interviewer:, …) auslassen – Rollen unter Projektmenü → Sprecher")}>
            <input type="checkbox" checked={skipInterviewer} onChange={(e) => setSkipInterviewer(e.target.checked)} />
            <span>{tr("ohne Interviewer-Beiträge")}</span>
          </label>
        </form>
      </div>
      {submitted && (
        <div className="view-toolbar sub">
          <span className="small">
            <strong>{hits.length}</strong> {tr("Treffer in")}{' '} {docCount} {tr("Dokument(en)")}
            {hits.length > 0 && tr(" · {0} ausgewählt", [selectedHits.length])}
          </span>
          <div className="toolbar-group">
            <div className="segmented" title={tr("Darstellung der Treffer")}>
              <button className={kwic ? '' : 'active'} onClick={() => setKwic(false)}>
                {tr("Liste")}
              </button>
              <button className={kwic ? 'active' : ''} onClick={() => setKwic(true)} title={tr("Stichwort im Kontext: Suchwort mittig, Kontext links und rechts")}>
                {tr("KWIC")}
              </button>
            </div>
            <label className="inline-field">
              {tr("Umfang")}
              <select value={scope} onChange={(e) => setScope(e.target.value as HitScope)}>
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
        ) : hits.length === 0 ? (
          <div className="view-empty">
            <p className="muted">{tr('Keine Treffer für „{0}“.', [submitted])}</p>
          </div>
        ) : (
          <div className="hit-list">
            {hits.map((h) => {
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
                        setExcluded(next);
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
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}
