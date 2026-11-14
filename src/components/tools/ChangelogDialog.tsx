import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { sortedChanges } from '../../model/changelog';
import { coderName } from '../../model/coders';
import { useStore } from '../../store/store';
import { openModal, ModalHeader } from '../common/modal';
import { CoderBadge } from '../collab/CoderMenu';
import { t, locale } from '../../i18n';

function ChangelogBody({ close }: { close: () => void }) {
  const project = useStore((s) => s.project)!;
  const [who, setWho] = useState('');
  const [q, setQ] = useState('');
  const all = useMemo(() => sortedChanges(project), [project]);
  const people = useMemo(() => Array.from(new Set(all.map((e) => e.by))), [all]);
  const query = q.trim().toLowerCase();
  const list = all.filter((e) => (!who || e.by === who) && (!query || e.label.toLowerCase().includes(query)));
  let lastDay = '';
  return (
    <>
      <ModalHeader title={t("Änderungsverlauf")} onClose={close} />
      <div className="modal-body changelog" style={{ width: 'min(720px, 92vw)' }}>
        <div className="row-gap-sm changelog-filters">
          <select value={who} onChange={(e) => setWho(e.target.value)} aria-label={t("Person")}>
            <option value="">{t("Alle Personen")}</option>
            {people.map((id) => (
              <option key={id} value={id}>
                {coderName(project, id)}
              </option>
            ))}
          </select>
          <div className="search-box inline">
            <Search size={14} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Änderungen durchsuchen …")} />
          </div>
        </div>
        {list.length === 0 ? (
          <p className="muted">{t("Noch keine Änderungen aufgezeichnet.")}</p>
        ) : (
          <ol className="changelog-list">
            {list.map((e) => {
              const d = new Date(e.at);
              const day = d.toLocaleDateString(locale(), { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
              const head = day !== lastDay ? <li className="changelog-day" key={`d-${day}`}>{day}</li> : null;
              lastDay = day;
              return [
                head,
                <li key={e.id} className="changelog-item">
                  <span className="muted small time">{d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}</span>
                  <CoderBadge project={project} id={e.by} withName />
                  <span className="what">
                    {e.label}
                    {e.count > 1 && <span className="muted small"> ({e.count}×)</span>}
                  </span>
                </li>,
              ];
            })}
          </ol>
        )}
        <p className="small muted">
          {t("Aufgezeichnet werden die letzten 500 Änderungen aller Beteiligten (gleichartige Änderungen innerhalb von zwei Minuten zusammengefasst). Frühere Stände stellen Sie über „Sicherungen“ wieder her.")}
        </p>
      </div>
    </>
  );
}

export function showChangelog() {
  void openModal<void>((close) => <ChangelogBody close={() => close(null)} />);
}
