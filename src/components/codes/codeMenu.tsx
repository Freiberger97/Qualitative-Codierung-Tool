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
import { mayEditCodebook } from '../../model/codebookLock';
import { getCoderIdentity } from '../../io/participant';
import { MOD, MOD_ALT, isMac } from '../keys';
import { isAiConfigured } from '../ai/AiSettingsDialog';
import { openAutocode } from '../ai/AutocodeDialog';
import { definitionDraftBlocked, openDefinitionDraft } from '../ai/DraftDialogs';

/** ⌘M minimiert auf dem Mac das Fenster – dort gilt ⌃M */
const MERGE_KEY = isMac ? '⌃M' : `${MOD}M`;

/** Kategoriensystem von jemand anderem gesperrt? Dann sind Änderungen am Codebaum ausgegraut. */
function lockedForMe(): string | null {
  const lock = useStore.getState().project?.codebookLock;
  return lock && !mayEditCodebook(lock, getCoderIdentity().id) ? lock.byName || '…' : null;
}
const lockHeader = (by: string): MenuItem => ({ header: t("Kategoriensystem gesperrt (von {0})", [by]) });

/** Menü für mehrere ausgewählte Codes */
export function openMultiCodeMenu(ids: ID[], x: number, y: number) {
  const n = ids.length;
  const locked = lockedForMe();
  const items: MenuItem[] = [
    ...(locked ? [lockHeader(locked)] : []),
    { header: t("{0} Codes ausgewählt", [n]) },
    { label: t("Verschieben nach …"), icon: <FolderInput size={15} />, disabled: !!locked, onClick: () => A.moveCodesInteractive(ids) },
    { label: t("Zusammenführen in …"), icon: <GitMerge size={15} />, shortcut: MERGE_KEY, disabled: !!locked, onClick: () => A.mergeCodesInteractive(ids) },
    { label: t("Farbe …"), icon: <Palette size={15} />, disabled: !!locked, onClick: () => openColorMenu(ids, x, y) },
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
    { label: t("{0} Codes löschen …", [n]), icon: <Trash2 size={15} />, shortcut: t('Entf'), danger: true, disabled: !!locked, onClick: () => A.deleteCodesInteractive(ids) },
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
  const locked = lockedForMe();
  const items: MenuItem[] = [
    { header: code.name },
    ...(locked ? [lockHeader(locked)] : []),
    { label: t("Neuer Subcode"), icon: <CornerDownRight size={15} />, shortcut: `${MOD}Enter`, disabled: !!locked, onClick: () => A.createChild(id) },
    { label: t("Neuer Code darunter"), icon: <Plus size={15} />, shortcut: 'Enter', disabled: !!locked, onClick: () => A.createSiblingAfter(id) },
    { label: t("Subcodes aus Gliederung …"), icon: <ListTree size={15} />, disabled: !!locked, onClick: () => openOutlineImport(id) },
    { divider: true },
    { label: t("Umbenennen"), icon: <Pencil size={15} />, shortcut: 'F2', disabled: !!locked, onClick: () => useStore.setState({ editingCodeId: id }) },
    { label: t("Farbe …"), icon: <Palette size={15} />, disabled: !!locked, onClick: () => openColorMenu(id, x, y) },
    {
      label: t("Definition bearbeiten"),
      icon: <BookOpen size={15} />,
      onClick: () => {
        select({ kind: 'code', id });
        useStore.setState({ inspectorOpen: true });
      },
    },
    { divider: true },
    { label: t("Einrücken (Subcode des vorherigen)"), icon: <IndentIncrease size={15} />, shortcut: `${MOD_ALT}→`, disabled: !!locked, onClick: () => A.indentCode(id) },
    { label: t("Ausrücken (eine Ebene höher)"), icon: <IndentDecrease size={15} />, shortcut: `${MOD_ALT}←`, disabled: !code.parentId || !!locked, onClick: () => A.outdentCode(id) },
    { label: t("Verschieben nach …"), icon: <FolderInput size={15} />, disabled: !!locked, onClick: () => A.moveCodeInteractive(id) },
    { label: t("Zusammenführen mit …"), icon: <GitMerge size={15} />, shortcut: MERGE_KEY, disabled: !!locked, onClick: () => A.mergeCodeInteractive(id) },
    { label: t("Duplizieren"), icon: <Copy size={15} />, shortcut: `${MOD}D`, disabled: !!locked, onClick: () => A.duplicateCode(id) },
    ...(hasChildren
      ? ([
          { divider: true },
          { label: t("Subcodes alphabetisch sortieren"), icon: <ArrowUpAZ size={15} />, disabled: !!locked, onClick: () => A.sortChildren(id, false) },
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
    { label: t("Löschen …"), icon: <Trash2 size={15} />, shortcut: t('Entf'), danger: true, disabled: !!locked, onClick: () => A.deleteCodeInteractive(id) },
  ];
  openMenu({ x, y }, items);
}
