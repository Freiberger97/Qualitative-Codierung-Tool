import { useStore, openProject, closeProject, toast } from './store';
import { loadProject } from '../io/persistence';
import { saveEverythingNow } from './autosave';
import { claimProject, holdsProject, markClosing, onTakeoverRequest, releaseProject, requestTakeover, unmarkClosing } from '../io/projectLock';
import { closeAllModals, confirmDialog, hasUnsavedEditor } from '../components/common/modal';
import { folderSyncIdle } from './folderService';
import { driveSyncIdle } from './driveService';
import { t } from '../i18n';

/**
 * Sorgt dafür, dass ein Projekt nur in einem Tab geöffnet ist (siehe io/projectLock.ts).
 * Wird es in einem zweiten Tab geöffnet, bietet dieser an, es zu übernehmen; der erste
 * Tab speichert dann und schließt das Projekt.
 */
export function startTabGuard(): () => void {
  const guard = async (id: string) => {
    if (await claimProject(id)) return;
    if (useStore.getState().project?.id !== id) return;
    const name = useStore.getState().project!.name;
    // noch nichts geändert: das Projekt wurde eben erst geöffnet
    closeProject();
    const take = await confirmDialog({
      title: t("Projekt ist in einem anderen Tab geöffnet"),
      message: t(
        "„{0}“ ist in diesem Browser bereits in einem anderen Tab oder Fenster geöffnet. In zwei Tabs zugleich gingen Änderungen verloren. Wenn Sie hier weiterarbeiten, speichert der andere Tab und schließt das Projekt.",
        [name],
      ),
      confirmLabel: t("Hier weiterarbeiten"),
    });
    if (!take) return;
    requestTakeover(id);
    if (await claimProject(id, 15_000)) {
      const p = await loadProject(id); // frisch laden: der andere Tab hat eben gespeichert
      if (p && !useStore.getState().project) openProject(p);
      else releaseProject(id);
    } else toast(t("Der andere Tab hat das Projekt nicht freigegeben. Bitte schließen Sie es dort."), 'error', { ms: 7000 });
  };

  let current: string | null = null;
  const onProject = (id: string | null) => {
    if (id === current) return;
    const previous = current;
    current = id;
    if (previous) {
      // Sperre erst freigeben, wenn laufende Abgleiche fertig sind: Ein anderer Tab soll das Projekt erst
      // laden, wenn dessen Ergebnis gespeichert ist (sonst überschriebe er es mit einem älteren Stand).
      // Das neue Projekt wird derweil schon belegt; claimProject lässt die alte Sperre bestehen.
      markClosing(previous);
      void Promise.allSettled([folderSyncIdle(), driveSyncIdle()]).then(() => {
        if (current !== previous) releaseProject(previous);
        else unmarkClosing(previous);
      });
    }
    if (id && !holdsProject(id)) void guard(id);
  };
  onProject(useStore.getState().project?.id ?? null);
  const unsub = useStore.subscribe((s, prev) => {
    if (s.project?.id !== prev.project?.id) onProject(s.project?.id ?? null);
  });
  // ein anderer Tab möchte das hier geöffnete Projekt übernehmen: speichern, schließen, freigeben
  const off = onTakeoverRequest((id) => {
    const s = useStore.getState();
    if (s.project?.id !== id) return;
    if (hasUnsavedEditor()) {
      // der halbfertige Text ginge verloren: hier geöffnet lassen, der andere Tab meldet das
      toast(t("Ein anderer Tab möchte dieses Projekt übernehmen. Bitte zuerst den offenen Text speichern oder verwerfen."), 'info', { ms: 12000 });
      return;
    }
    void (async () => {
      const name = s.project!.name;
      // keine neuen Abgleiche mehr beginnen, während übergeben wird
      markClosing(id);
      try {
        // Einen laufenden Abgleich erst zu Ende führen: Sein Ergebnis muss in dem Stand stecken,
        // den der andere Tab gleich lädt.
        await Promise.allSettled([folderSyncIdle(), driveSyncIdle()]);
        if (useStore.getState().project?.id === id && !(await saveEverythingNow())) throw new Error('Speichern fehlgeschlagen');
      } catch (e) {
        // nicht übergeben: der andere Tab bekäme einen älteren Stand, die letzten Änderungen hier gingen verloren
        console.error(e);
        toast(t("Das Projekt konnte nicht gespeichert werden und bleibt deshalb in diesem Tab geöffnet."), 'error', { ms: 8000 });
        unmarkClosing(id);
        return;
      }
      if (useStore.getState().project?.id !== id) return;
      closeAllModals(); // sie beziehen sich auf das Projekt
      closeProject(); // gibt über onProject(null) die Sperre frei
      toast(t("„{0}“ wird jetzt in einem anderen Tab bearbeitet und wurde hier geschlossen.", [name]), 'info', { ms: 8000 });
    })();
  });
  return () => {
    unsub();
    off();
    releaseProject();
  };
}
