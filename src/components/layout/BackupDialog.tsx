import { isNativeApp } from '../../native/platform';
import { useEffect, useState } from 'react';
import { HardDrive, History, RotateCcw, Copy, FileDown, Link2, Unlink, Play, Save, Trash2, ShieldCheck, ShieldAlert } from 'lucide-react';
import { openModal, ModalHeader, confirmDialog } from '../common/modal';
import { useStore } from '../../store/store';
import {
  useBackup,
  backupNow,
  restoreBackup,
  loadBackupChecked,
  openBackupAsCopy,
  linkBackupFile,
  unlinkBackupFile,
  resumeFileBackup,
  setBackupInterval,
} from '../../store/backupService';
import { listBackups, deleteBackup, storageEstimate, type BackupInfo } from '../../io/backups';
import { persistState, requestPersistentStorage, type PersistState } from '../../io/storagePersist';
import { serializeProject } from '../../io/projectFile';
import { sealForProject } from '../../io/secure';
import { withUnlock } from '../security/unlock';
import { downloadText, safeFilename } from '../../io/download';
import { isFolderLinked } from '../../store/folderService';
import { t as tr, locale, decimal, tn } from '../../i18n';

const reasonLabel = (r: BackupInfo['reason']) =>
  ({
    auto: tr('automatisch'),
    manual: tr('manuell'),
    'before-restore': tr('vor Wiederherstellung'),
    'before-sync': tr('vor Synchronisation'),
    'before-import': tr('vor Import'),
    close: tr('beim Verlassen'),
  })[r];

function fmtTime(t: number) {
  return new Date(t).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
}

function dayLabel(t: number) {
  const d = new Date(t);
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return tr("Heute");
  if (d.toDateString() === y.toDateString()) return tr("Gestern");
  return d.toLocaleDateString(locale(), { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
}

function fmtBytes(n: number) {
  if (n > 1e9) return tr("{0} GB", [decimal(n / 1e9, 1)]);
  if (n > 1e6) return tr("{0} MB", [decimal(n / 1e6, 1)]);
  return tr("{0} kB", [Math.round(n / 1e3)]);
}

export function relativeTime(t: number | null): string {
  if (!t) return tr("noch nicht");
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 10) return tr("gerade eben");
  if (s < 60) return tr("vor {0} s", [s]);
  const m = Math.round(s / 60);
  if (m < 60) return tr("vor {0} min", [m]);
  return fmtTime(t);
}

function BackupBody({ close }: { close: () => void }) {
  const project = useStore((s) => s.project)!;
  const st = useBackup();
  const [list, setList] = useState<BackupInfo[] | null>(null);
  const [usage, setUsage] = useState<string>('');
  const [persist, setPersist] = useState<PersistState | null>(null);
  const [, tick] = useState(0);
  const native = isNativeApp();

  useEffect(() => {
    void listBackups(project.id).then(setList);
    void storageEstimate().then((e) => e && setUsage(isNativeApp() ? tr("{0} von {1} App-Speicher belegt", [fmtBytes(e.usage), fmtBytes(e.quota)]) : tr("{0} von {1} Browserspeicher belegt", [fmtBytes(e.usage), fmtBytes(e.quota)])));
    void persistState().then(setPersist);
  }, [project.id, st.revision]);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 10_000);
    return () => clearInterval(t);
  }, []);

  let lastDay = '';
  return (
    <>
      <ModalHeader title={tr("Sicherungen")} onClose={close} />
      <div className="modal-body backup-dialog">
        <section className="backup-status">
          <div className="backup-row">
            <History size={18} className="accent" />
            <div>
              <strong>{native ? tr("Sicherungspunkte in der App") : tr("Sicherungspunkte im Browser")}</strong>
              <span className="muted small">
                {tr("Bei Änderungen automatisch alle")}{' '}
                <select value={st.intervalMin} onChange={(e) => setBackupInterval(Number(e.target.value))} aria-label={tr("Intervall")}>
                  <option value={1}>{tr("1 Minute")}</option>
                  <option value={2}>{tr("2 Minuten")}</option>
                  <option value={5}>{tr("5 Minuten")}</option>
                  <option value={10}>{tr("10 Minuten")}</option>
                </select>{' '}
                {tr("· letzte:")}{' '} {relativeTime(st.lastBackupAt)}
              </span>
              {st.error && <span className="warn-text small">{tr("Letzter Versuch fehlgeschlagen:")}{' '} {st.error}</span>}
            </div>
            <button className="small" onClick={() => void backupNow()}>
              <Save size={14} /> {tr("Jetzt sichern")}
            </button>
          </div>
          <div className="backup-row">
            <HardDrive size={18} className="accent" />
            <div>
              <strong>{tr("Sicherungsdatei auf diesem Gerät")}</strong>
              {st.fileStatus === 'unsupported' && (
                <span className="muted small">
                  {tr("Ihr Browser erlaubt kein automatisches Schreiben von Dateien (nur Chrome, Edge, Opera). Nutzen Sie die Sicherungspunkte unten oder „Als Projektdatei sichern“.")}
                </span>
              )}
              {st.fileStatus === 'none' && (
                <span className="muted small">
                  {native
                    ? tr("Eine .qcproj-Datei im Ordner „Dokumente/QualiCode“, die automatisch aktualisiert wird. Sie bleibt erhalten, auch wenn die App deinstalliert wird.")
                    : tr("Eine .qcproj-Datei z. B. im Dokumente-Ordner, die automatisch aktualisiert wird.")}
                </span>
              )}
              {st.fileStatus === 'ok' && (
                <span className="muted small">
                  „{st.fileName}{tr("“ · aktualisiert")}{' '} {relativeTime(st.lastFileWriteAt)}
                </span>
              )}
              {st.fileStatus === 'needs-permission' && (
                <span className="warn-text small">„{st.fileName}{tr("“ – Schreibzugriff muss nach dem Browser-Neustart bestätigt werden.")}</span>
              )}
              {st.fileStatus === 'error' && (
                <span className="warn-text small">
                  {tr("Fehler beim Schreiben:")}{' '} {st.fileError} {tr("Es wird weiter versucht.")}
                </span>
              )}
              {st.fileStatus !== 'error' && st.fileError && <span className="warn-text small">{st.fileError}</span>}
            </div>
            {st.fileStatus === 'none' && (
              <button className="small primary" onClick={() => void linkBackupFile()}>
                <Link2 size={14} /> {native ? tr("Einschalten") : tr("Datei wählen …")}
              </button>
            )}
            {st.fileStatus === 'needs-permission' && (
              <button className="small primary" onClick={() => void resumeFileBackup()}>
                <Play size={14} /> {tr("Fortsetzen")}
              </button>
            )}
            {(st.fileStatus === 'ok' || st.fileStatus === 'error' || st.fileStatus === 'needs-permission') && (
              <button className="small" onClick={() => void unlinkBackupFile()} title={tr("Verknüpfung aufheben (Datei bleibt erhalten)")}>
                <Unlink size={14} /> {tr("Trennen")}
              </button>
            )}
          </div>
        </section>

        <h3 className="backup-list-title">
          {tr("Wiederherstellen")}{' '} <span className="muted small">{tr("– alle der letzten Stunde, danach stündlich (2 Tage) und täglich (30 Tage)")}</span>
        </h3>
        {list === null ? (
          <p className="muted">{tr("Lade …")}</p>
        ) : list.length === 0 ? (
          <p className="muted">{tr("Noch keine Sicherungspunkte. Der erste entsteht automatisch nach der nächsten Änderung.")}</p>
        ) : (
          <div className="backup-list">
            {list.map((b) => {
              const day = dayLabel(b.time);
              const header = day !== lastDay ? <div className="backup-day">{day}</div> : null;
              lastDay = day;
              return (
                <div key={b.key}>
                  {header}
                  <div className="backup-item">
                    <span className="backup-time">{fmtTime(b.time)}</span>
                    <span className="muted small backup-meta">
                      {reasonLabel(b.reason)} · {tr("{0} Dok.", [b.documents])} · {tn("{0} Code", "{0} Codes", b.codes)} · {tn("{0} Segment", "{0} Segmente", b.segments)}
                    </span>
                    <span className="backup-actions">
                      <button
                        className="icon-btn small"
                        title={tr("Diesen Stand wiederherstellen (rückgängig machbar)")}
                        onClick={async () => {
                          // geteiltes Projekt: Neues der anderen darf durch das Zurücksetzen nicht bei allen verschwinden
                          const shared = isFolderLinked();
                          const ok = await confirmDialog({
                            title: tr("Sicherung wiederherstellen?"),
                            message: shared ? (
                              <>
                                <p>
                                  {tr("Dieses Projekt wird mit anderen geteilt. Wiederhergestellt wird der Stand von {0}, {1} – alles, was seitdem neu hinzugekommen ist (auch von anderen), bleibt erhalten.", [dayLabel(b.time), fmtTime(b.time)])}
                                </p>
                                <p className="small muted">
                                  {tr("Seitdem geänderte Einträge gehen auf den alten Stand zurück, seitdem Gelöschtes kommt wieder – auch bei den anderen. Den exakten alten Stand erhalten Sie mit „Als eigenes Projekt öffnen“. Der Schritt lässt sich mit Strg+Z rückgängig machen.")}
                                </p>
                              </>
                            ) : (
                              tr("Das Projekt wird auf den Stand von {0}, {1} zurückgesetzt. Der aktuelle Stand wird vorher gesichert; der Schritt lässt sich mit Strg+Z rückgängig machen.", [dayLabel(b.time), fmtTime(b.time)])
                            ),
                            confirmLabel: tr("Wiederherstellen"),
                          });
                          if (!ok) return;
                          await restoreBackup(b.key, { keepNewer: shared });
                          close();
                        }}
                      >
                        <RotateCcw size={14} />
                      </button>
                      <button
                        className="icon-btn small"
                        title={tr("Als eigenes Projekt öffnen (Vergleich)")}
                        onClick={async () => {
                          await openBackupAsCopy(b.key);
                          close();
                        }}
                      >
                        <Copy size={14} />
                      </button>
                      <button
                        className="icon-btn small"
                        title={tr("Als Projektdatei herunterladen")}
                        onClick={async () => {
                          const stored = await loadBackupChecked(b.key);
                          if (!stored) return;
                          // mit der HEUTIGEN Verschlüsselung des Projekts: eine Sicherung von vor dem Einschalten
                          // (oder vor einem Passwortwechsel) verließe den Browser sonst offen bzw. mit altem Passwort
                          const p = { ...stored, encryption: project.encryption, encryptionOff: project.encryptionOff };
                          const content = await withUnlock(() => sealForProject(p, serializeProject(p)));
                          if (content !== null)
                            downloadText(content, `${safeFilename(p.name)}_${new Date(b.time).toISOString().slice(0, 16).replace(':', '-')}.qcproj`, 'application/json');
                        }}
                      >
                        <FileDown size={14} />
                      </button>
                      <button
                        className="icon-btn small"
                        title={tr("Sicherungspunkt löschen")}
                        onClick={async () => {
                          await deleteBackup(project.id, b.key);
                          setList(await listBackups(project.id));
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {native && (
          <div className="persist-state warn small">
            <ShieldAlert size={15} />
            <div>
              <strong>{tr("Projekte liegen im Speicher der App.")}</strong>{' '}
              {tr("Wird die App deinstalliert oder werden ihre Daten in den Android-Einstellungen gelöscht, gehen Projekte und Sicherungspunkte verloren. Schalten Sie deshalb die Sicherungsdatei ein oder sichern Sie regelmäßig eine Projektdatei – beides landet im Ordner „Dokumente/QualiCode“.")}
            </div>
          </div>
        )}
        {!native && persist === 'persisted' && (
          <p className="persist-state ok small">
            <ShieldCheck size={14} /> {tr("Browserspeicher ist dauerhaft geschützt – der Browser löscht diese Daten nicht von sich aus.")}
          </p>
        )}
        {!native && persist === 'not-persisted' && (
          <div className="persist-state warn small">
            <ShieldAlert size={15} />
            <div>
              <strong>{tr("Speicher nicht dauerhaft geschützt.")}</strong> {tr("Bei Platzmangel darf der Browser Projekte und Sicherungen löschen. In Chrome und Edge hilft es, QualiCode als App zu installieren; Firefox fragt nach. Sichern Sie zusätzlich eine Projektdatei oder nutzen Sie die Sicherungsdatei auf dem Gerät.")}
              <div>
                <button className="small" onClick={() => void requestPersistentStorage().then(setPersist)}>
                  {tr("Dauerhaften Speicher anfordern")}
                </button>
              </div>
            </div>
          </div>
        )}
        {usage && <p className="muted small">{usage}</p>}
      </div>
    </>
  );
}

export function showBackups() {
  void openModal<void>((close) => <BackupBody close={() => close(null)} />);
}
