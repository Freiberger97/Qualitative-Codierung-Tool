import { useEffect, useState } from 'react';
import {
  Cloud,
  CloudUpload,
  LogIn,
  LogOut,
  RefreshCw,
  Link2,
  Unlink,
  Share2,
  Trash2,
  ExternalLink,
  Copy,
  Settings,
  FolderOpen,
  AlertTriangle,
  Eye,
  UserPlus,
} from 'lucide-react';
import { openModal, ModalHeader, confirmDialog } from '../common/modal';
import { useStore, toast } from '../../store/store';
import {
  useDrive,
  signInGoogle,
  signOutGoogle,
  saveToDrive,
  syncNow,
  unlinkDrive,
  listPermissions,
  shareProject,
  removePermission,
  projectShareLink,
  refreshDriveConfig,
  openFromDrive,
  listDriveProjects,
} from '../../store/driveService';
import { getGoogleConfig, saveGoogleConfig, googleConfigured, pickerConfigured, appUrl } from '../../io/google/config';
import { pickDriveFile } from '../../io/google/picker';
import { DriveError, type DriveFileMeta, type DrivePermission } from '../../io/google/drive';
import { copyToClipboard } from '../../io/download';
import { relativeTime } from '../layout/BackupDialog';
import { isFolderLinked, unlinkFolder } from '../../store/folderService';

/* ------------------------------------------------------------------ */
/* Einrichtung                                                         */
/* ------------------------------------------------------------------ */

function SetupForm({ onDone }: { onDone: () => void }) {
  const initial = getGoogleConfig();
  const [clientId, setClientId] = useState(initial.clientId);
  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [appId, setAppId] = useState(initial.appId);
  const valid = googleConfigured({ clientId, apiKey, appId });
  return (
    <div className="drive-setup">
      <p>
        QualiCode läuft ohne eigenen Server. Für Google Drive wird deshalb einmalig eine <strong>OAuth-Client-ID</strong> aus der Google
        Cloud Console benötigt (kostenlos):
      </p>
      <ol className="small">
        <li>
          Projekt anlegen unter <code>console.cloud.google.com</code> und die <em>Google Drive API</em> sowie die <em>Google Picker API</em>{' '}
          aktivieren.
        </li>
        <li>OAuth-Zustimmungsbildschirm einrichten (Typ „Extern“ oder „Intern“ für die Hochschule), Bereich <code>drive.file</code>.</li>
        <li>
          Anmeldedaten → OAuth-Client-ID → <em>Webanwendung</em>; als autorisierten JavaScript-Ursprung eintragen:{' '}
          <code>{location.origin}</code>
        </li>
        <li>Für das Öffnen geteilter Projekte zusätzlich einen API-Schlüssel anlegen und die Projektnummer notieren.</li>
      </ol>
      <label className="field-label">OAuth-Client-ID *</label>
      <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="123456789-abc.apps.googleusercontent.com" />
      <div className="two-cols">
        <div>
          <label className="field-label">API-Schlüssel (für Dateiauswahl)</label>
          <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="AIza…" />
        </div>
        <div>
          <label className="field-label">Projektnummer (App-ID)</label>
          <input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="123456789" />
        </div>
      </div>
      <p className="muted small">
        Die Werte werden nur in diesem Browser gespeichert. Administratoren können sie beim Build über <code>VITE_GOOGLE_CLIENT_ID</code>,{' '}
        <code>VITE_GOOGLE_API_KEY</code> und <code>VITE_GOOGLE_APP_ID</code> vorgeben.
      </p>
      <div className="row-end">
        <button
          className="primary"
          disabled={!valid}
          onClick={() => {
            saveGoogleConfig({ clientId: clientId.trim(), apiKey: apiKey.trim(), appId: appId.trim() });
            refreshDriveConfig();
            toast('Google-Einstellungen gespeichert', 'success');
            onDone();
          }}
        >
          Speichern
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Teilen                                                              */
/* ------------------------------------------------------------------ */

const ROLE_LABEL: Record<string, string> = {
  owner: 'Eigentümer',
  organizer: 'Verwalter',
  fileOrganizer: 'Verwalter',
  writer: 'Bearbeiten',
  commenter: 'Kommentieren',
  reader: 'Lesen',
};

function SharePanel() {
  const link = useDrive((s) => s.link)!;
  const [perms, setPerms] = useState<DrivePermission[] | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'writer' | 'reader'>('writer');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () =>
    listPermissions()
      .then(setPerms)
      .catch((e) => {
        setPerms([]);
        toast((e as Error).message, 'error');
      });
  useEffect(() => {
    void load();
  }, [link.fileId]); // eslint-disable-line react-hooks/exhaustive-deps

  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  return (
    <section className="drive-section">
      <h3>
        <Share2 size={15} /> Teilen
      </h3>
      {perms === null ? (
        <p className="muted small">Lade Freigaben …</p>
      ) : (
        <ul className="perm-list">
          {perms.map((p) => (
            <li key={p.id}>
              <span className="perm-name">
                {p.displayName || p.emailAddress || (p.type === 'anyone' ? 'Jeder mit dem Link' : p.type)}
                {p.emailAddress && p.displayName && <span className="muted small"> · {p.emailAddress}</span>}
              </span>
              <span className="badge">{ROLE_LABEL[p.role] ?? p.role}</span>
              {p.role !== 'owner' && (
                <button
                  className="icon-btn small"
                  title="Zugriff entfernen"
                  onClick={async () => {
                    const ok = await confirmDialog({
                      title: 'Zugriff entfernen?',
                      message: `${p.emailAddress ?? p.displayName} verliert den Zugriff auf die Projektdatei.`,
                      confirmLabel: 'Entfernen',
                      danger: true,
                    });
                    if (ok && (await removePermission(p.id))) void load();
                  }}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="share-form">
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-Mail-Adresse" aria-label="E-Mail-Adresse" />
        <select value={role} onChange={(e) => setRole(e.target.value as 'writer' | 'reader')} aria-label="Berechtigung">
          <option value="writer">Bearbeiten</option>
          <option value="reader">Nur lesen</option>
        </select>
        <button
          className="primary small"
          disabled={!validEmail || busy}
          onClick={async () => {
            setBusy(true);
            if (await shareProject(email, role, note)) {
              setEmail('');
              setNote('');
              void load();
            }
            setBusy(false);
          }}
        >
          <UserPlus size={14} /> Einladen
        </button>
      </div>
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Nachricht (optional)" className="share-note" />
      <p className="muted small">
        Eingeladene Personen erhalten eine E-Mail von Google mit einem Link zu QualiCode. Beim ersten Öffnen bestätigen sie die Datei in der
        Google-Dateiauswahl.
      </p>
      <button
        className="link small"
        onClick={async () => {
          const ok = await copyToClipboard(projectShareLink(link.fileId));
          toast(ok ? 'Projektlink kopiert' : 'Kopieren fehlgeschlagen', ok ? 'success' : 'error');
        }}
      >
        <Copy size={13} /> Projektlink kopieren
      </button>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Hauptdialog                                                         */
/* ------------------------------------------------------------------ */

function DriveBody({ close }: { close: () => void }) {
  const st = useDrive();
  const project = useStore((s) => s.project);
  const [setup, setSetup] = useState(!st.configured);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  if (setup)
    return (
      <>
        <ModalHeader title="Google Drive einrichten" onClose={close} />
        <div className="modal-body">
          <SetupForm onDone={() => setSetup(false)} />
        </div>
      </>
    );

  const link = st.link;
  return (
    <>
      <ModalHeader title="Google Drive" onClose={close} />
      <div className="modal-body drive-dialog">
        <section className="drive-account">
          <Cloud size={18} className="accent" />
          {st.signedIn && st.account ? (
            <span>
              Angemeldet als <strong>{st.account.displayName}</strong> <span className="muted small">{st.account.emailAddress}</span>
            </span>
          ) : st.signedIn ? (
            <span>Angemeldet</span>
          ) : (
            <span className="muted">Nicht angemeldet</span>
          )}
          {st.signedIn ? (
            <button className="small" onClick={signOutGoogle}>
              <LogOut size={14} /> Abmelden
            </button>
          ) : (
            <button className="small primary" onClick={() => void signInGoogle(true)}>
              <LogIn size={14} /> Mit Google anmelden
            </button>
          )}
          <button className="icon-btn small" title="Google-Einstellungen" onClick={() => setSetup(true)}>
            <Settings size={15} />
          </button>
        </section>

        {project && (
          <section className="drive-section">
            <h3>
              <CloudUpload size={15} /> Dieses Projekt
            </h3>
            {!link ? (
              <>
                <p className="muted small">
                  Das Projekt ist noch nicht mit Google Drive verbunden. Nach dem Speichern wird es jede Minute automatisch synchronisiert;
                  Änderungen mehrerer Personen werden zusammengeführt.
                </p>
                <div className="row-gap left">
                  <button
                    className="primary small"
                    onClick={async () => {
                      if (isFolderLinked()) {
                        const ok = await confirmDialog({
                          title: 'Verbindung zum gemeinsamen Ordner trennen?',
                          message:
                            'Das Projekt wird bereits über einen gemeinsamen Ordner abgeglichen. Bitte nur einen Weg verwenden – soll die Ordner-Verbindung getrennt werden?',
                          confirmLabel: 'Trennen und in Drive speichern',
                        });
                        if (!ok) return;
                        await unlinkFolder();
                      }
                      await saveToDrive();
                    }}
                  >
                    <CloudUpload size={14} /> In Google Drive speichern
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="drive-file">
                  <div>
                    <strong>{link.fileName}</strong>
                    <span className="muted small">
                      {link.owner ? `Eigentümer: ${link.owner} · ` : ''}
                      {link.canEdit ? 'Bearbeiten' : 'Nur lesen'} · zuletzt synchronisiert {relativeTime(st.lastSyncAt)}
                      {link.lastModifiedBy ? ` · zuletzt geändert von ${link.lastModifiedBy}` : ''}
                    </span>
                  </div>
                  {link.webViewLink && (
                    <a className="icon-btn" href={link.webViewLink} target="_blank" rel="noreferrer" title="In Google Drive öffnen">
                      <ExternalLink size={15} />
                    </a>
                  )}
                </div>
                {st.status === 'auth' && (
                  <p className="hint warn">
                    Die Google-Anmeldung ist abgelaufen – bitte erneut anmelden, damit weiter synchronisiert wird.
                  </p>
                )}
                {st.status === 'readonly' && (
                  <p className="hint">
                    <Eye size={13} /> Sie haben nur Lesezugriff. Änderungen anderer werden übernommen, eigene Änderungen bleiben lokal.
                  </p>
                )}
                {st.error && <p className="hint warn">{st.error}</p>}
                <div className="row-gap left">
                  <button className="small primary" disabled={st.status === 'syncing'} onClick={() => void syncNow(true)}>
                    <RefreshCw size={14} className={st.status === 'syncing' ? 'spin' : ''} /> Jetzt synchronisieren
                  </button>
                  <button
                    className="small"
                    onClick={async () => {
                      const ok = await confirmDialog({
                        title: 'Verknüpfung aufheben?',
                        message: 'Das Projekt wird nicht mehr mit Google Drive synchronisiert. Die Datei in Drive und das lokale Projekt bleiben erhalten.',
                        confirmLabel: 'Aufheben',
                      });
                      if (ok) await unlinkDrive();
                    }}
                  >
                    <Unlink size={14} /> Verknüpfung aufheben
                  </button>
                </div>
                {st.lastConflicts.length > 0 && (
                  <details className="conflicts">
                    <summary>
                      <AlertTriangle size={13} /> {st.lastConflicts.length} Konflikt(e) bei der letzten Zusammenführung
                    </summary>
                    <ul>
                      {st.lastConflicts.map((c, i) => (
                        <li key={i}>
                          <strong>{c.label}</strong> {c.message}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            )}
          </section>
        )}

        {link && link.canEdit && st.signedIn && <SharePanel />}

        <section className="drive-section">
          <h3>
            <FolderOpen size={15} /> Projekt aus Google Drive öffnen
          </h3>
          <OpenFromDrive onOpened={close} />
        </section>
      </div>
    </>
  );
}

export function OpenFromDrive({ onOpened }: { onOpened: () => void }) {
  const signedIn = useDrive((s) => s.signedIn);
  const [files, setFiles] = useState<DriveFileMeta[] | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = pickerConfigured();

  const open = async (id: string) => {
    setBusy(true);
    try {
      if (await openFromDrive(id)) onOpened();
    } catch (e) {
      try {
        if (e instanceof DriveError && picker) {
          const picked = await pickDriveFile({ fileId: id });
          if (picked && (await openFromDrive(picked.id))) onOpened();
        } else toast((e as Error).message, 'error');
      } catch (err) {
        toast((err as Error).message, 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="open-drive">
      <div className="row-gap left">
        <button
          className="small"
          disabled={busy}
          onClick={async () => {
            setFiles(await listDriveProjects());
          }}
        >
          <Cloud size={14} /> {signedIn ? 'Meine QualiCode-Projekte anzeigen' : 'Anmelden und Projekte anzeigen'}
        </button>
        <button
          className="small"
          disabled={busy || !picker}
          title={picker ? 'Auch für Projekte, die andere mit Ihnen geteilt haben' : 'Erfordert API-Schlüssel und Projektnummer in den Einstellungen'}
          onClick={async () => {
            try {
              const picked = await pickDriveFile();
              if (picked) await open(picked.id);
            } catch (e) {
              toast((e as Error).message, 'error');
            }
          }}
        >
          <Link2 size={14} /> Datei auswählen (auch geteilte) …
        </button>
      </div>
      {files && (
        <ul className="drive-files">
          {files.length === 0 && <li className="muted small">Keine Projekte gefunden. Mit Ihnen geteilte Projekte öffnen Sie über „Datei auswählen“.</li>}
          {files.map((f) => (
            <li key={f.id}>
              <button className="drive-file-btn" disabled={busy} onClick={() => void open(f.id)}>
                <strong>{f.name}</strong>
                <span className="muted small">
                  {f.owners?.[0]?.displayName ?? ''} · geändert {new Date(f.modifiedTime).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function showDriveDialog() {
  void openModal<void>((close) => <DriveBody close={() => close(null)} />);
}

/** Behandelt Projektlinks der Form …#drive=<Datei-ID>. */
export async function handleDriveDeepLink() {
  const m = location.hash.match(/drive=([\w-]+)/);
  if (!m) return;
  const fileId = decodeURIComponent(m[1]);
  history.replaceState(null, '', location.pathname + location.search);
  if (!googleConfigured()) {
    toast('Dieser Link öffnet ein Projekt aus Google Drive – dafür muss Google Drive zuerst eingerichtet werden.', 'info', { ms: 8000 });
    showDriveDialog();
    return;
  }
  const ok = await confirmDialog({
    title: 'Projekt aus Google Drive öffnen?',
    message: `Der Link verweist auf ein geteiltes QualiCode-Projekt in Google Drive. Nach der Anmeldung wird es geöffnet und automatisch synchronisiert. (Adresse: ${appUrl()})`,
    confirmLabel: 'Mit Google anmelden und öffnen',
  });
  if (!ok) return;
  try {
    await openFromDrive(fileId);
  } catch (e) {
    if (e instanceof DriveError && pickerConfigured()) {
      toast('Bitte die Datei in der Google-Dateiauswahl bestätigen, damit QualiCode darauf zugreifen darf.', 'info', { ms: 6000 });
      try {
        const picked = await pickDriveFile({ fileId, title: 'Geteiltes Projekt bestätigen' });
        if (picked) await openFromDrive(picked.id);
      } catch (err) {
        toast((err as Error).message, 'error', { ms: 6000 });
      }
    } else if (e instanceof DriveError)
      toast(
        'QualiCode hat noch keinen Zugriff auf diese Datei. Für geteilte Projekte müssen in den Google-Einstellungen API-Schlüssel und Projektnummer (Dateiauswahl) eingetragen sein.',
        'error',
        { ms: 9000 },
      );
    else toast((e as Error).message, 'error', { ms: 6000 });
  }
}
