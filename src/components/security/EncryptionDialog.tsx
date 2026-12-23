import { useEffect, useState, useSyncExternalStore } from 'react';
import { Lock, LockOpen, ShieldCheck, KeyRound, AlertTriangle } from 'lucide-react';
import type { Project, ProjectEncryption } from '../../model/types';
import { encryptionOffProof } from '../../io/secure';
import { createEncryption, DEFAULT_ITERATIONS } from '../../io/crypto';
import { forgetKeys, getKeys, hasKeysInMemory, isRemembered, onKeysChange, rememberKeys } from '../../io/keystore';
import { useStore, updateSetting, toast } from '../../store/store';
import { openModal, ModalHeader, confirmDialog } from '../common/modal';
import { unlockDialog } from './unlock';
import { syncFolderNow } from '../../store/folderService';
import { syncNow } from '../../store/driveService';
import { runBackup } from '../../store/backupService';
import { t, locale } from '../../i18n';

export const MIN_PASSWORD = 10;

/** Nach dem Ändern: alle Kopien außerhalb des Browsers sofort neu schreiben. */
function rewriteOutsideCopies() {
  void syncFolderNow(true);
  void syncNow(true);
  void runBackup('auto', true);
}

export async function setProjectEncryption(config: ProjectEncryption | undefined) {
  // Ausschalten: Nachweis mitgeben, dass es jemand mit dem Passwort war. Ohne ihn übernehmen die
  // anderen „unverschlüsselt“ nicht (eine alte Klartextdatei könnte es sonst für alle abschalten).
  const current = useStore.getState().project;
  const old = current?.encryption;
  let off: Project['encryptionOff'];
  if (!config && old && current) {
    const keys = await getKeys(old.keyId);
    if (keys) {
      const at = new Date().toISOString();
      off = { keyId: old.keyId, at, proof: await encryptionOffProof(keys, current.id, old.since, at) };
    }
  }
  updateSetting((d) => {
    if (config) {
      d.encryption = config;
      delete d.encryptionOff;
    } else {
      delete d.encryption;
      if (off) d.encryptionOff = off;
    }
  });
  rewriteOutsideCopies();
}

/** Schlüsselstatus des aktuellen Projekts auf diesem Gerät */
export type KeyState = 'none' | 'remembered' | 'session' | 'missing';

export function useKeyState(): KeyState {
  const enc = useStore((s) => s.project?.encryption);
  const version = useSyncExternalStore(onKeysChange, keysVersion, keysVersion);
  const [state, setState] = useState<KeyState>(enc ? (hasKeysInMemory(enc.keyId) ? 'session' : 'missing') : 'none');
  useEffect(() => {
    let alive = true;
    if (!enc) setState('none');
    else
      void (async () => {
        const remembered = await isRemembered(enc.keyId);
        const keys = await getKeys(enc.keyId);
        if (alive) setState(remembered ? 'remembered' : keys ? 'session' : 'missing');
      })();
    return () => {
      alive = false;
    };
  }, [enc, version]);
  return state;
}
let keysVer = 0;
onKeysChange(() => keysVer++);
const keysVersion = () => keysVer;

function strength(pw: string): { label: string; ok: boolean } {
  const classes = [/[a-zäöüß]/, /[A-ZÄÖÜ]/, /\d/, /[^\w\säöüßÄÖÜ]/].filter((r) => r.test(pw)).length;
  if (pw.length < MIN_PASSWORD) return { label: t("zu kurz (mindestens {0} Zeichen)", [MIN_PASSWORD]), ok: false };
  if (pw.length >= 16 || (pw.length >= 12 && classes >= 3)) return { label: t("gut"), ok: true };
  return { label: t("ausreichend – länger ist besser (z. B. ein Satz aus mehreren Wörtern)"), ok: true };
}

function PasswordForm({ submitLabel, onSubmit, busy }: { submitLabel: string; busy: boolean; onSubmit: (pw: string, remember: boolean) => void }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [remember, setRemember] = useState(true);
  const st = strength(pw);
  const match = pw === pw2;
  return (
    <form
      className="enc-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (st.ok && match) onSubmit(pw, remember);
      }}
    >
      <label className="field-label" htmlFor="enc-pw">
        {t("Neues Passwort")}
      </label>
      <input id="enc-pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} data-autofocus />
      {pw && <p className={`small ${st.ok ? 'muted' : 'form-error'}`}>{t("Stärke:")}{' '} {st.label}</p>}
      <label className="field-label" htmlFor="enc-pw2">
        {t("Passwort wiederholen")}
      </label>
      <input id="enc-pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
      {pw2 && !match && <p className="small form-error">{t("Die Passwörter stimmen nicht überein.")}</p>}
      <label className="check">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        <span>{t("Auf diesem Gerät merken (nicht an gemeinsam genutzten Rechnern)")}</span>
      </label>
      <div className="modal-footer inline">
        <button type="submit" className="primary" disabled={!st.ok || !match || busy}>
          {busy ? t("Leite Schlüssel ab …") : submitLabel}
        </button>
      </div>
    </form>
  );
}

function EncryptionBody({ close }: { close: () => void }) {
  const enc = useStore((s) => s.project?.encryption);
  const keyState = useKeyState();
  const [mode, setMode] = useState<'view' | 'change'>('view');
  const [busy, setBusy] = useState(false);

  const apply = async (pw: string, remember: boolean, label: string) => {
    setBusy(true);
    try {
      const { config, keys } = await createEncryption(pw, DEFAULT_ITERATIONS);
      await rememberKeys(keys, remember);
      await setProjectEncryption(config);
      toast(label, 'success', { ms: 5000 });
      setMode('view');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ModalHeader title={t("Verschlüsselung")} onClose={close} />
      <div className="modal-body enc-dialog">
        {!enc ? (
          <>
            <p className="enc-status off">
              <LockOpen size={16} />
              <span>
                {t("Die Projektdateien außerhalb dieses Browsers sind")} <strong>{t("nicht verschlüsselt")}</strong>.
              </span>
            </p>
            <p className="small">
              {t("Mit einem Passwort werden alle Dateien verschlüsselt, die den Browser verlassen: die Dateien im gemeinsamen Ordner (Nextcloud …), die Google-Drive-Datei, die Sicherungsdatei auf dem Gerät und exportierte Projektdateien (")}<code>{t(".qcproj")}</code>{t("). Verfahren: AES-256-GCM, Schlüssel per PBKDF2 aus dem Passwort abgeleitet. Alle Beteiligten brauchen dasselbe Passwort – geben Sie es auf einem anderen Weg weiter (nicht per E-Mail neben der Datei).")}
            </p>
            <div className="enc-warning small">
              <AlertTriangle size={15} />
              <div>
                <strong>{t("Ohne Passwort keine Wiederherstellung.")}</strong> {t("Geht das Passwort verloren, lassen sich die verschlüsselten Dateien nicht mehr öffnen. Die Fassung in Ihrem Browser bleibt lesbar. Nicht verschlüsselt werden Dateinamen, die Daten im Browser selbst sowie Exporte für andere Programme (REFI-QDA, Taguette, CSV, Word).")}
              </div>
            </div>
            <PasswordForm busy={busy} submitLabel={t("Verschlüsselung einschalten")} onSubmit={(pw, r) => void apply(pw, r, t('Verschlüsselung eingeschaltet – Dateien werden neu geschrieben'))} />
          </>
        ) : (
          <>
            <p className="enc-status on">
              <ShieldCheck size={16} /> {t("Verschlüsselt seit")}{' '} {new Date(enc.since).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}.
            </p>
            <p className="small">
              {keyState === 'remembered' && t("Der Schlüssel ist auf diesem Gerät gespeichert; Abgleich und Sicherungen laufen ohne erneute Eingabe.")}
              {keyState === 'session' && t("Der Schlüssel liegt nur für diese Sitzung vor; nach dem Schließen des Tabs wird das Passwort erneut abgefragt.")}
              {keyState === 'missing' &&
                t("Auf diesem Gerät fehlt das Passwort. Bis zur Eingabe werden keine Dateien geschrieben (sie werden niemals unverschlüsselt geschrieben).")}
            </p>
            {mode === 'change' ? (
              <>
                <p className="small muted">
                  {t("Neues Passwort: Alle Dateien werden neu verschlüsselt. Die anderen Beteiligten müssen danach das neue Passwort eingeben.")}
                </p>
                <PasswordForm busy={busy} submitLabel={t("Passwort ändern")} onSubmit={(pw, r) => void apply(pw, r, t('Passwort geändert – Dateien werden neu verschlüsselt'))} />
              </>
            ) : (
              <div className="enc-actions">
                {keyState === 'missing' && (
                  <button className="primary small" onClick={() => void unlockDialog(enc.keyId, enc.kdf).then((ok) => ok && rewriteOutsideCopies())}>
                    <KeyRound size={14} /> {t("Passwort eingeben")}
                  </button>
                )}
                <button className="small" onClick={() => setMode('change')}>
                  <KeyRound size={14} /> {t("Passwort ändern …")}
                </button>
                {keyState !== 'missing' && (
                  <button
                    className="small"
                    onClick={() => void forgetKeys(enc.keyId).then(() => toast(t("Schlüssel auf diesem Gerät vergessen"), 'info'))}
                    title={t("Für gemeinsam genutzte Rechner: Beim nächsten Abgleich wird das Passwort erneut abgefragt.")}
                  >
                    <Lock size={14} /> {t("Auf diesem Gerät vergessen")}
                  </button>
                )}
                <button
                  className="small danger-outline"
                  onClick={async () => {
                    const ok = await confirmDialog({
                      title: t("Verschlüsselung ausschalten?"),
                      message:
                        t("Alle Dateien außerhalb des Browsers werden danach wieder unverschlüsselt geschrieben – auch für die anderen Beteiligten."),
                      confirmLabel: t("Ausschalten"),
                      danger: true,
                    });
                    if (!ok) return;
                    if (keyState === 'missing' && !(await unlockDialog(enc.keyId, enc.kdf, t("Zum Ausschalten bitte das bisherige Passwort eingeben."))))
                      return;
                    await setProjectEncryption(undefined);
                    toast(t("Verschlüsselung ausgeschaltet"), 'info');
                  }}
                >
                  <LockOpen size={14} /> {t("Ausschalten …")}
                </button>
              </div>
            )}
            <p className="small muted">
              {t("Hinweis: Ältere, unverschlüsselte Fassungen können noch im Versionsverlauf oder Papierkorb von Nextcloud bzw. Google Drive liegen. Löschen Sie diese dort bei Bedarf.")}
            </p>
          </>
        )}
      </div>
    </>
  );
}

export function showEncryptionDialog() {
  void openModal<void>((close) => <EncryptionBody close={() => close(null)} />);
}
