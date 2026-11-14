import {
  Undo2,
  Redo2,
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
} from 'lucide-react';
import { CoderChip } from '../collab/CoderMenu';
import { canInstall, installApp } from '../../pwa';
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
} from '../../store/exportActions';
import { renameProject } from '../../store/actions';
import { promptDialog } from '../common/modal';
import { showShortcuts } from './Shortcuts';
import { exportTaguetteFile } from '../projects/TaguetteImport';
import { importProjectInteractive } from '../projects/importProject';

const VIEWS: { id: ViewKind; label: string; icon: JSX.Element; title: string }[] = [
  { id: 'document', label: 'Codieren', icon: <Highlighter size={15} />, title: 'Dokumente lesen und codieren' },
  { id: 'codebook', label: 'Codebuch', icon: <BookOpen size={15} />, title: 'Codierleitfaden: Definitionen, Ankerbeispiele, Kodierregeln' },
  { id: 'retrieval', label: 'Segmente', icon: <ListChecks size={15} />, title: 'Liste der codierten Segmente' },
  { id: 'matrix', label: 'Matrix', icon: <Grid3x3 size={15} />, title: 'Code-Matrix: Codes × Dokumente' },
  { id: 'mayring', label: 'Zusammenfassen', icon: <Filter size={15} />, title: 'Zusammenfassende Inhaltsanalyse nach Mayring: Paraphrase → Generalisierung → Reduktion' },
  { id: 'themes', label: 'Themen', icon: <Table2 size={15} />, title: 'Themenmatrix: Fälle × Kategorien mit Fallzusammenfassungen (Kuckartz)' },
  { id: 'cooccurrence', label: 'Überschneidungen', icon: <GitMerge size={15} />, title: 'Code-Relationen / Überschneidungen' },
  { id: 'map', label: 'Landkarte', icon: <Network size={15} />, title: 'Grafische Darstellung des Codesystems' },
  { id: 'search', label: 'Suche', icon: <Search size={15} />, title: 'Textsuche und Autocodierung' },
  { id: 'memos', label: 'Memos', icon: <StickyNote size={15} />, title: 'Alle Memos und Kommentare' },
  { id: 'agreement', label: 'Intercoder', icon: <Scale size={15} />, title: 'Intercoder-Übereinstimmung zweier codierender Personen' },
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
  let title = 'Google Drive: nicht verbunden – klicken zum Speichern/Teilen';
  if (st.link) {
    switch (st.status) {
      case 'syncing':
        icon = <RefreshCw size={16} className="spin" />;
        cls = 'accent';
        title = 'Synchronisiere mit Google Drive …';
        break;
      case 'error':
        icon = <CloudAlert size={16} />;
        cls = 'warn-icon';
        title = `Synchronisation fehlgeschlagen: ${st.error ?? ''}`;
        break;
      case 'auth':
        icon = <CloudOff size={16} />;
        cls = 'warn-icon';
        title = 'Google-Anmeldung erforderlich, um weiter zu synchronisieren';
        break;
      case 'offline':
        icon = <CloudOff size={16} />;
        cls = 'muted';
        title = 'Offline – Synchronisation folgt, sobald wieder eine Verbindung besteht';
        break;
      case 'locked':
        icon = <Lock size={16} />;
        cls = 'warn-icon';
        title = 'Google Drive: Passwort für die verschlüsselte Datei nötig – klicken';
        break;
      case 'readonly':
        icon = <Eye size={16} />;
        cls = 'accent';
        title = `Google Drive (nur lesen) · synchronisiert ${relativeTime(st.lastSyncAt)}`;
        break;
      default:
        icon = <Cloud size={16} />;
        cls = 'ok-icon';
        title = `Mit Google Drive synchronisiert ${relativeTime(st.lastSyncAt)} („${st.link.fileName}“)`;
    }
  }
  return (
    <button
      className={`icon-btn drive-indicator ${cls}`}
      onClick={() => (st.status === 'locked' ? void syncNow(true) : showDriveDialog())}
      title={title}
      aria-label="Google Drive"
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
      aria-label="Verschlüsselung"
      title={
        missing
          ? 'Verschlüsselt – auf diesem Gerät fehlt das Passwort. Klicken zum Eingeben.'
          : 'Verschlüsselt: Dateien im gemeinsamen Ordner, in Drive, Sicherungsdatei und Export sind mit Passwort geschützt'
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
  let title = `Gemeinsamer Ordner „${st.folderName}“ · abgeglichen ${relativeTime(st.lastSyncAt)}`;
  if (st.status === 'syncing') {
    icon = <RefreshCw size={16} className="spin" />;
    cls = 'accent';
    title = 'Gleiche mit dem gemeinsamen Ordner ab …';
  } else if (st.status === 'locked') {
    icon = <Lock size={16} />;
    cls = 'warn-icon';
    title = 'Gemeinsamer Ordner: Passwort für verschlüsselte Dateien nötig – klicken';
  } else if (st.status === 'needs-permission' || st.status === 'needs-name' || st.status === 'error') {
    cls = 'warn-icon';
    title =
      st.status === 'needs-permission'
        ? 'Zugriff auf den gemeinsamen Ordner bestätigen – klicken'
        : st.status === 'needs-name'
          ? 'Bitte Ihren Namen eintragen – klicken'
          : `Abgleich fehlgeschlagen: ${st.error ?? ''}`;
  }
  return (
    <button
      className={`icon-btn drive-indicator ${cls}`}
      onClick={() => (st.status === 'locked' ? void syncFolderNow(true) : showFolderDialog())}
      title={title}
      aria-label="Gemeinsamer Ordner"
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
  if (folderLinked) return <FolderIndicator />;
  if (driveLinked) return <DriveIndicator />;
  return (
    <button
      className="icon-btn muted"
      title="Zusammenarbeiten: gemeinsamer Ordner (Nextcloud …) oder Google Drive"
      aria-label="Zusammenarbeiten"
      onClick={(e) =>
        openMenuAt(e.currentTarget, [
          { header: 'Zusammenarbeiten' },
          { label: 'Gemeinsamer Ordner (Nextcloud, Seafile …)', icon: <FolderSync size={15} />, onClick: showFolderDialog },
          { label: 'Google Drive', icon: <Cloud size={15} />, onClick: showDriveDialog },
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
  const fileWarn = backup.fileStatus === 'needs-permission' || backup.fileStatus === 'error';
  const title = [
    state === 'error' ? 'Speichern im Browser fehlgeschlagen – bitte Projekt als Datei sichern' : 'Änderungen werden sofort im Browser gespeichert',
    `Letzter Sicherungspunkt: ${relativeTime(backup.lastBackupAt)} (automatisch alle ${backup.intervalMin} min bei Änderungen)`,
    backup.fileName
      ? fileWarn
        ? `Sicherungsdatei „${backup.fileName}“: Bestätigung nötig – klicken`
        : `Sicherungsdatei „${backup.fileName}“: ${relativeTime(backup.lastFileWriteAt)}`
      : '',
    'Klicken für Sicherungen und Wiederherstellung',
  ]
    .filter(Boolean)
    .join('\n');
  let content: JSX.Element;
  if (state === 'error')
    content = (
      <>
        <AlertTriangle size={14} /> <span>Nicht gespeichert</span>
      </>
    );
  else if (state === 'saving' || state === 'pending')
    content = (
      <>
        <Loader2 size={14} className="spin" /> <span>Speichert …</span>
      </>
    );
  else
    content = (
      <>
        <Check size={14} /> <span>Gespeichert</span>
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
 * Misst, ob die Register in die Kopfzeile passen, und blendet sonst stufenweise
 * Beschriftungen aus (unabhängig von Schriftart und Fensterbreite).
 */
function useCompactTabs(deps: unknown[]) {
  const navRef = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(0);
  const measure = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;
    for (const level of [0, 1, 2]) {
      nav.classList.remove('compact-1', 'compact-2');
      if (level) nav.classList.add(`compact-${level}`);
      if (nav.scrollWidth <= nav.clientWidth + 1 || level === 2) {
        setCompact(level);
        return;
      }
    }
  }, []);
  useLayoutEffect(measure, [measure, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(nav.parentElement ?? nav);
    // Register selbst beobachten: Schriftwechsel oder andere Beschriftungen ändern ihre Breite
    nav.querySelectorAll('.view-tab').forEach((el) => ro.observe(el));
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [measure]);
  return { navRef, compact };
}

export function TopBar() {
  const name = useStore((s) => s.project?.name ?? '');
  const view = useStore((s) => s.view);
  const past = useStore((s) => s.past);
  const future = useStore((s) => s.future);
  const inspectorOpen = useStore((s) => s.inspectorOpen);
  const coderFilter = useStore((s) => s.coderFilter);
  const { navRef, compact } = useCompactTabs([view, coderFilter, name]);

  const projectMenu = (el: HTMLElement) => {
    const encrypted = !!useStore.getState().project?.encryption;
    const items: MenuItem[] = [
      { header: 'Projekt' },
      { label: 'Projektinformationen', icon: <Info size={15} />, onClick: () => select({ kind: 'project' }) },
      {
        label: 'Umbenennen …',
        icon: <FileUp size={15} />,
        onClick: async () => {
          const n = await promptDialog({ title: 'Projekt umbenennen', initial: name });
          if (n) renameProject(n);
        },
      },
      { label: 'Als Projektdatei sichern (.qcproj)', icon: <Save size={15} />, onClick: exportProjectFile },
      { label: 'Sicherungen & Wiederherstellung …', icon: <History size={15} />, onClick: showBackups },
      { label: 'Änderungsverlauf …', icon: <ListChecks size={15} />, onClick: showChangelog },
      { label: encrypted ? 'Verschlüsselung (eingeschaltet) …' : 'Verschlüsselung …', icon: <Lock size={15} />, onClick: showEncryptionDialog },
      { label: 'Anonymisieren …', icon: <UserX size={15} />, onClick: () => showAnonymizeDialog() },
      { label: 'Sprecher …', icon: <MessagesSquare size={15} />, onClick: showSpeakersDialog },
      { label: 'Gemeinsamer Ordner (Nextcloud …) …', icon: <FolderSync size={15} />, onClick: showFolderDialog },
      { label: 'Google Drive: speichern, teilen, synchronisieren …', icon: <Cloud size={15} />, onClick: showDriveDialog },
      { label: 'REFI-QDA-Export (.qdpx)', icon: <FileArchive size={15} />, onClick: exportProjectQdpx },
      { label: 'Als Taguette-Projekt exportieren (.sqlite3)', icon: <Database size={15} />, onClick: exportTaguetteFile },
      {
        label: 'Projekt importieren (QualiCode, REFI-QDA, Taguette) …',
        icon: <FolderOpen size={15} />,
        onClick: () => void importProjectInteractive(),
      },
      { divider: true },
      { header: 'Codebuch / Codierleitfaden' },
      { label: 'Als Word-Dokument (.doc)', icon: <FileDown size={15} />, onClick: () => exportCodebook('word') },
      { label: 'Als HTML', icon: <FileDown size={15} />, onClick: () => exportCodebook('html') },
      { label: 'Als Markdown', icon: <FileDown size={15} />, onClick: () => exportCodebook('md') },
      { label: 'Als Tabelle (CSV/Excel)', icon: <FileDown size={15} />, onClick: () => exportCodebook('csv') },
      { label: 'Als Gliederung (TXT)', icon: <FileDown size={15} />, onClick: () => exportCodebook('txt') },
      { label: 'REFI-QDA-Codebuch (.qdc)', icon: <FileDown size={15} />, onClick: () => exportCodebook('qdc') },
      { label: 'Drucken …', icon: <Printer size={15} />, onClick: printCodebook },
      { label: 'REFI-QDA-Codebuch importieren …', icon: <FileUp size={15} />, onClick: importCodebookQdc },
      { divider: true },
      ...(canInstall() ? [{ label: 'Als App installieren …', icon: <Download size={15} />, onClick: () => void installApp() }] : []),
      { label: 'Tastenkürzel', icon: <Keyboard size={15} />, onClick: showShortcuts },
      { label: 'Projekt schließen', icon: <FolderClosed size={15} />, onClick: closeProjectSafely },
    ];
    openMenuAt(el, items);
  };

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className="brand" onClick={(e) => projectMenu(e.currentTarget)} title="Projektmenü">
          <img src="./favicon.svg" alt="" width={22} height={22} />
          <span className="project-name">{name}</span>
          <ChevronDown size={14} />
        </button>
        <EncryptionIndicator />
        <SaveIndicator />
        <CollabIndicator />
      </div>
      <nav className={`view-tabs ${compact ? `compact-${compact}` : ''}`} aria-label="Ansichten" ref={navRef}>
        {VIEWS.map((v) => (
          <button key={v.id} className={`view-tab ${view === v.id ? 'active' : ''}`} onClick={() => setView(v.id)} title={v.title}>
            {v.icon}
            <span>{v.label}</span>
          </button>
        ))}
      </nav>
      <div className="topbar-right">
        <CoderChip />
        <button
          className="icon-btn"
          onClick={undo}
          disabled={!past.length}
          title={past.length ? `Rückgängig: ${past[past.length - 1].label} (Strg+Z)` : 'Rückgängig (Strg+Z)'}
          aria-label="Rückgängig"
        >
          <Undo2 size={18} />
        </button>
        <button
          className="icon-btn"
          onClick={redo}
          disabled={!future.length}
          title={future.length ? `Wiederholen: ${future[future.length - 1].label} (Strg+Y)` : 'Wiederholen (Strg+Y)'}
          aria-label="Wiederholen"
        >
          <Redo2 size={18} />
        </button>
        <button
          className="icon-btn"
          onClick={() => setGlobalPref('inspectorOpen', !inspectorOpen)}
          title={inspectorOpen ? 'Detailbereich ausblenden' : 'Detailbereich einblenden'}
          aria-label="Detailbereich umschalten"
        >
          {inspectorOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
        </button>
      </div>
    </header>
  );
}
