/** JSON aus einer Modellantwort lesen – auch mit ```json-Zäunen oder Begleittext. */
export function parseJsonLoose<T = unknown>(text: string): T {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced ? fenced[1] : text).trim();
  try {
    return JSON.parse(body) as T;
  } catch {
    const a = body.indexOf('{');
    const b = body.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(body.slice(a, b + 1)) as T;
    throw new Error('Die Antwort enthielt kein gültiges JSON.');
  }
}
