import { lazy, Suspense, useEffect, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { useStore, setGlobalPref } from '../../store/store';
import { TopBar } from './TopBar';
import { DocumentPanel } from '../documents/DocumentPanel';
import { CodePanel } from '../codes/CodePanel';
import { Inspector } from '../inspector/Inspector';
import { DocumentViewer } from '../viewer/DocumentViewer';
import { MenuHost } from '../common/Menu';
import { t } from '../../i18n';
import { setSidebarDrawer, usePhoneLayout, useSidebarDrawer } from './phone';

// Auswertungsansichten werden erst beim ersten Öffnen geladen (schnellerer Programmstart)
const CodebookView = lazy(() => import('../views/CodebookView').then((m) => ({ default: m.CodebookView })));
const RetrievalView = lazy(() => import('../views/RetrievalView').then((m) => ({ default: m.RetrievalView })));
const MatrixView = lazy(() => import('../views/MatrixView').then((m) => ({ default: m.MatrixView })));
const CooccurrenceView = lazy(() => import('../views/CooccurrenceView').then((m) => ({ default: m.CooccurrenceView })));
const CodeMapView = lazy(() => import('../views/CodeMapView').then((m) => ({ default: m.CodeMapView })));
const SearchView = lazy(() => import('../views/SearchView').then((m) => ({ default: m.SearchView })));
const MemosView = lazy(() => import('../views/MemosView').then((m) => ({ default: m.MemosView })));
const ThemesView = lazy(() => import('../views/ThemesView').then((m) => ({ default: m.ThemesView })));
const MayringView = lazy(() => import('../views/MayringView').then((m) => ({ default: m.MayringView })));
const AgreementView = lazy(() => import('../views/AgreementView').then((m) => ({ default: m.AgreementView })));

function MainView() {
  return (
    <Suspense fallback={<div className="view-empty muted">{t("Lade Ansicht …")}</div>}>
      <MainViewInner />
    </Suspense>
  );
}

function MainViewInner() {
  const view = useStore((s) => s.view);
  switch (view) {
    case 'document':
      return <DocumentViewer />;
    case 'codebook':
      return <CodebookView />;
    case 'retrieval':
      return <RetrievalView />;
    case 'matrix':
      return <MatrixView />;
    case 'cooccurrence':
      return <CooccurrenceView />;
    case 'map':
      return <CodeMapView />;
    case 'search':
      return <SearchView />;
    case 'memos':
      return <MemosView />;
    case 'themes':
      return <ThemesView />;
    case 'mayring':
      return <MayringView />;
    case 'agreement':
      return <AgreementView />;
  }
}

const NARROW = '(max-width: 1000px)';
const subscribeNarrow = (cb: () => void) => {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};

/** Dokumente und Codesystem übereinander – als Spalte (Tablet, Desktop) oder Schublade (Handy) */
function Sidebar() {
  return (
    <PanelGroup direction="vertical" autoSaveId="qc-sidebar">
      <Panel id="docs" order={1} defaultSize={32} minSize={8}>
        <DocumentPanel />
      </Panel>
      <PanelResizeHandle className="resize-handle horizontal" />
      <Panel id="codes" order={2} minSize={20}>
        <CodePanel />
      </Panel>
    </PanelGroup>
  );
}

export function Workspace() {
  const inspectorOpen = useStore((s) => s.inspectorOpen);
  // schmale Fenster (Tablet hochkant): Detailbereich als Schublade statt dritter Spalte
  const narrow = useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches, () => false);
  // Handy: auch die Seitenleiste als Schublade
  const phone = usePhoneLayout();
  const sidebarOpen = useSidebarDrawer((s) => s.open);
  const activeDocumentId = useStore((s) => s.activeDocumentId);
  const view = useStore((s) => s.view);
  // Dokument oder Ansicht gewählt: Schublade schließen, der Inhalt soll zu sehen sein
  useEffect(() => setSidebarDrawer(false), [activeDocumentId, view, phone]);
  return (
    <div className={`app ${phone ? 'phone' : ''}`}>
      <TopBar />
      <PanelGroup direction="horizontal" autoSaveId={phone ? 'qc-main-phone' : narrow ? 'qc-main-narrow' : 'qc-main'} className="workspace">
        {!phone && (
          <>
            {/* Tablet hochkant: 24 % wären unter 200 px – zu schmal für Code- und Dokumentnamen */}
            <Panel id="sidebar" order={1} defaultSize={narrow ? 34 : 24} minSize={narrow ? 28 : 14}>
              <Sidebar />
            </Panel>
            <PanelResizeHandle className="resize-handle vertical" />
          </>
        )}
        <Panel id="main" order={2} minSize={30}>
          <main className="main-view">
            <MainView />
          </main>
        </Panel>
        {inspectorOpen && !narrow && (
          <>
            <PanelResizeHandle className="resize-handle vertical" />
            <Panel id="inspector" order={3} defaultSize={24} minSize={16}>
              <Inspector />
            </Panel>
          </>
        )}
      </PanelGroup>
      {phone && sidebarOpen && (
        <>
          <div className="drawer-backdrop" onClick={() => setSidebarDrawer(false)} />
          <div className="sidebar-drawer" role="dialog" aria-label={t("Dokumente und Codes")}>
            <Sidebar />
          </div>
        </>
      )}
      {inspectorOpen && narrow && (
        <div className="inspector-drawer" role="dialog" aria-label={t("Detailbereich")}>
          <button className="icon-btn drawer-close" aria-label={t("Detailbereich schließen")} onClick={() => setGlobalPref('inspectorOpen', false)}>
            <X size={16} />
          </button>
          <Inspector />
        </div>
      )}
      <MenuHost />
    </div>
  );
}
