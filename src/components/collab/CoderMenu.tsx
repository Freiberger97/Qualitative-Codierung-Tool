import { useState } from 'react';
import { EyeOff, Eye, UserRound, UserCheck, Scale, ArrowRightLeft } from 'lucide-react';
import type { ID, Project } from '../../model/types';
import { initials, coderName, UNASSIGNED } from '../../model/coders';
import { codersWithCounts } from '../../model/agreement';
import { useStore, setCoderFilter, setView } from '../../store/store';
import * as A from '../../store/actions';
import { getCoderIdentity } from '../../io/participant';
import { openMenuAt, type MenuItem } from '../common/Menu';
import { promptDialog } from '../common/modal';
import { t, tn } from '../../i18n';

/** Farbiges Kürzel einer Person. */
export function CoderBadge({ project, id, withName = false }: { project: Project; id: ID | undefined; withName?: boolean }) {
  const c = id ? project.coders?.[id] : undefined;
  const name = coderName(project, id);
  return (
    <span className="coder-badge" title={t("Codiert von {0}", [name])}>
      <span className="coder-initials" style={{ background: c?.color ?? '#9aa1ab' }}>
        {c ? initials(c.name) : '–'}
      </span>
      {withName && <span className="coder-name">{name}</span>}
    </span>
  );
}

export async function askMyName(): Promise<boolean> {
  const me = getCoderIdentity();
  const name = await promptDialog({
    title: t("Ihr Name"),
    label: t("Unter diesem Namen werden Ihre Codierungen gespeichert und anderen angezeigt (auch für gemeinsame Ordner)."),
    initial: me.name,
    placeholder: t("z. B. Anna Müller"),
  });
  if (!name?.trim()) return false;
  A.setMyName(name);
  return true;
}

/** Chip in der Kopfzeile: eigene Identität und Sichtbarkeit der Codierungen. */
export function CoderChip() {
  const project = useStore((s) => s.project)!;
  const filter = useStore((s) => s.coderFilter);
  const [, force] = useState(0);
  const me = getCoderIdentity();
  const myCoder = project.coders?.[me.id];
  const coders = codersWithCounts(project);
  const others = coders.filter((c) => c.id !== me.id);
  const onlyMine = !!filter && filter.length === 1 && filter[0] === me.id;

  const open = (el: HTMLElement) => {
    const items: MenuItem[] = [
      { header: t("Sie codieren als") },
      {
        label: me.name ? t("{0} – Namen ändern …", [me.name]) : t("Namen eintragen …"),
        icon: <UserRound size={15} />,
        onClick: async () => {
          await askMyName();
          force((x) => x + 1);
        },
      },
      { divider: true },
      { header: t("Sichtbare Codierungen") },
      {
        label: t("{0}Alle Personen", [!filter ? '✓ ' : '']),
        icon: <Eye size={15} />,
        onClick: () => setCoderFilter(null),
      },
      {
        label: t("{0}Nur meine (unabhängig codieren)", [onlyMine ? '✓ ' : '']),
        icon: <EyeOff size={15} />,
        onClick: () => setCoderFilter([me.id]),
      },
      ...others.map(
        (c) =>
          ({
            label: t("{0}Nur {1} ({2})", [filter?.length === 1 && filter[0] === c.id ? '✓ ' : '', coderName(project, c.id === UNASSIGNED ? undefined : c.id), c.count]),
            icon: <UserCheck size={15} />,
            onClick: () => setCoderFilter([c.id]),
          }) as MenuItem,
      ),
      { divider: true },
      { label: t("Intercoder-Übereinstimmung …"), icon: <Scale size={15} />, onClick: () => setView('agreement') },
    ];
    const unassigned = coders.find((c) => c.id === UNASSIGNED);
    if (unassigned)
      items.push({
        label: tn("{0} Codierung ohne Zuordnung mir zuweisen", "{0} Codierungen ohne Zuordnung mir zuweisen", unassigned.count),
        icon: <ArrowRightLeft size={15} />,
        onClick: async () => {
          if (!me.name && !(await askMyName())) return;
          A.reassignCodings(UNASSIGNED, getCoderIdentity().id);
          // eigenen Eintrag sicherstellen
          A.setMyName(getCoderIdentity().name);
        },
      });
    openMenuAt(el, items, 'right');
  };

  return (
    <button
      className={`coder-chip ${filter ? 'filtered' : ''}`}
      onClick={(e) => open(e.currentTarget)}
      title={
        (me.name ? t('Sie codieren als {0}', [me.name]) : t('Noch kein Name eingetragen')) +
        '\n' +
        (filter ? t('Sichtbar: nur {0}', [filter.map((f) => coderName(project, f, me)).join(', ')]) : t('Sichtbar: Codierungen aller Personen'))
      }
      aria-label={t("Codierende Person und Sichtbarkeit")}
    >
      <span className="coder-initials" style={{ background: myCoder?.color ?? '#9aa1ab' }}>
        {me.name ? initials(me.name) : '?'}
      </span>
      {filter && (
        <span className="coder-filter-label">
          <EyeOff size={12} /> {onlyMine ? t("nur meine") : t('gefiltert')}
        </span>
      )}
    </button>
  );
}
