import { loadScript } from './loadScript';
import { getGoogleConfig, pickerConfigured } from './config';
import { getToken } from './auth';
import { t, getLang } from '../../i18n';

/**
 * Google-Dateiauswahl (Picker). Wird benötigt, um für QualiCode Dateien zu
 * öffnen, die andere freigegeben haben: Durch die Auswahl erhält die App (mit
 * dem Bereich drive.file) Zugriff genau auf diese Datei.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Gapi = { load(name: string, cb: () => void): void };

export async function pickDriveFile(opts: { fileId?: string; title?: string } = {}): Promise<{ id: string; name: string } | null> {
  const cfg = getGoogleConfig();
  if (!pickerConfigured(cfg)) throw new Error(t("Für die Google-Dateiauswahl werden API-Schlüssel und Projektnummer benötigt (Einstellungen)."));
  const token = await getToken(true);
  await loadScript('https://apis.google.com/js/api.js');
  const gapi = (window as unknown as { gapi: Gapi }).gapi;
  await new Promise<void>((resolve) => gapi.load('picker', () => resolve()));
  const g = (window as any).google;
  const picker = g.picker;
  return new Promise((resolve) => {
    const own = new picker.DocsView(picker.ViewId.DOCS).setMimeTypes('application/json').setMode(picker.DocsViewMode.LIST);
    const shared = new picker.DocsView(picker.ViewId.DOCS)
      .setMimeTypes('application/json')
      .setOwnedByMe(false)
      .setMode(picker.DocsViewMode.LIST);
    if (opts.fileId) {
      own.setFileIds(opts.fileId);
      shared.setFileIds(opts.fileId);
    }
    const builder = new picker.PickerBuilder()
      .setAppId(cfg.appId)
      .setOAuthToken(token)
      .setDeveloperKey(cfg.apiKey)
      .setLocale(getLang())
      .setTitle(opts.title ?? t('QualiCode-Projekt (.qcproj) auswählen'))
      .addView(opts.fileId ? shared : own)
      .addView(opts.fileId ? own : shared)
      .setCallback((data: any) => {
        const action = data[picker.Response.ACTION];
        if (action === picker.Action.PICKED) {
          const doc = data[picker.Response.DOCUMENTS][0];
          resolve({ id: doc[picker.Document.ID], name: doc[picker.Document.NAME] });
        } else if (action === picker.Action.CANCEL) resolve(null);
      });
    builder.build().setVisible(true);
  });
}
