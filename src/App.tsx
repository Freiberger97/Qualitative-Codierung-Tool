import { useEffect, useState } from 'react';
import { useStore, openProject, undo, redo } from './store/store';
import { lastProjectId, loadProject, saveProject } from './io/persistence';
import { ProjectStart } from './components/projects/ProjectStart';
import { Workspace } from './components/layout/Workspace';
import { ModalHost } from './components/common/modal';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { Toasts } from './components/common/Toasts';
import { startBackupService } from './store/backupService';
import { collectMediaGarbage } from './store/mediaGc';
import { openCommandPalette } from './components/layout/CommandPalette';
import { startDriveService } from './store/driveService';
import { startFolderService } from './store/folderService';
import { startTabGuard } from './store/tabGuard';
import { openElsewhere } from './io/projectLock';
import { handleDriveDeepLink } from './components/drive/DriveDialog';
import { handleLaunchedFiles, startServiceWorker } from './pwa';
import { requestPersistenceOnce } from './io/storagePersist';
import { importProjectInteractive } from './components/projects/importProject';
import { t } from './i18n';
import { removeSegment } from './store/actions';

/** Speichert das Projekt automatisch (verzögert) in IndexedDB. */
function useAutosave() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastSaved = useStore.getState().project;
    const flush = async () => {
      const p = useStore.getState().project;
      if (!p || p === lastSaved) return;
      useStore.setState({ saveState: 'saving' });
      try {
        await saveProject(p);
        lastSaved = p;
        if (useStore.getState().project === p) useStore.setState({ saveState: 'saved' });
      } catch (e) {
        console.error(e);
        useStore.setState({ saveState: 'error' });
      }
    };
    const unsub = useStore.subscribe((s, prev) => {
      if (s.project === prev.project) return;
      if (s.project && prev.project && s.project.id !== prev.project.id) lastSaved = s.project; // frisch geöffnet
      if (!s.project) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, 600);
    });
    const onUnload = (e: BeforeUnloadEvent) => {
      const st = useStore.getState().saveState;
      if (st === 'pending' || st === 'saving') {
        void flush();
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      unsub();
      window.removeEventListener('beforeunload', onUnload);
      if (timer) clearTimeout(timer);
    };
  }, []);
}

function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField = !!target?.closest('input, textarea, [contenteditable="true"], select');
      const mod = e.ctrlKey || e.metaKey;
      // Schnellzugriff: auch aus Eingabefeldern heraus (außer ein Feld belegt die Taste selbst, z. B. der Transkribier-Editor)
      // offene Dialoge haben Vorrang: kein Schnellzugriff darüber, kein Rückgängig dahinter
      const modalOpen = !!document.querySelector('.modal-backdrop');
      if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyK' && !e.defaultPrevented && !modalOpen) {
        e.preventDefault();
        openCommandPalette();
        return;
      }
      // Entf (bzw. ⌫ auf dem Mac) entfernt die ausgewählte Codierung – nicht im Codebaum (dort: Code löschen),
      // nicht in Feldern, Menüs oder über Dialogen und nicht, solange Text markiert ist
      if (!mod && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace')) {
        if (inField || modalOpen || e.defaultPrevented || target?.closest('.code-tree, [role="menu"], .palette, .quick-code')) return;
        if (!(window.getSelection()?.isCollapsed ?? true)) return;
        const { selection, project, view, activeDocumentId } = useStore.getState();
        const seg = selection?.kind === 'segment' ? project?.segments[selection.id] : undefined;
        // nur, wenn die Codierung zu sehen ist: im geöffneten Dokument, als Fundstelle in der Liste oder
        // im Detailbereich, in dem gerade gearbeitet wird – nicht etwa nach dem Wechsel in eine andere Ansicht
        const shown =
          !!seg &&
          ((view === 'document' && seg.documentId === activeDocumentId) ||
            (view === 'retrieval' && !!document.querySelector(`[data-seg="${CSS.escape(seg.id)}"]`)) ||
            !!target?.closest('.inspector'));
        if (seg && shown) {
          e.preventDefault();
          removeSegment(seg.id);
        }
        return;
      }
      if (!mod || inField || modalOpen) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function App() {
  const hasProject = useStore((s) => !!s.project);
  const [booting, setBooting] = useState(true);
  useAutosave();
  useGlobalShortcuts();
  useEffect(() => startBackupService(), []);
  // verwaiste Aufnahmen/PDFs (aus früheren Sitzungen gelöschte Dokumente) aufräumen
  useEffect(() => {
    const id = setTimeout(() => void collectMediaGarbage(), 8000);
    return () => clearTimeout(id);
  }, []);
  // vor den Abgleichdiensten: ein Projekt ist nur in einem Tab geöffnet
  useEffect(() => startTabGuard(), []);
  useEffect(() => startDriveService(), []);
  useEffect(() => startFolderService(), []);
  useEffect(() => startServiceWorker(), []);
  // Sobald ein Projekt offen ist: dauerhaften Speicher anfordern (Schutz vor automatischem Löschen)
  useEffect(() => {
    if (hasProject) requestPersistenceOnce();
  }, [hasProject]);
  useEffect(() => {
    if (booting) return;
    void handleDriveDeepLink();
    handleLaunchedFiles((f) => importProjectInteractive(f));
  }, [booting]);

  useEffect(() => {
    const id = lastProjectId();
    if (!id) {
      setBooting(false);
      return;
    }
    // in einem anderen Tab schon offen → nicht ein zweites Mal öffnen (Startseite zeigen)
    openElsewhere(id)
      .then((elsewhere) => (elsewhere ? null : loadProject(id)))
      .then((p) => {
        if (p) openProject(p);
      })
      .catch(console.error)
      .finally(() => setBooting(false));
  }, []);

  return (
    <>
      <ErrorBoundary area="Arbeitsfläche">
        {booting ? <div className="boot">{t("Lade …")}</div> : hasProject ? <Workspace /> : <ProjectStart />}
      </ErrorBoundary>
      <ModalHost />
      <Toasts />
    </>
  );
}
