import type { Code, ID } from './types';

/**
 * Reine Funktionen für das hierarchische Codesystem.
 * Mutierende Funktionen sind dafür gedacht, auf Immer-Drafts zu arbeiten.
 */

export type CodeMap = Record<ID, Code>;

const ROOT = '__root__';
const key = (parentId: ID | null) => parentId ?? ROOT;

export interface TreeIndex {
  children: Map<string, Code[]>;
  roots: Code[];
}

export function buildIndex(codes: CodeMap): TreeIndex {
  const children = new Map<string, Code[]>();
  for (const c of Object.values(codes)) {
    const k = key(c.parentId && codes[c.parentId] ? c.parentId : null);
    let arr = children.get(k);
    if (!arr) children.set(k, (arr = []));
    arr.push(c);
  }
  for (const arr of children.values()) arr.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  return { children, roots: children.get(ROOT) ?? [] };
}

export function childrenOf(index: TreeIndex, parentId: ID | null): Code[] {
  return index.children.get(key(parentId)) ?? [];
}

export function getChildren(codes: CodeMap, parentId: ID | null): Code[] {
  return Object.values(codes)
    .filter((c) => (c.parentId ?? null) === parentId)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

/** Vorfahren von der Wurzel bis zum direkten Elternknoten. */
export function getAncestors(codes: CodeMap, id: ID): Code[] {
  const result: Code[] = [];
  const seen = new Set<ID>();
  let cur = codes[id]?.parentId ?? null;
  while (cur && codes[cur] && !seen.has(cur)) {
    seen.add(cur);
    result.unshift(codes[cur]);
    cur = codes[cur].parentId;
  }
  return result;
}

export function getPath(codes: CodeMap, id: ID, sep = ' › '): string {
  const c = codes[id];
  if (!c) return '';
  return [...getAncestors(codes, id).map((a) => a.name), c.name].join(sep);
}

export function getDepth(codes: CodeMap, id: ID): number {
  return getAncestors(codes, id).length;
}

export function getDescendantIds(codes: CodeMap, id: ID, index?: TreeIndex): ID[] {
  const idx = index ?? buildIndex(codes);
  const out: ID[] = [];
  const stack = [...childrenOf(idx, id)];
  while (stack.length) {
    const c = stack.pop()!;
    out.push(c.id);
    stack.push(...childrenOf(idx, c.id));
  }
  return out;
}

export function isDescendant(codes: CodeMap, ancestorId: ID, id: ID): boolean {
  return getAncestors(codes, id).some((a) => a.id === ancestorId);
}

/** Setzt `order` der Geschwister auf 0..n-1 (stabile Reihenfolge). */
export function renumber(codes: CodeMap, parentId: ID | null): void {
  getChildren(codes, parentId).forEach((c, i) => {
    if (c.order !== i) codes[c.id].order = i;
  });
}

/** Fügt einen (bereits in `codes` enthaltenen oder neuen) Code an Position `index` ein. */
export function placeCode(codes: CodeMap, code: Code, parentId: ID | null, index?: number): void {
  const siblings = getChildren(codes, parentId).filter((c) => c.id !== code.id);
  const at = index === undefined ? siblings.length : Math.max(0, Math.min(index, siblings.length));
  siblings.splice(at, 0, code);
  if (!codes[code.id]) codes[code.id] = code;
  codes[code.id].parentId = parentId;
  siblings.forEach((c, i) => {
    codes[c.id].order = i;
  });
}

/**
 * Verschiebt einen Code unter `newParentId` an Position `index`.
 * Gibt false zurück, wenn dadurch ein Zyklus entstünde.
 */
export function moveCode(codes: CodeMap, id: ID, newParentId: ID | null, index?: number): boolean {
  const code = codes[id];
  if (!code) return false;
  if (newParentId === id) return false;
  if (newParentId && isDescendant(codes, id, newParentId)) return false;
  if (newParentId && !codes[newParentId]) return false;
  const oldParent = code.parentId ?? null;
  placeCode(codes, code, newParentId, index);
  if (oldParent !== newParentId) renumber(codes, oldParent);
  return true;
}

export function siblingIndex(codes: CodeMap, id: ID): number {
  const c = codes[id];
  if (!c) return -1;
  return getChildren(codes, c.parentId ?? null).findIndex((s) => s.id === id);
}

export function moveUp(codes: CodeMap, id: ID): boolean {
  const i = siblingIndex(codes, id);
  if (i <= 0) return false;
  return moveCode(codes, id, codes[id].parentId ?? null, i - 1);
}

export function moveDown(codes: CodeMap, id: ID): boolean {
  const c = codes[id];
  if (!c) return false;
  const siblings = getChildren(codes, c.parentId ?? null);
  const i = siblings.findIndex((s) => s.id === id);
  if (i < 0 || i >= siblings.length - 1) return false;
  return moveCode(codes, id, c.parentId ?? null, i + 1);
}

/** Macht den Code zum letzten Kind seines vorherigen Geschwisters (Tab). */
export function indent(codes: CodeMap, id: ID): ID | null {
  const c = codes[id];
  if (!c) return null;
  const siblings = getChildren(codes, c.parentId ?? null);
  const i = siblings.findIndex((s) => s.id === id);
  if (i <= 0) return null;
  const newParent = siblings[i - 1];
  return moveCode(codes, id, newParent.id) ? newParent.id : null;
}

/** Hebt den Code eine Ebene höher – direkt hinter seinen bisherigen Elternknoten (Shift+Tab). */
export function outdent(codes: CodeMap, id: ID): boolean {
  const c = codes[id];
  if (!c || !c.parentId || !codes[c.parentId]) return false;
  const parent = codes[c.parentId];
  const grand = parent.parentId ?? null;
  const parentIdx = getChildren(codes, grand).findIndex((s) => s.id === parent.id);
  return moveCode(codes, id, grand, parentIdx + 1);
}

/**
 * Löscht einen Code. `liftChildren` hängt die Subcodes an die Stelle des
 * gelöschten Codes, sonst werden alle Nachfahren mitgelöscht.
 * Gibt die IDs aller gelöschten Codes zurück.
 */
export function removeCode(codes: CodeMap, id: ID, liftChildren = false): ID[] {
  const c = codes[id];
  if (!c) return [];
  const parentId = c.parentId ?? null;
  if (liftChildren) {
    const idx = siblingIndex(codes, id);
    const kids = getChildren(codes, id);
    delete codes[id];
    kids.forEach((k, i) => placeCode(codes, codes[k.id], parentId, idx + i));
    renumber(codes, parentId);
    return [id];
  }
  const ids = [id, ...getDescendantIds(codes, id)];
  for (const d of ids) delete codes[d];
  renumber(codes, parentId);
  return ids;
}

export function sortChildrenAlphabetically(codes: CodeMap, parentId: ID | null, recursive = false): void {
  const kids = getChildren(codes, parentId).sort((a, b) =>
    a.name.localeCompare(b.name, 'de', { numeric: true, sensitivity: 'base' }),
  );
  kids.forEach((c, i) => {
    codes[c.id].order = i;
  });
  if (recursive) for (const k of kids) sortChildrenAlphabetically(codes, k.id, true);
}

export interface FlatCode {
  code: Code;
  depth: number;
  hasChildren: boolean;
  /** Hierarchische Nummer, z. B. "2.1.3" */
  number: string;
}

/** Alle Codes in Baumreihenfolge (Preorder). */
export function preorder(codes: CodeMap, index?: TreeIndex): FlatCode[] {
  const idx = index ?? buildIndex(codes);
  const out: FlatCode[] = [];
  const walk = (parentId: ID | null, depth: number, prefix: string) => {
    childrenOf(idx, parentId).forEach((c, i) => {
      const number = prefix ? `${prefix}.${i + 1}` : `${i + 1}`;
      const kids = childrenOf(idx, c.id);
      out.push({ code: c, depth, hasChildren: kids.length > 0, number });
      walk(c.id, depth + 1, number);
    });
  };
  walk(null, 0, '');
  return out;
}

/**
 * Sichtbare Zeilen für die Baumansicht. Mit `filter` werden passende Codes
 * samt ihrer Vorfahren gezeigt (Einklappen wird dann ignoriert).
 */
/** Passt ein Code zum Filter der Baumansicht? (Name oder Definition) */
export function matchesCodeFilter(c: Code, filter: string | undefined): boolean {
  const q = filter?.trim().toLowerCase();
  return !q || `${c.name}\n${c.description}`.toLowerCase().includes(q);
}

export function visibleRows(codes: CodeMap, collapsed: Set<ID>, filter?: string, index?: TreeIndex): FlatCode[] {
  const all = preorder(codes, index);
  const q = filter?.trim().toLowerCase();
  if (q) {
    const keep = new Set<ID>();
    for (const row of all) {
      const c = row.code;
      if (matchesCodeFilter(c, q)) {
        keep.add(c.id);
        for (const a of getAncestors(codes, c.id)) keep.add(a.id);
      }
    }
    return all.filter((r) => keep.has(r.code.id));
  }
  const out: FlatCode[] = [];
  let skipDepth = Infinity;
  for (const row of all) {
    if (row.depth > skipDepth) continue;
    skipDepth = Infinity;
    out.push(row);
    if (row.hasChildren && collapsed.has(row.code.id)) skipDepth = row.depth;
  }
  return out;
}

export function numberMap(codes: CodeMap, index?: TreeIndex): Map<ID, string> {
  return new Map(preorder(codes, index).map((r) => [r.code.id, r.number]));
}

export function maxDepth(codes: CodeMap): number {
  return preorder(codes).reduce((m, r) => Math.max(m, r.depth + 1), 0);
}

/** Prüft, ob unter demselben Elternknoten bereits ein Code dieses Namens existiert. */
export function findSibling(codes: CodeMap, parentId: ID | null, name: string): Code | undefined {
  const n = name.trim().toLowerCase();
  return getChildren(codes, parentId).find((c) => c.name.trim().toLowerCase() === n);
}

/**
 * Reduziert eine Auswahl auf die obersten Codes (Subcodes ausgewählter Codes
 * werden ohnehin mitbewegt) – in Baumreihenfolge.
 */
export function topLevelSelection(codes: CodeMap, ids: ID[]): ID[] {
  const set = new Set(ids.filter((id) => codes[id]));
  const order = new Map(preorder(codes).map((r, i) => [r.code.id, i]));
  return [...set]
    .filter((id) => !getAncestors(codes, id).some((a) => set.has(a.id)))
    .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

/**
 * Verschiebt mehrere Codes gemeinsam unter `newParentId`. `index` bezieht sich
 * auf die Geschwister ohne die verschobenen Codes (wie beim Ziehen sichtbar);
 * die Reihenfolge der Auswahl im Baum bleibt erhalten. Gibt false zurück, wenn
 * das Ziel einer der verschobenen Codes ist oder darin liegt.
 */
export function moveCodes(codes: CodeMap, ids: ID[], newParentId: ID | null, index?: number): boolean {
  const list = topLevelSelection(codes, ids);
  if (!list.length) return false;
  if (newParentId && !codes[newParentId]) return false;
  if (newParentId && (list.includes(newParentId) || list.some((id) => isDescendant(codes, id, newParentId)))) return false;
  const moved = new Set(list);
  const oldParents = new Set(list.map((id) => codes[id].parentId ?? null));
  const rest = getChildren(codes, newParentId).filter((c) => !moved.has(c.id)).map((c) => c.id);
  const at = index === undefined ? rest.length : Math.max(0, Math.min(index, rest.length));
  [...rest.slice(0, at), ...list, ...rest.slice(at)].forEach((id, i) => {
    const c = codes[id];
    if ((c.parentId ?? null) !== newParentId) c.parentId = newParentId;
    if (c.order !== i) c.order = i;
  });
  for (const p of oldParents) if (p !== newParentId) renumber(codes, p);
  return true;
}
