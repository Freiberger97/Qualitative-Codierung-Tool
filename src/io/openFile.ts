import { t } from '../i18n';
import type { Project } from '../model/types';
import { parseProjectFile } from './projectFile';
import { openSealed } from './secure';

export const PROJECT_ACCEPT = '.qcproj,.json,.qdpx';

/** Öffnet eine Projektdatei (.qcproj / .json / REFI-QDA .qdpx). */
export async function readProjectFile(file: File): Promise<{ project: Project; warnings: string[] }> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.qdpx')) {
    const { importQdpx } = await import('./refi');
    const res = importQdpx(new Uint8Array(await file.arrayBuffer()));
    if (res.project.name === t('Importiertes Projekt')) res.project.name = file.name.replace(/\.qdpx$/i, '');
    return res;
  }
  // verschlüsselte Projektdatei: LockedError, bis das Passwort eingegeben ist
  return { project: parseProjectFile(await openSealed(await file.text()), false), warnings: [] };
}
