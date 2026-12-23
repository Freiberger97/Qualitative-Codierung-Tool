/**
 * Ein Projekt ist immer nur in EINEM Tab (bzw. Fenster) dieses Browsers geöffnet.
 *
 * Zwei Tabs hätten je ihren eigenen Arbeitsstand, speicherten abwechselnd das ganze
 * Projekt (der zuletzt speichernde gewinnt) und glichen beide mit dem gemeinsamen
 * Ordner oder Drive ab. Was im einen Tab entsteht, sähe für den anderen wie „gelöscht“
 * aus – und würde auch bei den anderen Beteiligten entfernt.
 *
 * Umsetzung mit Web Locks: Der Browser gibt die Sperre von selbst frei, wenn der Tab
 * geschlossen wird oder abstürzt. Ohne Web Locks (sehr alte Browser) gibt es keine Prüfung.
 */

const lockName = (id: string) => `qualicode:project:${id}`;

interface LockManagerLike {
  request(name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, callback: (lock: unknown) => Promise<void> | void): Promise<unknown>;
  query(): Promise<{ held?: { name?: string }[] }>;
}

let manager: LockManagerLike | null | undefined;
function locks(): LockManagerLike | null {
  if (manager !== undefined) return manager;
  const l = typeof navigator !== 'undefined' ? (navigator as unknown as { locks?: LockManagerLike }).locks : undefined;
  return l && typeof l.request === 'function' ? l : null;
}

/** Nur für Tests: eigene Sperrverwaltung einsetzen (`undefined` = wieder die des Browsers). */
export function setLockManager(m: LockManagerLike | null | undefined) {
  manager = m;
  held.clear();
  claims.clear();
  closing.clear();
  wanted = null;
}

/**
 * Sperren, die dieser Tab hält. Meist nur die des geöffneten Projekts; nach einem Projektwechsel
 * kurz auch die des vorigen, bis dessen laufende Abgleiche fertig sind (siehe store/tabGuard.ts).
 */
const held = new Map<string, () => void>();
const claims = new Map<string, Promise<boolean>>();
/** Projekt, das dieser Tab gerade belegen will (null: keines – eine spät gewährte Sperre wird gleich zurückgegeben) */
let wanted: string | null = null;
/** Projekte, die gerade geschlossen bzw. übergeben werden: keine neuen Abgleiche mehr beginnen */
const closing = new Set<string>();

/** Hält dieser Tab das Projekt? (Ohne Web Locks: immer ja.) */
export function holdsProject(id: string): boolean {
  return !locks() || held.has(id);
}

/** Ergebnis des laufenden bzw. letzten Belegungsversuchs für dieses Projekt (false, solange es geschlossen wird). */
export async function whenClaimed(id: string): Promise<boolean> {
  if (closing.has(id)) return false;
  const ok = await (claims.get(id) ?? Promise.resolve(holdsProject(id)));
  return ok && !closing.has(id);
}

/** Ab jetzt keine neuen Abgleiche für dieses Projekt (es wird geschlossen oder an einen anderen Tab übergeben). */
export function markClosing(id: string) {
  closing.add(id);
}

/** Das Projekt bleibt doch geöffnet: Abgleiche sind wieder erlaubt. */
export function unmarkClosing(id: string) {
  closing.delete(id);
}

/**
 * Belegt das Projekt für diesen Tab. `false`: Es ist in einem anderen Tab geöffnet.
 * Mit `waitMs` wird so lange gewartet, bis der andere Tab es freigibt (Übernahme).
 *
 * Die Sperre eines zuvor geöffneten Projekts bleibt dabei bestehen: Sie wird erst mit
 * `releaseProject(id)` frei, wenn dessen laufende Abgleiche gespeichert sind. Sonst könnte
 * ein anderer Tab das Projekt schon laden und mit einem älteren Stand überschreiben.
 */
export function claimProject(id: string, waitMs = 0): Promise<boolean> {
  const l = locks();
  if (!l || held.has(id)) return Promise.resolve(true);
  wanted = id;
  closing.delete(id);
  const attempt = new Promise<boolean>((resolve) => {
    const ctl = waitMs > 0 ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), waitMs) : undefined;
    l.request(lockName(id), ctl ? { signal: ctl.signal } : { ifAvailable: true }, (lock) => {
      if (timer) clearTimeout(timer);
      // inzwischen geschlossen oder anderes Projekt geöffnet: Sperre gleich wieder freigeben
      if (!lock || wanted !== id) {
        resolve(false);
        return;
      }
      // die Sperre gilt, bis dieses Versprechen erfüllt wird
      return new Promise<void>((done) => {
        held.set(id, done);
        resolve(true);
      });
    }).catch(() => resolve(false)); // abgebrochen (Zeit abgelaufen)
  });
  claims.set(id, attempt);
  void attempt.then(() => {
    if (claims.get(id) === attempt) claims.delete(id);
  });
  return attempt;
}

/** Gibt die Sperre des Projekts frei (ohne `id`: alle Sperren dieses Tabs). */
export function releaseProject(id?: string) {
  if (id === undefined || wanted === id) wanted = null;
  const ids = id === undefined ? [...held.keys()] : [id];
  for (const x of ids) {
    held.get(x)?.();
    held.delete(x);
  }
  if (id === undefined) closing.clear();
  else closing.delete(id);
}

/** Ist das Projekt gerade in einem ANDEREN Tab geöffnet? */
export async function openElsewhere(id: string): Promise<boolean> {
  const l = locks();
  if (!l || held.has(id)) return false;
  try {
    return ((await l.query()).held ?? []).some((x) => x.name === lockName(id));
  } catch {
    return false;
  }
}

/** Ist in einem anderen Tab irgendein Projekt geöffnet? */
export async function anyOpenElsewhere(): Promise<boolean> {
  const l = locks();
  if (!l) return false;
  try {
    return ((await l.query()).held ?? []).some((x) => x.name?.startsWith(lockName('')) && !held.has(x.name.slice(lockName('').length)));
  } catch {
    return false;
  }
}

/* ---------------- Verständigung zwischen den Tabs ---------------- */

type TabMessage = { type: 'takeover'; id: string };
let channel: BroadcastChannel | null | undefined;
function tabs(): BroadcastChannel | null {
  if (channel === undefined) channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('qualicode-tabs') : null;
  return channel;
}

/** Bittet den Tab, der das Projekt offen hat, es zu speichern und zu schließen. */
export function requestTakeover(id: string) {
  tabs()?.postMessage({ type: 'takeover', id } satisfies TabMessage);
}

export function onTakeoverRequest(handler: (id: string) => void): () => void {
  const c = tabs();
  if (!c) return () => undefined;
  const listener = (e: MessageEvent<TabMessage>) => {
    if (e.data?.type === 'takeover' && typeof e.data.id === 'string') handler(e.data.id);
  };
  c.addEventListener('message', listener);
  return () => c.removeEventListener('message', listener);
}
