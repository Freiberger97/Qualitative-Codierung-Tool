import { useEffect, useState, useSyncExternalStore } from 'react';
import { Sparkles, ShieldAlert, PlugZap } from 'lucide-react';
import { aiText } from '../../ai/client';
import {
  DEFAULT_MODELS,
  DEFAULT_OPENAI_URL,
  loadAiSettings,
  onAiSettingsChange,
  saveAiSettings,
  keyMissing,
  keyDestination,
  serviceKey,
  serviceLabel,
  type AiProvider,
  type AiSettings,
} from '../../ai/settings';
import { loadUiPref, saveUiPref } from '../../io/persistence';
import { useStore, toast } from '../../store/store';
import * as A from '../../store/actions';
import { openModal, ModalHeader, confirmDialog } from '../common/modal';
import { t } from '../../i18n';
import { coderName } from '../../model/coders';
import { getCoderIdentity } from '../../io/participant';

/* ------------------------------------------------------------------ */
/* Zustand: ist ein Dienst eingerichtet?                               */
/* ------------------------------------------------------------------ */

let configured = false;
let version = 0;
const subscribers = new Set<() => void>();
/** Einstellungen (neu) lesen und alle Ansichten benachrichtigen – auch beim ersten Laden nach dem Start */
const refresh = () =>
  void loadAiSettings().then((s) => {
    configured = !!s;
    version++;
    subscribers.forEach((fn) => fn());
  });
refresh();
onAiSettingsChange(refresh);
const subscribe = (fn: () => void) => {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
};

/** Hinweis, wenn nur die Codierungen bestimmter Personen zählen (unabhängiges Codieren) */
export function coderFilterHint(): string | null {
  const { project, coderFilter } = useStore.getState();
  if (!project || !coderFilter) return null;
  const names = coderFilter.map((id) => coderName(project, id, getCoderIdentity())).join(', ');
  return t("Es zählen nur die Codierungen von {0} (Filter „Codierende“), damit unabhängiges Codieren unbeeinflusst bleibt.", [names]);
}

/** ohne Hook, z. B. für Menüs */
export const isAiConfigured = () => configured;

/** true, sobald auf diesem Gerät ein KI-Dienst eingerichtet ist */
export function useAiConfigured(): boolean {
  useSyncExternalStore(subscribe, () => version);
  return configured;
}

/**
 * Vor jeder Anfrage: Dienst eingerichtet? Einwilligung für dieses Projekt?
 * Liefert die Einstellungen oder null (dann wurde nichts gesendet).
 */
export async function requireAi(): Promise<AiSettings | null> {
  const s = await loadAiSettings();
  if (!s) {
    toast(t('Bitte zuerst einen KI-Dienst einrichten.'), 'info');
    showAiSettings();
    return null;
  }
  if (keyMissing(s)) {
    toast(t('Der API-Schlüssel gilt nur für eine Sitzung – bitte erneut eingeben.'), 'info', { ms: 6000 });
    showAiSettings();
    return null;
  }
  const project = useStore.getState().project;
  if (!project) return null;
  if (loadUiPref(project.id, 'aiConsent', '') === serviceKey(s)) return s;
  const ok = await confirmDialog({
    title: t('Texte an den KI-Dienst senden?'),
    message: (
      <>
        <p>{t('Für diese Funktion werden Textstellen aus „{0}“ und das Kategoriensystem an {1} gesendet.', [project.name, serviceLabel(s)])}</p>
        <p className="small">
          {t(
            'Senden Sie Interviewdaten nur, wenn das durch Einwilligung und Datenschutzkonzept gedeckt ist – am besten an einen lokalen oder von Ihrer Einrichtung betriebenen Dienst, und möglichst nach der Anonymisierung. Die Freigabe gilt für dieses Projekt auf diesem Gerät und wird im Logbuch vermerkt.',
          )}
        </p>
      </>
    ),
    confirmLabel: t('Für dieses Projekt erlauben'),
  });
  if (!ok) return null;
  saveUiPref(project.id, 'aiConsent', serviceKey(s));
  A.addLogEntry('Methode', t('KI-Assistenz für dieses Projekt freigegeben: {0}. KI-Vorschläge werden vor der Übernahme geprüft.', [serviceLabel(s)]));
  return s;
}

/* ------------------------------------------------------------------ */
/* Einstellungsdialog                                                  */
/* ------------------------------------------------------------------ */

export function showAiSettings() {
  void openModal<void>((close) => <AiSettingsBody close={() => close(null)} />);
}

function AiSettingsBody({ close }: { close: () => void }) {
  const [provider, setProvider] = useState<AiProvider>('openai');
  const [baseUrl, setBaseUrl] = useState(DEFAULT_OPENAI_URL);
  const [model, setModel] = useState(DEFAULT_MODELS.openai);
  const [apiKey, setApiKey] = useState('');
  // vertrauliche Projekte: der Schlüssel gilt zunächst nur für diese Sitzung (Häkchen setzen zum Merken)
  const [rememberKey, setRememberKey] = useState(false);
  /** Dienst, für den der Schlüssel im Feld gilt */
  const [keyFor, setKeyFor] = useState('');
  const [keyCleared, setKeyCleared] = useState(false);
  const [existing, setExisting] = useState<AiSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void loadAiSettings().then((s) => {
      if (!s) return;
      setExisting(s);
      setProvider(s.provider);
      setBaseUrl(s.baseUrl || DEFAULT_OPENAI_URL);
      setModel(s.model);
      setApiKey(s.apiKey);
      setKeyFor(s.keyFor ?? keyDestination(s));
      setRememberKey(s.rememberKey !== false);
    });
  }, []);

  // Wechselt der Dienst (Anbieter oder Rechner der Adresse), gilt der Schlüssel nicht mehr: Er würde
  // sonst unbemerkt (das Feld ist verdeckt) an den neuen Dienst gesendet.
  const dest = keyDestination({ provider, baseUrl });
  useEffect(() => {
    if (apiKey && keyFor && keyFor !== dest) {
      setApiKey('');
      setKeyFor('');
      setKeyCleared(true);
    }
  }, [dest, apiKey, keyFor]);

  const current = (): AiSettings => ({
    provider,
    baseUrl: baseUrl.trim(),
    model: model.trim(),
    apiKey: apiKey.trim(),
    rememberKey,
    keyFor: apiKey.trim() ? dest : undefined,
  });
  const valid = model.trim() && (provider === 'anthropic' ? apiKey.trim() : /^https?:\/\//.test(baseUrl.trim()));

  const test = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const answer = await aiText(current(), {
        system: t('Antworte knapp.'),
        user: t('Antworte nur mit dem Wort OK.'),
        effort: 'low',
        maxTokens: 2000,
      });
      setStatus({
        ok: true,
        text: t('Verbindung steht. Antwort: {0}', [answer.trim().slice(0, 60) || '–']),
      });
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    await saveAiSettings(current());
    toast(t('KI-Dienst gespeichert'), 'success');
    close();
  };

  return (
    <>
      <ModalHeader title={t('KI-Assistenz')} onClose={close} />
      <div className="modal-body ai-settings">
        <p className="small">
          {t(
            'Optional: Ein Sprachmodell kann Codes vorschlagen, passende Stellen für einen Code vorschlagen und Definitionen oder Fallzusammenfassungen entwerfen. Jeder Vorschlag wird von Ihnen geprüft, bevor er übernommen wird.',
          )}
        </p>
        <div className="enc-warning small">
          <ShieldAlert size={15} />
          <div>
            {t(
              'Dabei verlassen Textstellen den Browser. Bevorzugen Sie einen Dienst auf dem eigenen Rechner (z. B. Ollama, LM Studio) oder den Ihrer Hochschule. Die Einstellungen und der Schlüssel bleiben nur auf diesem Gerät.',
            )}
          </div>
        </div>
        <fieldset className="ai-provider">
          <legend className="field-label">{t('Dienst')}</legend>
          <label className="check">
            <input
              type="radio"
              name="ai-provider"
              checked={provider === 'openai'}
              onChange={() => {
                setProvider('openai');
                if (model === DEFAULT_MODELS.anthropic) setModel(DEFAULT_MODELS.openai);
              }}
            />
            <span>{t('OpenAI-kompatible Schnittstelle (Ollama, LM Studio, vLLM, Hochschul-Dienst, OpenAI)')}</span>
          </label>
          <label className="check">
            <input
              type="radio"
              name="ai-provider"
              checked={provider === 'anthropic'}
              onChange={() => {
                setProvider('anthropic');
                if (model === DEFAULT_MODELS.openai || !model) setModel(DEFAULT_MODELS.anthropic);
              }}
            />
            <span>{t('Anthropic (Claude)')}</span>
          </label>
        </fieldset>
        {provider === 'openai' && (
          <>
            <label className="field-label" htmlFor="ai-url">
              {t('Adresse (bis einschließlich /v1)')}
            </label>
            <input id="ai-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={DEFAULT_OPENAI_URL} />
            <p className="small muted">
              {t('Ollama: Adresse http://localhost:11434/v1; Ollama muss Anfragen von dieser Seite erlauben (Umgebungsvariable OLLAMA_ORIGINS).')}
            </p>
          </>
        )}
        <label className="field-label" htmlFor="ai-model">
          {t('Modell')}
        </label>
        <input id="ai-model" value={model} onChange={(e) => setModel(e.target.value)} placeholder={DEFAULT_MODELS[provider]} />
        <label className="field-label" htmlFor="ai-key">
          {provider === 'anthropic' ? t('API-Schlüssel') : t('API-Schlüssel (falls nötig)')}
        </label>
        <input
          id="ai-key"
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => {
            setApiKey(e.target.value);
            setKeyFor(dest);
            setKeyCleared(false);
          }}
        />
        {keyCleared && !apiKey && <p className="small muted">{t('Der bisherige Schlüssel gehört zu einem anderen Dienst und wurde aus dem Feld entfernt. Geben Sie bei Bedarf den Schlüssel für diesen Dienst ein.')}</p>}
        {apiKey.trim() && (
          <label className="check small">
            <input type="checkbox" checked={rememberKey} onChange={(e) => setRememberKey(e.target.checked)} />
            <span>{t('Schlüssel auf diesem Gerät speichern (nicht an gemeinsam genutzten Rechnern; sonst gilt er nur, bis der Tab geschlossen wird)')}</span>
          </label>
        )}
        {status && <p className={`small ${status.ok ? 'ok-text' : 'form-error'}`}>{status.text}</p>}
      </div>
      <div className="modal-footer">
        {existing && (
          <button
            className="danger-outline"
            onClick={async () => {
              await saveAiSettings(null);
              toast(t('KI-Assistenz ausgeschaltet'), 'info');
              close();
            }}
          >
            {t('Ausschalten')}
          </button>
        )}
        <span className="spacer" />
        <button onClick={() => void test()} disabled={!valid || busy}>
          <PlugZap size={14} /> {busy ? t('Prüfe …') : t('Verbindung testen')}
        </button>
        <button className="primary" onClick={() => void save()} disabled={!valid}>
          <Sparkles size={14} /> {t('Speichern')}
        </button>
      </div>
    </>
  );
}
