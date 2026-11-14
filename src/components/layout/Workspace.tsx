import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { useStore } from '../../store/store';
import { TopBar } from './TopBar';
import { DocumentPanel } from '../documents/DocumentPanel';
import { CodePanel } from '../codes/CodePanel';
import { Inspector } from '../inspector/Inspector';
import { DocumentViewer } from '../viewer/DocumentViewer';
import { CodebookView } from '../views/CodebookView';
import { RetrievalView } from '../views/RetrievalView';
import { MatrixView } from '../views/MatrixView';
import { CooccurrenceView } from '../views/CooccurrenceView';
import { CodeMapView } from '../views/CodeMapView';
import { SearchView } from '../views/SearchView';
import { MemosView } from '../views/MemosView';
import { AgreementView } from '../views/AgreementView';
import { MenuHost } from '../common/Menu';

function MainView() {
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
    case 'agreement':
      return <AgreementView />;
  }
}

export function Workspace() {
  const inspectorOpen = useStore((s) => s.inspectorOpen);
  return (
    <div className="app">
      <TopBar />
      <PanelGroup direction="horizontal" autoSaveId="qc-main" className="workspace">
        <Panel id="sidebar" order={1} defaultSize={24} minSize={14}>
          <PanelGroup direction="vertical" autoSaveId="qc-sidebar">
            <Panel id="docs" order={1} defaultSize={32} minSize={8}>
              <DocumentPanel />
            </Panel>
            <PanelResizeHandle className="resize-handle horizontal" />
            <Panel id="codes" order={2} minSize={20}>
              <CodePanel />
            </Panel>
          </PanelGroup>
        </Panel>
        <PanelResizeHandle className="resize-handle vertical" />
        <Panel id="main" order={2} minSize={30}>
          <main className="main-view">
            <MainView />
          </main>
        </Panel>
        {inspectorOpen && (
          <>
            <PanelResizeHandle className="resize-handle vertical" />
            <Panel id="inspector" order={3} defaultSize={24} minSize={16}>
              <Inspector />
            </Panel>
          </>
        )}
      </PanelGroup>
      <MenuHost />
    </div>
  );
}
