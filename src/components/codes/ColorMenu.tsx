import { useState } from 'react';
import { EXTENDED_PALETTE } from '../../model/colors';
import type { ID } from '../../model/types';
import { setCodesColor } from '../../store/actions';
import { openMenu } from '../common/Menu';
import { useStore } from '../../store/store';
import { t } from '../../i18n';

function ColorGrid({ ids, close }: { ids: ID[]; close: () => void }) {
  const code = useStore((s) => s.project?.codes[ids[0]]);
  const [cascade, setCascade] = useState(false);
  if (!code) return null;
  const many = ids.length > 1;
  return (
    <div className="color-menu" onClick={(e) => e.stopPropagation()}>
      <div className="color-grid">
        {EXTENDED_PALETTE.map((c) => (
          <button
            key={c}
            className={`color-cell ${!many && code.color.toLowerCase() === c ? 'current' : ''}`}
            style={{ background: c }}
            title={c}
            aria-label={t("Farbe {0}", [c])}
            onClick={() => {
              setCodesColor(ids, c, cascade);
              close();
            }}
          />
        ))}
      </div>
      <label className="color-custom">
        <input type="color" value={code.color} onChange={(e) => setCodesColor(ids, e.target.value, cascade)} />
        <span>{t("Eigene Farbe …")}</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={cascade} onChange={(e) => setCascade(e.target.checked)} />
        <span>{t("Auch für alle Subcodes")}</span>
      </label>
    </div>
  );
}

/** Farbwahl für einen oder mehrere Codes */
export function openColorMenu(id: ID | ID[], x: number, y: number) {
  const ids = Array.isArray(id) ? id : [id];
  openMenu({ x, y }, [
    { header: ids.length > 1 ? t("Farbe für {0} Codes", [ids.length]) : t("Farbe") },
    { custom: (close) => <ColorGrid ids={ids} close={close} /> },
  ]);
}
