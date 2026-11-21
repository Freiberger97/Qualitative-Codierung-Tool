import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { MediaEntry } from '../src/io/mediaStore';

// Verweise auf Dateien auf dem Rechner lassen sich in Tests nicht in IndexedDB ablegen – Speicher ersetzen
const entries = new Map<string, MediaEntry>();
vi.mock('../src/io/mediaStore', () => ({
  loadMediaEntry: async (id: string) => entries.get(id),
  onMediaChange: () => () => undefined,
}));

const { useMediaUrl } = await import('../src/store/mediaService');

function fakeHandle(opts: { permission: PermissionState; missing?: boolean }) {
  let permission = opts.permission;
  return {
    kind: 'file' as const,
    name: 'gross.mp4',
    queryPermission: async () => permission,
    requestPermission: async (): Promise<PermissionState> => (permission = 'granted'),
    getFile: async () => {
      if (opts.missing) throw new DOMException('weg', 'NotFoundError');
      return new File(['x'], 'gross.mp4', { type: 'video/mp4' });
    },
  };
}

async function render() {
  let state: ReturnType<typeof useMediaUrl> | null = null;
  function Probe() {
    state = useMediaUrl('doc', true);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
  await act(async () => new Promise((r) => setTimeout(r, 20)));
  return { get: () => state!, root };
}

describe('Ohne Kopie verknüpfte Aufnahmen', () => {
  beforeEach(() => {
    entries.clear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    URL.createObjectURL = vi.fn(() => 'blob:test');
    URL.revokeObjectURL = vi.fn();
  });

  it('fragt nach einem Neustart nach dem Zugriff und spielt danach ab', async () => {
    entries.set('doc', { kind: 'link', handle: fakeHandle({ permission: 'prompt' }), name: 'gross.mp4', size: 1 });
    const v = await render();
    expect(v.get().state).toBe('permission');
    await act(async () => v.get().requestAccess());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(v.get().state).toBe('ready');
    expect(v.get().linkedInPlace).toBe(true);
    v.root.unmount();
  });

  it('meldet verschobene Dateien', async () => {
    entries.set('doc', { kind: 'link', handle: fakeHandle({ permission: 'granted', missing: true }), name: 'gross.mp4', size: 1 });
    const v = await render();
    expect(v.get().state).toBe('moved');
    v.root.unmount();
  });

  it('spielt Kopien im Browser wie bisher ab', async () => {
    entries.set('doc', new Blob(['x']));
    const v = await render();
    expect(v.get().state).toBe('ready');
    expect(v.get().linkedInPlace).toBe(false);
    v.root.unmount();
  });
});
