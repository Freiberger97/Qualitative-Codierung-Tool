import type { ID, Project } from './types';
import { createEmptyProject, addCode, addDocument, addDocumentGroup } from './projectOps';
import { addSegment } from './segments';
import { setSummary } from './summaries';
import { ensureCoder } from './coders';

/** Fiktive Beispieldaten zum Ausprobieren. */

const INTERVIEW_A = `Interview A – Projektmanagerin, 38 Jahre, IT-Dienstleister
I: Vielen Dank, dass Sie sich Zeit nehmen. Erzählen Sie doch zunächst, wie ein typischer Arbeitstag im Homeoffice bei Ihnen aussieht.
B: Also, ich fange meistens so gegen halb acht an, nachdem die Kinder in der Schule sind. Das ist eigentlich das Schönste daran: Ich kann mir den Tag so einteilen, wie es für die Familie passt. Wenn ich nachmittags zwei Stunden für die Kinder brauche, arbeite ich das abends nach.
I: Wie gelingt Ihnen dabei die Trennung zwischen Arbeit und Privatleben?
B: Ehrlich gesagt eher schlecht. Der Laptop steht im Wohnzimmer, weil wir kein Arbeitszimmer haben. Abends sehe ich dann das Postfach und denke, ich beantworte nur noch schnell zwei Mails – und plötzlich ist es elf Uhr. Am Anfang habe ich fast jeden Tag zwei, drei Stunden mehr gearbeitet, ohne es zu merken.
I: Haben Sie inzwischen etwas daran verändert?
B: Ja, ich habe mir feste Rituale angewöhnt. Morgens gehe ich einmal um den Block, so als würde ich ins Büro fahren, und um 18 Uhr klappe ich den Laptop zu und stelle ihn in den Schrank. Das klingt banal, hilft aber enorm.
I: Wie erleben Sie den Kontakt zu Ihrem Team?
B: Das fehlt mir am meisten. Früher hat man in der Kaffeeküche mitbekommen, was los ist. Jetzt ist jede Kommunikation geplant, man hat Termine, Videocalls, aber dieser informelle Austausch ist weg. Manchmal fühle ich mich schon ziemlich allein mit meinen Aufgaben.
I: Und Ihre Vorgesetzte?
B: Da habe ich Glück. Sie vertraut uns, es gibt keine Kontrolle über Online-Status oder so. Wir haben einmal pro Woche ein kurzes Gespräch, und ansonsten zählt das Ergebnis. Das empfinde ich als große Wertschätzung.
I: Gibt es Situationen, in denen Sie sich unter Druck gesetzt fühlen?
B: Ja, durch die ständige Erreichbarkeit. Teams ist immer offen, das Handy auch, und wenn eine Nachricht kommt, erwartet man irgendwie eine schnelle Antwort. Selbst im Urlaub habe ich ab und zu reingeschaut.
I: Wenn Sie insgesamt Bilanz ziehen: Wie bewerten Sie das Homeoffice?
B: Gemischt. Ich möchte die Flexibilität nicht mehr missen, aber ich würde mir wünschen, zwei Tage pro Woche wieder im Büro zu sein – wegen der Kolleginnen und Kollegen und weil die Grenzen dann klarer sind.`;

const INTERVIEW_B = `Interview B – Sachbearbeiter, 52 Jahre, öffentliche Verwaltung
I: Wie sind Sie ins Homeoffice gekommen?
B: Das kam mit der Pandemie, ganz plötzlich. Wir hatten anfangs nicht einmal Laptops für alle, ich habe die ersten Wochen mit meinem privaten Rechner gearbeitet. Inzwischen hat die Behörde aufgerüstet, ich habe einen zweiten Bildschirm und einen ordentlichen Stuhl bekommen.
I: Wie sieht Ihr Arbeitsplatz heute aus?
B: Ich habe das Glück, dass das Zimmer meines Sohnes frei geworden ist. Das ist jetzt mein Büro. Wenn ich die Tür zumache, ist Feierabend. Das ist für mich ganz wichtig, sonst würde ich wahrscheinlich nie abschalten.
I: Was hat sich an Ihrer Arbeitsweise verändert?
B: Ich arbeite konzentrierter. Im Amt wird man ständig unterbrochen, hier kann ich Akten am Stück abarbeiten. Ich mache mir jeden Morgen eine Liste und hake ab, das gibt mir Struktur.
I: Fehlt Ihnen etwas?
B: Die Bewegung. Früher bin ich mit dem Fahrrad zur Arbeit gefahren, jetzt sitze ich manchmal acht Stunden am Stück. Ich habe mir deshalb angewöhnt, mittags eine halbe Stunde spazieren zu gehen, das ist meine feste Pause.
I: Wie läuft die Zusammenarbeit mit Ihrer Führungskraft?
B: Schwierig. Mein Chef ist es gewohnt, alle im Blick zu haben. Der ruft dann schon mal an und fragt, woran man gerade sitzt. Das fühlt sich an wie Misstrauen. Ich glaube, er weiß nicht so recht, wie er uns auf Distanz führen soll.
I: Und mit den Kollegen?
B: Mit zwei Kollegen telefoniere ich fast täglich, das ist eher besser geworden als vorher, weil wir uns bewusst austauschen. Andere sehe ich gar nicht mehr, da ist der Kontakt eingeschlafen.
I: Was würden Sie sich für die Zukunft wünschen?
B: Ich möchte auf jeden Fall im Homeoffice bleiben, das ist für mich ein großer Gewinn an Lebensqualität. Aber die Führungskräfte müssten lernen, Vertrauen zu haben.`;

const INTERVIEW_C = `Interview C – Studentin und Werkstudentin, 24 Jahre, Marketingagentur
I: Wie erlebst du das Arbeiten von zu Hause?
B: Puh, ehrlich gesagt anstrengend. Ich wohne in einer WG, mein Schreibtisch steht im Schlafzimmer. Ich schlafe, arbeite und lerne im selben Raum. Manchmal habe ich das Gefühl, ich komme gar nicht mehr raus.
I: Wie wirkt sich das auf dich aus?
B: Ich fühle mich oft isoliert. Ich bin neu in der Agentur und kenne die meisten Leute nur als kleine Kacheln im Videocall. Man traut sich auch nicht, einfach mal anzurufen und eine dumme Frage zu stellen.
I: Gibt es auch Vorteile?
B: Klar, ich spare mir eine Stunde Fahrtzeit, und ich kann Vorlesungen und Arbeit besser kombinieren. Wenn ich vormittags Uni habe, arbeite ich halt am Nachmittag.
I: Wie organisierst du dich?
B: Mit Timeboxing. Ich blocke mir im Kalender feste Zeiten für die Arbeit und für die Uni, sonst verschwimmt alles. Und ich schalte nach 19 Uhr die Benachrichtigungen aus.`;

interface CodeSpec {
  name: string;
  description?: string;
  anchor?: string;
  rules?: string;
  children?: CodeSpec[];
}

const CODEBOOK: CodeSpec[] = [
  {
    name: 'Arbeitsorganisation',
    description: 'Wie Arbeit zeitlich und räumlich im Homeoffice organisiert wird.',
    children: [
      {
        name: 'Arbeitszeit',
        description: 'Aussagen zur Lage, Dauer und Einteilung der Arbeitszeit.',
        children: [
          {
            name: 'Flexible Zeiteinteilung',
            description: 'Die befragte Person beschreibt Freiräume, die Arbeitszeit selbst zu bestimmen und an private Anforderungen anzupassen.',
            anchor: '„Ich kann mir den Tag so einteilen, wie es für die Familie passt.“ (Interview A)',
            rules: 'Nur codieren, wenn die Flexibilität explizit genannt wird. Bewertungen der Flexibilität zusätzlich unter „Bewertung Homeoffice“ codieren.',
          },
          {
            name: 'Entgrenzung / Mehrarbeit',
            description: 'Arbeit dehnt sich in Freizeit aus; Überstunden, Arbeit am Abend oder im Urlaub.',
            anchor: '„… und plötzlich ist es elf Uhr.“ (Interview A)',
            rules: 'Abgrenzung zu „Ständige Erreichbarkeit“: Hier geht es um tatsächlich geleistete Arbeit, nicht um die Erwartung, erreichbar zu sein.',
          },
        ],
      },
      {
        name: 'Arbeitsplatz zu Hause',
        description: 'Räumliche und technische Bedingungen des häuslichen Arbeitsplatzes.',
        children: [
          { name: 'Technische Ausstattung', description: 'Hardware, Software, Mobiliar.' },
          {
            name: 'Räumliche Trennung',
            description: 'Ob und wie Arbeits- und Wohnbereich voneinander getrennt sind.',
            anchor: '„Wenn ich die Tür zumache, ist Feierabend.“ (Interview B)',
          },
        ],
      },
    ],
  },
  {
    name: 'Soziale Beziehungen',
    description: 'Beziehungen zu Kolleg:innen, Führungskräften und im privaten Umfeld.',
    children: [
      { name: 'Kontakt zum Team', description: 'Formeller und informeller Austausch mit Kolleg:innen.' },
      {
        name: 'Führung & Vertrauen',
        description: 'Führungsverhalten auf Distanz, Kontrolle vs. Vertrauen.',
        children: [
          { name: 'Vertrauensbasierte Führung', description: 'Führung über Ergebnisse, Autonomie, Wertschätzung.' },
          { name: 'Kontrolle / Misstrauen', description: 'Kontrollierendes Verhalten, Überwachung, Misstrauen.' },
        ],
      },
      { name: 'Familie & Haushalt', description: 'Vereinbarkeit mit Familie, Kinderbetreuung, Mitbewohner:innen.' },
    ],
  },
  {
    name: 'Belastungen',
    description: 'Erlebte Belastungen und Beanspruchungen im Homeoffice.',
    children: [
      { name: 'Isolation', description: 'Gefühle von Einsamkeit oder fehlender Zugehörigkeit.' },
      {
        name: 'Ständige Erreichbarkeit',
        description: 'Erwartete oder selbst auferlegte permanente Verfügbarkeit.',
        rules: 'Abgrenzung zu „Entgrenzung / Mehrarbeit“ beachten.',
      },
      { name: 'Bewegungsmangel', description: 'Fehlende körperliche Aktivität, langes Sitzen.' },
    ],
  },
  {
    name: 'Ressourcen & Bewältigung',
    description: 'Strategien und Ressourcen, mit denen Belastungen begegnet wird.',
    children: [
      { name: 'Routinen & Rituale', description: 'Feste Abläufe, die Struktur geben und Übergänge markieren.' },
      { name: 'Selbstorganisation', description: 'Planungs- und Strukturierungstechniken (Listen, Timeboxing …).' },
      { name: 'Pausen & Bewegung', description: 'Bewusst eingeplante Pausen und körperliche Aktivität.' },
    ],
  },
  {
    name: 'Bewertung Homeoffice',
    description: 'Zusammenfassende Bewertung des Homeoffice durch die befragte Person.',
    children: [
      { name: 'positiv' },
      { name: 'negativ' },
      { name: 'ambivalent' },
    ],
  },
];

const CODINGS: Record<string, [string, string][]> = {
  A: [
    ['Flexible Zeiteinteilung', 'Ich kann mir den Tag so einteilen, wie es für die Familie passt.'],
    ['Familie & Haushalt', 'Wenn ich nachmittags zwei Stunden für die Kinder brauche, arbeite ich das abends nach.'],
    ['Räumliche Trennung', 'Der Laptop steht im Wohnzimmer, weil wir kein Arbeitszimmer haben.'],
    ['Entgrenzung / Mehrarbeit', 'Abends sehe ich dann das Postfach und denke, ich beantworte nur noch schnell zwei Mails – und plötzlich ist es elf Uhr.'],
    ['Entgrenzung / Mehrarbeit', 'Am Anfang habe ich fast jeden Tag zwei, drei Stunden mehr gearbeitet, ohne es zu merken.'],
    ['Routinen & Rituale', 'Ja, ich habe mir feste Rituale angewöhnt. Morgens gehe ich einmal um den Block, so als würde ich ins Büro fahren, und um 18 Uhr klappe ich den Laptop zu und stelle ihn in den Schrank.'],
    ['Kontakt zum Team', 'Früher hat man in der Kaffeeküche mitbekommen, was los ist. Jetzt ist jede Kommunikation geplant, man hat Termine, Videocalls, aber dieser informelle Austausch ist weg.'],
    ['Isolation', 'Manchmal fühle ich mich schon ziemlich allein mit meinen Aufgaben.'],
    ['Vertrauensbasierte Führung', 'Sie vertraut uns, es gibt keine Kontrolle über Online-Status oder so.'],
    ['Vertrauensbasierte Führung', 'Das empfinde ich als große Wertschätzung.'],
    ['Ständige Erreichbarkeit', 'Teams ist immer offen, das Handy auch, und wenn eine Nachricht kommt, erwartet man irgendwie eine schnelle Antwort.'],
    ['Entgrenzung / Mehrarbeit', 'Selbst im Urlaub habe ich ab und zu reingeschaut.'],
    ['ambivalent', 'Gemischt. Ich möchte die Flexibilität nicht mehr missen, aber ich würde mir wünschen, zwei Tage pro Woche wieder im Büro zu sein'],
    ['Familie & Haushalt', 'Ich kann mir den Tag so einteilen, wie es für die Familie passt.'],
    ['Flexible Zeiteinteilung', 'Ich möchte die Flexibilität nicht mehr missen'],
    ['Ständige Erreichbarkeit', 'Selbst im Urlaub habe ich ab und zu reingeschaut.'],
    ['Räumliche Trennung', 'um 18 Uhr klappe ich den Laptop zu und stelle ihn in den Schrank'],
    ['Kontakt zum Team', 'wegen der Kolleginnen und Kollegen und weil die Grenzen dann klarer sind'],
  ],
  B: [
    ['Technische Ausstattung', 'Wir hatten anfangs nicht einmal Laptops für alle, ich habe die ersten Wochen mit meinem privaten Rechner gearbeitet.'],
    ['Technische Ausstattung', 'ich habe einen zweiten Bildschirm und einen ordentlichen Stuhl bekommen.'],
    ['Räumliche Trennung', 'Ich habe das Glück, dass das Zimmer meines Sohnes frei geworden ist. Das ist jetzt mein Büro. Wenn ich die Tür zumache, ist Feierabend.'],
    ['Familie & Haushalt', 'Ich habe das Glück, dass das Zimmer meines Sohnes frei geworden ist.'],
    ['Kontrolle / Misstrauen', 'Aber die Führungskräfte müssten lernen, Vertrauen zu haben.'],
    ['positiv', 'Ich arbeite konzentrierter. Im Amt wird man ständig unterbrochen, hier kann ich Akten am Stück abarbeiten.'],
    ['Selbstorganisation', 'Ich mache mir jeden Morgen eine Liste und hake ab, das gibt mir Struktur.'],
    ['Bewegungsmangel', 'jetzt sitze ich manchmal acht Stunden am Stück.'],
    ['Pausen & Bewegung', 'mittags eine halbe Stunde spazieren zu gehen, das ist meine feste Pause.'],
    ['Routinen & Rituale', 'mittags eine halbe Stunde spazieren zu gehen'],
    ['Kontrolle / Misstrauen', 'Der ruft dann schon mal an und fragt, woran man gerade sitzt. Das fühlt sich an wie Misstrauen.'],
    ['Kontakt zum Team', 'Mit zwei Kollegen telefoniere ich fast täglich, das ist eher besser geworden als vorher, weil wir uns bewusst austauschen.'],
    ['Kontakt zum Team', 'Andere sehe ich gar nicht mehr, da ist der Kontakt eingeschlafen.'],
    ['positiv', 'Ich möchte auf jeden Fall im Homeoffice bleiben, das ist für mich ein großer Gewinn an Lebensqualität.'],
  ],
  C: [
    ['Räumliche Trennung', 'Ich wohne in einer WG, mein Schreibtisch steht im Schlafzimmer. Ich schlafe, arbeite und lerne im selben Raum.'],
    ['Isolation', 'Ich fühle mich oft isoliert. Ich bin neu in der Agentur und kenne die meisten Leute nur als kleine Kacheln im Videocall.'],
    ['Kontakt zum Team', 'Man traut sich auch nicht, einfach mal anzurufen und eine dumme Frage zu stellen.'],
    ['Flexible Zeiteinteilung', 'ich kann Vorlesungen und Arbeit besser kombinieren. Wenn ich vormittags Uni habe, arbeite ich halt am Nachmittag.'],
    ['Selbstorganisation', 'Mit Timeboxing. Ich blocke mir im Kalender feste Zeiten für die Arbeit und für die Uni, sonst verschwimmt alles.'],
    ['Ständige Erreichbarkeit', 'ich schalte nach 19 Uhr die Benachrichtigungen aus.'],
    ['Selbstorganisation', 'Und ich schalte nach 19 Uhr die Benachrichtigungen aus.'],
    ['Isolation', 'Manchmal habe ich das Gefühl, ich komme gar nicht mehr raus.'],
    ['Räumliche Trennung', 'Ich schlafe, arbeite und lerne im selben Raum. Manchmal habe ich das Gefühl, ich komme gar nicht mehr raus.'],
    ['Familie & Haushalt', 'Ich wohne in einer WG'],
    ['positiv', 'Klar, ich spare mir eine Stunde Fahrtzeit'],
    ['negativ', 'Puh, ehrlich gesagt anstrengend.'],
  ],
};

/**
 * Unabhängige Zweitcodierung von Interview A und B durch eine zweite Person –
 * mit typischen Abweichungen (andere Segmentgrenzen, andere Subcodes,
 * ausgelassene und zusätzliche Stellen).
 */
const SECOND_CODINGS: Record<string, [string, string][]> = {
  A: [
    ['Flexible Zeiteinteilung', 'Ich kann mir den Tag so einteilen, wie es für die Familie passt.'],
    ['Familie & Haushalt', 'Wenn ich nachmittags zwei Stunden für die Kinder brauche, arbeite ich das abends nach.'],
    ['Räumliche Trennung', 'Der Laptop steht im Wohnzimmer, weil wir kein Arbeitszimmer haben.'],
    [
      'Entgrenzung / Mehrarbeit',
      'Abends sehe ich dann das Postfach und denke, ich beantworte nur noch schnell zwei Mails – und plötzlich ist es elf Uhr. Am Anfang habe ich fast jeden Tag zwei, drei Stunden mehr gearbeitet, ohne es zu merken.',
    ],
    ['Routinen & Rituale', 'Morgens gehe ich einmal um den Block, so als würde ich ins Büro fahren, und um 18 Uhr klappe ich den Laptop zu und stelle ihn in den Schrank.'],
    ['Kontakt zum Team', 'Früher hat man in der Kaffeeküche mitbekommen, was los ist. Jetzt ist jede Kommunikation geplant, man hat Termine, Videocalls, aber dieser informelle Austausch ist weg.'],
    ['Isolation', 'Manchmal fühle ich mich schon ziemlich allein mit meinen Aufgaben.'],
    ['Vertrauensbasierte Führung', 'Sie vertraut uns, es gibt keine Kontrolle über Online-Status oder so. Wir haben einmal pro Woche ein kurzes Gespräch, und ansonsten zählt das Ergebnis.'],
    ['Ständige Erreichbarkeit', 'Teams ist immer offen, das Handy auch, und wenn eine Nachricht kommt, erwartet man irgendwie eine schnelle Antwort.'],
    ['Ständige Erreichbarkeit', 'Selbst im Urlaub habe ich ab und zu reingeschaut.'],
    ['ambivalent', 'Gemischt. Ich möchte die Flexibilität nicht mehr missen, aber ich würde mir wünschen, zwei Tage pro Woche wieder im Büro zu sein'],
    ['Isolation', 'dieser informelle Austausch ist weg'],
  ],
  B: [
    ['Technische Ausstattung', 'Wir hatten anfangs nicht einmal Laptops für alle, ich habe die ersten Wochen mit meinem privaten Rechner gearbeitet.'],
    ['Technische Ausstattung', 'ich habe einen zweiten Bildschirm und einen ordentlichen Stuhl bekommen.'],
    ['Räumliche Trennung', 'Ich habe das Glück, dass das Zimmer meines Sohnes frei geworden ist. Das ist jetzt mein Büro. Wenn ich die Tür zumache, ist Feierabend.'],
    ['Selbstorganisation', 'Ich mache mir jeden Morgen eine Liste und hake ab, das gibt mir Struktur.'],
    ['Selbstorganisation', 'Ich arbeite konzentrierter.'],
    ['Bewegungsmangel', 'Die Bewegung. Früher bin ich mit dem Fahrrad zur Arbeit gefahren, jetzt sitze ich manchmal acht Stunden am Stück.'],
    ['Pausen & Bewegung', 'mittags eine halbe Stunde spazieren zu gehen, das ist meine feste Pause.'],
    ['Kontrolle / Misstrauen', 'Der ruft dann schon mal an und fragt, woran man gerade sitzt. Das fühlt sich an wie Misstrauen.'],
    ['Kontakt zum Team', 'Mit zwei Kollegen telefoniere ich fast täglich, das ist eher besser geworden als vorher, weil wir uns bewusst austauschen.'],
    ['positiv', 'Ich möchte auf jeden Fall im Homeoffice bleiben, das ist für mich ein großer Gewinn an Lebensqualität.'],
  ],
};

export const SAMPLE_CODER_A = { id: 'beispiel-lena', name: 'Lena (Erstcodierung)' };
export const SAMPLE_CODER_B = { id: 'beispiel-jonas', name: 'Jonas (Zweitcodierung)' };

export function createSampleProject(opts: { secondCoder?: boolean } = {}): Project {
  const p = createEmptyProject(opts.secondCoder ? 'Beispiel: Intercoder-Übung Homeoffice' : 'Beispiel: Erleben von Homeoffice');
  p.memo =
    'Forschungsfrage: Wie erleben Beschäftigte die Arbeit im Homeoffice, und welche Strategien entwickeln sie im Umgang mit Belastungen?\n\nMethode: inhaltlich strukturierende qualitative Inhaltsanalyse (deduktiv-induktive Kategorienbildung).';
  const byName = new Map<string, ID>();
  const create = (specs: CodeSpec[], parentId: ID | null) => {
    for (const s of specs) {
      const c = addCode(p, {
        name: s.name,
        parentId,
        description: s.description,
        anchorExamples: s.anchor,
        codingRules: s.rules,
      });
      byName.set(s.name, c.id);
      if (s.children) create(s.children, c.id);
    }
  };
  create(CODEBOOK, null);
  p.codes[byName.get('Bewertung Homeoffice')!].memo =
    'Diese Kategorie wurde erst nach dem ersten Materialdurchgang ergänzt (induktiv).';

  const group = addDocumentGroup(p, 'Interviews Welle 1');
  const docs: Record<string, ID> = {
    A: addDocument(p, 'Interview A', INTERVIEW_A, group.id).id,
    B: addDocument(p, 'Interview B', INTERVIEW_B, group.id).id,
    C: addDocument(p, 'Interview C', INTERVIEW_C, group.id).id,
  };
  p.variableNames = ['Alter', 'Branche'];
  p.documents[docs.A].variables = { Alter: '38', Branche: 'IT' };
  p.documents[docs.B].variables = { Alter: '52', Branche: 'Verwaltung' };
  p.documents[docs.C].variables = { Alter: '24', Branche: 'Marketing' };
  p.documents[docs.A].memo = 'Sehr reflektierte Interviewpartnerin, betont mehrfach die Vereinbarkeit mit der Familie.';

  const coderA = opts.secondCoder ? ensureCoder(p, SAMPLE_CODER_A).id : undefined;
  const apply = (codings: Record<string, [string, string][]>, coderId?: string) => {
    for (const [key, list] of Object.entries(codings)) {
      const doc = p.documents[docs[key]];
      for (const [codeName, phrase] of list) {
        const start = doc.text.indexOf(phrase);
        const codeId = byName.get(codeName);
        if (start < 0 || !codeId) continue;
        addSegment(p.segments, doc.id, codeId, start, start + phrase.length, '', coderId);
      }
    }
  };
  apply(CODINGS, coderA);
  if (opts.secondCoder) {
    apply(SECOND_CODINGS, ensureCoder(p, SAMPLE_CODER_B).id);
    p.memo +=
      '\n\nIntercoder-Übung: Interview A und B wurden von Lena und Jonas unabhängig codiert. Ansicht „Intercoder“ öffnen, um die Übereinstimmung zu prüfen und Abweichungen zu besprechen.';
  }
  const seg = Object.values(p.segments).find((s) => s.codeId === byName.get('Kontrolle / Misstrauen'));
  if (seg) seg.comment = 'Kontrastfall zu Interview A – Führungsstil als zentrale Ressource?';

  // Gewichtung: besonders prägnante Stellen
  const weigh = (key: string, phraseStart: string, weight: number) => {
    const doc = p.documents[docs[key]];
    const at = doc.text.indexOf(phraseStart);
    for (const sg of Object.values(p.segments)) if (sg.documentId === doc.id && sg.start === at) sg.weight = weight;
  };
  weigh('A', 'Abends sehe ich dann das Postfach', 90);
  weigh('A', 'Selbst im Urlaub', 60);
  weigh('C', 'Ich fühle mich oft isoliert', 100);
  weigh('B', 'Der ruft dann schon mal an', 80);

  // Themenmatrix: erste Fallzusammenfassungen
  if (!opts.secondCoder) {
    setSummary(
      p,
      docs.A,
      byName.get('Belastungen')!,
      'Starke Entgrenzung: beantwortet abends Mails, anfangs täglich 2–3 Std. Mehrarbeit, schaut selbst im Urlaub rein; fühlt sich teils allein mit den Aufgaben.',
    );
    setSummary(
      p,
      docs.C,
      byName.get('Belastungen')!,
      'Ausgeprägte Isolation als Berufseinsteigerin (kennt Kolleg:innen nur aus Videocalls); fehlende räumliche Trennung in der WG verstärkt das Gefühl, „nicht mehr rauszukommen“.',
    );
    setSummary(
      p,
      docs.A,
      null,
      'Vereinbarkeit mit der Familie als Leitmotiv; Homeoffice ermöglicht Flexibilität, kostet aber Abgrenzung. Bewältigt durch feste Rituale (Spaziergang, Laptop in den Schrank). Gesamturteil ambivalent.',
    );
  }
  return p;
}
