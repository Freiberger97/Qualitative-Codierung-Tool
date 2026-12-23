import { useMemo, useState } from 'react';
import { StickyNote, Search, Download, Tags, FileText, MessageSquareText, FolderOpen, NotebookPen } from 'lucide-react';
import { LogbookPanel } from './LogbookPanel';
import type { ReactNode } from 'react';
import { getPath } from '../../model/codeTree';
import { paragraphLabel, splitParagraphs, clipText } from '../../model/segments';
import { select, showSegment } from '../../store/store';
import { useViewProject, codePreorder } from '../../store/derived';
import { allDocumentsOrdered } from '../../model/projectOps';
import { downloadText, exportName } from '../../io/download';
import { t, tn } from '../../i18n';
import { readableRange } from '../../model/timecodes';
import { asButton } from '../keys';

interface MemoItem {
  key: string;
  kind: 'project' | 'code' | 'document' | 'segment';
  title: string;
  subtitle?: string;
  text: string;
  color?: string;
  onOpen: () => void;
}

const KIND_LABEL: Record<MemoItem['kind'], string> = {
  project: t("Projekt"),
  code: t("Code-Memos"),
  document: t("Dokument-Memos"),
  segment: t("Segment-Kommentare"),
};

const KIND_ICON: Record<MemoItem['kind'], ReactNode> = {
  project: <FolderOpen size={14} />,
  code: <Tags size={14} />,
  document: <FileText size={14} />,
  segment: <MessageSquareText size={14} />,
};

/** Übersicht aller Memos und Kommentare im Projekt. */
export function MemosView() {
  // Kommentare zu Codierungen nur von sichtbaren Personen (Filter „Codierende“)
  const project = useViewProject();
  const [q, setQ] = useState('');
  const [kinds, setKinds] = useState<Record<MemoItem['kind'], boolean>>({ project: true, code: true, document: true, segment: true });
  const [tab, setTab] = useState<'memos' | 'log'>('memos');
  const logCount = Object.keys(project.logbook ?? {}).length;

  const items = useMemo(() => {
    const out: MemoItem[] = [];
    if (project.memo.trim())
      out.push({ key: 'p', kind: 'project', title: project.name, text: project.memo, onOpen: () => select({ kind: 'project' }, { open: true }) });
    for (const r of codePreorder(project.codes))
      if (r.code.memo.trim())
        out.push({
          key: `c${r.code.id}`,
          kind: 'code',
          title: r.code.name,
          subtitle: getPath(project.codes, r.code.id),
          text: r.code.memo,
          color: r.code.color,
          onOpen: () => select({ kind: 'code', id: r.code.id }, { open: true }),
        });
    const docs = allDocumentsOrdered(project);
    for (const d of docs)
      if (d.memo.trim())
        out.push({ key: `d${d.id}`, kind: 'document', title: d.name, text: d.memo, onOpen: () => select({ kind: 'document', id: d.id }, { open: true }) });
    for (const d of docs) {
      const segs = Object.values(project.segments)
        .filter((s) => s.documentId === d.id && s.comment.trim())
        .sort((a, b) => a.start - b.start);
      if (!segs.length) continue;
      const paras = splitParagraphs(d.text);
      for (const s of segs) {
        const c = project.codes[s.codeId];
        out.push({
          key: `s${s.id}`,
          kind: 'segment',
          title: c?.name ?? t("Segment"),
          subtitle: `${d.name}, ${paragraphLabel(paras, s.start, s.end)} – „${clipText(readableRange(d.text, s.start, s.end), 90)}“`,
          text: s.comment,
          color: c?.color,
          onOpen: () => showSegment(s.id),
        });
      }
    }
    return out;
  }, [project]);

  const query = q.trim().toLowerCase();
  const visible = items.filter(
    (i) => kinds[i.kind] && (!query || `${i.title}\n${i.subtitle ?? ''}\n${i.text}`.toLowerCase().includes(query)),
  );

  const exportMd = () => {
    const lines = [`# ${t('Memos: {0}', [project.name])}`, ''];
    let last = '';
    for (const i of visible) {
      if (i.kind !== last) {
        lines.push(`## ${KIND_LABEL[i.kind]}`, '');
        last = i.kind;
      }
      lines.push(`### ${i.title}`);
      if (i.subtitle) lines.push(`*${i.subtitle}*`);
      lines.push('', i.text.trim(), '');
    }
    downloadText(lines.join('\n'), `${exportName('Memos', project.name)}.md`, 'text/markdown;charset=utf-8');
  };

  let lastKind = '';
  const switcher = (
    <div className="segmented">
      <button className={tab === 'memos' ? 'active' : ''} onClick={() => setTab('memos')}>
        {t("Memos & Kommentare")}
      </button>
      <button className={tab === 'log' ? 'active' : ''} onClick={() => setTab('log')}>
        {t("Logbuch")}{logCount ? ` (${logCount})` : ''}
      </button>
    </div>
  );
  if (tab === 'log')
    return (
      <div className="view">
        <div className="view-toolbar">
          <div className="toolbar-title">
            <NotebookPen size={18} className="accent" />
            <div>
              <h2>{t("Projektlogbuch")}</h2>
              <span className="muted small">{tn("{0} Eintrag", "{0} Einträge", logCount)}</span>
            </div>
          </div>
          {switcher}
        </div>
        <LogbookPanel />
      </div>
    );
  return (
    <div className="view">
      <div className="view-toolbar">
        <div className="toolbar-title">
          <StickyNote size={18} className="accent" />
          <div>
            <h2>{t("Memos & Kommentare")}</h2>
            <span className="muted small">{tn("{0} Eintrag", "{0} Einträge", items.length)}</span>
          </div>
        </div>
        {switcher}
        <div className="toolbar-group">
          {(Object.keys(KIND_LABEL) as MemoItem['kind'][]).map((k) => (
            <label key={k} className="check small">
              <input type="checkbox" checked={kinds[k]} onChange={(e) => setKinds({ ...kinds, [k]: e.target.checked })} />
              <span>{KIND_LABEL[k]}</span>
            </label>
          ))}
          <div className="search-box inline">
            <Search size={14} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Memos durchsuchen …")} />
          </div>
          <button className="small" onClick={exportMd} disabled={!visible.length}>
            <Download size={14} /> {t("Markdown")}
          </button>
        </div>
      </div>
      <div className="view-scroll" tabIndex={0}>
        {items.length === 0 ? (
          <div className="view-empty">
            <StickyNote size={32} />
            <h2>{t("Noch keine Memos")}</h2>
            <p className="muted">
              {t("Memos halten Ideen, Interpretationen und Entscheidungen fest. Schreiben Sie sie im Detailbereich zu Projekt, Codes, Dokumenten oder als Kommentar zu einzelnen Segmenten.")}
            </p>
          </div>
        ) : (
          <div className="memo-list">
            {visible.length === 0 && <p className="muted pad">{t("Keine passenden Einträge.")}</p>}
            {visible.map((i) => {
              const header =
                i.kind !== lastKind ? (
                  <h3 className="seg-group" key={`h-${i.kind}`}>
                    {KIND_ICON[i.kind]} {KIND_LABEL[i.kind]}
                  </h3>
                ) : null;
              lastKind = i.kind;
              return (
                <div key={i.key}>
                  {header}
                  <div className="memo-card" {...asButton()} style={{ borderLeftColor: i.color ?? 'var(--accent)' }} onClick={i.onOpen}>
                    <div className="memo-title">
                      {i.color && <span className="swatch" style={{ background: i.color }} />}
                      <strong>{i.title}</strong>
                    </div>
                    {i.subtitle && <div className="memo-sub muted small">{i.subtitle}</div>}
                    <div className="memo-text">{i.text}</div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
