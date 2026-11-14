import { MessagesSquare, Tags, Plus } from 'lucide-react';
import { listSpeakers, speakerRanges } from '../../model/speakers';
import { addCode } from '../../model/projectOps';
import { useStore, update, updateSetting, setGlobalPref, toast } from '../../store/store';
import * as A from '../../store/actions';
import { openModal, ModalHeader } from '../common/modal';
import { pickCode, ROOT_CHOICE } from '../common/CodePicker';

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
    if (asNew) {
      update(`Code „Sprecher ${label}“ angelegt`, (p) => {
        codeId = addCode(p, { name: `Sprecher ${label}`, description: `Alle Beiträge mit der Kennung „${label}:“ (automatisch codiert).` }).id;
      });
    } else {
      const picked = await pickCode({ title: `Beiträge von „${label}“ codieren mit …`, confirmLabel: 'Codieren' });
      if (!picked || picked === ROOT_CHOICE) return;
      codeId = picked;
    }
    if (!codeId) return;
    const n = A.applyCodeToRanges(codeId, ranges);
    toast(`${n} Beiträge von „${label}“ codiert`, 'success', { undo: true });
  };

  return (
    <>
      <ModalHeader title="Sprecher" onClose={close} />
      <div className="modal-body" style={{ width: 'min(720px, 92vw)' }}>
        {speakers.length === 0 ? (
          <p className="muted">
            Keine Sprecherkennungen gefunden. Erkannt werden Absätze, die mit einer Kennung und Doppelpunkt beginnen, z. B. <code>I:</code>,{' '}
            <code>B:</code>, <code>B2:</code>, <code>Interviewerin:</code> oder <code>Anna:</code> (auch nach einer Zeitmarke wie{' '}
            <code>#00:01:23-4#</code>). Andere Kennungen zählen, sobald sie mindestens zweimal in einem Dokument vorkommen.
          </p>
        ) : (
          <>
            <p className="small muted">
              Beiträge der Interviewenden lassen sich in der Textsuche ausblenden und im Dokument abblenden. Die Rolle wird mit dem
              Projekt geteilt.
            </p>
            <table className="speaker-table">
              <thead>
                <tr>
                  <th>Kennung</th>
                  <th>Rolle</th>
                  <th className="num">Dokumente</th>
                  <th className="num">Beiträge</th>
                  <th className="num">Wörter</th>
                  <th>Beiträge codieren</th>
                </tr>
              </thead>
              <tbody>
                {speakers.map((s) => (
                  <tr key={s.label}>
                    <td className="label">{s.label}:</td>
                    <td>
                      <select value={s.interviewer ? 'i' : 'r'} onChange={(e) => setRole(s.label, e.target.value === 'i')} aria-label={`Rolle von ${s.label}`}>
                        <option value="i">Interviewer/in</option>
                        <option value="r">Befragte/r</option>
                      </select>
                    </td>
                    <td className="num">{s.documents}</td>
                    <td className="num">{s.contributions}</td>
                    <td className="num">{s.words.toLocaleString('de-DE')}</td>
                    <td>
                      <span className="row-gap-sm">
                        <button className="small" onClick={() => void codeSpeaker(s.label, true)} title={`Neuen Code „Sprecher ${s.label}“ anlegen und alle Beiträge codieren`}>
                          <Plus size={13} /> neuer Code
                        </button>
                        <button className="small" onClick={() => void codeSpeaker(s.label, false)} title="Mit einem vorhandenen Code codieren">
                          <Tags size={13} /> Code …
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <label className="check">
              <input type="checkbox" checked={dim} onChange={(e) => setGlobalPref('dimInterviewer', e.target.checked)} />
              <span>Beiträge der Interviewenden im Dokument abblenden</span>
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
