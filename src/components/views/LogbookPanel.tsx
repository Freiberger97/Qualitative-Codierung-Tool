import { useMemo, useState } from 'react';
import { Plus, Search, Download, Trash2, NotebookPen } from 'lucide-react';
import { LOG_CATEGORIES, type LogCategory, type LogEntry, type Project } from '../../model/types';
import { coderName } from '../../model/coders';
import { useProject } from '../../store/derived';
import * as A from '../../store/actions';
import { AutoTextarea } from '../common/AutoTextarea';
import { CoderBadge } from '../collab/CoderMenu';
import { downloadText, exportName, EXPORT_CSP } from '../../io/download';
import { t, locale, getLang } from '../../i18n';

const fmtDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' });

export function sortedLog(project: Project): LogEntry[] {
  return Object.values(project.logbook ?? {}).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

function logMarkdown(project: Project, entries: LogEntry[]): string {
  const lines = [`# ${t('Projektlogbuch: {0}', [project.name])}`, ''];
  for (const e of [...entries].reverse()) {
    lines.push(`## ${fmtDate(e.date)} · ${t(e.category)}${e.authorId ? ` · ${coderName(project, e.authorId)}` : ''}`, '', e.text.trim(), '');
  }
  return lines.join('\n');
}

function logHtml(project: Project, entries: LogEntry[]): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
  const rows = [...entries]
    .reverse()
    .map((e) => `<tr><td>${fmtDate(e.date)}</td><td>${esc(t(e.category))}</td><td>${esc(e.authorId ? coderName(project, e.authorId) : '')}</td><td>${esc(e.text)}</td></tr>`)
    .join('\n');
  return `<!doctype html><html lang="${getLang()}"><head><meta charset="utf-8">${EXPORT_CSP}<title>${t('Projektlogbuch')}</title><style>
body{font-family:Calibri,"Segoe UI",Arial,sans-serif;font-size:11pt;margin:24px}table{border-collapse:collapse;width:100%}
th,td{border:1px solid #c8ced6;padding:5px 7px;vertical-align:top;text-align:left}th{background:#eef1f5}td:first-child{white-space:nowrap}</style>
</head><body><h1>${t('Projektlogbuch: {0}', [esc(project.name)])}</h1><table><thead><tr><th>${t('Datum')}</th><th>${t('Kategorie')}</th><th>${t('Person')}</th><th>${t('Eintrag')}</th></tr></thead><tbody>
${rows}</tbody></table></body></html>`;
}

/** Projektlogbuch: Methodenentscheidungen nachvollziehbar dokumentieren. */
export function LogbookPanel() {
  const project = useProject();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<LogCategory | ''>('');
  const [focusId, setFocusId] = useState<string | null>(null);
  const all = useMemo(() => sortedLog(project), [project]);
  const query = q.trim().toLowerCase();
  const entries = all.filter((e) => (!cat || e.category === cat) && (!query || e.text.toLowerCase().includes(query)));

  return (
    <>
      <div className="view-toolbar sub">
        <button
          className="small primary"
          onClick={() => {
            setQ(''); // der leere Eintrag passte zu keiner Suche und bliebe unsichtbar
            const id = A.addLogEntry(cat || 'Methode');
            setFocusId(id);
          }}
        >
          <Plus size={14} /> {t("Neuer Eintrag")}
        </button>
        <div className="toolbar-group">
          <select value={cat} onChange={(e) => setCat(e.target.value as LogCategory | '')} aria-label={t("Kategorie filtern")}>
            <option value="">{t("Alle Kategorien")}</option>
            {LOG_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(c)}
              </option>
            ))}
          </select>
          <div className="search-box inline">
            <Search size={14} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Logbuch durchsuchen …")} />
          </div>
          <button className="small" disabled={!entries.length} onClick={() => downloadText(logMarkdown(project, entries), `${exportName('Logbuch', project.name)}.md`, 'text/markdown;charset=utf-8')}>
            <Download size={14} /> {t("Markdown")}
          </button>
          <button className="small" disabled={!entries.length} onClick={() => downloadText(logHtml(project, entries), `${exportName('Logbuch', project.name)}.doc`, 'application/msword')}>
            <Download size={14} /> {t("Word")}
          </button>
        </div>
      </div>
      <div className="view-scroll" tabIndex={0}>
        {all.length === 0 ? (
          <div className="view-empty">
            <NotebookPen size={32} />
            <h2>{t("Projektlogbuch")}</h2>
            <p className="muted">
              {t("Halten Sie Entscheidungen im Analyseprozess datiert fest – z. B. warum eine Kategorie geteilt wurde, welche Kodierregel nach der Intercoder-Besprechung gilt oder welches Material ausgeschlossen wurde. Das macht das Vorgehen nachvollziehbar und erleichtert den Methodenteil der Arbeit. Das Logbuch wird mit dem Team geteilt.")}
            </p>
          </div>
        ) : (
          <div className="log-list">
            {entries.length === 0 && <p className="muted pad">{t("Keine passenden Einträge.")}</p>}
            {entries.map((e) => (
              <article key={e.id} className="log-entry">
                <div className="log-head">
                  <input type="date" value={e.date} onChange={(ev) => ev.target.value && A.updateLogEntry(e.id, { date: ev.target.value })} aria-label={t("Datum")} />
                  <select value={e.category} onChange={(ev) => A.updateLogEntry(e.id, { category: ev.target.value as LogCategory })} aria-label={t("Kategorie")}>
                    {LOG_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {t(c)}
                      </option>
                    ))}
                  </select>
                  {e.authorId && <CoderBadge project={project} id={e.authorId} withName />}
                  <button className="icon-btn small" aria-label={t("Eintrag löschen")} title={t("Eintrag löschen")} onClick={() => A.deleteLogEntry(e.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
                <AutoTextarea
                  value={e.text}
                  onChange={(v) => A.updateLogEntry(e.id, { text: v })}
                  minRows={2}
                  ariaLabel="Eintrag"
                  autoFocus={focusId === e.id}
                  placeholder={t("Was wurde entschieden, und warum?")}
                />
              </article>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
