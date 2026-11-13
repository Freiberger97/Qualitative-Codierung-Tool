import { useState } from 'react';
import { EXTENDED_PALETTE } from '../../model/colors';
import type { ID } from '../../model/types';
import { setCodeColor } from '../../store/actions';
import { openMenu } from '../common/Menu';
import { useStore } from '../../store/store';

function ColorGrid({ id, close }: { id: ID; close: () => void }) {
  const code = useStore((s) => s.project?.codes[id]);
  const [cascade, setCascade] = useState(false);
  if (!code) return null;
  return (
    <div className="color-menu" onClick={(e) => e.stopPropagation()}>
      <div className="color-grid">
        {EXTENDED_PALETTE.map((c) => (
          <button
            key={c}
            className={`color-cell ${code.color.toLowerCase() === c ? 'current' : ''}`}
            style={{ background: c }}
            title={c}
            aria-label={`Farbe ${c}`}
            onClick={() => {
              setCodeColor(id, c, cascade);
              close();
            }}
          />
        ))}
      </div>
      <label className="color-custom">
        <input type="color" value={code.color} onChange={(e) => setCodeColor(id, e.target.value, cascade)} />
        <span>Eigene Farbe …</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={cascade} onChange={(e) => setCascade(e.target.checked)} />
        <span>Auch für alle Subcodes</span>
      </label>
    </div>
  );
}

export function openColorMenu(id: ID, x: number, y: number) {
  openMenu({ x, y }, [{ header: 'Farbe' }, { custom: (close) => <ColorGrid id={id} close={close} /> }]);
}
