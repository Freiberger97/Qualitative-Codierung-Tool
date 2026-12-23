import { useState } from 'react';
import type { Project } from '../../model/types';
import type { TaguetteProjectInfo } from '../../io/taguette';
import { openModal, ModalHeader } from '../common/modal';
import { getSql } from '../../io/sqlite';
import { downloadBlob, safeFilename, dateStamp } from '../../io/download';
import { toast, useStore } from '../../store/store';
import { t, tn } from '../../i18n';

interface Choice {
  projectId: number;
  separator: string | null;
}

const SEPARATORS: { value: string; label: string }[] = [
  { value: '.', label: t("Punkt – „Arbeit.Zeit“ (Taguette-Konvention)") },
  { value: '/', label: t("Schrägstrich – „Arbeit/Zeit“") },
  { value: '::', label: t("Doppelpunkt – „Arbeit::Zeit“") },
  { value: '', label: t("Keine Hierarchie (Tags flach übernehmen)") },
];

function TaguetteDialog({ projects, close }: { projects: TaguetteProjectInfo[]; close: (v: Choice | null) => void }) {
  const [projectId, setProjectId] = useState(projects[0].id);
  const [sep, setSep] = useState('.');
  return (
    <>
      <ModalHeader title={t("Taguette-Projekt importieren")} onClose={() => close(null)} />
      <div className="modal-body">
        {projects.length > 1 ? (
          <>
            <div className="field-label" id="tg-projects">{t("Die Datei enthält mehrere Projekte – welches importieren?")}</div>
            <div className="choice-list compact" role="radiogroup" aria-labelledby="tg-projects">
              {projects.map((p) => (
                <label key={p.id} className={`choice radio ${projectId === p.id ? 'active' : ''}`}>
                  <input type="radio" name="tg-project" checked={projectId === p.id} onChange={() => setProjectId(p.id)} />
                  <span>
                    <strong>{p.name}</strong>
                    <span className="muted small">
                      {' '}
                      · {tn("{0} Dokument", "{0} Dokumente", p.documents)} · {tn("{0} Tag", "{0} Tags", p.tags)} · {tn("{0} Markierung", "{0} Markierungen", p.highlights)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </>
        ) : (
          <p>
            <strong>{projects[0].name}</strong>
            <br />
            <span className="muted small">
              {tn("{0} Dokument", "{0} Dokumente", projects[0].documents)} · {tn("{0} Tag", "{0} Tags", projects[0].tags)} · {tn("{0} Markierung", "{0} Markierungen", projects[0].highlights)}
            </span>
          </p>
        )}
        <label className="field-label" htmlFor="tg-separator">{t("Tag-Hierarchie erkennen")}</label>
        <select id="tg-separator" value={sep} onChange={(e) => setSep(e.target.value)}>
          {SEPARATORS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <p className="muted small">
          {t("Taguette kennt nur Tag-Namen. Enthält ein Name das Trennzeichen, wird daraus eine Ebene im Codesystem – z. B. wird „Arbeit.Zeit“ zum Subcode „Zeit“ unter „Arbeit“. Tag-Beschreibungen werden als Definitionen übernommen.")}
        </p>
      </div>
      <div className="modal-footer">
        <button onClick={() => close(null)}>{t("Abbrechen")}</button>
        <button className="primary" onClick={() => close({ projectId, separator: sep || null })}>
          {t("Importieren")}
        </button>
      </div>
    </>
  );
}

/** Liest eine Taguette-Datei (.sqlite3) nach Rückfrage (Projekt, Trennzeichen) als neues Projekt ein. */
export async function readTaguetteFile(file: File): Promise<{ project: Project; warnings: string[] } | null> {
  const [{ listTaguetteProjects, importTaguette }, SQL] = await Promise.all([import('../../io/taguette'), getSql()]);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const projects = listTaguetteProjects(SQL, bytes);
  if (!projects.length) throw new Error(t("Die Taguette-Datei enthält kein Projekt."));
  const choice = await openModal<Choice>((close) => <TaguetteDialog projects={projects} close={close} />);
  if (!choice) return null;
  return importTaguette(SQL, bytes, { projectId: choice.projectId, separator: choice.separator });
}

/** Exportiert das aktuelle Projekt als Taguette-Datenbank. */
export async function exportTaguetteFile() {
  const project = useStore.getState().project;
  if (!project) return;
  try {
    const [{ exportTaguette }, SQL] = await Promise.all([import('../../io/taguette'), getSql()]);
    const { bytes, lost } = exportTaguette(SQL, project);
    downloadBlob(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/vnd.sqlite3' }), `${dateStamp()}_${safeFilename(project.name)}.sqlite3`);
    toast(
      lost.length
        ? t("Taguette-Datei exportiert. Nicht übertragbar: {0}.", [lost.join(', ')])
        : t("Taguette-Datei exportiert – in Taguette über „Projekt importieren“ öffnen."),
      'success',
      { ms: 7000 },
    );
  } catch (e) {
    console.error(e);
    toast(t("Export fehlgeschlagen: {0}", [(e as Error).message]), 'error');
  }
}
