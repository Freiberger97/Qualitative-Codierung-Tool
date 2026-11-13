/**
 * Parsen und Erzeugen von eingerückten Gliederungen, um ganze Codehierarchien
 * auf einmal anzulegen, z. B.:
 *
 *   Arbeitsbedingungen
 *     Arbeitszeit
 *       Überstunden
 *     Arbeitsort: Wo die Arbeit stattfindet
 *   - Belastung
 *   ## Ressourcen
 *
 * Unterstützt Einrückung mit Leerzeichen/Tabs, Markdown-Listen (-, *, +, 1.),
 * Markdown-Überschriften (#, ##, …) und Nummerierungen wie "1.2.3".
 * Text nach " :: " oder " — " bzw. ": " (nur wenn danach Text folgt) wird als Definition übernommen.
 */

export interface OutlineNode {
  name: string;
  description: string;
  children: OutlineNode[];
}

interface Line {
  level: number;
  name: string;
  description: string;
}

function measureIndent(raw: string): number {
  let n = 0;
  for (const ch of raw) {
    if (ch === ' ') n += 1;
    else if (ch === '\t') n += 4;
    else break;
  }
  return n;
}

function splitDescription(text: string, colon: boolean): [string, string] {
  for (const sep of [' :: ', ' — ', ' – ']) {
    const i = text.indexOf(sep);
    if (i > 0) return [text.slice(0, i).trim(), text.slice(i + sep.length).trim()];
  }
  if (colon) {
    const i = text.indexOf(': ');
    if (i > 0 && i < 60) return [text.slice(0, i).trim(), text.slice(i + 2).trim()];
  }
  return [text.trim(), ''];
}

export interface OutlineOptions {
  /** "Name: Definition" – Text nach dem ersten Doppelpunkt als Definition übernehmen */
  colonAsDescription?: boolean;
}

export function parseOutline(input: string, options: OutlineOptions = {}): OutlineNode[] {
  const lines: Line[] = [];
  const rawLines = input.replace(/\r\n?/g, '\n').split('\n');
  const indents: number[] = [];

  for (const raw of rawLines) {
    if (!raw.trim()) continue;
    let indent = measureIndent(raw);
    let text = raw.trim();
    let headingLevel = -1;

    const heading = text.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      headingLevel = heading[1].length - 1;
      text = heading[2];
    } else {
      const numbered = text.match(/^((?:\d+\.)+\d*|\d+\))\s+(.*)$/);
      if (numbered) {
        const parts = numbered[1].replace(/\)$/, '').split('.').filter(Boolean);
        // "1.2.3" → Ebene 2 (wenn nicht eingerückt)
        if (parts.length > 1 && indent === 0) indent = (parts.length - 1) * 2;
        text = numbered[2];
      } else {
        const bullet = text.match(/^[-*+•▪◦]\s+(.*)$/);
        if (bullet) text = bullet[1];
      }
    }
    text = text.trim();
    if (!text) continue;
    const [name, description] = splitDescription(text, options.colonAsDescription ?? false);
    if (!name) continue;
    lines.push({ level: headingLevel >= 0 ? -1 - headingLevel : indent, name, description });
    if (headingLevel < 0) indents.push(indent);
  }

  // Einrückungsbreiten auf Ebenen abbilden (robust gegenüber 2/3/4 Leerzeichen).
  // Überschriften liegen immer oberhalb von Listeneinträgen.
  const headingLevels = Array.from(new Set(lines.filter((l) => l.level < 0).map((l) => -1 - l.level))).sort(
    (a, b) => a - b,
  );
  const headingDepth = new Map(headingLevels.map((h, i) => [h, i]));
  const indentValues = Array.from(new Set(indents)).sort((a, b) => a - b);
  const indentDepth = new Map(indentValues.map((v, i) => [v, i]));

  const roots: OutlineNode[] = [];
  const stack: { depth: number; node: OutlineNode; heading: boolean }[] = [];
  for (const l of lines) {
    let depth: number;
    const isHeading = l.level < 0;
    if (isHeading) depth = headingDepth.get(-1 - l.level) ?? 0;
    else {
      // Listeneinträge unter der jeweils letzten Überschrift einhängen
      const lastHeading = [...stack].reverse().find((s) => s.heading);
      const offset = lastHeading ? lastHeading.depth + 1 : 0;
      depth = offset + (indentDepth.get(l.level) ?? 0);
    }
    const node: OutlineNode = { name: l.name, description: l.description, children: [] };
    while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
    // Lücken in der Einrückung schließen: maximal eine Ebene tiefer als der Elternknoten
    if (stack.length) stack[stack.length - 1].node.children.push(node);
    else roots.push(node);
    const parentDepth = stack.length ? stack[stack.length - 1].depth : -1;
    stack.push({ depth: Math.min(depth, parentDepth + 1), node, heading: isHeading });
  }
  return roots;
}

export function countOutline(nodes: OutlineNode[]): number {
  return nodes.reduce((n, c) => n + 1 + countOutline(c.children), 0);
}

export interface OutlineSource {
  name: string;
  description?: string;
  children: OutlineSource[];
}

/** Erzeugt eine eingerückte Textgliederung (2 Leerzeichen pro Ebene). */
export function toOutlineText(nodes: OutlineSource[], withDescription = false, depth = 0): string {
  return nodes
    .map((n) => {
      const desc = withDescription && n.description?.trim() ? ` :: ${n.description.trim().replace(/\s+/g, ' ')}` : '';
      const line = `${'  '.repeat(depth)}${n.name}${desc}`;
      const kids = toOutlineText(n.children, withDescription, depth + 1);
      return kids ? `${line}\n${kids}` : line;
    })
    .join('\n');
}
