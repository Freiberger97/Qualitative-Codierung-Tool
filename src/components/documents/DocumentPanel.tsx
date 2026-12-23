import { useState, type DragEvent } from 'react';
import {
  FileText,
  FolderPlus,
  Upload,
  ClipboardPaste,
  ChevronRight,
  ChevronDown,
  Folder,
  MoreHorizontal,
  Pencil,
  Trash2,
  FileEdit,
  FolderInput,
  Headphones,
  Video,
  Mic,
  CircleCheck,
  FileType,
  FileX,
  FileDown,
} from 'lucide-react';
import type { ID, MediaRef, OriginalRef, QDocument } from '../../model/types';
import { saveOriginal } from '../../io/mediaStore';
import { useStore, openDocument, select, toggleGroupCollapsed, toast, showProgress } from '../../store/store';
import { useProject, useViewProject, segmentsOfDocuments } from '../../store/derived';
import { sortedDocuments, sortedGroups } from '../../model/projectOps';
import * as A from '../../store/actions';
import { exportCodedDocument } from '../../store/exportActions';
import { openMenu, type MenuItem } from '../common/Menu';
import { promptDialog, openEditor, ModalHeader, type EditGuard } from '../common/modal';
import { pickFiles } from '../../io/download';
import { DOCUMENT_ACCEPT, importDocumentFile, baseName } from '../../io/importDocs';
import { attachMedia, mediaRefOf, linkMediaInteractive, offerLinkInPlace } from '../media/mediaActions';
import type { MediaFileHandle } from '../../io/mediaHandles';
import { openTranscribe } from '../media/TranscribeDialog';
import { doneBy, isDone } from '../../model/progress';
import { coderName } from '../../model/coders';
import { getCoderIdentity } from '../../io/participant';
import { linkOriginalInteractive, unlinkOriginalInteractive } from '../viewer/pdfActions';
import { DOC_MIME } from '../dnd';
import { t } from '../../i18n';
import { asButton } from '../keys';

export async function importDocumentsInteractive(files?: File[], groupId: ID | null = null, handles?: Map<File, MediaFileHandle>) {
  const list = files ?? (await pickFiles(DOCUMENT_ACCEPT, true));
  if (!list.length) return;
  // Audio/Video: mit gleichnamigem Transkript verbinden (interview1.mp3 + interview1.docx), sonst eigenes Dokument
  const mediaFiles = list.filter((f) => mediaRefOf(f));
  const textFiles = list.filter((f) => !mediaRefOf(f));
  const key = (f: File) => baseName(f.name).toLowerCase();
  const mediaByName = new Map(mediaFiles.map((f) => [key(f), f]));
  const docs: { name: string; text: string; media?: MediaRef; file?: File; original?: OriginalRef; pdf?: File }[] = [];
  const failed: { name: string; why: string }[] = [];
  // Das Einlesen kann dauern. Wird derweil ein anderes Projekt geöffnet, gehören die Dokumente nicht dorthin.
  const projectId = useStore.getState().project?.id;
  const sameProject = () => useStore.getState().project?.id === projectId;
  const progress = showProgress();
  try {
    for (const [i, f] of textFiles.entries()) {
      progress.update(textFiles.length === 1 ? t("Lese „{0}“ …", [f.name]) : t("Lese Datei {0} von {1}: {2}", [i + 1, textFiles.length, f.name]));
      try {
        const { pages, ...d } = await importDocumentFile(f);
        const m = mediaByName.get(key(f));
        // PDF: Original für die Ansicht im Originallayout aufheben
        const orig = /\.pdf$/i.test(f.name) ? { original: { kind: 'pdf' as const, name: f.name, size: f.size, pages }, pdf: f } : {};
        if (!d.text.trim() && !m) failed.push({ name: f.name, why: t("enthält keinen Text") });
        else {
          docs.push(m ? { ...d, ...orig, media: mediaRefOf(m)!, file: m } : { ...d, ...orig });
          if (m) mediaByName.delete(key(f));
        }
      } catch (e) {
        failed.push({ name: f.name, why: (e as Error).message });
      }
      if (!sameProject()) {
        toast(t("Import abgebrochen: Das Projekt wurde inzwischen geschlossen oder gewechselt."), 'error', { ms: 8000 });
        return;
      }
    }
    for (const m of mediaByName.values()) docs.push({ name: baseName(m.name), text: '', media: mediaRefOf(m)!, file: m });
    if (failed.length === 1) toast(`${failed[0].name}: ${failed[0].why}`, 'error', { ms: 10000 });
    else if (failed.length)
      toast(t("{0} Dateien wurden nicht importiert: {1}", [failed.length, failed.map((f) => `${f.name} (${f.why.replace(/[.\s]*$/, '')})`).join('; ')]), 'error', { ms: 0 });
    if (!docs.length) return;
    const ids = A.addDocuments(
      docs.map(({ name, text, media, original }) => ({ name, text, media, original })),
      groupId,
    );
    // Aufnahmen: große wo möglich ohne Kopie verknüpfen (eine Rückfrage je Datei), sonst in den Browser kopieren
    for (let i = 0; i < docs.length && sameProject(); i++) {
      const d = docs[i];
      if (!d.file || !ids[i]) continue;
      progress.update(t("Übernehme „{0}“ …", [d.file.name]));
      const handle = handles?.get(d.file) ?? null;
      if (handle) await attachMedia(ids[i], d.file, handle);
      else if (!(await offerLinkInPlace(ids[i], d.file))) await attachMedia(ids[i], d.file);
    }
    const lost: string[] = [];
    await Promise.all(docs.map((d, i) => (d.pdf && ids[i] ? saveOriginal(ids[i], d.pdf).catch(() => void lost.push(d.name)) : undefined)));
    if (lost.length)
      toast(t("Der Text ist importiert, die Originalansicht konnte aber nicht gespeichert werden (Speicher voll?): {0}", [lost.join(', ')]), 'error', { ms: 10000 });
    if (!sameProject()) return;
    if (ids[0]) openDocument(ids[0]);
  } finally {
    progress.done();
  }
  toast(docs.length === 1 ? t("„{0}“ importiert", [docs[0].name]) : t("{0} Dokumente importiert", [docs.length]), 'success');
  const bare = docs.filter((d) => d.media && !d.text.trim()).length;
  if (bare)
    toast(t("Ohne Transkript: Über das Kopfhörer-Symbol über dem Text lässt sich eines einlesen oder schreiben."), 'info', { ms: 7000 });
}

/** Gezogene Dateien mit Verweisen (Chrome/Edge), damit große Aufnahmen nicht kopiert werden müssen */
async function dropWithHandles(dt: DataTransfer): Promise<{ files: File[]; handles: Map<File, MediaFileHandle> }> {
  const files = Array.from(dt.files);
  const handles = new Map<File, MediaFileHandle>();
  const items = Array.from(dt.items).filter((it) => it.kind === 'file');
  const withHandle = items as (DataTransferItem & { getAsFileSystemHandle?: () => Promise<MediaFileHandle | null> })[];
  // Verweise müssen noch während des Ereignisses angefordert werden
  const pending = withHandle.map((it) => it.getAsFileSystemHandle?.().catch(() => null) ?? Promise.resolve(null));
  const resolved = await Promise.all(pending);
  resolved.forEach((h, i) => {
    if (h && h.kind === 'file' && files[i]) handles.set(files[i], h);
  });
  return { files, handles };
}

export function newDocumentFromText() {
  void openEditor<{ name: string; text: string }>((close, guard, cancel) => <PasteDocument close={close} guard={guard} cancel={cancel} />).then((res) => {
    if (!res || !res.text.trim()) return;
    const [id] = A.addDocuments([{ name: res.name || t('Neues Dokument'), text: res.text }]);
    if (id) openDocument(id);
  });
}

function PasteDocument({ close, guard, cancel }: { close: (v: { name: string; text: string }) => void; guard: EditGuard; cancel: () => void }) {
  const [name, setName] = useState(() => t('Neues Dokument'));
  const [text, setText] = useState('');
  guard.dirty = !!text.trim();
  return (
    <>
      <ModalHeader title={t("Dokument aus Text erstellen")} onClose={cancel} />
      <div className="modal-body">
        <label className="field-label" htmlFor="paste-name">{t("Name")}</label>
        <input id="paste-name" value={name} onChange={(e) => setName(e.target.value)} />
        <label className="field-label" htmlFor="paste-text">{t("Text (jede Zeile wird ein Absatz)")}</label>
        <textarea id="paste-text" data-autofocus rows={14} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Text hier einfügen …")} />
      </div>
      <div className="modal-footer">
        <button onClick={cancel}>{t("Abbrechen")}</button>
        <button className="primary" disabled={!text.trim()} onClick={() => close({ name, text })}>
          {t("Erstellen")}
        </button>
      </div>
    </>
  );
}

export function editDocumentText(id: ID) {
  const doc = useStore.getState().project?.documents[id];
  if (!doc) return;
  const segCount = Object.values(useStore.getState().project!.segments).filter((s) => s.documentId === id).length;
  const projectId = useStore.getState().project!.id;
  void openEditor<string>((close, guard, cancel) => <EditText doc={doc} segCount={segCount} close={close} guard={guard} cancel={cancel} />).then((text) => {
    if (text !== null && text !== doc.text && useStore.getState().project?.id === projectId) A.setDocumentText(id, text);
  });
}

function EditText({ doc, segCount, close, guard, cancel }: { doc: QDocument; segCount: number; close: (v: string) => void; guard: EditGuard; cancel: () => void }) {
  const [text, setText] = useState(doc.text);
  guard.dirty = text !== doc.text;
  return (
    <>
      <ModalHeader title={t("Text bearbeiten: {0}", [doc.name])} onClose={cancel} />
      <div className="modal-body">
        {segCount > 0 && (
          <p className="hint warn">
            {t("Das Dokument hat")}{' '} {segCount} {t("codierte Segmente. Ihre Positionen werden automatisch angepasst; Codierungen in gelöschten Passagen entfallen.")}
          </p>
        )}
        <textarea data-autofocus aria-label={t("Text")} className="mono" rows={20} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="modal-footer">
        <button onClick={cancel}>{t("Abbrechen")}</button>
        <button className="primary" onClick={() => close(text)}>
          {t("Speichern")}
        </button>
      </div>
    </>
  );
}


export function DocumentPanel() {
  const project = useProject();
  const activeId = useStore((s) => s.activeDocumentId);
  const collapsedGroups = useStore((s) => s.collapsedGroups);
  const selection = useStore((s) => s.selection);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  // Zahl der Codierungen je Dokument: nur sichtbare (Filter „Codierende“)
  const byDoc = segmentsOfDocuments(useViewProject().segments);
  const groups = sortedGroups(project);
  const ungrouped = sortedDocuments(project, null);
  const total = Object.keys(project.documents).length;
  const me = getCoderIdentity();
  const doneCount = Object.keys(project.documents).filter((id) => isDone(project, id, me.id)).length;

  const docMenu = (doc: QDocument, x: number, y: number) => {
    const items: MenuItem[] = [
      {
        label: t("Umbenennen …"),
        icon: <Pencil size={15} />,
        onClick: async () => {
          const n = await promptDialog({ title: t("Dokument umbenennen"), initial: doc.name });
          if (n) A.renameDocument(doc.id, n);
        },
      },
      { label: t("Text bearbeiten …"), icon: <FileEdit size={15} />, onClick: () => editDocumentText(doc.id) },
      {
        label: isDone(project, doc.id, me.id) ? t("Wieder als offen markieren") : t("Als fertig codiert markieren"),
        icon: <CircleCheck size={15} />,
        onClick: () => void A.toggleDocumentDone(doc.id),
      },
      {
        label: doc.media ? t("Andere Aufnahme verknüpfen …") : t("Aufnahme verknüpfen …"),
        icon: <Headphones size={15} />,
        onClick: () => void linkMediaInteractive(doc.id),
      },
      ...(doc.media ? [{ label: t("Transkribieren …"), icon: <Mic size={15} />, onClick: () => openTranscribe(doc.id) } as MenuItem] : []),
      {
        label: doc.original ? t("Anderes Original-PDF verknüpfen …") : t("Original-PDF verknüpfen …"),
        icon: <FileType size={15} />,
        onClick: () => void linkOriginalInteractive(doc.id),
      },
      ...(doc.original
        ? [{ label: t("Original-PDF entfernen …"), icon: <FileX size={15} />, onClick: () => void unlinkOriginalInteractive(doc.id) } as MenuItem]
        : []),
      { divider: true },
      { header: t("Mit Codierungen exportieren") },
      { label: t("Als Word-Dokument (.doc)"), icon: <FileDown size={15} />, onClick: () => exportCodedDocument(doc.id, 'word') },
      { label: t("Als HTML (zum Drucken)"), icon: <FileDown size={15} />, onClick: () => exportCodedDocument(doc.id, 'html') },
      { divider: true },
      { header: t("Verschieben nach") },
      ...(doc.groupId
        ? [{ label: t("Ohne Gruppe"), icon: <FolderInput size={15} />, onClick: () => A.moveDocument(doc.id, null) } as MenuItem]
        : []),
      ...groups
        .filter((g) => g.id !== doc.groupId)
        .map((g) => ({ label: g.name, icon: <Folder size={15} />, onClick: () => A.moveDocument(doc.id, g.id) }) as MenuItem),
      {
        label: t("Neue Gruppe …"),
        icon: <FolderPlus size={15} />,
        onClick: async () => {
          const n = await promptDialog({ title: t("Neue Dokumentgruppe"), initial: t('Neue Gruppe') });
          if (!n) return;
          const gid = A.addGroup(n);
          if (gid) A.moveDocument(doc.id, gid);
        },
      },
      { divider: true },
      { label: t("Löschen …"), icon: <Trash2 size={15} />, danger: true, onClick: () => A.deleteDocumentInteractive(doc.id) },
    ];
    openMenu({ x, y }, items);
  };

  const groupMenu = (gid: ID, x: number, y: number) => {
    const g = project.documentGroups[gid];
    openMenu({ x, y }, [
      {
        label: t("Dokumente importieren …"),
        icon: <Upload size={15} />,
        onClick: () => importDocumentsInteractive(undefined, gid),
      },
      {
        label: t("Umbenennen …"),
        icon: <Pencil size={15} />,
        onClick: async () => {
          const n = await promptDialog({ title: t("Gruppe umbenennen"), initial: g.name });
          if (n) A.renameGroup(gid, n);
        },
      },
      { label: t("Gruppe löschen …"), icon: <Trash2 size={15} />, danger: true, onClick: () => A.deleteGroupInteractive(gid) },
    ]);
  };

  const onDrop = (e: DragEvent, groupId: ID | null, index?: number) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(null);
    const docId = e.dataTransfer.getData(DOC_MIME);
    if (docId) {
      A.moveDocument(docId, groupId, index);
      return;
    }
    if (e.dataTransfer.files.length) void dropWithHandles(e.dataTransfer).then(({ files, handles }) => importDocumentsInteractive(files, groupId, handles));
  };

  const allowDrop = (e: DragEvent, key: string) => {
    if (e.dataTransfer.types.includes(DOC_MIME) || e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(key);
    }
  };

  const renderDoc = (d: QDocument, index: number) => {
    const n = byDoc.get(d.id)?.length ?? 0;
    const isActive = d.id === activeId;
    const isSelected = selection?.kind === 'document' && selection.id === d.id;
    const finished = doneBy(project, d.id);
    const mine = finished.includes(me.id);
    return (
      <div
        key={d.id}
        className={`doc-row ${isActive ? 'active' : ''} ${isSelected ? 'selected' : ''} ${dropTarget === `doc:${d.id}` ? 'drop-before' : ''}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DOC_MIME, d.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => allowDrop(e, `doc:${d.id}`)}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(e) => onDrop(e, d.groupId, index)}
        onClick={() => {
          openDocument(d.id);
          select({ kind: 'document', id: d.id });
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          docMenu(d, e.clientX, e.clientY);
        }}
        title={d.name}
      >
        {d.media ? (
          d.media.kind === 'video' ? (
            <Video size={15} className="doc-icon" aria-label={t("mit Video")} />
          ) : (
            <Headphones size={15} className="doc-icon" aria-label={t("mit Audio")} />
          )
        ) : (
          <FileText size={15} className="doc-icon" />
        )}
        <span className="doc-name" {...asButton()} aria-current={isActive ? 'true' : undefined}>
          {d.name}
        </span>
        {finished.length > 0 && (
          <span
            className={`doc-done ${mine ? 'mine' : ''}`}
            title={t("Fertig codiert: {0}", [finished.map((id) => coderName(project, id, me)).join(', ')])}
            aria-label={t("Fertig codiert: {0}", [finished.map((id) => coderName(project, id, me)).join(', ')])}
            role="img"
          >
            <CircleCheck size={14} />
          </span>
        )}
        {n > 0 && <span className="badge">{n}</span>}
        <button
          className="icon-btn small row-action"
          aria-label={t("Dokumentmenü")}
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            docMenu(d, r.left, r.bottom);
          }}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>
    );
  };

  return (
    <section className="panel doc-panel">
      <div className="panel-header">
        <h2>
          {t("Dokumente")}{' '} <span className="count">{total}</span>
          {doneCount > 0 && (
            <span className="count done-count" title={t("{0} von {1} Dokumenten haben Sie als fertig codiert markiert.", [doneCount, total])}>
              ✓ {doneCount}/{total}
            </span>
          )}
        </h2>
        <div className="panel-actions">
          <button className="icon-btn" title={t("Dokumente importieren (DOCX, PDF, RTF, TXT, MD, HTML, VTT/SRT, Audio/Video)")} onClick={() => importDocumentsInteractive()}>
            <Upload size={16} />
          </button>
          <button className="icon-btn" title={t("Dokument aus eingefügtem Text erstellen")} onClick={newDocumentFromText}>
            <ClipboardPaste size={16} />
          </button>
          <button
            className="icon-btn"
            title={t("Neue Dokumentgruppe")}
            onClick={async () => {
              const n = await promptDialog({ title: t("Neue Dokumentgruppe"), initial: t('Neue Gruppe') });
              if (n) A.addGroup(n);
            }}
          >
            <FolderPlus size={16} />
          </button>
        </div>
      </div>
      <div
        className={`panel-body doc-list ${dropTarget === 'root' ? 'drop-inside' : ''}`}
        onDragOver={(e) => allowDrop(e, 'root')}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(e) => onDrop(e, null)}
      >
        {total === 0 && groups.length === 0 && (
          <div className="empty-hint">
            <p>{t("Noch keine Dokumente.")}</p>
            <button className="primary small" onClick={() => importDocumentsInteractive()}>
              <Upload size={14} /> {t("Dateien importieren")}
            </button>
            <p className="muted small">{t("oder Dateien hierher ziehen")}</p>
          </div>
        )}
        {ungrouped.map(renderDoc)}
        {groups.map((g) => {
          const docs = sortedDocuments(project, g.id);
          const open = !collapsedGroups[g.id];
          return (
            <div key={g.id} className="doc-group">
              <div
                className={`group-row ${dropTarget === `group:${g.id}` ? 'drop-inside' : ''}`}
                onClick={() => toggleGroupCollapsed(g.id)}
                onDragOver={(e) => allowDrop(e, `group:${g.id}`)}
                onDragLeave={() => setDropTarget(null)}
                onDrop={(e) => onDrop(e, g.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  groupMenu(g.id, e.clientX, e.clientY);
                }}
              >
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <Folder size={15} />
                <span className="doc-name" {...asButton()} aria-expanded={open}>
                  {g.name}
                </span>
                <span className="count">{docs.length}</span>
                <button
                  className="icon-btn small row-action"
                  aria-label={t("Gruppenmenü")}
                  onClick={(e) => {
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    groupMenu(g.id, r.left, r.bottom);
                  }}
                >
                  <MoreHorizontal size={14} />
                </button>
              </div>
              {open && <div className="group-children">{docs.map(renderDoc)}</div>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
