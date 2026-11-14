/**
 * Erzeugt tests/fixtures/interview_f.pdf (mehrseitiges Transkript mit
 * Kopfzeile, Seitenzahlen, Silbentrennung und Sprecherwechseln) für den
 * PDF-Import-Test. Aufruf: node scripts/make-pdf-fixture.cjs
 */
const path = require('path');
const { chromium } = require('playwright');

const filler =
  'Wir haben im Team lange darüber gesprochen, wie wir die Zusammenarbeit organisieren, und am Ende feste Kernzeiten vereinbart, damit niemand das Gefühl hat, ständig erreichbar sein zu müssen.';
const paras = [
  'I: Wie hat sich Ihre Arbeit seit dem Umzug ins Homeoffice verändert?',
  `B: Am Anfang war das schwierig, weil die Arbeits&shy;zeit&shy;regelung nicht klar war. ${filler} ${filler}`,
  'I: Und wie geht es Ihnen heute damit?',
  `B: Inzwischen deutlich besser. ${filler} ${filler} ${filler} Die Video&shy;konferenzen am Morgen geben mir Struktur.`,
  'I: Gibt es etwas, das Sie vermissen?',
  `B: Den Flurfunk. ${filler} ${filler} ${filler} ${filler}`,
  `I: Und was würden Sie sich wünschen? ${filler}`,
  `B: Mehr Austausch im Team. ${filler} ${filler} ${filler}`,
  'I: Vielen Dank für das Gespräch.',
];
const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><style>
  body { font: 13pt/1.45 Georgia, serif; margin: 0; }
  p { margin: 0 0 10pt; hyphens: manual; text-align: left; }
</style></head><body>${paras.map((p) => `<p>${p}</p>`).join('')}</body></html>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(html);
  await page.pdf({
    path: path.resolve(__dirname, '..', 'tests', 'fixtures', 'interview_f.pdf'),
    format: 'A5',
    margin: { top: '22mm', bottom: '20mm', left: '16mm', right: '16mm' },
    displayHeaderFooter: true,
    headerTemplate: '<div style="font-size:8pt;width:100%;text-align:center;font-family:Arial">Studie Homeoffice – Interview F</div>',
    footerTemplate: '<div style="font-size:8pt;width:100%;text-align:center;font-family:Arial"><span class="pageNumber"></span></div>',
  });
  await browser.close();
  console.log('geschrieben: tests/fixtures/interview_f.pdf');
})();
