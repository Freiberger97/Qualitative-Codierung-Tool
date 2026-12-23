import {
  Undo2,
  Redo2,
  PanelLeft,
  PanelRightClose,
  PanelRightOpen,
  ChevronDown,
  Save,
  FileArchive,
  BookOpen,
  FileDown,
  FolderClosed,
  Highlighter,
  ListChecks,
  Grid3x3,
  GitMerge,
  Network,
  Search,
  StickyNote,
  Keyboard,
  Printer,
  FileUp,
  Info,
  Check,
  Loader2,
  AlertTriangle,
  Database,
  FolderOpen,
  History,
  Cloud,
  CloudOff,
  CloudAlert,
  RefreshCw,
  Eye,
  FolderSync,
  Users,
  Scale,
  Download,
  Table2,
  Lock,
  UserX,
  MessagesSquare,
  Filter,
  Languages,
  Sparkles,
  Command,
  TableProperties,
} from 'lucide-react';
import { CoderChip } from '../collab/CoderMenu';
import { canInstall, installApp } from '../../pwa';
import { isPhone, setSidebarDrawer, usePhoneLayout, useSidebarDrawer } from './phone';
import { showEncryptionDialog, useKeyState } from '../security/EncryptionDialog';
import { showAnonymizeDialog } from '../tools/AnonymizeDialog';
import { showSpeakersDialog } from '../tools/SpeakersDialog';
import { showChangelog } from '../tools/ChangelogDialog';
import { useDrive, syncNow } from '../../store/driveService';
import { useFolder, syncFolderNow } from '../../store/folderService';
import { showFolderDialog } from '../collab/FolderDialog';
import { showDriveDialog } from '../drive/DriveDialog';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBackup } from '../../store/backupService';
import { showBackups, relativeTime } from './BackupDialog';
import { useStore, undo, redo, setView, setGlobalPref, select, type ViewKind } from '../../store/store';
import { openMenuAt, type MenuItem } from '../common/Menu';
import {
  exportCodebook,
  exportProjectFile,
  exportProjectQdpx,
  importCodebookQdc,
  closeProjectSafely,
  printCodebook,
  exportCodedDocument,
} from '../../store/exportActions';
import { renameProject } from '../../store/actions';
import { promptDialog } from '../common/modal';
import { showShortcuts } from './Shortcuts';
import { exportTaguetteFile } from '../projects/TaguetteImport';
import { importProjectInteractive } from '../projects/importProject';
import { t as tr, getLang } from '../../i18n';
import { switchLanguage } from '../../store/exportActions';
import { showAiSettings } from '../ai/AiSettingsDialog';
import { openCommandPalette } from './CommandPalette';
import { showVariablesDialog } from '../tools/VariablesDialog';
import { MOD } from '../keys';

export const VIEWS: { id: ViewKind; label: string; icon: JSX.Element; title: string }[] = [
  { id: 'document', label: tr("Codieren"), icon: <Highlighter size={15} />, title: tr("Dokumente lesen und codieren") },
  { id: 'codebook', label: tr("Codebuch"), icon: <BookOpen size={15} />, title: tr("Codierleitfaden: Definitionen, Ankerbeispiele, Kodierregeln") },
  { id: 'retrieval', label: tr("Segmente"), icon: <ListChecks size={15} />, title: tr("Liste der codierten Segmente") },
  { id: 'matrix', label: tr("Matrix"), icon: <Grid3x3 size={15} />, title: tr("Code-Matrix: Codes × Dokumente") },
  { id: 'mayring', label: tr("Zusammenfassen"), icon: <Filter size={15} />, title: tr("Zusammenfassende Inhaltsanalyse nach Mayring: Paraphrase → Generalisierung → Reduktion") },
  { id: 'themes', label: tr("Themen"), icon: <Table2 size={15} />, title: tr("Themenmatrix: Fälle × Kategorien mit Fallzusammenfassungen (Kuckartz)") },
  { id: 'cooccurrence', label: tr("Überschneidungen"), icon: <GitMerge size={15} />, title: tr("Code-Relationen / Überschneidungen") },
  { id: 'map', label: tr("Landkarte"), icon: <Network size={15} />, title: tr("Grafische Darstellung des Codesystems") },
  { id: 'search', label: tr("Suche"), icon: <Search size={15} />, title: tr("Textsuche und Autocodierung") },
  { id: 'memos', label: tr("Memos"), icon: <StickyNote size={15} />, title: tr("Alle Memos und Kommentare") },
  { id: 'agreement', label: tr("Intercoder"), icon: <Scale size={15} />, title: tr("Intercoder-Übereinstimmung zweier codierender Personen") },
];

function DriveIndicator() {
  const st = useDrive();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 20_000);
    return () => clearInterval(t);
  }, []);
  let icon = <Cloud size={16} />;
  let cls = 'muted';
  let title = tr("Google Drive: nicht verbunden – klicken zum Speichern/Teilen");
  if (st.link) {
    switch (st.status) {
      case 'syncing':
        icon = <RefreshCw size={16} className="spin" />;
        cls = 'accent';
        title = tr("Synchronisiere mit Google Drive …");
        break;
      case 'error':
        icon = <CloudAlert size={16} />;
        cls = 'warn-icon';
        title = tr("Synchronisation fehlgeschlagen: {0}", [st.error ?? '']);
        break;
      case 'auth':
        icon = <CloudOff size={16} />;
        cls = 'warn-icon';
        title = tr("Google-Anmeldung erforderlich, um weiter zu synchronisieren");
        break;
      case 'offline':
        icon = <CloudOff size={16} />;
        cls = 'muted';
        title = tr("Offline – Synchronisation folgt, sobald wieder eine Verbindung besteht");
        break;
      case 'locked':
        icon = <Lock size={16} />;
        cls = 'warn-icon';
        title = tr("Google Drive: Passwort für die verschlüsselte Datei nötig – klicken");
        break;
      case 'readonly':
        icon = <Eye size={16} />;
        cls = 'accent';
        title = tr("Google Drive (nur lesen) · synchronisiert {0}", [relativeTime(st.lastSyncAt)]);
        break;
      default:
        icon = <Cloud size={16} />;
        cls = 'ok-icon';
        title = tr("Mit Google Drive synchronisiert {0} („{1}“)", [relativeTime(st.lastSyncAt), st.link.fileName]);
    }
  }
  return (
    <button
      className={`icon-btn drive-indicator ${cls}`}
      onClick={() => (st.status === 'locked' ? void syncNow(true) : showDriveDialog())}
      title={title}
      aria-label={tr("Google Drive")}
    >
      {icon}
      {(st.status === 'error' || st.status === 'auth' || st.status === 'locked') && st.link && <span className="warn-dot" />}
    </button>
  );
}

/** Schloss neben dem Projektnamen, wenn die Dateien außerhalb des Browsers verschlüsselt werden. */
function EncryptionIndicator() {
  const encrypted = useStore((s) => !!s.project?.encryption);
  const keyState = useKeyState();
  if (!encrypted) return null;
  const missing = keyState === 'missing';
  return (
    <button
      className={`icon-btn project-lock ${missing ? 'missing' : ''}`}
      onClick={showEncryptionDialog}
      aria-label={tr("Verschlüsselung")}
      title={
        missing
          ? tr("Verschlüsselt – auf diesem Gerät fehlt das Passwort. Klicken zum Eingeben.")
          : tr("Verschlüsselt: Dateien im gemeinsamen Ordner, in Drive, Sicherungsdatei und Export sind mit Passwort geschützt")
      }
    >
      <Lock size={15} />
      {missing && <span className="warn-dot" />}
    </button>
  );
}

function FolderIndicator() {
  const st = useFolder();
  let icon = <FolderSync size={16} />;
  let cls = 'ok-icon';
  let title = tr("Gemeinsamer Ordner „{0}“ · abgeglichen {1}", [st.folderName, relativeTime(st.lastSyncAt)]);
  if (st.status === 'syncing') {
    icon = <RefreshCw size={16} className="spin" />;
    cls = 'accent';
    title = tr("Gleiche mit dem gemeinsamen Ordner ab …");
  } else if (st.status === 'locked') {
    icon = <Lock size={16} />;
    cls = 'warn-icon';
    title = tr("Gemeinsamer Ordner: Passwort für verschlüsselte Dateien nötig – klicken");
  } else if (st.status === 'needs-permission' || st.status === 'needs-name' || st.status === 'error') {
    cls = 'warn-icon';
    title =
      st.status === 'needs-permission'
        ? tr("Zugriff auf den gemeinsamen Ordner bestätigen – klicken")
        : st.status === 'needs-name'
          ? tr("Bitte Ihren Namen eintragen – klicken")
          : tr("Abgleich fehlgeschlagen: {0}", [st.error ?? '']);
  }
  return (
    <button
      className={`icon-btn drive-indicator ${cls}`}
      onClick={() => (st.status === 'locked' ? void syncFolderNow(true) : showFolderDialog())}
      title={title}
      aria-label={tr("Gemeinsamer Ordner")}
    >
      {icon}
      {cls === 'warn-icon' && <span className="warn-dot" />}
      {st.peers.length > 0 && <span className="peer-count">{st.peers.length + 1}</span>}
    </button>
  );
}

/** Zusammenarbeit: zeigt den aktiven Weg (Ordner oder Google Drive) oder bietet beide an. */
function CollabIndicator() {
  const folderLinked = useFolder((s) => s.linked);
  const driveLinked = useDrive((s) => !!s.link);
  const phone = usePhoneLayout();
  if (folderLinked) return <FolderIndicator />;
  if (driveLinked) return <DriveIndicator />;
  // Handy: Der Platz gehört dem Projektnamen – verbinden lässt sich über das Projektmenü
  if (phone) return null;
  return (
    <button
      className="icon-btn muted"
      title={tr("Zusammenarbeiten: gemeinsamer Ordner (Nextcloud …) oder Google Drive")}
      aria-label={tr("Zusammenarbeiten")}
      onClick={(e) =>
        openMenuAt(e.currentTarget, [
          { header: tr("Zusammenarbeiten") },
          { label: tr("Gemeinsamer Ordner (Nextcloud, Seafile …)"), icon: <FolderSync size={15} />, onClick: showFolderDialog },
          { label: tr("Google Drive"), icon: <Cloud size={15} />, onClick: showDriveDialog },
        ])
      }
    >
      <Users size={16} />
    </button>
  );
}

function SaveIndicator() {
  const state = useStore((s) => s.saveState);
  const backup = useBackup();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 20_000);
    return () => clearInterval(t);
  }, []);
  const fileWarn = backup.fileStatus === 'needs-permission' || backup.fileStatus === 'error' || !!backup.fileError;
  const title = [
    state === 'error' ? tr('Speichern im Browser fehlgeschlagen – bitte Projekt als Datei sichern') : tr('Änderungen werden sofort im Browser gespeichert'),
    tr('Letzter Sicherungspunkt: {0} (automatisch alle {1} min bei Änderungen)', [relativeTime(backup.lastBackupAt), backup.intervalMin]),
    backup.fileName
      ? fileWarn
        ? tr('Sicherungsdatei „{0}“: Bestätigung nötig – klicken', [backup.fileName])
        : tr('Sicherungsdatei „{0}“: {1}', [backup.fileName, relativeTime(backup.lastFileWriteAt)])
      : '',
    tr('Klicken für Sicherungen und Wiederherstellung'),
  ]
    .filter(Boolean)
    .join('\n');
  let content: JSX.Element;
  if (state === 'error')
    content = (
      <>
        <AlertTriangle size={14} /> <span>{tr("Nicht gespeichert")}</span>
      </>
    );
  else if (state === 'saving' || state === 'pending')
    content = (
      <>
        <Loader2 size={14} className="spin" /> <span>{tr("Speichert …")}</span>
      </>
    );
  else
    content = (
      <>
        <Check size={14} /> <span>{tr("Gespeichert")}</span>
      </>
    );
  return (
    <button className={`save-state ${state === 'error' ? 'error' : state === 'saved' ? 'ok' : ''}`} title={title} onClick={showBackups}>
      {content}
      <History size={14} className={fileWarn ? 'warn-icon' : 'muted'} />
      {fileWarn && <span className="warn-dot" />}
    </button>
  );
}

/**
 * Beschriftung der Ansichten: 0 = Symbol und Name nebeneinander, 1 = Name unter dem Symbol,
 * 2 = ebenso, aber in einer eigenen Zeile über die ganze Breite. Gemessen statt geschätzt,
 * damit die Namen unabhängig von Schriftart, Sprache und Fensterbreite lesbar bleiben.
 * Handy: immer eigene Zeile, seitlich wischbar.
 */
function useTabLayout(deps: unknown[]) {
  const barRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [level, setLevel] = useState(0);
  const measure = useCallback(() => {
    const bar = barRef.current;
    const nav = navRef.current;
    if (!bar || !nav) return;
    const levels = isPhone() ? [2] : [0, 1, 2];
    for (const l of levels) {
      bar.classList.remove('tabs-0', 'tabs-1', 'tabs-2');
      bar.classList.add(`tabs-${l}`);
      if (nav.scrollWidth <= nav.clientWidth + 1 || l === 2) {
        setLevel(l);
        return;
      }
    }
  }, []);
  useLayoutEffect(measure, [measure, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    // Nur auf Breitenänderungen reagieren: Die Höhe der Leiste hängt selbst von der Stufe ab
    let width = 0;
    const ro = new ResizeObserver(() => {
      if (bar.clientWidth === width) return;
      width = bar.clientWidth;
      measure();
    });
    ro.observe(bar);
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [measure]);
  return { barRef, navRef, level };
}

/** Einträge des Projektmenüs – auch für den Schnellzugriff (Befehlspalette) */
export function projectMenuItems(): MenuItem[] {
  const name = useStore.getState().project?.name ?? '';
  const encrypted = !!useStore.getState().project?.encryption;
  const items: MenuItem[] = [
    { header: tr("Projekt") },
    { label: tr("Projektinformationen"), icon: <Info size={15} />, onClick: () => select({ kind: 'project' }, { open: true }) },
    {
      label: tr("Umbenennen …"),
      icon: <FileUp size={15} />,
      onClick: async () => {
        const n = await promptDialog({ title: tr("Projekt umbenennen"), initial: name });
        if (n) renameProject(n);
      },
    },
    { label: tr("Als Projektdatei sichern (.qcproj)"), icon: <Save size={15} />, onClick: exportProjectFile },
    { label: tr("Sicherungen & Wiederherstellung …"), icon: <History size={15} />, onClick: showBackups },
    { label: tr("Änderungsverlauf …"), icon: <ListChecks size={15} />, onClick: showChangelog },
    { label: encrypted ? tr("Verschlüsselung (eingeschaltet) …") : tr("Verschlüsselung …"), icon: <Lock size={15} />, onClick: showEncryptionDialog },
    { label: tr("Anonymisieren …"), icon: <UserX size={15} />, onClick: () => showAnonymizeDialog() },
    { label: tr("KI-Assistenz …"), icon: <Sparkles size={15} />, onClick: showAiSettings },
    { label: tr("Sprecher …"), icon: <MessagesSquare size={15} />, onClick: showSpeakersDialog },
    { label: tr("Dokumentvariablen (Tabelle) …"), icon: <TableProperties size={15} />, onClick: showVariablesDialog },
    { label: tr("Gemeinsamer Ordner (Nextcloud …) …"), icon: <FolderSync size={15} />, onClick: showFolderDialog },
    { label: tr("Google Drive: speichern, teilen, synchronisieren …"), icon: <Cloud size={15} />, onClick: showDriveDialog },
    {
      label: tr("Aktuelles Dokument mit Codierungen exportieren (Word)"),
      icon: <FileDown size={15} />,
      onClick: () => exportCodedDocument(useStore.getState().activeDocumentId, 'word'),
    },
    { label: tr("REFI-QDA-Export (.qdpx)"), icon: <FileArchive size={15} />, onClick: exportProjectQdpx },
    { label: tr("Als Taguette-Projekt exportieren (.sqlite3)"), icon: <Database size={15} />, onClick: exportTaguetteFile },
    {
      label: tr("Projekt importieren (QualiCode, REFI-QDA, Taguette) …"),
      icon: <FolderOpen size={15} />,
      onClick: () => void importProjectInteractive(),
    },
    { divider: true },
    { header: tr("Codebuch / Codierleitfaden") },
    { label: tr("Als Word-Dokument (.doc)"), icon: <FileDown size={15} />, onClick: () => exportCodebook('word') },
    { label: tr("Als HTML"), icon: <FileDown size={15} />, onClick: () => exportCodebook('html') },
    { label: tr("Als Markdown"), icon: <FileDown size={15} />, onClick: () => exportCodebook('md') },
    { label: tr("Als Tabelle (CSV/Excel)"), icon: <FileDown size={15} />, onClick: () => exportCodebook('csv') },
    { label: tr("Als Gliederung (TXT)"), icon: <FileDown size={15} />, onClick: () => exportCodebook('txt') },
    { label: tr("REFI-QDA-Codebuch (.qdc)"), icon: <FileDown size={15} />, onClick: () => exportCodebook('qdc') },
    { label: tr("Drucken …"), icon: <Printer size={15} />, onClick: printCodebook },
    { label: tr("REFI-QDA-Codebuch importieren …"), icon: <FileUp size={15} />, onClick: importCodebookQdc },
    { divider: true },
    ...(canInstall() ? [{ label: tr("Als App installieren …"), icon: <Download size={15} />, onClick: () => void installApp() }] : []),
    { label: tr("Tastenkürzel"), icon: <Keyboard size={15} />, onClick: showShortcuts },
    { label: getLang() === 'de' ? tr("English (switch language)") : tr("Deutsch (Sprache wechseln)"), icon: <Languages size={15} />, onClick: () => void switchLanguage() },
    { label: tr("Projekt schließen"), icon: <FolderClosed size={15} />, onClick: closeProjectSafely },
  ];
  return items;
}

export function TopBar() {
  const name = useStore((s) => s.project?.name ?? '');
  const view = useStore((s) => s.view);
  const past = useStore((s) => s.past);
  const future = useStore((s) => s.future);
  const inspectorOpen = useStore((s) => s.inspectorOpen);
  const coderFilter = useStore((s) => s.coderFilter);
  const phone = usePhoneLayout();
  const sidebarOpen = useSidebarDrawer((st) => st.open);
  const { barRef, navRef, level } = useTabLayout([coderFilter, name, phone]);
  // wischbare Leiste (Handy): die aktive Ansicht soll zu sehen sein
  useEffect(() => {
    navRef.current?.querySelector('.view-tab.active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [navRef, view, level]);

  const projectMenu = (el: HTMLElement) => openMenuAt(el, projectMenuItems());

  return (
    <header className={`topbar tabs-${level}`} ref={barRef}>
      <div className="topbar-left">
        {phone && (
          <button
            className={`icon-btn ${sidebarOpen ? 'toggled' : ''}`}
            onClick={() => setSidebarDrawer(!sidebarOpen)}
            title={tr("Dokumente und Codes")}
            aria-label={tr("Dokumente und Codes")}
            aria-expanded={sidebarOpen}
          >
            <PanelLeft size={18} />
          </button>
        )}
        <button className="brand" onClick={(e) => projectMenu(e.currentTarget)} title={`${name} – ${tr("Projektmenü")}`}>
          <img src="./favicon.svg" alt="" width={22} height={22} />
          <span className="project-name">{name}</span>
          <ChevronDown size={14} />
        </button>
        <EncryptionIndicator />
        <SaveIndicator />
        <CollabIndicator />
      </div>
      <nav className="view-tabs" aria-label={tr("Ansichten")} ref={navRef}>
        {VIEWS.map((v) => (
          <button key={v.id} className={`view-tab ${view === v.id ? 'active' : ''}`} onClick={() => setView(v.id)} aria-current={view === v.id ? 'page' : undefined} title={v.title}>
            {v.icon}
            <span>{v.label}</span>
          </button>
        ))}
      </nav>
      <div className="topbar-right">
        <button className="icon-btn" onClick={openCommandPalette} title={tr("Schnellzugriff: Dokumente, Codes, Ansichten und Befehle ({0}K)", [MOD])} aria-label={tr("Schnellzugriff")}>
          <Command size={17} />
        </button>
        <CoderChip />
        <button
          className="icon-btn"
          onClick={undo}
          disabled={!past.length}
          title={past.length ? tr("Rückgängig: {0} (Strg+Z)", [past[past.length - 1].label]) : tr("Rückgängig (Strg+Z)")}
          aria-label={tr("Rückgängig")}
        >
          <Undo2 size={18} />
        </button>
        <button
          className="icon-btn"
          onClick={redo}
          disabled={!future.length}
          title={future.length ? tr("Wiederholen: {0} (Strg+Y)", [future[future.length - 1].label]) : tr("Wiederholen (Strg+Y)")}
          aria-label={tr("Wiederholen")}
        >
          <Redo2 size={18} />
        </button>
        <button
          className="icon-btn"
          onClick={() => setGlobalPref('inspectorOpen', !inspectorOpen)}
          title={inspectorOpen ? tr("Detailbereich ausblenden") : tr("Detailbereich einblenden")}
          aria-label={tr("Detailbereich umschalten")}
        >
          {inspectorOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
        </button>
      </div>
    </header>
  );
}
