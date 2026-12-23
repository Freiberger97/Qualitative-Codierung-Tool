import { useEffect, useMemo, useRef, useState } from 'react';
import { Network, ZoomIn, ZoomOut, Maximize, Download, ChevronsUpDown } from 'lucide-react';
import type { ID } from '../../model/types';
import { useStore, select, toggleCollapsed, setCollapsedAll } from '../../store/store';
import { useProject, useFrequencies, treeIndex, codePreorder } from '../../store/derived';
import { childrenOf } from '../../model/codeTree';
import { contrastText } from '../../model/colors';
import { downloadText, exportName } from '../../io/download';
import { openCodeMenu } from '../codes/codeMenu';
import { t } from '../../i18n';

interface Node {
  id: ID;
  name: string;
  color: string;
  depth: number;
  x: number;
  y: number;
  w: number;
  total: number;
  hasChildren: boolean;
  collapsed: boolean;
  parent?: Node;
}

const ROW_H = 34;
const COL_GAP = 56;
const NODE_H = 26;

function textWidth(s: string, bold: boolean): number {
  // grobe Schätzung ohne DOM-Messung
  return Math.min(260, Math.max(60, s.length * (bold ? 7.6 : 7) + 34));
}

/** Code-Landkarte: das Kategoriensystem als Baumdiagramm. */
export function CodeMapView() {
  const project = useProject();
  const freqs = useFrequencies();
  const collapsed = useStore((s) => s.collapsed);
  const selection = useStore((s) => s.selection);
  const [zoom, setZoom] = useState(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  // React meldet „wheel“ passiv an – preventDefault bliebe wirkungslos, und der Browser vergrößerte die ganze Seite mit
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => Math.min(2.5, Math.max(0.3, z - e.deltaY * 0.002)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const [showCounts, setShowCounts] = useState(true);
  const svgRef = useRef<SVGSVGElement>(null);
  const selectedId = selection?.kind === 'code' ? selection.id : null;

  const { nodes, width, height } = useMemo(() => {
    const idx = treeIndex(project.codes);
    const nodes: Node[] = [];
    // Spaltenbreite je Ebene = breitester Knoten dieser Ebene
    const colWidth: number[] = [];
    const measure = (parentId: ID | null, depth: number) => {
      for (const c of childrenOf(idx, parentId)) {
        colWidth[depth] = Math.max(colWidth[depth] ?? 0, textWidth(c.name, depth === 0) + (showCounts ? 26 : 0));
        if (!collapsed[c.id]) measure(c.id, depth + 1);
      }
    };
    measure(null, 0);
    const colX: number[] = [];
    let acc = 20;
    for (let d = 0; d < colWidth.length; d++) {
      colX[d] = acc;
      acc += colWidth[d] + COL_GAP;
    }
    let leaf = 0;
    const place = (parentId: ID | null, depth: number, parent?: Node): Node[] => {
      const out: Node[] = [];
      for (const c of childrenOf(idx, parentId)) {
        const kids = childrenOf(idx, c.id);
        const isCollapsed = !!collapsed[c.id] && kids.length > 0;
        const node: Node = {
          id: c.id,
          name: c.name,
          color: c.color,
          depth,
          x: colX[depth],
          y: 0,
          w: textWidth(c.name, depth === 0) + (showCounts ? 26 : 0),
          total: freqs.get(c.id)?.total ?? 0,
          hasChildren: kids.length > 0,
          collapsed: isCollapsed,
          parent,
        };
        nodes.push(node);
        const childNodes = isCollapsed ? [] : place(c.id, depth + 1, node);
        if (childNodes.length) node.y = (childNodes[0].y + childNodes[childNodes.length - 1].y) / 2;
        else node.y = 20 + leaf++ * ROW_H + NODE_H / 2;
        out.push(node);
      }
      return out;
    };
    place(null, 0);
    return { nodes, width: acc + 20, height: Math.max(200, leaf * ROW_H + 40) };
  }, [project.codes, collapsed, freqs, showCounts]);

  const maxTotal = Math.max(1, ...nodes.map((n) => n.total));

  const exportSvg = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(width));
    clone.setAttribute('height', String(height));
    clone.removeAttribute('style');
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent =
      'text{font-family:Segoe UI,Arial,sans-serif;font-size:12.5px}.lbl-0{font-weight:700}.link{fill:none;stroke:#b7bec9;stroke-width:1.5}.count{font-size:10.5px}';
    clone.insertBefore(style, clone.firstChild);
    // CSS-Variablen für die eigenständige Datei durch feste Farben ersetzen
    const xml = new XMLSerializer()
      .serializeToString(clone)
      .replace(/var\(--panel\)/g, '#ffffff')
      .replace(/var\(--text\)/g, '#1b1f24')
      .replace(/var\(--muted\)/g, '#6b7380');
    downloadText(xml, `${exportName('Codesystem', project.name)}.svg`, 'image/svg+xml');
  };

  const allParents = () => codePreorder(project.codes).filter((r) => r.hasChildren).map((r) => r.code.id);

  return (
    <div className="view">
      <div className="view-toolbar">
        <div className="toolbar-title">
          <Network size={18} className="accent" />
          <div>
            <h2>{t("Code-Landkarte")}</h2>
            <span className="muted small">{t("Klick: auswählen · Doppelklick: ein-/ausklappen · Rechtsklick: Aktionen")}</span>
          </div>
        </div>
        <div className="toolbar-group">
          <label className="check small">
            <input type="checkbox" checked={showCounts} onChange={(e) => setShowCounts(e.target.checked)} />
            <span>{t("Häufigkeiten")}</span>
          </label>
          <button className="icon-btn" title={t("Alle aufklappen")} onClick={() => setCollapsedAll(allParents(), false)}>
            <ChevronsUpDown size={16} />
          </button>
          <span className="sep" />
          <button className="icon-btn" title={t("Verkleinern")} onClick={() => setZoom((z) => Math.max(0.3, z - 0.1))}>
            <ZoomOut size={16} />
          </button>
          <span className="small muted zoom-label">{Math.round(zoom * 100)} %</span>
          <button className="icon-btn" title={t("Vergrößern")} onClick={() => setZoom((z) => Math.min(2.5, z + 0.1))}>
            <ZoomIn size={16} />
          </button>
          <button className="icon-btn" title={t("Zurücksetzen")} onClick={() => setZoom(1)}>
            <Maximize size={16} />
          </button>
          <span className="sep" />
          <button className="small" onClick={exportSvg} disabled={!nodes.length}>
            <Download size={14} /> {t("SVG")}
          </button>
        </div>
      </div>
      <div
        className="view-scroll map-scroll"
        tabIndex={0}
        aria-label={t("Code-Landkarte")}
        ref={scrollRef}
      >
        {nodes.length === 0 ? (
          <div className="view-empty">
            <Network size={32} />
            <p className="muted">{t("Noch keine Codes vorhanden.")}</p>
          </div>
        ) : (
          <svg
            ref={svgRef}
            className="code-map"
            width={width * zoom}
            height={height * zoom}
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={t("Code-Landkarte")}
          >
            {nodes
              .filter((n) => n.parent)
              .map((n) => {
                const p = n.parent!;
                const x1 = p.x + p.w;
                const y1 = p.y;
                const x2 = n.x;
                const y2 = n.y;
                const mx = (x1 + x2) / 2;
                return <path key={`l-${n.id}`} className="link" d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} />;
              })}
            {nodes.map((n) => {
              const sel = n.id === selectedId;
              const top = n.depth === 0;
              const barW = showCounts ? Math.max(0, (n.total / maxTotal) * (n.w - 12)) : 0;
              return (
                <g
                  key={n.id}
                  className={`map-node ${sel ? 'selected' : ''}`}
                  transform={`translate(${n.x},${n.y - NODE_H / 2})`}
                  onClick={() => select({ kind: 'code', id: n.id })}
                  onDoubleClick={() => n.hasChildren && toggleCollapsed(n.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    select({ kind: 'code', id: n.id });
                    openCodeMenu(n.id, e.clientX, e.clientY);
                  }}
                >
                  <title>{t("{0} – {1} Segmente (inkl. Subcodes)", [n.name, n.total])}</title>
                  <rect
                    className="node-bg"
                    width={n.w}
                    height={NODE_H}
                    rx={6}
                    fill={top ? n.color : 'var(--panel)'}
                    stroke={n.color}
                    strokeWidth={sel ? 2.5 : 1.2}
                  />
                  {!top && <rect width={5} height={NODE_H} rx={2} fill={n.color} />}
                  {showCounts && barW > 0 && (
                    <rect x={6} y={NODE_H - 4} width={barW} height={2.5} rx={1} fill={top ? contrastText(n.color) : n.color} opacity={0.5} />
                  )}
                  <text x={top ? 10 : 13} y={NODE_H / 2 + 4.5} className={`lbl lbl-${Math.min(n.depth, 1)}`} fill={top ? contrastText(n.color) : 'var(--text)'}>
                    {n.name.length > 34 ? `${n.name.slice(0, 33)}…` : n.name}
                  </text>
                  {showCounts && (
                    <text x={n.w - 8} y={NODE_H / 2 + 4} textAnchor="end" className="count" fill={top ? contrastText(n.color) : 'var(--muted)'}>
                      {n.total}
                    </text>
                  )}
                  {n.collapsed && (
                    <g transform={`translate(${n.w + 4},${NODE_H / 2})`}>
                      <circle r={8} fill="var(--panel)" stroke={n.color} />
                      <text textAnchor="middle" y={4} className="count" fill="var(--muted)">
                        +
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}
