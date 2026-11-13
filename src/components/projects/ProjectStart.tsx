import { useEffect, useState } from 'react';
import { FolderOpen, Plus, Sparkles, Trash2, FileText, Tags, Highlighter, ShieldCheck, Network, ListTree } from 'lucide-react';
import type { ProjectMeta } from '../../model/types';
import { deleteProject, listProjects, loadProject, saveProject } from '../../io/persistence';
import { openProject, toast } from '../../store/store';
import { createEmptyProject } from '../../model/projectOps';
import { createSampleProject } from '../../model/sample';
import { pickFiles } from '../../io/download';
import { PROJECT_ACCEPT, readProjectFile } from '../../io/openFile';
import { choiceDialog, confirmDialog, promptDialog } from '../common/modal';
import { uid } from '../../model/ids';

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

export function ProjectStart() {
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);

  const refresh = () => listProjects().then(setProjects).catch(() => setProjects([]));
  useEffect(() => {
    void refresh();
  }, []);

  const createNew = async () => {
    const name = await promptDialog({ title: 'Neues Projekt', label: 'Projektname', initial: 'Neues Projekt', confirmLabel: 'Anlegen' });
    if (!name?.trim()) return;
    const p = createEmptyProject(name.trim());
    await saveProject(p);
    openProject(p);
  };

  const openSample = async () => {
    const p = createSampleProject();
    await saveProject(p);
    openProject(p);
  };

  const open = async (id: string) => {
    const p = await loadProject(id);
    if (p) openProject(p);
    else toast('Projekt konnte nicht geladen werden.', 'error');
  };

  const importFile = async () => {
    const [file] = await pickFiles(PROJECT_ACCEPT);
    if (!file) return;
    try {
      const { project, warnings } = await readProjectFile(file);
      const existing = (projects ?? []).find((m) => m.id === project.id);
      if (existing) {
        const choice = await choiceDialog<'replace' | 'copy'>(
          'Projekt existiert bereits',
          `„${existing.name}“ ist bereits im Browser gespeichert (zuletzt geändert ${formatDate(existing.updatedAt)}).`,
          [
            { value: 'copy', label: 'Als Kopie importieren', description: 'Beide Versionen bleiben erhalten.' },
            { value: 'replace', label: 'Gespeicherte Version ersetzen', description: 'Die Version im Browser wird überschrieben.', danger: true },
          ],
        );
        if (!choice) return;
        if (choice === 'copy') {
          project.id = uid();
          project.name = `${project.name} (Kopie)`;
        }
      }
      await saveProject(project);
      openProject(project);
      for (const w of warnings) toast(w, 'info', { ms: 8000 });
    } catch (e) {
      toast((e as Error).message || 'Datei konnte nicht gelesen werden.', 'error', { ms: 6000 });
    }
  };

  const remove = async (m: ProjectMeta) => {
    const ok = await confirmDialog({
      title: `„${m.name}“ löschen?`,
      message: 'Das Projekt wird dauerhaft aus diesem Browser entfernt. Exportieren Sie es vorher als Datei, wenn Sie es behalten möchten.',
      confirmLabel: 'Endgültig löschen',
      danger: true,
    });
    if (!ok) return;
    await deleteProject(m.id);
    void refresh();
  };

  return (
    <div className="start">
      <div className="start-inner">
        <header className="start-header">
          <img src="./favicon.svg" alt="" width={44} height={44} />
          <div>
            <h1>QualiCode</h1>
            <p>Qualitative Inhaltsanalyse mit übersichtlichen, hierarchischen Codesystemen</p>
          </div>
        </header>

        <div className="start-actions">
          <button className="start-card primary" onClick={createNew}>
            <Plus size={22} />
            <strong>Neues Projekt</strong>
            <span>Leeres Projekt anlegen</span>
          </button>
          <button className="start-card" onClick={openSample}>
            <Sparkles size={22} />
            <strong>Beispielprojekt</strong>
            <span>3 Interviews mit fertigem Kategoriensystem</span>
          </button>
          <button className="start-card" onClick={importFile}>
            <FolderOpen size={22} />
            <strong>Datei öffnen</strong>
            <span>QualiCode (.qcproj) oder REFI-QDA (.qdpx)</span>
          </button>
        </div>

        <section className="start-list">
          <h2>Gespeicherte Projekte</h2>
          {projects === null ? (
            <p className="muted">Lade …</p>
          ) : projects.length === 0 ? (
            <p className="muted">Noch keine Projekte. Legen Sie ein neues Projekt an oder öffnen Sie das Beispielprojekt.</p>
          ) : (
            <ul>
              {projects.map((m) => (
                <li key={m.id}>
                  <button className="project-row" onClick={() => open(m.id)}>
                    <strong>{m.name}</strong>
                    <span className="muted">
                      {m.documentCount} Dokumente · {m.codeCount} Codes · {m.segmentCount} Segmente · {formatDate(m.updatedAt)}
                    </span>
                  </button>
                  <button className="icon-btn" title="Projekt löschen" aria-label="Projekt löschen" onClick={() => remove(m)}>
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="start-features">
          <div>
            <ListTree size={18} />
            <div>
              <strong>Hierarchische Codesysteme</strong>
              <span>Codes wie in einem Outliner anlegen: Enter, Tab, Shift+Tab – oder ganze Gliederungen einfügen.</span>
            </div>
          </div>
          <div>
            <Highlighter size={18} />
            <div>
              <strong>Schnell codieren</strong>
              <span>Text markieren, Code tippen, Enter. Codierstreifen zeigen alle Codierungen am Rand.</span>
            </div>
          </div>
          <div>
            <Tags size={18} />
            <div>
              <strong>Codierleitfaden</strong>
              <span>Definitionen, Ankerbeispiele und Kodierregeln (Mayring/Kuckartz) direkt pflegen und exportieren.</span>
            </div>
          </div>
          <div>
            <Network size={18} />
            <div>
              <strong>Analyse & Austausch</strong>
              <span>Code-Matrix, Überschneidungen, Code-Landkarte; REFI-QDA-Export für MAXQDA, ATLAS.ti, f4analyse.</span>
            </div>
          </div>
          <div>
            <ShieldCheck size={18} />
            <div>
              <strong>Daten bleiben lokal</strong>
              <span>Alles wird nur in Ihrem Browser gespeichert – kein Server, keine Cloud.</span>
            </div>
          </div>
          <div>
            <FileText size={18} />
            <div>
              <strong>Viele Formate</strong>
              <span>Import von DOCX, RTF (z. B. f4transkript), TXT, Markdown und HTML.</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
