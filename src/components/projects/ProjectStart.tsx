import { useEffect, useState } from 'react';
import { Cloud, FolderSync, FolderOpen, Plus, Sparkles, Trash2, FileText, Tags, Highlighter, ShieldCheck, Network, ListTree, Download } from 'lucide-react';
import { installApp, useCanInstall } from '../../pwa';
import type { ProjectMeta } from '../../model/types';
import { deleteProject, listProjects, loadProject, saveProject } from '../../io/persistence';
import { openProject, toast } from '../../store/store';
import { createEmptyProject } from '../../model/projectOps';
import { createSampleProject } from '../../model/sample';
import { confirmDialog, promptDialog } from '../common/modal';
import { importProjectInteractive } from './importProject';
import { showDriveDialog } from '../drive/DriveDialog';
import { openFromFolderInteractive } from '../collab/FolderDialog';
import { deleteAllBackups } from '../../io/backups';
import { unlinkFile } from '../../io/fileBackup';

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

  const importFile = () => importProjectInteractive();

  const remove = async (m: ProjectMeta) => {
    const ok = await confirmDialog({
      title: `„${m.name}“ löschen?`,
      message: 'Das Projekt wird dauerhaft aus diesem Browser entfernt. Exportieren Sie es vorher als Datei, wenn Sie es behalten möchten.',
      confirmLabel: 'Endgültig löschen',
      danger: true,
    });
    if (!ok) return;
    await deleteProject(m.id);
    await deleteAllBackups(m.id).catch(() => undefined);
    await unlinkFile(m.id).catch(() => undefined);
    void refresh();
  };

  const canInstall = useCanInstall();

  return (
    <div className="start">
      <div className="start-inner">
        <header className="start-header">
          <img src="./favicon.svg" alt="" width={44} height={44} />
          <div>
            <h1>QualiCode</h1>
            <p>Qualitative Inhaltsanalyse mit übersichtlichen, hierarchischen Codesystemen</p>
          </div>
          {canInstall && (
            <button className="install-btn" onClick={() => void installApp()} title="QualiCode als eigenes Programm installieren – startet dann auch ohne Internet">
              <Download size={15} /> Als App installieren
            </button>
          )}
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
          <button className="start-card" onClick={() => void openFromFolderInteractive()}>
            <FolderSync size={22} />
            <strong>Gemeinsamer Ordner</strong>
            <span>Projekt aus Nextcloud-/Sync-Ordner öffnen</span>
          </button>
          <button className="start-card" onClick={showDriveDialog}>
            <Cloud size={22} />
            <strong>Google Drive</strong>
            <span>Gemeinsame Projekte öffnen und synchronisieren</span>
          </button>
          <button className="start-card" onClick={importFile}>
            <FolderOpen size={22} />
            <strong>Datei öffnen</strong>
            <span>QualiCode (.qcproj), REFI-QDA (.qdpx) oder Taguette (.sqlite3)</span>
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
              <span>Alles wird nur in Ihrem Browser gespeichert – kein Server, keine Cloud. Läuft nach dem ersten Besuch auch offline.</span>
            </div>
          </div>
          <div>
            <FileText size={18} />
            <div>
              <strong>Viele Formate</strong>
              <span>Import von DOCX, PDF, RTF (z. B. f4transkript), TXT, Markdown und HTML.</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
