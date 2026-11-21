import { getLang } from '../i18n';

/**
 * CSV für Excel: UTF-8 mit BOM; Trennzeichen Semikolon (deutsches Excel) bzw.
 * Komma (englische Oberfläche).
 */
export const csvSep = () => (getLang() === 'en' ? ',' : ';');

function csvCell(v: string | number, sep: string): string {
  const s = String(v);
  return s.includes(sep) || /["\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number)[][]): string {
  const sep = csvSep();
  return '\uFEFF' + rows.map((r) => r.map((c) => csvCell(c, sep)).join(sep)).join('\r\n');
}
