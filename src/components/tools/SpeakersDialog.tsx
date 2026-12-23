import { MessagesSquare, Tags, Plus } from 'lucide-react';
import { listSpeakers, speakerRanges } from '../../model/speakers';
import { addCode } from '../../model/projectOps';
import { useStore, update, updateSetting, setGlobalPref, toast } from '../../store/store';
import * as A from '../../store/actions';
import { openModal, ModalHeader } from '../common/modal';
import { pickCode, ROOT_CHOICE } from '../common/CodePicker';
import { t, locale } from '../../i18n';

function SpeakersBody({ close }: { close: () => void }) {
  const project = useStore((s) => s.project)!;
  const dim = useStore((s) => s.dimInterviewer);
  const speakers = listSpeakers(project);

  const setRole = (label: string, interviewer: boolean) =>
    updateSetting((d) => {
      d.speakerRoles = { ...(d.speakerRoles ?? {}), [label]: interviewer ? 'interviewer' : 'respondent' };
    });

  const codeSpeaker = async (label: string, asNew: boolean) => {
    const ranges = speakerRanges(project, label);
    let codeId: string | null = null;
    // Doppelklick oder zweiter Aufruf: denselben Code weiterverwenden statt einen gleichnamigen anzulegen
    const existing = Object.values(useStore.getState().project!.codes).find((c) => !c.parentId && c.name === `Sprecher ${label}`);
    if (asNew && existing) codeId = existing.id;
    else if (asNew) {
      update(t("Code „Sprecher {0}“ angelegt", [label]), (p) => {
        codeId = addCode(p, { name: `Sprecher ${label}`, description: t("Alle Beiträge mit der Kennung „{0}:“ (automatisch codiert).", [label]) }).id;
      });
    } else {
      const picked = await pickCode({ title: t("Beiträge von „{0}“ codieren mit …", [label]), confirmLabel: t("Codieren") });
      if (!picked || picked === ROOT_CHOICE) return;
      codeId = picked;
    }
    if (!codeId) return;
    const n = A.applyCodeToRanges(codeId, ranges);
    toast(t("{0} Beiträge von „{1}“ codiert", [n, label]), 'success', { undo: true });
  };

  return (
    <>
      <ModalHeader title={t("Sprecher")} onClose={close} />
      <div className="modal-body speakers">
        {speakers.length === 0 ? (
          <p className="muted">
            {t("Keine Sprecherkennungen gefunden. Erkannt werden Absätze, die mit einer Kennung und Doppelpunkt beginnen, z. B.")}{' '} <code>I:</code>,{' '}
            <code>B:</code>, <code>B2:</code>, <code>{t("Interviewerin:")}</code> {t("oder")}{' '} <code>{t("Anna:")}</code> {t("(auch nach einer Zeitmarke wie")}{' '}
            <code>#00:01:23-4#</code>{t("). Andere Kennungen zählen, sobald sie mindestens zweimal in einem Dokument vorkommen.")}
          </p>
        ) : (
          <>
            <p className="small muted">
              {t("Beiträge der Interviewenden lassen sich in der Textsuche ausblenden und im Dokument abblenden. Die Rolle wird mit dem Projekt geteilt.")}
            </p>
            <div className="table-scroll" tabIndex={0} aria-label={t("Sprecher")} role="group">
            <table className="speaker-table">
              <thead>
                <tr>
                  <th>{t("Kennung")}</th>
                  <th>{t("Rolle")}</th>
                  <th className="num">{t("Dokumente")}</th>
                  <th className="num">{t("Beiträge")}</th>
                  <th className="num">{t("Wörter")}</th>
                  <th>{t("Beiträge codieren")}</th>
                </tr>
              </thead>
              <tbody>
                {speakers.map((s) => (
                  <tr key={s.label}>
                    <td className="label">{s.label}:</td>
                    <td>
                      <select value={s.interviewer ? 'i' : 'r'} onChange={(e) => setRole(s.label, e.target.value === 'i')} aria-label={t("Rolle von {0}", [s.label])}>
                        <option value="i">{t("Interviewer/in")}</option>
                        <option value="r">{t("Befragte/r")}</option>
                      </select>
                    </td>
                    <td className="num">{s.documents}</td>
                    <td className="num">{s.contributions}</td>
                    <td className="num">{s.words.toLocaleString(locale())}</td>
                    <td>
                      <span className="row-gap-sm">
                        <button className="small" onClick={() => void codeSpeaker(s.label, true)} title={t("Neuen Code „Sprecher {0}“ anlegen und alle Beiträge codieren", [s.label])}>
                          <Plus size={13} /> {t("neuer Code")}
                        </button>
                        <button className="small" onClick={() => void codeSpeaker(s.label, false)} title={t("Mit einem vorhandenen Code codieren")}>
                          <Tags size={13} /> {t("Code …")}
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <label className="check">
              <input type="checkbox" checked={dim} onChange={(e) => setGlobalPref('dimInterviewer', e.target.checked)} />
              <span>{t("Beiträge der Interviewenden im Dokument abblenden")}</span>
            </label>
          </>
        )}
      </div>
    </>
  );
}

export function showSpeakersDialog() {
  void openModal<void>((close) => <SpeakersBody close={() => close(null)} />);
}

export const SpeakersIcon = MessagesSquare;
