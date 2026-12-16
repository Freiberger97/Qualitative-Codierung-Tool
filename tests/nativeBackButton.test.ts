// Android-App: Die Zurück-Taste schließt, was obenauf liegt, und legt die App erst dann in den Hintergrund.
import { closeTopLayer, startBackButton } from '../src/native/backButton';
import { setSidebarDrawer, useSidebarDrawer } from '../src/components/layout/phone';
import { useStore } from '../src/store/store';

const app = vi.hoisted(() => ({
  native: true,
  listeners: [] as (() => void)[],
  minimized: 0,
  removed: 0,
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (_event: string, fn: () => void) => {
      app.listeners.push(fn);
      return { remove: async () => void app.removed++ };
    },
    minimizeApp: async () => void app.minimized++,
  },
}));
vi.mock('../src/native/platform', () => ({ isNativeApp: () => app.native }));

function escapes(target: EventTarget = window) {
  const seen: string[] = [];
  const on = (e: Event) => seen.push((e as KeyboardEvent).key);
  target.addEventListener('keydown', on);
  return { seen, stop: () => target.removeEventListener('keydown', on) };
}

beforeEach(() => {
  document.body.innerHTML = '';
  setSidebarDrawer(false);
  useStore.setState({ inspectorOpen: false });
  app.listeners.length = 0;
  app.minimized = 0;
  app.removed = 0;
  app.native = true;
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} }));
});

describe('Android: Zurück-Taste', () => {
  it('offenes Menü oder offener Dialog: wie Esc', () => {
    document.body.innerHTML = '<div class="modal-backdrop"><div class="modal"><input id="f" /></div></div>';
    document.getElementById('f')!.focus();
    const keys = escapes();
    expect(closeTopLayer()).toBe(true);
    expect(keys.seen).toEqual(['Escape']);
    keys.stop();
  });

  it('Schnellcodier-Fenster: Esc an dessen Suchfeld', () => {
    document.body.innerHTML = '<div class="quick-code"><input id="q" /></div>';
    const keys = escapes(document.getElementById('q')!);
    expect(closeTopLayer()).toBe(true);
    expect(keys.seen).toEqual(['Escape']);
    keys.stop();
  });

  it('Schubladen: erst die Seitenleiste, dann der Detailbereich', () => {
    document.body.innerHTML = '<div class="inspector-drawer"></div>';
    useStore.setState({ inspectorOpen: true });
    setSidebarDrawer(true);
    expect(closeTopLayer()).toBe(true);
    expect(useSidebarDrawer.getState().open).toBe(false);
    expect(useStore.getState().inspectorOpen).toBe(true);
    expect(closeTopLayer()).toBe(true);
    expect(useStore.getState().inspectorOpen).toBe(false);
    expect(closeTopLayer()).toBe(false);
  });

  it('Detailbereich als Spalte (breiter Bildschirm) bleibt stehen', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
    useStore.setState({ inspectorOpen: true });
    expect(closeTopLayer()).toBe(false);
    expect(useStore.getState().inspectorOpen).toBe(true);
  });

  it('nichts offen: App in den Hintergrund – sonst nicht', async () => {
    const stop = startBackButton();
    await Promise.resolve();
    expect(app.listeners.length).toBe(1);
    setSidebarDrawer(true);
    app.listeners[0]();
    expect(app.minimized).toBe(0);
    app.listeners[0]();
    expect(app.minimized).toBe(1);
    stop();
    await new Promise((r) => setTimeout(r, 0));
    expect(app.removed).toBe(1);
  });

  it('im Browser wird nichts angemeldet', () => {
    app.native = false;
    startBackButton()();
    expect(app.listeners.length).toBe(0);
  });
});
