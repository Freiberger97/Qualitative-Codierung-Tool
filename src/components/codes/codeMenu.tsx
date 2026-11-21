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
  Sparkles,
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
import { t } from '../../i18n';
import { isAiConfigured } from '../ai/AiSettingsDialog';
import { openAutocode } from '../ai/AutocodeDialog';
import { definitionDraftBlocked, openDefinitionDraft } from '../ai/DraftDialogs';

/** Menü für mehrere ausgewählte Codes */
export function openMultiCodeMenu(ids: ID[], x: number, y: number) {
  const n = ids.length;
  const items: MenuItem[] = [
    { header: t("{0} Codes ausgewählt", [n]) },
    { label: t("Verschieben nach …"), icon: <FolderInput size={15} />, onClick: () => A.moveCodesInteractive(ids) },
    { label: t("Zusammenführen in …"), icon: <GitMerge size={15} />, shortcut: 'Strg+M', onClick: () => A.mergeCodesInteractive(ids) },
    { label: t("Farbe …"), icon: <Palette size={15} />, onClick: () => openColorMenu(ids, x, y) },
    { divider: true },
    { label: t("Codierte Segmente anzeigen"), icon: <ListChecks size={15} />, onClick: () => A.showCodesSegments(ids) },
    {
      label: t("Als Gliederung kopieren"),
      icon: <ClipboardCopy size={15} />,
      onClick: async () => {
        const ok = await copyToClipboard(toOutlineText(A.subtreesOutline(ids)));
        toast(ok ? t("Gliederung in die Zwischenablage kopiert") : t("Kopieren fehlgeschlagen"), ok ? 'success' : 'error');
      },
    },
    { label: t("Auswahl aufheben"), icon: <X size={15} />, shortcut: 'Esc', onClick: () => setCodeMulti([]) },
    { divider: true },
    { label: t("{0} Codes löschen …", [n]), icon: <Trash2 size={15} />, shortcut: 'Entf', danger: true, onClick: () => A.deleteCodesInteractive(ids) },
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
    { label: t("Neuer Subcode"), icon: <CornerDownRight size={15} />, shortcut: 'Strg+Enter', onClick: () => A.createChild(id) },
    { label: t("Neuer Code darunter"), icon: <Plus size={15} />, shortcut: 'Enter', onClick: () => A.createSiblingAfter(id) },
    { label: t("Subcodes aus Gliederung …"), icon: <ListTree size={15} />, onClick: () => openOutlineImport(id) },
    { divider: true },
    { label: t("Umbenennen"), icon: <Pencil size={15} />, shortcut: 'F2', onClick: () => useStore.setState({ editingCodeId: id }) },
    { label: t("Farbe …"), icon: <Palette size={15} />, onClick: () => openColorMenu(id, x, y) },
    {
      label: t("Definition bearbeiten"),
      icon: <BookOpen size={15} />,
      onClick: () => {
        select({ kind: 'code', id });
        useStore.setState({ inspectorOpen: true });
      },
    },
    { divider: true },
    { label: t("Einrücken (Subcode des vorherigen)"), icon: <IndentIncrease size={15} />, shortcut: 'Tab', onClick: () => A.indentCode(id) },
    { label: t("Ausrücken (eine Ebene höher)"), icon: <IndentDecrease size={15} />, shortcut: '⇧Tab', disabled: !code.parentId, onClick: () => A.outdentCode(id) },
    { label: t("Verschieben nach …"), icon: <FolderInput size={15} />, onClick: () => A.moveCodeInteractive(id) },
    { label: t("Zusammenführen mit …"), icon: <GitMerge size={15} />, shortcut: 'Strg+M', onClick: () => A.mergeCodeInteractive(id) },
    { label: t("Duplizieren"), icon: <Copy size={15} />, shortcut: 'Strg+D', onClick: () => A.duplicateCode(id) },
    ...(hasChildren
      ? ([
          { divider: true },
          { label: t("Subcodes alphabetisch sortieren"), icon: <ArrowUpAZ size={15} />, onClick: () => A.sortChildren(id, false) },
          { label: t("Alle Subcodes aufklappen"), icon: <ChevronsUpDown size={15} />, onClick: () => setCollapsedAll([id, ...desc], false) },
          { label: t("Alle Subcodes einklappen"), icon: <ChevronsDownUp size={15} />, onClick: () => setCollapsedAll(desc, true) },
        ] as MenuItem[])
      : []),
    ...(isAiConfigured()
      ? ([
          { divider: true },
          { label: t("Mit KI Stellen finden …"), icon: <Sparkles size={15} />, onClick: () => void openAutocode(id) },
          {
            label: t("Definition mit KI entwerfen …"),
            icon: <Sparkles size={15} />,
            disabled: !!definitionDraftBlocked(),
            onClick: () => void openDefinitionDraft(id),
          },
        ] as MenuItem[])
      : []),
    { divider: true },
    { label: t("Codierte Segmente anzeigen"), icon: <ListChecks size={15} />, onClick: () => A.showCodeSegments(id) },
    { label: t("Mehrere auswählen …"), icon: <CheckSquare size={15} />, onClick: () => setCodeSelectMode(true, id) },
    {
      label: t("Als Gliederung kopieren"),
      icon: <ClipboardCopy size={15} />,
      onClick: async () => {
        const ok = await copyToClipboard(toOutlineText(A.subtreeOutline(id)));
        toast(ok ? t("Gliederung in die Zwischenablage kopiert") : t("Kopieren fehlgeschlagen"), ok ? 'success' : 'error');
      },
    },
    { label: t("Im Codebuch anzeigen"), icon: <BookOpen size={15} />, onClick: () => { select({ kind: 'code', id }); setView('codebook'); } },
    { divider: true },
    { label: t("Löschen …"), icon: <Trash2 size={15} />, shortcut: 'Entf', danger: true, onClick: () => A.deleteCodeInteractive(id) },
  ];
  openMenu({ x, y }, items);
}
