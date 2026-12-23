import { cloneElement, useId, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  ChevronRight,
  GitMerge,
  FolderInput,
  Trash2,
  ListChecks,
  CornerDownRight,
  Quote,
  Tags,
  Crosshair,
  FileText,
  FileEdit,
  Plus,
  X,
  Scissors,
  BookOpen,
  Info,
  StickyNote,
  Ruler,
  CircleHelp,
  Palette,
  ClipboardCopy,
  Clock,
  Play,
  Sparkles,
  TableProperties,
} from 'lucide-react';
import type { ID } from '../../model/types';
import { getAncestors, getChildren, getPath, topLevelSelection } from '../../model/codeTree';
import { toOutlineText } from '../../model/outline';
import { copyToClipboard } from '../../io/download';
import { clipText, overlaps, paragraphLabel, splitParagraphs } from '../../model/segments';
import { wordCount } from '../../model/stats';
import { useStore, select, showSegment, openDocument, setView, toast } from '../../store/store';
import { useProject, useViewProject, useFrequencies, segmentsOfDocuments } from '../../store/derived';
import * as A from '../../store/actions';
import { usePendingInput } from '../../store/pendingInput';
import { AutoTextarea, useFitHeight } from '../common/AutoTextarea';
import { openColorMenu } from '../codes/ColorMenu';
import { editDocumentText } from '../documents/DocumentPanel';
import { promptDialog } from '../common/modal';
import { showShortcuts } from '../layout/Shortcuts';
import { CoderBadge } from '../collab/CoderMenu';
import { WeightInput } from '../common/WeightInput';
import { t, locale, tn } from '../../i18n';
import { maskedText, readableRange } from '../../model/timecodes';
import { coverage, doneBy } from '../../model/progress';
import { showVariablesDialog } from '../tools/VariablesDialog';
import { coderName } from '../../model/coders';
import { getCoderIdentity } from '../../io/participant';
import { mayEditCodebook } from '../../model/codebookLock';
import { playSegment, segmentTimes } from '../media/mediaActions';
import { useAiConfigured } from '../ai/AiSettingsDialog';
import { openAutocode } from '../ai/AutocodeDialog';
import { definitionDraftBlocked, openDefinitionDraft } from '../ai/DraftDialogs';

export function Inspector() {
  const selection = useStore((s) => s.selection);
  const multi = useStore((s) => s.codeMulti);
  const project = useProject();
  let body: ReactNode;
  if (multi.length > 1) body = <MultiCodeInspector ids={multi} />;
  else if (selection?.kind === 'code' && project.codes[selection.id]) body = <CodeInspector key={selection.id} id={selection.id} />;
  else if (selection?.kind === 'segment' && project.segments[selection.id])
    body = <SegmentInspector key={selection.id} id={selection.id} />;
  else if (selection?.kind === 'document' && project.documents[selection.id])
    body = <DocumentInspector key={selection.id} id={selection.id} />;
  else body = <ProjectInspector />;
  return <aside className="panel inspector">{body}</aside>;
}

function Field({ label, hint, children, icon, commentOf }: { label: string; hint?: string; children: ReactElement<{ id?: string }>; icon?: ReactNode; commentOf?: ID }) {
  const id = useId();
  return (
    <div className="field" data-comment-of={commentOf}>
      <label className="field-label" title={hint} htmlFor={id}>
        {icon}
        {label}
        {hint && <CircleHelp size={12} className="muted" />}
      </label>
      {cloneElement(children, { id })}
    </div>
  );
}

interface NameInputProps {
  value: string;
  onCommit: (v: string) => void;
  className?: string;
  label?: string;
  readOnly?: boolean;
  title?: string;
}

function NameInput({ value, onCommit, className, label = t('Name'), readOnly, title }: NameInputProps) {
  const [local, setLocal] = useState(value);
  const [focused, setFocused] = useState(false);
  // Esc verwirft: blur() läuft sofort und sähe sonst noch den bearbeiteten Text
  const cancelled = useRef(false);
  const shown = focused ? local : value;
  // lange Namen umbrechen statt abschneiden
  const ref = useRef<HTMLTextAreaElement>(null);
  useFitHeight(ref, shown);
  usePendingInput(() => focused && !cancelled.current && local.trim() && local !== value && onCommit(local));
  return (
    <textarea
      ref={ref}
      rows={1}
      className={`name-field ${className ?? ''}`}
      aria-label={label}
      value={shown}
      readOnly={readOnly}
      title={title}
      onFocus={() => {
        cancelled.current = false;
        setLocal(value);
        setFocused(true);
      }}
      onChange={(e) => setLocal(e.target.value.replace(/\s*\n\s*/g, ' '))}
      onBlur={() => {
        setFocused(false);
        if (cancelled.current) return;
        if (local.trim() && local !== value) onCommit(local);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === 'Escape') {
          e.stopPropagation();
          cancelled.current = true;
          setLocal(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Code                                                                */
/* ------------------------------------------------------------------ */

function CodeInspector({ id }: { id: ID }) {
  const aiOn = useAiConfigured();
  const project = useViewProject();
  const lock = useStore((s) => s.project?.codebookLock); // neu zeichnen, wenn sich die Sperre ändert
  const lockedHint = definitionDraftBlocked();
  // gesperrtes Kategoriensystem: Eingaben würden ohnehin abgelehnt – das Feld soll das zeigen, statt Getipptes stehen zu lassen
  const readOnly = !mayEditCodebook(lock, getCoderIdentity().id);
  const lockTitle = readOnly ? t("Kategoriensystem gesperrt (von {0})", [lock?.byName ?? '']) : undefined;
  const freqs = useFrequencies();
  const code = project.codes[id];
  const f = freqs.get(id);
  const ancestors = getAncestors(project.codes, id);
  const children = getChildren(project.codes, id);
  const [newSub, setNewSub] = useState('');
  const segs = useMemo(
    () =>
      Object.values(project.segments)
        .filter((s) => s.codeId === id)
        .sort((a, b) => (project.documents[a.documentId]?.order ?? 0) - (project.documents[b.documentId]?.order ?? 0) || a.start - b.start),
    [project.segments, project.documents, id],
  );

  return (
    <div className="inspector-body">
      <div className="inspector-kicker">
        <Tags size={13} /> {t("Code")}
      </div>
      <div className="crumbs">
        {ancestors.map((a) => (
          <span key={a.id}>
            <button className="link" onClick={() => select({ kind: 'code', id: a.id })}>
              {a.name}
            </button>
            <ChevronRight size={12} />
          </span>
        ))}
      </div>
      <div className="title-row">
        <button
          className="swatch-btn large"
          style={{ background: code.color }}
          title={lockTitle ?? t("Farbe ändern")}
          disabled={readOnly}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            openColorMenu(id, r.left, r.bottom + 4);
          }}
        />
        <NameInput value={code.name} onCommit={(v) => A.renameCode(id, v)} readOnly={readOnly} title={lockTitle} />
      </div>
      {code.createdBy && project.coders?.[code.createdBy] && (
        <div className="seg-coder-line">
          <span className="muted small">{t("angelegt von")}</span>
          <CoderBadge project={project} id={code.createdBy} withName />
        </div>
      )}
      <div className="stats-row">
        <div>
          <strong>{f?.own ?? 0}</strong>
          <span>{tn("Segment", "Segmente", f?.own ?? 0)}</span>
        </div>
        {children.length > 0 && (
          <div>
            <strong>{f?.total ?? 0}</strong>
            <span>{t("inkl. Subcodes")}</span>
          </div>
        )}
        <div>
          <strong>{f?.docsTotal ?? 0}</strong>
          <span>{tn("Dokument", "Dokumente", f?.docsTotal ?? 0)}</span>
        </div>
      </div>

      <Field label={t("Definition")} icon={<BookOpen size={13} />} hint={t("Was erfasst diese Kategorie? Inhaltliche Beschreibung (Codierleitfaden).")}>
        <AutoTextarea
          value={code.description}
          readOnly={readOnly}
          title={lockTitle}
          onChange={(v) => A.setCodeField(id, 'description', v)}
          placeholder={t("Was erfasst diese Kategorie? Wann wird sie vergeben?")}
        />
      </Field>
      <Field label={t("Ankerbeispiele")} icon={<Quote size={13} />} hint={t("Prototypische Textstellen. Tipp: Segment auswählen → „Als Ankerbeispiel übernehmen“.")}>
        <AutoTextarea
          className="anchor"
          value={code.anchorExamples}
          readOnly={readOnly}
          title={lockTitle}
          onChange={(v) => A.setCodeField(id, 'anchorExamples', v)}
          placeholder={t("Typische Textstellen, die diese Kategorie veranschaulichen …")}
        />
      </Field>
      <Field label={t("Kodierregeln / Abgrenzung")} icon={<Ruler size={13} />} hint={t("Regeln für Zweifelsfälle und zur Abgrenzung gegenüber anderen Kategorien.")}>
        <AutoTextarea
          value={code.codingRules}
          readOnly={readOnly}
          title={lockTitle}
          onChange={(v) => A.setCodeField(id, 'codingRules', v)}
          placeholder={t("Wann wird NICHT codiert? Abgrenzung zu ähnlichen Kategorien …")}
        />
      </Field>
      <Field label={t("Memo")} icon={<StickyNote size={13} />} hint={t("Eigene Notizen, Ideen und Überlegungen zum Code.")}>
        <AutoTextarea
          value={code.memo}
          onChange={(v) => A.setCodeField(id, 'memo', v)}
          placeholder={t("Gedanken, Hypothesen, offene Fragen …")}
        />
      </Field>

      <div className="field">
        <div className="field-label">
          <CornerDownRight size={13} /> {t("Subcodes (")}{children.length})
        </div>
        <div className="mini-list">
          {children.map((c) => (
            <button key={c.id} className="mini-item" onClick={() => select({ kind: 'code', id: c.id })}>
              <span className="swatch" style={{ background: c.color }} />
              <span>{c.name}</span>
              <span className="badge">{freqs.get(c.id)?.total ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="inline-add">
          <Plus size={14} />
          <input
            value={newSub}
            disabled={readOnly}
            title={lockTitle}
            aria-label={t("Subcode hinzufügen")}
            placeholder={t("Subcode hinzufügen (Enter) …")}
            onChange={(e) => setNewSub(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newSub.trim()) {
                const cur = useStore.getState().selection;
                A.createChild(id, newSub.trim(), false);
                // Auswahl beim Elterncode lassen, damit weitere Subcodes schnell folgen können
                useStore.setState({ selection: cur });
                setNewSub('');
              }
            }}
          />
        </div>
      </div>

      <div className="field">
        <div className="field-label">
          <ListChecks size={13} /> {t("Codierte Segmente")}
        </div>
        {segs.length === 0 ? (
          <p className="muted small">{t("Noch keine Segmente mit diesem Code.")}</p>
        ) : (
          <div className="mini-list">
            {segs.slice(0, 6).map((s) => {
              const d = project.documents[s.documentId];
              return (
                <button key={s.id} className="mini-seg" onClick={() => showSegment(s.id)}>
                  <span className="mini-seg-src">
                    {d?.name}, {paragraphLabel(splitParagraphs(d?.text ?? ''), s.start, s.end)}
                  </span>
                  <span className="mini-seg-text">{clipText(d ? readableRange(d.text, s.start, s.end) : '', 140)}</span>
                </button>
              );
            })}
          </div>
        )}
        {segs.length > 0 && (
          <button className="link small" onClick={() => A.showCodeSegments(id)}>
            {t("Alle Segmente anzeigen (")}{f?.total ?? segs.length} {t("inkl. Subcodes) →")}
          </button>
        )}
      </div>

      {aiOn && (
        <div className="inspector-actions">
          <button
            className="small"
            onClick={() => void openDefinitionDraft(id)}
            disabled={!!lockedHint}
            title={lockedHint ?? t("Definition, Kodierregeln und Ankerbeispiel aus den codierten Stellen entwerfen lassen")}
          >
            <Sparkles size={14} /> {t("Definition entwerfen")}
          </button>
          <button className="small" onClick={() => void openAutocode(id)} title={t("Der KI-Dienst schlägt passende Stellen vor; Sie prüfen jede einzeln")}>
            <Sparkles size={14} /> {t("Stellen finden")}
          </button>
        </div>
      )}
      <div className="inspector-actions">
        <button className="small" disabled={readOnly} title={lockTitle} onClick={() => A.mergeCodeInteractive(id)}>
          <GitMerge size={14} /> {t("Zusammenführen")}
        </button>
        <button className="small" disabled={readOnly} title={lockTitle} onClick={() => A.moveCodeInteractive(id)}>
          <FolderInput size={14} /> {t("Verschieben")}
        </button>
        <button className="small danger-outline" disabled={readOnly} title={lockTitle} onClick={() => A.deleteCodeInteractive(id)}>
          <Trash2 size={14} /> {t("Löschen")}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Mehrere Codes                                                       */
/* ------------------------------------------------------------------ */

function MultiCodeInspector({ ids }: { ids: ID[] }) {
  const project = useProject();
  const freqs = useFrequencies();
  const codes = ids.filter((id) => project.codes[id]);
  const top = topLevelSelection(project.codes, codes);
  const own = codes.reduce((n, id) => n + (freqs.get(id)?.own ?? 0), 0);
  const withSubs = top.reduce((n, id) => n + (freqs.get(id)?.total ?? 0), 0);
  return (
    <div className="inspector-body">
      <div className="inspector-kicker">
        <Tags size={13} /> {t("Mehrfachauswahl")}
      </div>
      <h3 className="multi-title">{codes.length} {t("Codes ausgewählt")}</h3>
      <p className="muted small">
        {own} {t("Codierungen direkt ·")}{' '} {withSubs} {t("inkl. Subcodes. Strg/⌘-Klick fügt Codes hinzu oder entfernt sie, Umschalt-Klick wählt einen Bereich,")}{' '} <kbd>{t("Esc")}</kbd> {t("hebt die Auswahl auf.")}
      </p>
      <ul className="multi-list">
        {codes.map((id) => (
          <li key={id}>
            <button onClick={() => select({ kind: 'code', id })} title={t("{0}\n\nNur diesen Code auswählen", [getPath(project.codes, id)])}>
              <span className="swatch" style={{ background: project.codes[id].color }} />
              <span className="path">
                {project.codes[id].name}
                {project.codes[id].parentId && project.codes[project.codes[id].parentId!] && (
                  <span className="muted small"> · {project.codes[project.codes[id].parentId!].name}</span>
                )}
              </span>
              <span className="badge">{freqs.get(id)?.own ?? 0}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="inspector-actions">
        <button className="small" onClick={() => A.moveCodesInteractive(codes)}>
          <FolderInput size={14} /> {t("Verschieben")}
        </button>
        <button className="small" onClick={() => A.mergeCodesInteractive(codes)}>
          <GitMerge size={14} /> {t("Zusammenführen")}
        </button>
        <button
          className="small"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            openColorMenu(codes, r.left, r.bottom + 4);
          }}
        >
          <Palette size={14} /> {t("Farbe")}
        </button>
        <button className="small" onClick={() => A.showCodesSegments(codes)}>
          <ListChecks size={14} /> {t("Segmente")}
        </button>
        <button
          className="small"
          onClick={async () => {
            const ok = await copyToClipboard(toOutlineText(A.subtreesOutline(codes)));
            toast(ok ? t("Gliederung kopiert") : t("Kopieren fehlgeschlagen"), ok ? 'success' : 'error');
          }}
        >
          <ClipboardCopy size={14} /> {t("Kopieren")}
        </button>
        <button className="small danger-outline" onClick={() => A.deleteCodesInteractive(codes)}>
          <Trash2 size={14} /> {t("Löschen")}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Segment                                                             */
/* ------------------------------------------------------------------ */

function SegmentInspector({ id }: { id: ID }) {
  const project = useProject();
  // „Weitere Codes an dieser Stelle“ nur aus sichtbaren Codierungen (Filter „Codierende“, unabhängiges Codieren)
  const view = useViewProject();
  const pending = useStore((s) => s.pending);
  const seg = project.segments[id];
  const doc = project.documents[seg.documentId];
  const code = project.codes[seg.codeId];
  const ancestors = getAncestors(project.codes, seg.codeId);
  const paras = useMemo(() => splitParagraphs(doc.text), [doc.text]);
  const others = (segmentsOfDocuments(view.segments).get(doc.id) ?? []).filter((s) => s.id !== id && overlaps(s, seg));
  const canAdjust = pending?.documentId === doc.id && (pending.start !== seg.start || pending.end !== seg.end);
  const times = segmentTimes(doc.text, seg.start, seg.end);

  return (
    <div className="inspector-body">
      <div className="inspector-kicker">
        <Quote size={13} /> {t("Codiertes Segment")}
      </div>
      <button className="code-chip" onClick={() => select({ kind: 'code', id: code.id })} title={t("Code anzeigen")}>
        <span className="swatch" style={{ background: code.color }} />
        <span className="muted">{ancestors.map((a) => `${a.name} › `).join('')}</span>
        <strong>{code.name}</strong>
      </button>
      <blockquote className="seg-quote" style={{ borderLeftColor: code.color }}>
        {readableRange(doc.text, seg.start, seg.end)}
      </blockquote>
      <div className="seg-coder-line">
        <CoderBadge project={project} id={seg.coderId} withName />
        <span className="muted small">
          {seg.createdAt ? new Date(seg.createdAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : ''}
        </span>
      </div>
      <button className="link small" onClick={() => showSegment(id)}>
        <FileText size={13} /> {doc.name}, {paragraphLabel(paras, seg.start, seg.end)} · {wordCount(maskedText(doc.text).slice(seg.start, seg.end))} {t("Wörter")}
      </button>
      {times && (
        <div className="seg-time small">
          <Clock size={13} /> <span>{t("Aufnahme: {0}", [times.label])}</span>
          {doc.media && (
            <button className="small" onClick={() => playSegment(id)} title={t("Diese Stelle der Aufnahme abspielen")}>
              <Play size={13} /> {t("Abspielen")}
            </button>
          )}
        </div>
      )}

      <Field label={t("Kommentar")} commentOf={id} hint={t("Kommentar zu dieser Codierung (z. B. Begründung, Interpretation).")}>
        <AutoTextarea value={seg.comment} onChange={(v) => A.setSegmentComment(id, v)} placeholder={t("Kommentar zum Segment …")} minRows={3} />
      </Field>

      <Field
        label={t("Gewicht")}
        hint={t("Wie typisch, relevant oder ausgeprägt ist diese Stelle (0–100)? In der Segmentliste lässt sich nach Gewicht filtern und sortieren.")}
      >
        <WeightInput value={seg.weight} onChange={(w) => A.setSegmentWeight(id, w)} />
      </Field>

      {others.length > 0 && (
        <div className="field">
          <div className="field-label">{t("Weitere Codes an dieser Stelle")}</div>
          <div className="mini-list">
            {others.map((o) => (
              <button key={o.id} className="mini-item" onClick={() => select({ kind: 'segment', id: o.id })}>
                <span className="swatch" style={{ background: project.codes[o.codeId]?.color }} />
                <span>{project.codes[o.codeId]?.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="inspector-actions column">
        <button className="small" onClick={() => showSegment(id)}>
          <Crosshair size={14} /> {t("Im Dokument zeigen")}
        </button>
        <button className="small" onClick={() => A.addAnchorExample(id)} title={t("Text als Ankerbeispiel in die Codedefinition übernehmen")}>
          <Quote size={14} /> {t("Als Ankerbeispiel übernehmen")}
        </button>
        <button className="small" onClick={() => A.changeSegmentCode(id)}>
          <Tags size={14} /> {t("Anderem Code zuordnen …")}
        </button>
        <button
          className="small"
          disabled={!canAdjust}
          onClick={() => pending && A.setSegmentRange(id, pending.start, pending.end)}
          title={t("Zuerst im Dokument den neuen Bereich markieren")}
        >
          <Scissors size={14} /> {t("Grenzen an Markierung anpassen")}
        </button>
        <button className="small danger-outline" onClick={() => A.removeSegment(id)}>
          <Trash2 size={14} /> {t("Codierung entfernen")}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Dokument                                                            */
/* ------------------------------------------------------------------ */

function DocumentInspector({ id }: { id: ID }) {
  const project = useViewProject();
  const doc = project.documents[id];
  const segs = segmentsOfDocuments(project.segments).get(id) ?? [];
  const counts = new Map<ID, number>();
  for (const s of segs) counts.set(s.codeId, (counts.get(s.codeId) ?? 0) + 1);
  const top = Array.from(counts.entries())
    .filter(([cid]) => project.codes[cid])
    .sort((a, b) => b[1] - a[1]);
  const me = getCoderIdentity();
  const finished = doneBy(project, id);
  const cov = coverage(project, doc, segs);
  const words = useMemo(() => wordCount(maskedText(doc.text)), [doc.text]);

  return (
    <div className="inspector-body">
      <div className="inspector-kicker">
        <FileText size={13} /> {t("Dokument")}
      </div>
      <div className="title-row">
        <NameInput value={doc.name} onCommit={(v) => A.renameDocument(id, v)} />
      </div>
      <div className="stats-row">
        <div>
          <strong>{splitParagraphs(doc.text).length}</strong>
          <span>{tn("Absatz", "Absätze", splitParagraphs(doc.text).length)}</span>
        </div>
        <div>
          <strong>{words.toLocaleString(locale())}</strong>
          <span>{tn("Wort", "Wörter", words)}</span>
        </div>
        <div>
          <strong>{segs.length}</strong>
          <span>{tn("Codierung", "Codierungen", segs.length)}</span>
        </div>
      </div>
      {cov.total > 0 && (
        <div className="progress-block" title={t("{0} von {1} zu codierenden Absätzen tragen mindestens eine Codierung (Interviewer-Beiträge zählen nicht mit).", [cov.coded, cov.total])}>
          <div className="row-between small">
            <span>{t("Codierte Absätze")}</span>
            <span>
              {cov.coded} / {cov.total}
            </span>
          </div>
          <div className="progress">
            <div style={{ width: `${cov.percent}%` }} />
          </div>
        </div>
      )}
      <label className="check doc-done-check">
        <input type="checkbox" checked={finished.includes(me.id)} onChange={() => void A.toggleDocumentDone(id)} />
        <span>{t("Von mir fertig codiert")}</span>
      </label>
      {finished.filter((c) => c !== me.id).length > 0 && (
        <p className="small muted doc-done-others">
          {t("Fertig codiert auch von: {0}", [
            finished
              .filter((c) => c !== me.id)
              .map((c) => coderName(project, c, me))
              .join(', '),
          ])}
        </p>
      )}
      <Field label={t("Dokument-Memo")} icon={<StickyNote size={13} />}>
        <AutoTextarea value={doc.memo} onChange={(v) => A.setDocumentMemo(id, v)} placeholder={t("Kontext, Interviewsituation, Auffälligkeiten …")} minRows={3} />
      </Field>

      <div className="field">
        <div className="field-label" title={t("Fallmerkmale wie Alter, Geschlecht, Gruppe – nützlich für Vergleiche.")}>
          {t("Dokumentvariablen")}
        </div>
        <table className="var-table">
          <tbody>
            {project.variableNames.map((v) => (
              <tr key={v}>
                <th>{v}</th>
                <td>
                  <VariableInput label={v} value={doc.variables[v] ?? ''} onCommit={(val) => A.setDocumentVariable(id, v, val)} />
                </td>
                <td>
                  <button className="icon-btn small" title={t("Variable „{0}“ aus dem Projekt entfernen", [v])} onClick={() => void A.removeVariableInteractive(v)}>
                    <X size={12} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button
          className="link small"
          onClick={async () => {
            const n = await promptDialog({ title: t("Neue Dokumentvariable"), label: t("Name (z. B. Alter, Geschlecht, Gruppe)") });
            if (n) A.addVariable(n);
          }}
        >
          <Plus size={13} /> {t("Variable hinzufügen")}
        </button>
        <button className="link small" onClick={showVariablesDialog} title={t("Variablen aller Dokumente als Tabelle bearbeiten, aus Excel einfügen oder als CSV importieren")}>
          <TableProperties size={13} /> {t("Alle als Tabelle …")}
        </button>
      </div>

      <div className="field">
        <div className="field-label">{t("Codes in diesem Dokument")}</div>
        {top.length === 0 ? (
          <p className="muted small">{t("Noch nicht codiert.")}</p>
        ) : (
          <div className="mini-list">
            {top.slice(0, 12).map(([cid, n]) => (
              <button key={cid} className="mini-item" onClick={() => select({ kind: 'code', id: cid })}>
                <span className="swatch" style={{ background: project.codes[cid].color }} />
                <span>{project.codes[cid].name}</span>
                <span className="badge">{n}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="inspector-actions">
        <button className="small" onClick={() => openDocument(id)}>
          <FileText size={14} /> {t("Öffnen")}
        </button>
        <button className="small" onClick={() => editDocumentText(id)}>
          <FileEdit size={14} /> {t("Text bearbeiten")}
        </button>
        <button className="small danger-outline" onClick={() => A.deleteDocumentInteractive(id)}>
          <Trash2 size={14} /> {t("Löschen")}
        </button>
      </div>
    </div>
  );
}

function VariableInput({ label, value, onCommit }: { label: string; value: string; onCommit: (v: string) => void }) {
  const [local, setLocal] = useState(value);
  const [focused, setFocused] = useState(false);
  usePendingInput(() => focused && local !== value && onCommit(local));
  return (
    <input
      aria-label={label}
      value={focused ? local : value}
      onFocus={() => {
        setLocal(value);
        setFocused(true);
      }}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => {
        setFocused(false);
        if (local !== value) onCommit(local);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Projekt                                                             */
/* ------------------------------------------------------------------ */

function ProjectInspector() {
  const project = useProject();
  const docs = Object.keys(project.documents).length;
  const codes = Object.keys(project.codes).length;
  const segs = Object.keys(project.segments).length;
  const defined = Object.values(project.codes).filter((c) => c.description.trim()).length;
  return (
    <div className="inspector-body">
      <div className="inspector-kicker">
        <Info size={13} /> {t("Projekt")}
      </div>
      <div className="title-row">
        <NameInput value={project.name} onCommit={A.renameProject} />
      </div>
      <div className="stats-row">
        <div>
          <strong>{docs}</strong>
          <span>{tn("Dokument", "Dokumente", docs)}</span>
        </div>
        <div>
          <strong>{codes}</strong>
          <span>{tn("Code", "Codes", codes)}</span>
        </div>
        <div>
          <strong>{segs}</strong>
          <span>{tn("Segment", "Segmente", segs)}</span>
        </div>
      </div>
      {codes > 0 && (
        <div className="progress-block" title={t("Anteil der Codes mit ausgefüllter Definition (Codierleitfaden)")}>
          <div className="row-between small">
            <span>{t("Codes mit Definition")}</span>
            <span>
              {defined} / {codes}
            </span>
          </div>
          <div className="progress">
            <div style={{ width: `${(defined / codes) * 100}%` }} />
          </div>
          {defined < codes && (
            <button className="link small" onClick={() => setView('codebook')}>
              {t("Fehlende Definitionen im Codebuch ergänzen →")}
            </button>
          )}
        </div>
      )}
      <Field label={t("Forschungsfrage / Projektmemo")} icon={<StickyNote size={13} />}>
        <AutoTextarea value={project.memo} onChange={A.setProjectMemo} placeholder={t("Forschungsfrage, Methode, Sampling, Notizen …")} minRows={5} />
      </Field>

      <div className="help-card">
        <h3>{t("So geht's")}</h3>
        <ol>
          <li>
            <strong>{t("Dokumente importieren")}</strong> {t("– im Bereich „Dokumente“ (DOCX, PDF, RTF, TXT …) oder per Drag & Drop.")}
          </li>
          <li>
            <strong>{t("Codesystem aufbauen")}</strong> – <kbd>+</kbd> {t("klicken, Namen tippen,")}{' '} <kbd>{t("Enter")}</kbd> {t("für den nächsten Code,")}{' '}
            <kbd>{t("Tab")}</kbd> {t("macht ihn zum Subcode. Oder eine fertige Gliederung einfügen.")}
          </li>
          <li>
            <strong>{t("Codieren")}</strong> {t("– Text markieren, im Schnellfenster Code tippen und")}{' '} <kbd>{t("Enter")}</kbd>{t("; alternativ Code im Baum anklicken oder Markierung auf den Code ziehen.")}
          </li>
          <li>
            <strong>{t("Codierleitfaden pflegen")}</strong> {t("– Definition, Ankerbeispiele und Kodierregeln im Detailbereich oder in der Ansicht „Codebuch“.")}
          </li>
          <li>
            <strong>{t("Auswerten")}</strong> {t("– Segmente, Code-Matrix, Überschneidungen, Landkarte.")}
          </li>
        </ol>
        <button className="link small" onClick={showShortcuts}>
          {t("Alle Tastenkürzel anzeigen →")}
        </button>
      </div>
    </div>
  );
}
