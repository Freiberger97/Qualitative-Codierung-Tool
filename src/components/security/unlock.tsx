import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { KdfParams } from '../../model/types';
import { LockedError } from '../../io/crypto';
import { rememberKeys, unlockWithPassword } from '../../io/keystore';
import { openModal, ModalHeader } from '../common/modal';
import { t } from '../../i18n';

/** Laufende Abfragen je Schlüssel (mehrere gleichzeitige Anfragen → ein Dialog). */
const pending = new Map<string, Promise<boolean>>();

/** Fragt nach dem Passwort eines verschlüsselten Projekts; true, wenn entsperrt. */
export function unlockDialog(keyId: string, kdf: KdfParams, reason?: string): Promise<boolean> {
  const running = pending.get(keyId);
  if (running) return running;
  const p = openModal<boolean>((close) => <UnlockForm keyId={keyId} kdf={kdf} reason={reason} close={close} />)
    .then((v) => !!v)
    .finally(() => pending.delete(keyId));
  pending.set(keyId, p);
  return p;
}

/**
 * Führt `fn` aus; fehlt das Passwort eines verschlüsselten Projekts, wird
 * danach gefragt und erneut versucht. Abbruch → null.
 */
export async function withUnlock<T>(fn: () => Promise<T>, reason?: string): Promise<T | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof LockedError)) throw e;
      if (!(await unlockDialog(e.keyId, e.kdf, reason))) return null;
    }
  }
  return null;
}

function UnlockForm({ keyId, kdf, reason, close }: { keyId: string; kdf: KdfParams; reason?: string; close: (v: boolean | null) => void }) {
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const keys = await unlockWithPassword(password, kdf, keyId);
      if (!keys) {
        setError(t("Das Passwort passt nicht zu diesem Projekt."));
        return;
      }
      await rememberKeys(keys, remember);
      close(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ModalHeader title={t("Verschlüsseltes Projekt entsperren")} onClose={() => close(null)} />
      <form
        className="modal-body unlock-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="muted">
          <KeyRound size={14} /> {reason ?? t("Die Projektdateien sind mit einem Passwort verschlüsselt.")} {t("Das Passwort erhalten Sie von der Projektleitung.")}
        </p>
        <label className="field-label" htmlFor="unlock-pw">
          {t("Passwort")}
        </label>
        <input
          id="unlock-pw"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          data-autofocus
          aria-invalid={!!error}
        />
        {error && <p className="form-error">{error}</p>}
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>{t("Auf diesem Gerät merken (nicht an gemeinsam genutzten Rechnern)")}</span>
        </label>
        <div className="modal-footer inline">
          <button type="button" onClick={() => close(null)}>
            {t("Abbrechen")}
          </button>
          <button type="submit" className="primary" disabled={!password || busy}>
            {busy ? t("Prüfe …") : t("Entsperren")}
          </button>
        </div>
      </form>
    </>
  );
}
