import type { SqlJsStatic } from 'sql.js';

/**
 * Lädt SQLite (sql.js, WebAssembly) erst bei Bedarf – die ~1 MB große
 * WASM-Datei wird nur beim Import/Export von Taguette-Projekten geladen.
 */
let promise: Promise<SqlJsStatic> | null = null;

export function getSql(): Promise<SqlJsStatic> {
  if (!promise) {
    promise = (async () => {
      const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
        import('sql.js'),
        import('sql.js/dist/sql-wasm.wasm?url'),
      ]);
      return initSqlJs({ locateFile: () => wasmUrl });
    })();
    promise.catch(() => (promise = null));
  }
  return promise;
}
