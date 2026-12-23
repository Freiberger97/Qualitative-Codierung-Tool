import { useEffect, useState } from 'react';
import { Cloud, FolderSync, FolderOpen, Plus, Sparkles, Trash2, FileText, Tags, Highlighter, ShieldCheck, Network, ListTree, Download, Languages } from 'lucide-react';
import { switchLanguage } from '../../store/exportActions';
import { installApp, useCanInstall } from '../../pwa';
import type { Project, ProjectMeta } from '../../model/types';
import { listProjects, saveProject } from '../../io/persistence';
import { openProject, toast } from '../../store/store';
import { createEmptyProject } from '../../model/projectOps';
import { createSampleProject } from '../../model/sample';
import { confirmDialog, promptDialog } from '../common/modal';
import { importProjectInteractive } from './importProject';
import { showDriveDialog } from '../drive/DriveDialog';
import { openStoredProject } from './openStored';
import { openFromFolderInteractive } from '../collab/FolderDialog';
import { purgeProject } from '../../store/purgeProject';
import { openElsewhere } from '../../io/projectLock';
import { t, locale, getLang, tn } from '../../i18n';

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

export function ProjectStart() {
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);

  const [failed, setFailed] = useState(false);

  const refresh = () =>
    listProjects().then(
      (list) => {
        setFailed(false);
        setProjects(list);
      },
      (e) => {
        console.error(e);
        setFailed(true);
        setProjects([]);
      },
    );
  useEffect(() => {
    void refresh();
  }, []);

  const createNew = async () => {
    const name = await promptDialog({ title: t("Neues Projekt"), label: t("Projektname"), initial: t('Neues Projekt'), confirmLabel: t("Anlegen") });
    if (!name?.trim()) return;
    await start(createEmptyProject(name.trim()));
  };

  /** Neues Projekt öffnen; lässt es sich nicht speichern, wird das gesagt, statt dass nichts passiert */
  const start = async (p: Project) => {
    try {
      await saveProject(p);
    } catch (e) {
      console.error(e);
      toast(t("Das Projekt konnte nicht gespeichert werden: {0}", [(e as Error).message]), 'error', { ms: 10000 });
      return;
    }
    openProject(p);
  };

  const openSample = async () => {
    await start(createSampleProject());
  };

  const importFile = () => importProjectInteractive();

  const remove = async (m: ProjectMeta) => {
    const ok = await confirmDialog({
      title: t("„{0}“ löschen?", [m.name]),
      message: t("Das Projekt wird dauerhaft aus diesem Browser entfernt. Exportieren Sie es vorher als Datei, wenn Sie es behalten möchten."),
      confirmLabel: t("Endgültig löschen"),
      danger: true,
    });
    if (!ok) return;
    // in einem anderen Tab geöffnet: der würde es beim nächsten Speichern wieder anlegen
    if (await openElsewhere(m.id)) {
      toast(t("„{0}“ ist in einem anderen Tab geöffnet. Bitte dort schließen und dann löschen.", [m.name]), 'error', { ms: 7000 });
      return;
    }
    try {
      await purgeProject(m.id);
    } catch (e) {
      console.error(e);
      toast(t("„{0}“ konnte nicht vollständig gelöscht werden: {1}", [m.name, (e as Error).message]), 'error', { ms: 10000 });
    }
    void refresh();
  };

  const canInstall = useCanInstall();

  return (
    <div className="start">
      <div className="start-inner">
        <header className="start-header">
          <img src="./favicon.svg" alt="" width={44} height={44} />
          <div>
            <h1>{t("QualiCode")}</h1>
            <p>{t("Qualitative Inhaltsanalyse mit übersichtlichen, hierarchischen Codesystemen")}</p>
          </div>
          <button className="lang-switch small" onClick={() => void switchLanguage()} title={getLang() === 'de' ? t("Switch to English") : t("Auf Deutsch umstellen")}>
            <Languages size={14} /> {getLang() === 'de' ? t("English") : t("Deutsch")}
          </button>
          {canInstall && (
            <button className="install-btn" onClick={() => void installApp()} title={t("QualiCode als eigenes Programm installieren – startet dann auch ohne Internet")}>
              <Download size={15} /> {t("Als App installieren")}
            </button>
          )}
        </header>

        <div className="start-actions">
          <button className="start-card primary" onClick={createNew}>
            <Plus size={22} />
            <strong>{t("Neues Projekt")}</strong>
            <span>{t("Leeres Projekt anlegen")}</span>
          </button>
          <button className="start-card" onClick={openSample}>
            <Sparkles size={22} />
            <strong>{t("Beispielprojekt")}</strong>
            <span>{t("3 Interviews mit fertigem Kategoriensystem")}</span>
          </button>
          <button className="start-card" onClick={() => void openFromFolderInteractive()}>
            <FolderSync size={22} />
            <strong>{t("Gemeinsamer Ordner")}</strong>
            <span>{t("Projekt aus Nextcloud-/Sync-Ordner öffnen")}</span>
          </button>
          <button className="start-card" onClick={showDriveDialog}>
            <Cloud size={22} />
            <strong>{t("Google Drive")}</strong>
            <span>{t("Gemeinsame Projekte öffnen und synchronisieren")}</span>
          </button>
          <button className="start-card" onClick={importFile}>
            <FolderOpen size={22} />
            <strong>{t("Datei öffnen")}</strong>
            <span>{t("QualiCode (.qcproj), REFI-QDA (.qdpx) oder Taguette (.sqlite3)")}</span>
          </button>
        </div>

        <section className="start-list">
          <h2>{t("Gespeicherte Projekte")}</h2>
          {projects === null ? (
            <p className="muted">{t("Lade …")}</p>
          ) : failed ? (
            <div className="hint warn" role="alert">
              <strong>{t("Der Browserspeicher ist nicht verfügbar.")}</strong>{' '}
              {t("Gespeicherte Projekte lassen sich nicht anzeigen und neue nicht speichern. Häufige Ursachen: privates Fenster, blockierte Website-Daten oder ein voller Datenträger.")}{' '}
              <button className="small" onClick={() => void refresh()}>
                {t("Erneut versuchen")}
              </button>
            </div>
          ) : projects.length === 0 ? (
            <p className="muted">{t("Noch keine Projekte. Legen Sie ein neues Projekt an oder öffnen Sie das Beispielprojekt.")}</p>
          ) : (
            <ul>
              {projects.map((m) => (
                <li key={m.id}>
                  <button className="project-row" onClick={() => void openStoredProject(m.id)}>
                    <strong>{m.name}</strong>
                    <span className="muted">
                      {tn("{0} Dokument", "{0} Dokumente", m.documentCount)} · {tn("{0} Code", "{0} Codes", m.codeCount)} · {tn("{0} Segment", "{0} Segmente", m.segmentCount)} · {formatDate(m.updatedAt)}
                    </span>
                  </button>
                  <button className="icon-btn" title={t("Projekt löschen")} aria-label={t("Projekt löschen")} onClick={() => remove(m)}>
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
              <strong>{t("Hierarchische Codesysteme")}</strong>
              <span>{t("Codes wie in einem Outliner anlegen: Enter, Tab, Shift+Tab – oder ganze Gliederungen einfügen.")}</span>
            </div>
          </div>
          <div>
            <Highlighter size={18} />
            <div>
              <strong>{t("Schnell codieren")}</strong>
              <span>{t("Text markieren, Code tippen, Enter. Codierstreifen zeigen alle Codierungen am Rand.")}</span>
            </div>
          </div>
          <div>
            <Tags size={18} />
            <div>
              <strong>{t("Codierleitfaden")}</strong>
              <span>{t("Definitionen, Ankerbeispiele und Kodierregeln (Mayring/Kuckartz) direkt pflegen und exportieren.")}</span>
            </div>
          </div>
          <div>
            <Network size={18} />
            <div>
              <strong>{t("Analyse & Austausch")}</strong>
              <span>{t("Code-Matrix, Überschneidungen, Code-Landkarte; REFI-QDA-Export für MAXQDA, ATLAS.ti, f4analyse.")}</span>
            </div>
          </div>
          <div>
            <ShieldCheck size={18} />
            <div>
              <strong>{t("Daten bleiben lokal")}</strong>
              <span>{t("Alles wird nur in Ihrem Browser gespeichert – kein Server, keine Cloud. Läuft nach dem ersten Besuch auch offline.")}</span>
            </div>
          </div>
          <div>
            <FileText size={18} />
            <div>
              <strong>{t("Viele Formate")}</strong>
              <span>{t("Import von DOCX, PDF, RTF (z. B. f4transkript), TXT, Markdown und HTML.")}</span>
            </div>
          </div>
        </section>
        <p className="muted small start-version">QualiCode {__APP_VERSION__}</p>
      </div>
    </div>
  );
}
