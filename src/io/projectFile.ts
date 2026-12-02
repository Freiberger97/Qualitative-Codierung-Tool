import type { Project } from '../model/types';
import { assertProjectShape, sanitizeProject } from '../model/projectOps';
import { uid } from '../model/ids';
import { t } from '../i18n';

/** Natives Projektformat (.qcproj): JSON mit Kennung und Version. */

export const PROJECT_FILE_EXT = '.qcproj';

interface ProjectFile {
  format: 'qualicode-project';
  version: number;
  exportedAt: string;
  project: Project;
}

export function serializeProject(project: Project): string {
  const file: ProjectFile = {
    format: 'qualicode-project',
    version: 1,
    exportedAt: new Date().toISOString(),
    project,
  };
  return JSON.stringify(file);
}

/**
 * Liest eine Projektdatei. Mit `newId` erhält das Projekt eine neue ID, damit
 * ein Import kein bestehendes Projekt überschreibt.
 */
export function parseProjectFile(text: string, newId = false): Project {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(t("Die Datei ist keine gültige Projektdatei (kein JSON)."));
  }
  const obj = data as Partial<ProjectFile> & Partial<Project>;
  const project = (obj.format === 'qualicode-project' ? obj.project : obj) as Project | undefined;
  if (!project || typeof project !== 'object' || !('codes' in project) || !('documents' in project)) {
    throw new Error(t("Die Datei enthält kein QualiCode-Projekt."));
  }
  assertProjectShape(project);
  const p = sanitizeProject(structuredClone(project));
  if (newId || typeof p.id !== 'string' || !p.id) p.id = uid();
  return p;
}
