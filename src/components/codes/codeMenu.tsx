import {
  Plus,
  CornerDownRight,
  Pencil,
  Palette,
  Copy,
  GitMerge,
  FolderInput,
  ArrowUpAZ,
  ChevronsDownUp,
  ChevronsUpDown,
  ListChecks,
  Trash2,
  ListTree,
  IndentIncrease,
  IndentDecrease,
  ClipboardCopy,
  BookOpen,
  X,
  CheckSquare,
} from 'lucide-react';
import type { ID } from '../../model/types';
import * as A from '../../store/actions';
import { useStore, setCollapsedAll, setView, select, toast, setCodeMulti, setCodeSelectMode } from '../../store/store';
import { getDescendantIds, getChildren } from '../../model/codeTree';
import { openMenu, type MenuItem } from '../common/Menu';
import { openColorMenu } from './ColorMenu';
import { openOutlineImport } from './OutlineImport';
import { toOutlineText } from '../../model/outline';
import { copyToClipboard } from '../../io/download';

/** Menü für mehrere ausgewählte Codes */
export function openMultiCodeMenu(ids: ID[], x: number, y: number) {
  const n = ids.length;
  const items: MenuItem[] = [
    { header: `${n} Codes ausgewählt` },
    { label: 'Verschieben nach …', icon: <FolderInput size={15} />, onClick: () => A.moveCodesInteractive(ids) },
    { label: 'Zusammenführen in …', icon: <GitMerge size={15} />, shortcut: 'Strg+M', onClick: () => A.mergeCodesInteractive(ids) },
    { label: 'Farbe …', icon: <Palette size={15} />, onClick: () => openColorMenu(ids, x, y) },
    { divider: true },
    { label: 'Codierte Segmente anzeigen', icon: <ListChecks size={15} />, onClick: () => A.showCodesSegments(ids) },
    {
      label: 'Als Gliederung kopieren',
      icon: <ClipboardCopy size={15} />,
      onClick: async () => {
        const ok = await copyToClipboard(toOutlineText(A.subtreesOutline(ids)));
        toast(ok ? 'Gliederung in die Zwischenablage kopiert' : 'Kopieren fehlgeschlagen', ok ? 'success' : 'error');
      },
    },
    { label: 'Auswahl aufheben', icon: <X size={15} />, shortcut: 'Esc', onClick: () => setCodeMulti([]) },
    { divider: true },
    { label: `${n} Codes löschen …`, icon: <Trash2 size={15} />, shortcut: 'Entf', danger: true, onClick: () => A.deleteCodesInteractive(ids) },
  ];
  openMenu({ x, y }, items);
}

export function openCodeMenu(id: ID, x: number, y: number) {
  const multi = useStore.getState().codeMulti;
  if (multi.length > 1 && multi.includes(id)) return openMultiCodeMenu(multi, x, y);
  const p = useStore.getState().project!;
  const code = p.codes[id];
  if (!code) return;
  const hasChildren = getChildren(p.codes, id).length > 0;
  const desc = getDescendantIds(p.codes, id);
  const items: MenuItem[] = [
    { header: code.name },
    { label: 'Neuer Subcode', icon: <CornerDownRight size={15} />, shortcut: 'Strg+Enter', onClick: () => A.createChild(id) },
    { label: 'Neuer Code darunter', icon: <Plus size={15} />, shortcut: 'Enter', onClick: () => A.createSiblingAfter(id) },
    { label: 'Subcodes aus Gliederung …', icon: <ListTree size={15} />, onClick: () => openOutlineImport(id) },
    { divider: true },
    { label: 'Umbenennen', icon: <Pencil size={15} />, shortcut: 'F2', onClick: () => useStore.setState({ editingCodeId: id }) },
    { label: 'Farbe …', icon: <Palette size={15} />, onClick: () => openColorMenu(id, x, y) },
    {
      label: 'Definition bearbeiten',
      icon: <BookOpen size={15} />,
      onClick: () => {
        select({ kind: 'code', id });
        useStore.setState({ inspectorOpen: true });
      },
    },
    { divider: true },
    { label: 'Einrücken (Subcode des vorherigen)', icon: <IndentIncrease size={15} />, shortcut: 'Tab', onClick: () => A.indentCode(id) },
    { label: 'Ausrücken (eine Ebene höher)', icon: <IndentDecrease size={15} />, shortcut: '⇧Tab', disabled: !code.parentId, onClick: () => A.outdentCode(id) },
    { label: 'Verschieben nach …', icon: <FolderInput size={15} />, onClick: () => A.moveCodeInteractive(id) },
    { label: 'Zusammenführen mit …', icon: <GitMerge size={15} />, shortcut: 'Strg+M', onClick: () => A.mergeCodeInteractive(id) },
    { label: 'Duplizieren', icon: <Copy size={15} />, shortcut: 'Strg+D', onClick: () => A.duplicateCode(id) },
    ...(hasChildren
      ? ([
          { divider: true },
          { label: 'Subcodes alphabetisch sortieren', icon: <ArrowUpAZ size={15} />, onClick: () => A.sortChildren(id, false) },
          { label: 'Alle Subcodes aufklappen', icon: <ChevronsUpDown size={15} />, onClick: () => setCollapsedAll([id, ...desc], false) },
          { label: 'Alle Subcodes einklappen', icon: <ChevronsDownUp size={15} />, onClick: () => setCollapsedAll(desc, true) },
        ] as MenuItem[])
      : []),
    { divider: true },
    { label: 'Codierte Segmente anzeigen', icon: <ListChecks size={15} />, onClick: () => A.showCodeSegments(id) },
    { label: 'Mehrere auswählen …', icon: <CheckSquare size={15} />, onClick: () => setCodeSelectMode(true, id) },
    {
      label: 'Als Gliederung kopieren',
      icon: <ClipboardCopy size={15} />,
      onClick: async () => {
        const ok = await copyToClipboard(toOutlineText(A.subtreeOutline(id)));
        toast(ok ? 'Gliederung in die Zwischenablage kopiert' : 'Kopieren fehlgeschlagen', ok ? 'success' : 'error');
      },
    },
    { label: 'Im Codebuch anzeigen', icon: <BookOpen size={15} />, onClick: () => { select({ kind: 'code', id }); setView('codebook'); } },
    { divider: true },
    { label: 'Löschen …', icon: <Trash2 size={15} />, shortcut: 'Entf', danger: true, onClick: () => A.deleteCodeInteractive(id) },
  ];
  openMenu({ x, y }, items);
}
