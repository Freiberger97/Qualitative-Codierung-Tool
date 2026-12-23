import { useEffect, useState } from 'react';
import { FolderSync, FolderOpen, RefreshCw, Unlink, Play, Users, AlertTriangle, Info, UserRound } from 'lucide-react';
import { openModal, ModalHeader, confirmDialog } from '../common/modal';
import { useStore, toast } from '../../store/store';
import {
  useFolder,
  linkFolder,
  unlinkFolder,
  syncFolderNow,
  pickFolderForOpening,
  openFolderProject,
} from '../../store/folderService';
import { folderAccessSupported } from '../../io/fileBackup';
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
  if (!folderAccessSupported()) {
    toast(tr("Ihr Browser kann nicht direkt auf Ordner des Rechners zugreifen (das können nur Chrome, Edge und Opera)."), 'error', { ms: 8000 });
    return false;
  }
  let res: { handle: DirLike; projects: FolderProject[]; unreadable: string[] } | null;
  try {
    res = await pickFolderForOpening();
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
                {tr("Ihr Browser kann nicht direkt auf Ordner des Rechners zugreifen (das können nur Chrome, Edge und Opera).")}
              </p>
            )}
            <details className="how-it-works">
              <summary>
                <Info size={13} /> {tr("So funktioniert es")}
              </summary>
              <ol className="small">
                <li>{tr("Einen Ordner anlegen, den alle Beteiligten auf ihrem Rechner haben – etwa einen Netzlaufwerk-Ordner oder einen Ordner, den ein Desktop-Client (Nextcloud, Seafile, Syncthing …) abgleicht.")}</li>
                <li>{tr("QualiCode selbst liest und schreibt nur Dateien in diesem Ordner auf Ihrem Rechner; es baut keine Verbindung ins Netz auf.")}</li>
                <li>{tr("Eine Person verbindet hier das Projekt mit dem Ordner, die anderen wählen „Projekt aus Ordner öffnen“.")}</li>
              </ol>
              <p className="small muted">
                {tr("Jede Person schreibt jede Minute nur ihre eigene Datei (")}<code>{tr("projekt.name-xxxx.qcproj")}</code>{tr(") – dadurch entstehen keine Konfliktkopien des Abgleichprogramms. Die Dateien der anderen werden gelesen und zusammengeführt.")}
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
                        onClick={() => void linkFolder()}
                      >
                        <FolderOpen size={14} /> {tr("Ordner wählen und verbinden …")}
                      </button>
                    )}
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
                        <li className="muted small">{tr("Noch keine weiteren Personen – sie erscheinen, sobald ihre erste Datei im Ordner angekommen ist.")}</li>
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
