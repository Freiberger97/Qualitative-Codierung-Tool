import { useEffect, useState } from 'react';
import { FolderSync, FolderOpen, RefreshCw, Unlink, Play, Users, AlertTriangle, Info, UserRound, Cloud } from 'lucide-react';
import { openModal, ModalHeader, confirmDialog, choiceDialog } from '../common/modal';
import { useStore, toast } from '../../store/store';
import {
  useFolder,
  linkFolder,
  unlinkFolder,
  syncFolderNow,
  pickFolderForOpening,
  openFolderProject,
  linkWebDav,
  scanWebDavForOpening,
} from '../../store/folderService';
import { folderAccessSupported } from '../../io/fileBackup';
import { normalizeFolderUrl, WebDavDir, type WebDavConfig } from '../../io/webdav';
import { useDrive, unlinkDrive } from '../../store/driveService';
import { getParticipant } from '../../io/participant';
import { setMyName } from '../../store/actions';
import type { DirLike, FolderProject } from '../../io/folderSync';
import { relativeTime } from '../layout/BackupDialog';
import { t as tr, tn, locale } from '../../i18n';

function NameField({ onSaved }: { onSaved?: () => void }) {
  const [name, setName] = useState(getParticipant()?.name ?? '');
  const saved = getParticipant()?.name ?? '';
  return (
    <div className="folder-name">
      <label className="field-label">
        <UserRound size={13} /> {tr("Ihr Name (sehen die anderen)")}
      </label>
      <div className="row-inline">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("z. B. Anna Müller")} />
        <button
          className="small"
          disabled={!name.trim() || name.trim() === saved}
          onClick={() => {
            setMyName(name);
            toast(tr("Name gespeichert"), 'success');
            if (useFolder.getState().status === 'needs-name') void syncFolderNow(true);
            onSaved?.();
          }}
        >
          {tr("Speichern")}
        </button>
      </div>
    </div>
  );
}

const WEBDAV_KEY = 'qualicode:webdav-last';

/** Formular für Nextcloud direkt (WebDAV). Gibt die geprüften Zugangsdaten zurück. */
function WebDavForm({ close, purpose }: { close: (v: WebDavConfig | null) => void; purpose: 'link' | 'open' }) {
  const last = (() => {
    try {
      return JSON.parse(localStorage.getItem(WEBDAV_KEY) ?? 'null') as { url: string; user: string } | null;
    } catch {
      return null;
    }
  })();
  const [url, setUrl] = useState(last?.url ?? '');
  const [user, setUser] = useState(last?.user ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const cfg = { url: normalizeFolderUrl(url), user: user.trim(), password };
    try {
      await new WebDavDir(cfg).check();
      try {
        localStorage.setItem(WEBDAV_KEY, JSON.stringify({ url: cfg.url, user: cfg.user }));
      } catch {
        /* egal */
      }
      close(cfg);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <ModalHeader title={tr("Nextcloud direkt verbinden (WebDAV)")} onClose={() => close(null)} />
      <form
        className="modal-body webdav-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="small muted">
          {tr("Ohne Desktop-Client – funktioniert in jedem Browser, auch Firefox und Safari.")}{' '} {purpose === 'open' ? tr("Wählen Sie den Ordner, in dem das Projekt liegt.") : tr("Das Projekt wird in diesem Ordner abgelegt.")}
        </p>
        <label className="field-label" htmlFor="dav-url">
          {tr("WebDAV-Adresse des Ordners")}
        </label>
        <input
          id="dav-url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://cloud.example.org/remote.php/dav/files/NAME/Projektordner/"
          data-autofocus
        />
        <p className="small muted">
          {tr("In Nextcloud unter")}{' '} <em>{tr("Dateien → Dateieinstellungen (unten links) → WebDAV")}</em> {tr("die Adresse kopieren und den Pfad zum geteilten Ordner anhängen.")}
        </p>
        <label className="field-label" htmlFor="dav-user">
          {tr("Benutzername")}
        </label>
        <input id="dav-user" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" />
        <label className="field-label" htmlFor="dav-pass">
          {tr("App-Passwort")}
        </label>
        <input id="dav-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        <p className="small muted">
          {tr("Bitte ein eigenes App-Passwort verwenden (Nextcloud:")}{' '} <em>{tr("Einstellungen → Sicherheit → Neues App-Passwort")}</em>{tr(") – es lässt sich jederzeit widerrufen. Es wird in diesem Browser gespeichert, damit der Abgleich jede Minute laufen kann.")}
        </p>
        {error && <p className="form-error small">{error}</p>}
        <div className="modal-footer inline">
          <button type="button" onClick={() => close(null)}>
            {tr("Abbrechen")}
          </button>
          <button type="submit" className="primary" disabled={!url.trim() || !user.trim() || !password || busy}>
            {busy ? tr("Prüfe Verbindung …") : purpose === 'open' ? tr("Verbinden und Projekte suchen") : tr("Verbinden")}
          </button>
        </div>
      </form>
    </>
  );
}

export const askWebDav = (purpose: 'link' | 'open') => openModal<WebDavConfig>((close) => <WebDavForm close={close} purpose={purpose} />);

function ChooseProject({ projects, close }: { projects: FolderProject[]; close: (v: FolderProject | null) => void }) {
  return (
    <>
      <ModalHeader title={tr("Projekt im Ordner auswählen")} onClose={() => close(null)} />
      <div className="modal-body">
        <div className="choice-list">
          {projects.map((p) => (
            <button key={p.projectId} className="choice" onClick={() => close(p)}>
              <strong>{p.name}</strong>
              <span>
                {p.files.map((f) => f.participantName).join(', ')} {tr("· zuletzt geändert")}{' '}
                {new Date(p.files[0].lastModified).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })}
              </span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** Ordner wählen, Projekt darin auswählen und öffnen. Gibt true zurück, wenn geöffnet. */
export async function openFromFolderInteractive(): Promise<boolean> {
  if (!getParticipant()) {
    const ok = await openModal<boolean>((close) => (
      <>
        <ModalHeader title={tr("Wie heißen Sie?")} onClose={() => close(false)} />
        <div className="modal-body">
          <p className="muted small">{tr("Der Name kennzeichnet Ihre Datei im gemeinsamen Ordner und wird den anderen angezeigt.")}</p>
          <NameField onSaved={() => close(true)} />
        </div>
      </>
    ));
    if (!ok || !getParticipant()) return false;
  }
  let res: { handle: DirLike; projects: FolderProject[]; unreadable: string[] } | null;
  try {
    let way: 'local' | 'webdav' | null = folderAccessSupported() ? null : 'webdav';
    if (!way)
      way = await choiceDialog<'local' | 'webdav'>(tr("Wo liegt das Projekt?"), tr("Wählen Sie, wie Sie auf den gemeinsamen Ordner zugreifen."), [
        { value: 'local', label: tr("Ordner auf diesem Rechner"), description: tr("Vom Nextcloud-/Seafile-/Syncthing-Client synchronisierter Ordner (Chrome, Edge).") },
        { value: 'webdav', label: tr("Nextcloud direkt (WebDAV)"), description: tr("Ohne Desktop-Client, mit App-Passwort – auch in Firefox und Safari.") },
      ]);
    if (!way) return false;
    if (way === 'local') res = await pickFolderForOpening();
    else {
      const cfg = await askWebDav('open');
      res = cfg ? await scanWebDavForOpening(cfg) : null;
    }
  } catch (e) {
    toast((e as Error).message, 'error');
    return false;
  }
  if (!res) return false;
  if (!res.projects.length) {
    toast(
      tr("Im Ordner „{0}“ liegt noch kein QualiCode-Projekt. Öffnen Sie ein Projekt und verbinden Sie es dort mit dem Ordner.", [res.handle.name]),
      'info',
      { ms: 8000 },
    );
    return false;
  }
  const fp = res.projects.length === 1 ? res.projects[0] : await openModal<FolderProject>((close) => <ChooseProject projects={res!.projects} close={close} />);
  if (!fp) return false;
  try {
    await openFolderProject(res.handle, fp);
    return true;
  } catch (e) {
    toast(tr("Öffnen fehlgeschlagen: {0}", [(e as Error).message]), 'error', { ms: 6000 });
    return false;
  }
}

function FolderBody({ close }: { close: () => void }) {
  const st = useFolder();
  const project = useStore((s) => s.project);
  const driveLinked = useDrive((s) => !!s.link);
  const [, tick] = useState(0);
  const [hasName, setHasName] = useState(!!getParticipant());
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 15_000);
    return () => clearInterval(t);
  }, []);
  const me = getParticipant();

  return (
    <>
      <ModalHeader title={tr("Gemeinsamer Ordner (Nextcloud, Seafile, Syncthing …)")} onClose={close} />
      <div className="modal-body folder-dialog">
        {(
          <>
            {!st.supported && (
              <p className="hint">
                {tr("Ihr Browser kann nicht direkt auf Ordner des Rechners zugreifen (das können nur Chrome, Edge und Opera). Verbinden Sie stattdessen Ihre Nextcloud direkt per WebDAV.")}
              </p>
            )}
            <details className="how-it-works">
              <summary>
                <Info size={13} /> {tr("So funktioniert es")}
              </summary>
              <ol className="small">
                <li>{tr("Einen Ordner in Ihrer Nextcloud (z. B. der ScaDS.AI-Instanz) anlegen und mit allen Beteiligten teilen.")}</li>
                <li>{tr("Jede Person synchronisiert den Ordner mit dem Nextcloud-Desktop-Client auf den eigenen Rechner.")}</li>
                <li>{tr("Eine Person verbindet hier das Projekt mit dem Ordner, die anderen wählen „Projekt aus Ordner öffnen“.")}</li>
              </ol>
              <p className="small muted">
                {tr("Jede Person schreibt jede Minute nur ihre eigene Datei (")}<code>{tr("projekt.name-xxxx.qcproj")}</code>{tr(") – dadurch entstehen keine Nextcloud-Konfliktkopien. Die Dateien der anderen werden gelesen und zusammengeführt. Die Daten bleiben auf Ihren Rechnern und Ihrer Nextcloud.")}
              </p>
            </details>

            <NameField onSaved={() => setHasName(true)} />

            {project && (
              <section className="drive-section">
                <h3>
                  <FolderSync size={15} /> {tr("Dieses Projekt")}
                </h3>
                {!st.linked ? (
                  <>
                    <p className="muted small">{tr("Noch nicht mit einem gemeinsamen Ordner verbunden.")}</p>
                    {st.supported && (
                    <button
                      className="primary small"
                      disabled={!hasName && !me}
                      title={!hasName && !me ? tr("Bitte zuerst Ihren Namen speichern") : undefined}
                      onClick={async () => {
                        if (driveLinked) {
                          const ok = await confirmDialog({
                            title: tr("Google-Drive-Verbindung aufheben?"),
                            message:
                              tr("Das Projekt wird bereits über Google Drive synchronisiert. Bitte nur einen Weg verwenden – soll die Drive-Verbindung aufgehoben werden?"),
                            confirmLabel: tr("Aufheben und Ordner verbinden"),
                          });
                          if (!ok) return;
                          await unlinkDrive();
                        }
                        await linkFolder();
                      }}
                    >
                      <FolderOpen size={14} /> {tr("Ordner wählen und verbinden …")}
                    </button>
                    )}{' '}
                    <button
                      className={st.supported ? 'small' : 'primary small'}
                      disabled={!hasName && !me}
                      title={!hasName && !me ? tr("Bitte zuerst Ihren Namen speichern") : tr("Ohne Desktop-Client, auch in Firefox und Safari")}
                      onClick={async () => {
                        if (driveLinked) {
                          const ok = await confirmDialog({
                            title: tr("Google-Drive-Verbindung aufheben?"),
                            message: tr("Das Projekt wird bereits über Google Drive synchronisiert. Bitte nur einen Weg verwenden."),
                            confirmLabel: tr("Aufheben und Nextcloud verbinden"),
                          });
                          if (!ok) return;
                          await unlinkDrive();
                        }
                        const cfg = await askWebDav('link');
                        if (!cfg) return;
                        try {
                          await linkWebDav(cfg);
                        } catch (e) {
                          toast((e as Error).message, 'error', { ms: 8000 });
                        }
                      }}
                    >
                      <Cloud size={14} /> {tr("Nextcloud direkt (WebDAV) …")}
                    </button>
                  </>
                ) : (
                  <>
                    <div className="drive-file">
                      <div>
                        <strong>{tr('Ordner „{0}“', [st.folderName])}</strong>
                        <span className="muted small">
                          {tr("Abgleich jede Minute · zuletzt")}{' '} {relativeTime(st.lastSyncAt)}
                          {me ? tr(" · Sie: {0}", [me.name]) : ''}
                        </span>
                      </div>
                    </div>
                    {st.status === 'needs-permission' && (
                      <p className="hint warn">
                        {tr("Nach dem Neustart des Browsers muss der Zugriff auf den Ordner einmal bestätigt werden.")}
                        <button className="small primary" onClick={() => void syncFolderNow(true)}>
                          <Play size={13} /> {tr("Fortsetzen")}
                        </button>
                      </p>
                    )}
                    {st.status === 'needs-name' && <p className="hint warn">{tr("Bitte oben Ihren Namen eintragen, damit der Abgleich startet.")}</p>}
                    {st.error && st.status === 'error' && <p className="hint warn">{st.error}</p>}
                    {st.notes.map((n, i) => (
                      <p key={i} className="muted small">
                        {n}
                      </p>
                    ))}
                    <div className="row-gap left">
                      <button className="small primary" disabled={st.status === 'syncing'} onClick={() => void syncFolderNow(true)}>
                        <RefreshCw size={14} className={st.status === 'syncing' ? 'spin' : ''} /> {tr("Jetzt abgleichen")}
                      </button>
                      <button
                        className="small"
                        onClick={async () => {
                          const ok = await confirmDialog({
                            title: tr("Verbindung zum Ordner trennen?"),
                            message: tr("Das Projekt wird nicht mehr abgeglichen. Ihre Datei im Ordner und das lokale Projekt bleiben erhalten."),
                            confirmLabel: tr("Trennen"),
                          });
                          if (ok) await unlinkFolder();
                        }}
                      >
                        <Unlink size={14} /> {tr("Trennen")}
                      </button>
                    </div>

                    <h3 className="folder-peers-title">
                      <Users size={15} /> {tr("Beteiligte im Ordner")}
                    </h3>
                    <ul className="perm-list">
                      {me && (
                        <li>
                          <span className="perm-name">
                            {me.name} <span className="muted small">{tr("(Sie)")}</span>
                          </span>
                          <span className="muted small">{relativeTime(st.lastSyncAt)}</span>
                        </li>
                      )}
                      {st.peers.length === 0 && (
                        <li className="muted small">{tr("Noch keine weiteren Personen – sie erscheinen, sobald ihr Nextcloud-Client die erste Datei hochgeladen hat.")}</li>
                      )}
                      {st.peers.map((p) => (
                        <li key={p.file}>
                          <span className="perm-name" title={p.file}>
                            {p.participantName}
                          </span>
                          <span className="muted small">{tr("geändert")}{' '} {relativeTime(p.lastModified)}</span>
                        </li>
                      ))}
                    </ul>
                    {st.conflicts.length > 0 && (
                      <details className="conflicts">
                        <summary>
                          <AlertTriangle size={13} /> {tn("{0} Konflikt bei der letzten Zusammenführung", "{0} Konflikte bei der letzten Zusammenführung", st.conflicts.length)}
                        </summary>
                        <ul>
                          {st.conflicts.map((c, i) => (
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

            <section className="drive-section">
              <h3>
                <FolderOpen size={15} /> {tr("Projekt aus einem gemeinsamen Ordner öffnen")}
              </h3>
              <button
                className="small"
                onClick={async () => {
                  if (await openFromFolderInteractive()) close();
                }}
              >
                <FolderOpen size={14} /> {tr("Ordner wählen …")}
              </button>
            </section>
          </>
        )}
      </div>
    </>
  );
}

export function showFolderDialog() {
  void openModal<void>((close) => <FolderBody close={() => close(null)} />);
}
