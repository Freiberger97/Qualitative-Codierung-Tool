import { uid } from '../model/ids';
import type { Participant } from './folderSync';

/** Name und Kennung der Person, die in diesem Browser arbeitet (für gemeinsame Ordner). */
const KEY = 'qualicode:participant';

export function getParticipant(): Participant | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Participant | null;
    return p?.id && p.name?.trim() ? p : null;
  } catch {
    return null;
  }
}

export function setParticipantName(name: string): Participant {
  let id: string;
  try {
    id = (JSON.parse(localStorage.getItem(KEY) ?? 'null') as Participant | null)?.id ?? '';
  } catch {
    id = '';
  }
  const p: Participant = { id: id || uid().replace(/-/g, '').slice(0, 12), name: name.trim() };
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* ignorieren */
  }
  return p;
}

/**
 * Identität für die Zuordnung von Codierungen. Existiert auch ohne Namen
 * (dann wird später „Ohne Namen“ angezeigt, bis ein Name eingetragen ist).
 */
export function getCoderIdentity(): Participant {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Participant | null;
    if (p?.id) return { id: p.id, name: p.name ?? '' };
  } catch {
    /* ignorieren */
  }
  const fresh: Participant = { id: uid().replace(/-/g, '').slice(0, 12), name: '' };
  try {
    localStorage.setItem(KEY, JSON.stringify(fresh));
  } catch {
    /* ignorieren */
  }
  return fresh;
}
