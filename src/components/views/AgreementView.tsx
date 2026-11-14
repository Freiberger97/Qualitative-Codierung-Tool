import { useMemo, useState } from 'react';
import { Scale, Download, Crosshair, Copy, Trash2, Info, Sparkles, UserRound, X } from 'lucide-react';
import type { ID } from '../../model/types';
import {
  computeAgreement,
  codersWithCounts,
  kappaLabel,
  type EvaluationLevel,
  type Measured,
} from '../../model/agreement';
import { coderName, UNASSIGNED } from '../../model/coders';
import { getPath } from '../../model/codeTree';
import { clipText, paragraphLabel, splitParagraphs } from '../../model/segments';
import { useStore, setCoderFilter, showSegment, toast, openProject } from '../../store/store';
import { useProject, codeNumbers } from '../../store/derived';
import * as A from '../../store/actions';
import { toCsv } from '../../io/exportCodebook';
import { downloadText, safeFilename } from '../../io/download';
import { saveProject } from '../../io/persistence';
import { createSampleProject } from '../../model/sample';
import { getCoderIdentity } from '../../io/participant';
import { CoderBadge, askMyName } from '../collab/CoderMenu';

const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)} %`);
const kap = (v: number | null) => (v === null ? '–' : v.toFixed(2).replace('.', ','));

function KappaCell({ m }: { m: Measured }) {
  return (
    <td className="num" title={`beide: ${m.both} · nur A: ${m.onlyA} · nur B: ${m.onlyB} · keiner: ${m.neither}`}>
      {kap(m.kappa)}
    </td>
  );
}

function SummaryCard({ title, percent, kappa, kappaName, detail }: { title: string; percent: number | null; kappa: number | null; kappaName: string; detail: string }) {
  const tone = kappa === null ? '' : kappa > 0.8 ? 'good' : kappa > 0.6 ? 'ok' : kappa > 0.4 ? 'mid' : 'low';
  return (
    <div className={`irr-card ${tone}`}>
      <span className="irr-title">{title}</span>
      <strong className="irr-percent">{pct(percent)}</strong>
      <span className="irr-kappa">
        {kappaName} = {kap(kappa)} <em>({kappaLabel(kappa)})</em>
      </span>
      <span className="muted small">{detail}</span>
    </div>
  );
}

async function openIntercoderSample() {
  const p = createSampleProject({ secondCoder: true });
  await saveProject(p);
  openProject(p);
  useStore.setState({ view: 'agreement' });
}

export function AgreementView() {
  const project = useProject();
  const showNumbers = useStore((s) => s.showNumbers);
  const coders = useMemo(() => codersWithCounts(project), [project]);
  const me = getCoderIdentity();
  const [pickA, setCoderA] = useState<ID>('');
  const [pickB, setCoderB] = useState<ID>('');
  // Auswahl gegen die Personen des aktuellen Projekts prüfen (z. B. nach Projektwechsel)
  const known = (id: ID) => coders.some((c) => c.id === id);
  // Vorauswahl: namentlich bekannte Personen vor „ohne Zuordnung“
  const preferred = [...coders.filter((c) => c.id !== UNASSIGNED), ...coders.filter((c) => c.id === UNASSIGNED)];
  const coderA = known(pickA) ? pickA : preferred[0]?.id ?? '';
  const coderB = known(pickB) && pickB !== coderA ? pickB : preferred.find((c) => c.id !== coderA)?.id ?? '';
  const [level, setLevel] = useState<EvaluationLevel>(1);
  const [minOverlap, setMinOverlap] = useState(0.8);
  const [onlyBoth, setOnlyBoth] = useState(true);
  const [focusRow, setFocusRow] = useState<ID | null>(null);
  const [hideEmpty, setHideEmpty] = useState(true);
  const numbers = codeNumbers(project.codes);

  const valid = coderA && coderB && coderA !== coderB && coders.some((c) => c.id === coderA) && coders.some((c) => c.id === coderB);
  const result = useMemo(
    () => (valid ? computeAgreement(project, { coderA, coderB, level, minOverlap, onlyDocsCodedByBoth: onlyBoth, documentIds: null }) : null),
    [project, coderA, coderB, level, minOverlap, onlyBoth, valid],
  );
  const nameOf = (id: ID) => coderName(project, id === UNASSIGNED ? undefined : id);
  const nameA = nameOf(coderA);
  const nameB = nameOf(coderB);

  if (coders.length < 2)
    return (
      <div className="view">
        <div className="view-empty irr-empty">
          <Scale size={36} />
          <h2>Intercoder-Übereinstimmung</h2>
          <p className="muted">
            Hier vergleichen Sie, wie übereinstimmend zwei Personen dasselbe Material codiert haben – auf Ebene von Segmenten,
            Absätzen und Dokumenten, mit Kappa-Koeffizienten.
          </p>
          <ol className="irr-steps">
            <li>Jede Person trägt ihren Namen ein (Kürzel oben rechts) – Codierungen werden ihr automatisch zugeordnet.</li>
            <li>
              Für unabhängiges Codieren oben rechts <strong>„Nur meine“</strong> wählen: Die Codierungen der anderen sind dann
              ausgeblendet.
            </li>
            <li>Beide codieren dieselben Dokumente – gemeinsam über einen geteilten Ordner oder Google Drive, oder nacheinander.</li>
            <li>Hier die beiden Personen auswählen und Abweichungen besprechen.</li>
          </ol>
          <p className="muted small">
            Bisher {coders.length === 1 ? `hat nur „${nameOf(coders[0].id)}“` : 'hat noch niemand'} codiert.
          </p>
          <div className="row-gap">
            {!me.name && (
              <button onClick={() => void askMyName()}>
                <UserRound size={15} /> Meinen Namen eintragen
              </button>
            )}
            <button className="primary" onClick={() => void openIntercoderSample()}>
              <Sparkles size={15} /> Beispiel mit zwei Codierenden öffnen
            </button>
          </div>
        </div>
      </div>
    );

  const rows = result ? result.rows.filter((r) => !hideEmpty || r.segments.totalA + r.segments.totalB + r.documents.both + r.documents.onlyA + r.documents.onlyB > 0) : [];
  const disagreements = result ? result.disagreements.filter((d) => !focusRow || d.rowCodeId === focusRow) : [];
  const paraCache = new Map<ID, ReturnType<typeof splitParagraphs>>();
  const parasOf = (id: ID) => {
    let p = paraCache.get(id);
    if (!p) paraCache.set(id, (p = splitParagraphs(project.documents[id].text)));
    return p;
  };

  const exportCsv = () => {
    if (!result) return;
    const out: (string | number)[][] = [
      [`Intercoder-Übereinstimmung: ${nameA} (A) und ${nameB} (B); Mindestüberlappung ${Math.round(minOverlap * 100)} %; ${result.documentIds.length} Dokumente`],
      ['Nr', 'Kategorie', 'Segmente A übereinst.', 'Segmente A', 'Segmente B übereinst.', 'Segmente B', 'Segmente %', 'Absätze %', 'Absätze Kappa', 'Dokumente %', 'Dokumente Kappa'],
    ];
    const f = (v: number | null, digits = 3) => (v === null ? '' : v.toFixed(digits).replace('.', ','));
    for (const r of result.rows)
      out.push([
        numbers.get(r.codeId) ?? '',
        getPath(project.codes, r.codeId, ' > '),
        r.segments.matchedA,
        r.segments.totalA,
        r.segments.matchedB,
        r.segments.totalB,
        f(r.segments.percent),
        f(r.paragraphs.percent),
        f(r.paragraphs.kappa),
        f(r.documents.percent),
        f(r.documents.kappa),
      ]);
    const t = result.total;
    out.push(['', 'Gesamt', t.segments.matchedA, t.segments.totalA, t.segments.matchedB, t.segments.totalB, f(t.segments.percent), f(t.paragraphs.percent), f(t.paragraphs.kappa), f(t.documents.percent), f(t.documents.kappa)]);
    out.push(['', 'Kappa Segmente (Brennan & Prediger)', f(t.segments.kappa)]);
    downloadText(toCsv(out), `Intercoder_${safeFilename(project.name)}.csv`, 'text/csv;charset=utf-8');
  };

  return (
    <div className="view">
      <div className="view-toolbar">
        <div className="toolbar-title">
          <Scale size={18} className="accent" />
          <div>
            <h2>Intercoder-Übereinstimmung</h2>
            <span className="muted small">{result ? `${result.documentIds.length} Dokument(e) ausgewertet` : 'Bitte zwei verschiedene Personen wählen'}</span>
          </div>
        </div>
        <div className="toolbar-group">
          <label className="inline-field">
            A
            <select value={coderA} onChange={(e) => setCoderA(e.target.value)}>
              {coders.map((c) => (
                <option key={c.id} value={c.id}>
                  {nameOf(c.id)} ({c.count})
                </option>
              ))}
            </select>
          </label>
          <label className="inline-field">
            B
            <select value={coderB} onChange={(e) => setCoderB(e.target.value)}>
              {coders.map((c) => (
                <option key={c.id} value={c.id}>
                  {nameOf(c.id)} ({c.count})
                </option>
              ))}
            </select>
          </label>
          <label className="inline-field">
            Kategorien
            <select value={String(level)} onChange={(e) => setLevel(e.target.value === 'all' ? 'all' : (Number(e.target.value) as 1 | 2 | 3))}>
              <option value="1">Hauptkategorien (inkl. Subcodes)</option>
              <option value="2">Ebene 2 (inkl. Subcodes)</option>
              <option value="3">Ebene 3 (inkl. Subcodes)</option>
              <option value="all">jeder Code einzeln</option>
            </select>
          </label>
          <label className="inline-field" title="Wie stark sich zwei Segmente überschneiden müssen (Schnittmenge / Vereinigung), um als übereinstimmend zu gelten">
            Mindestüberlappung
            <select value={minOverlap} onChange={(e) => setMinOverlap(Number(e.target.value))}>
              {[0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1].map((v) => (
                <option key={v} value={v}>
                  {Math.round(v * 100)} %
                </option>
              ))}
            </select>
          </label>
          <label className="check small" title="Dokumente, in denen nur eine Person codiert hat, sind meist noch nicht bearbeitet und würden die Werte verfälschen">
            <input type="checkbox" checked={onlyBoth} onChange={(e) => setOnlyBoth(e.target.checked)} />
            <span>nur von beiden codierte Dokumente</span>
          </label>
          <button className="small" onClick={exportCsv} disabled={!result}>
            <Download size={14} /> CSV
          </button>
        </div>
      </div>
      <div className="view-scroll pad-view">
        {!result ? (
          <p className="muted">Bitte für A und B zwei verschiedene Personen wählen.</p>
        ) : result.documentIds.length === 0 ? (
          <p className="hint warn">
            Es gibt kein Dokument, in dem beide Personen codiert haben. Entfernen Sie den Haken bei „nur von beiden codierte
            Dokumente“ oder lassen Sie beide dieselben Dokumente codieren.
          </p>
        ) : (
          <>
            <div className="irr-cards">
              <SummaryCard
                title="Segmente"
                percent={result.total.segments.percent}
                kappa={result.total.segments.kappa}
                kappaName="κ (Brennan & Prediger)"
                detail={`${result.total.segments.matchedA + result.total.segments.matchedB} von ${result.total.segments.totalA + result.total.segments.totalB} Segmenten mit Entsprechung (≥ ${Math.round(minOverlap * 100)} % Überlappung)`}
              />
              <SummaryCard
                title="Absätze"
                percent={result.total.paragraphs.percent}
                kappa={result.total.paragraphs.kappa}
                kappaName="Cohens κ"
                detail={`Kategorie im Absatz vergeben – ${result.total.paragraphs.both + result.total.paragraphs.onlyA + result.total.paragraphs.onlyB + result.total.paragraphs.neither} Absatz-Kategorie-Paare`}
              />
              <SummaryCard
                title="Dokumente"
                percent={result.total.documents.percent}
                kappa={result.total.documents.kappa}
                kappaName="Cohens κ"
                detail="Kategorie im Dokument vorhanden"
              />
            </div>
            <details className="irr-help">
              <summary>
                <Info size={13} /> Wie werden die Werte berechnet?
              </summary>
              <ul className="small">
                <li>
                  <strong>Segmente:</strong> Jedes Segment von A und von B zählt als Einheit. Es stimmt überein, wenn die andere Person
                  im selben Dokument dieselbe Kategorie mit mindestens der gewählten Überlappung (Schnittmenge ÷ Vereinigung) vergeben
                  hat. Zufallskorrektur nach Brennan & Prediger (1981): p<sub>c</sub> = 1 / Anzahl verwendeter Kategorien.
                </li>
                <li>
                  <strong>Absätze / Dokumente:</strong> Für jede Kategorie und jeden Absatz bzw. jedes Dokument wird festgehalten, ob A
                  und B sie vergeben haben (Vierfeldertafel). Daraus Cohens κ; die Gesamtwerte fassen alle Kategorien zusammen.
                </li>
                <li>
                  <strong>Einordnung</strong> nach Landis & Koch (1977): ≤ 0,20 gering · ≤ 0,40 ausreichend · ≤ 0,60 mittelmäßig · ≤ 0,80
                  beachtlich · darüber fast vollkommen. Viele Leitfäden nennen κ ≥ 0,60–0,70 als ausreichend für die Inhaltsanalyse.
                </li>
                <li>Mit „inkl. Subcodes“ zählt eine Codierung als Übereinstimmung, wenn beide dieselbe Hauptkategorie gewählt haben – auch mit verschiedenen Subcodes.</li>
                <li>
                  κ ist <em>nicht bestimmbar</em> (–), wenn alle Einheiten in dieselbe Zelle fallen – etwa wenn beide jede Kategorie in
                  jedem Dokument vergeben haben. Die prozentuale Übereinstimmung ist dann aussagekräftiger.
                </li>
              </ul>
            </details>

            <div className="irr-head-row">
              <h3>Je Kategorie</h3>
              <label className="check small">
                <input type="checkbox" checked={hideEmpty} onChange={(e) => setHideEmpty(e.target.checked)} />
                <span>unbenutzte Kategorien ausblenden</span>
              </label>
            </div>
            <table className="irr-table">
              <thead>
                <tr>
                  <th rowSpan={2}>Kategorie</th>
                  <th colSpan={3}>Segmente</th>
                  <th colSpan={2}>Absätze</th>
                  <th colSpan={2}>Dokumente</th>
                </tr>
                <tr>
                  <th className="num" title={`Segmente von ${nameA} mit Entsprechung bei ${nameB}`}>
                    A ✓
                  </th>
                  <th className="num" title={`Segmente von ${nameB} mit Entsprechung bei ${nameA}`}>
                    B ✓
                  </th>
                  <th className="num">%</th>
                  <th className="num">%</th>
                  <th className="num">κ</th>
                  <th className="num">%</th>
                  <th className="num">κ</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const c = project.codes[r.codeId];
                  const segPct = r.segments.percent;
                  return (
                    <tr
                      key={r.codeId}
                      className={`${focusRow === r.codeId ? 'active' : ''} ${segPct !== null && segPct < 0.6 ? 'weak' : ''}`}
                      onClick={() => setFocusRow(focusRow === r.codeId ? null : r.codeId)}
                      title="Klicken: Abweichungen dieser Kategorie anzeigen"
                    >
                      <th style={{ paddingLeft: 8 + (level === 'all' ? r.depth * 14 : 0) }}>
                        <span className="swatch" style={{ background: c.color }} /> {showNumbers && <span className="code-number">{numbers.get(r.codeId)}</span>} {c.name}
                      </th>
                      <td className="num">
                        {r.segments.matchedA}/{r.segments.totalA}
                      </td>
                      <td className="num">
                        {r.segments.matchedB}/{r.segments.totalB}
                      </td>
                      <td className="num strong">{pct(segPct)}</td>
                      <td className="num">{pct(r.paragraphs.percent)}</td>
                      <KappaCell m={r.paragraphs} />
                      <td className="num">{pct(r.documents.percent)}</td>
                      <KappaCell m={r.documents} />
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="irr-head-row">
              <h3>
                Abweichungen ({disagreements.length})
                {focusRow && (
                  <button className="link small" onClick={() => setFocusRow(null)}>
                    <X size={12} /> nur „{project.codes[focusRow]?.name}“ – Filter aufheben
                  </button>
                )}
              </h3>
              <button
                className="small"
                onClick={() => {
                  setCoderFilter([coderA, coderB]);
                  toast(`Im Dokument sind jetzt die Codierungen von ${nameA} und ${nameB} sichtbar`, 'info');
                }}
              >
                Beide im Dokument einblenden
              </button>
            </div>
            {disagreements.length === 0 ? (
              <p className="muted">Keine Abweichungen{focusRow ? ' in dieser Kategorie' : ''}.</p>
            ) : (
              <div className="seg-list irr-diffs">
                {disagreements.slice(0, 300).map((d) => {
                  const s = project.segments[d.segmentId];
                  if (!s) return null;
                  const doc = project.documents[d.documentId];
                  const code = project.codes[s.codeId];
                  const other = d.side === 'A' ? coderB : coderA;
                  return (
                    <article key={d.segmentId + d.side} className="seg-card" style={{ borderLeftColor: code?.color }}>
                      <div className="seg-meta">
                        <CoderBadge project={project} id={s.coderId} withName />
                        <span className="seg-code">
                          <span className="swatch" style={{ background: code?.color }} /> {code?.name}
                        </span>
                        <span className="muted">
                          {doc.name}, {paragraphLabel(parasOf(doc.id), s.start, s.end)}
                        </span>
                        <span className="irr-overlap muted small">
                          {d.bestOverlap > 0 ? `nur ${Math.round(d.bestOverlap * 100)} % Überlappung mit ${nameOf(other)}` : `keine Entsprechung bei ${nameOf(other)}`}
                        </span>
                      </div>
                      <div className="seg-text">{clipText(doc.text.slice(s.start, s.end), 400)}</div>
                      <div className="irr-actions">
                        <button
                          className="small"
                          onClick={() => {
                            setCoderFilter([coderA, coderB]);
                            showSegment(s.id);
                          }}
                        >
                          <Crosshair size={13} /> Im Text zeigen
                        </button>
                        <button
                          className="small"
                          onClick={() => A.copySegmentToCoder(s.id, other)}
                          title={`Konsens: Diese Codierung für ${nameOf(other)} übernehmen – überlappende Codierungen desselben Codes von ${nameOf(other)} werden ersetzt`}
                        >
                          <Copy size={13} /> Für {nameOf(other)} übernehmen
                        </button>
                        <button className="small danger-outline" onClick={() => A.removeSegment(s.id)} title="Konsens: Diese Codierung verwerfen">
                          <Trash2 size={13} /> Verwerfen
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
