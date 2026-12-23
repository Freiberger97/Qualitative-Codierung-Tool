# QualiCode – Qualitative Inhaltsanalyse

QualiCode ist ein browserbasiertes Werkzeug zum Codieren von Texten nach den Verfahren der qualitativen Inhaltsanalyse (z. B. Mayring, Kuckartz). Funktionen und Bedienkonzepte sind von MAXQDA, ATLAS.ti und f4analyse inspiriert. Der Schwerpunkt liegt darauf, **hierarchische Codesysteme übersichtlich, leicht anlegbar und gut verwaltbar** zu machen.

- Läuft vollständig im Browser, ohne Server und ohne Installation.
- Daten bleiben lokal im Browser (IndexedDB), mit **automatischer Sicherung jede Minute**. Zum gemeinsamen Arbeiten lassen sich Projekte über einen **gemeinsamen Ordner** (z. B. Nextcloud) oder über **Google Drive** abgleichen.
- Austausch mit anderer QDA-Software über das REFI-QDA-Standardformat (`.qdpx`, `.qdc`) und mit **Taguette** (`.sqlite3`).

## Schnellstart

Voraussetzung ist Node.js 20.19 oder neuer (empfohlen: 22).

```bash
npm install
npm run dev        # Entwicklungsserver auf http://localhost:5173
```

Auf der Startseite können Sie das **Beispielprojekt** öffnen (drei fiktive Interviews zum Thema Homeoffice mit fertigem Kategoriensystem) oder ein leeres Projekt anlegen.

## Veröffentlichen

QualiCode ist eine rein statische Web-App: Es gibt keinen Server, der Daten speichert. Jeder Webspace genügt, die Pfade sind relativ, auch ein Unterordner wie `https://…/institut/qualicode/` funktioniert.

**Variante A – eigener Webspace (z. B. Uni-Webspace):**

1. Paket holen: In GitHub unter *Actions → CI → letzter Lauf → Artifacts* liegt `qualicode-web` (der Inhalt von `dist/`). Alternativ lokal `npm run build`.
2. Den Inhalt per SFTP/WebDAV in den gewünschten Ordner kopieren und dabei `index.html` und `assets/` gemeinsam hochladen.
3. Bei Updates den Ordner komplett ersetzen. Wer die App geöffnet hat, bekommt den Hinweis „Neue Version verfügbar“.

Für Apache lohnt sich optional eine `.htaccess` im Ordner, damit Updates sofort ankommen. Nur verwenden, wenn der Server `.htaccess` mit `AllowOverride FileInfo` erlaubt, sonst antwortet er mit Fehler 500:

```apache
<IfModule mod_headers.c>
  <FilesMatch "^(sw\.js|index\.html|manifest\.webmanifest)$">
    Header set Cache-Control "no-cache"
  </FilesMatch>
</IfModule>
```

**Variante B – GitHub Pages (automatisch nach jedem erfolgreichen CI-Lauf):**

1. *Settings → Pages → Build and deployment → Source:* „GitHub Actions“.
2. *Settings → Secrets and variables → Actions → Variables:* `DEPLOY_PAGES` mit Wert `true` anlegen.
3. Ab dem nächsten Push auf den Standard-Branch veröffentlicht der Workflow `deploy-pages.yml` die App; die Adresse steht danach unter *Settings → Pages*. Manuell geht es über *Actions → Veröffentlichen → Run workflow*.

Für **private** Repositories setzt GitHub Pages ein kostenpflichtiges Konto (Pro, Team oder Enterprise) voraus. Bei öffentlichen Repositories ist es kostenlos. Öffentlich ist dann nur das Programm. Ihre Projektdaten liegen weiterhin nur im Browser der Nutzenden.

**Versionen:** Ein Tag wie `v1.0.0` (`git tag v1.0.0 && git push origin v1.0.0`) erzeugt über `release.yml` ein GitHub-Release mit dem fertigen Paket `qualicode-web-v1.0.0.zip` – nach allen Prüfungen einschließlich der Browser-Tests und nur, wenn der Tag zur `version` in `package.json` passt. Die Version der laufenden App steht unten auf der Startseite.

**Zurück zur vorigen Version:** Den Inhalt des Ordners durch das Paket des letzten guten Releases ersetzen (GitHub Pages: *Actions → Veröffentlichen* für den alten Stand erneut ausführen). Wer die App geöffnet hat, bekommt wieder den Hinweis „Neue Version verfügbar“. Projekte liegen im Browser und bleiben davon unberührt.

## Als App installieren und offline arbeiten

Die Produktionsversion ist eine installierbare Web-App (PWA). Beim ersten Besuch speichert der Browser alle Programmdateien, einschließlich der SQLite-Laufzeit für Taguette. Danach startet QualiCode auch ohne Internetverbindung. Ihre Projekte liegen ohnehin lokal im Browser.

- **Installieren:** in Chrome oder Edge über „Als App installieren“ auf der Startseite bzw. im Projektmenü oder über das Symbol in der Adressleiste, in Safari über „Teilen → Zum Home-Bildschirm“ bzw. „Zum Dock hinzufügen“. QualiCode läuft dann in einem eigenen Fenster.
- **Projektdateien per Doppelklick:** Die installierte App meldet sich in Chrome und Edge als Programm für `.qcproj`, `.qdpx` und `.sqlite3`. Ist sie als Standardprogramm gewählt, öffnet ein Doppelklick die Datei direkt.
- **Updates:** Liegt eine neue Version auf dem Server, erscheint der Hinweis „Eine neue Version von QualiCode ist verfügbar“. „Jetzt aktualisieren“ speichert vorher alle Änderungen.
- **Dauerhafter Speicher:** Beim ersten Öffnen eines Projekts bittet QualiCode den Browser um dauerhaften Speicher. Ohne diese Zusage darf der Browser die Daten bei Platzmangel löschen; Safari löscht sie sogar nach sieben Tagen ohne Nutzung, wenn die App nicht installiert ist. Chrome und Edge gewähren die Zusage still, besonders bei installierter App, Firefox fragt nach. Der Stand steht im Sicherungsdialog (Klick auf „Gespeichert“). Unabhängig davon gilt: regelmäßig eine Projektdatei sichern oder die Sicherungsdatei auf dem Gerät nutzen.

Google Drive braucht natürlich eine Verbindung. Der gemeinsame Ordner funktioniert offline weiter, die Nextcloud-App gleicht nach, sobald das Netz wieder da ist.

Der Service Worker ist nur in der gebauten Version aktiv (`npm run build` und `npm run preview`), nicht im Entwicklungsserver. Die App-Symbole erzeugt `node scripts/make-icons.cjs` aus `public/favicon.svg`.

## Sprache

Die Oberfläche gibt es auf **Deutsch und Englisch**. Beim ersten Start richtet sie sich nach der Browsersprache; umschalten lässt sie sich auf der Startseite oder im Projektmenü (*English (switch language)* bzw. *Deutsch (Sprache wechseln)*). Datum und Zahlen folgen der gewählten Sprache, ebenso Exporte (Spaltenköpfe, Überschriften, Dateinamen; CSV mit Semikolon für deutsches bzw. Komma für englisches Excel). Projektinhalte wie Codes, Dokumente und Memos werden nicht übersetzt, ebenso wenig das deutsche Beispielprojekt.

Technisch dient der deutsche Text als Schlüssel (`t('Code löschen')`), die englischen Texte stehen in `src/i18n/en.json`. `npm run i18n:check` meldet Oberflächentexte ohne `t()` und fehlende Übersetzungen; ein Unit-Test schlägt fehl, wenn eine Übersetzung fehlt. Weitere Sprachen brauchen nur einen weiteren Katalog.

## Tablet

Auf iPad und Android-Tablets (installierbar wie oben beschrieben, am besten im Querformat):

- **Markieren und codieren per Finger:** Text wie gewohnt markieren – im Text wie in der PDF-Ansicht. Das Schnellcodier-Fenster erscheint, ohne die Bildschirmtastatur zu öffnen; Codes werden einfach angetippt. Erst wenn Sie in das Suchfeld tippen, erscheint die Tastatur.
- **Langes Drücken** auf einen Code öffnet sein Menü (ersetzt den Rechtsklick).
- **Antippen einer codierten Textstelle** zeigt, was dort codiert ist: Codierung auswählen oder entfernen (ersetzt den Rechtsklick im Text). Langes Drücken im Text markiert wie gewohnt ein Wort.
- **Mehrere Codes:** *Mehrere auswählen …* im Code-Menü startet den Auswahlmodus. Jedes Antippen wählt einen Code aus oder ab, *Fertig* beendet den Modus; dazwischen stehen alle Sammelaktionen bereit.
- Größere Bedienflächen bei Touch-Bedienung. Eingabefelder nutzen mindestens 16 px Schrift, damit iPadOS nicht hineinzoomt.
- **Hochformat:** Der Detailbereich erscheint als Schublade über dem Text (Symbol oben rechts) statt als dritte Spalte.
- Ziehen und Ablegen von Codes ist mit dem Finger nicht in allen Browsern möglich; *Verschieben nach …* im Code-Menü funktioniert überall.

## Handy

Auf schmalen Bildschirmen (bis 700 px) ordnet sich die Oberfläche neu:

- Dokumente und Codesystem liegen in einer **Schublade** (Symbol oben links), der Text hat die volle Breite. Ein Dokument anzutippen schließt die Schublade.
- Der Detailbereich öffnet sich wie am Tablet im Hochformat als Schublade von rechts.
- **Codieren:** Langes Drücken markiert ein Wort, die Anfasser erweitern die Markierung; *Satz* und *Absatz* im Schnellcodier-Fenster erweitern sie mit einem Fingertipp. Ein Tippen auf die Absatznummer markiert den ganzen Absatz. Das Fenster kürzt auf kleinen Bildschirmen seine Codeliste (sie lässt sich schieben), damit Suchfeld und Schaltflächen sichtbar bleiben.
- Antippen einer codierten Stelle und langes Drücken auf einen Code funktionieren wie unter „Tablet“ beschrieben.

Eine eigenständige **Android-App** (APK) gibt es für die rein lokale Fassung im Zweig `claude/qualicode-local`.

## Schnellzugriff

`Strg+K` (Mac: `⌘K`) oder das ⌘-Symbol oben rechts öffnet den Schnellzugriff: ein Suchfeld für **Dokumente, Codes, Ansichten und Befehle** (alle Einträge des Projektmenüs, Import, neuer Code, Rückgängig …). Tippen, mit den Pfeiltasten wählen, `Enter` öffnet. Bei einem Code zeigt `Umschalt+Enter` dessen Segmente. Die Suche ignoriert Groß-/Kleinschreibung und Umlaute, verlangt alle eingegebenen Wörter und durchsucht auch den Pfad eines Codes („belast isol“ findet *Belastungen › Isolation*).

## Barrierefreiheit

- **Alles per Tastatur:** Menüs (Pfeiltasten, Enter, Esc), Codebaum (siehe *Tastenkürzel*), Dialoge (der Fokus bleibt im Dialog, Esc schließt, danach kehrt der Fokus zurück). Im Dokument markiert **Alt+↓ / Alt+↑** den nächsten bzw. vorigen Absatz und öffnet das Schnellcodier-Fenster, mit Umschalt wird die Markierung erweitert; Code tippen, Enter.
- **Bildschirmleser:** Dialoge, Menüs, Codebaum und Tabellen tragen passende Rollen und Namen; alle Eingabefelder sind beschriftet, scrollbare Bereiche erreichbar.
- **Kontrast** nach WCAG AA (4,5 : 1) im hellen und dunklen Farbschema; *Interviewer abblenden* nutzt ein gedämpftes Grau, das diese Grenze einhält.
- Geprüft wird automatisch mit [axe-core](https://github.com/dequelabs/axe-core) nach WCAG 2.1 A/AA in allen Hauptansichten, im hellen und dunklen Farbschema, im leeren Projekt und in der PDF-Ansicht (`e2e/a11y-scan.spec.ts`). Eine Prüfung mit echten Bildschirmlesern (NVDA, VoiceOver) steht noch aus; die Code-Landkarte ist eine Grafik und hat die Baumansicht bzw. das Codebuch als zugängliche Alternative.

## Funktionen

### Hierarchisches Codesystem

Das Codesystem bedienen Sie wie einen Outliner (Workflowy, Word-Gliederung):

| Taste | Wirkung |
| --- | --- |
| `Enter` | neuer Code auf gleicher Ebene; beim Benennen: speichern und direkt den nächsten Code anlegen |
| `Tab` / `Umschalt+Tab` beim Benennen, sonst `Alt+→` / `Alt+←` (Mac: `⌥→` / `⌥←`) | einrücken (zum Subcode machen) / ausrücken. `Alt+Umschalt+→` / `←` geht weiterhin, schaltet unter Windows aber oft die Tastaturbelegung um. Außerhalb der Eingabe führt `Tab` aus dem Codebaum hinaus zum nächsten Bereich (Tastatur und Bildschirmleser bleiben nicht hängen). |
| `Strg+Enter`, `Einfg` | neuer Subcode |
| `F2`, Doppelklick | umbenennen |
| `Alt+↑` / `Alt+↓` | unter Geschwistern verschieben |
| `←` `→` `↑` `↓` | navigieren, ein-/ausklappen |
| `Entf` | löschen (mit Wahl: Subcodes behalten oder mitlöschen) |
| `Strg+D` / `Strg+M` (Mac: `⌘D` / `⌃M`) | duplizieren / zusammenführen |
| `Strg`/`⌘`+Klick, `Umschalt`+Klick | mehrere Codes auswählen (einzeln bzw. Bereich); `Umschalt+↑/↓` erweitert, `Strg+A` wählt alle sichtbaren, `Esc` hebt auf |

So entsteht eine ganze Hierarchie, ohne dass Sie die Tastatur verlassen: Code tippen, `Enter`, nächster Code, `Tab` für eine Ebene tiefer, und `Enter` in einer leeren Zeile beendet die Eingabe.

Weitere Funktionen:

- **Gliederung einfügen:** eine eingerückte Liste aus Word, einem Theoriekapitel oder einem bestehenden Kategoriensystem einfügen, mit Live-Vorschau. Erkannt werden Einrückungen, Aufzählungszeichen, Nummerierungen (`1.2.3`) und Markdown-Überschriften. Text nach `::` wird zur Definition. Gleichnamige Codes werden zusammengeführt statt doppelt angelegt.
- **Drag & Drop:** Codes vor, hinter oder in andere Codes ziehen.
- **Mehrfachauswahl:** Mehrere ausgewählte Codes lassen sich gemeinsam ziehen, verschieben, in einen Zielcode zusammenführen (der Zielcode darf einer der ausgewählten sein), einfärben, löschen, als Gliederung kopieren oder in der Segmentliste anzeigen. Der Detailbereich zeigt dann eine Übersicht der Auswahl mit Anzahl der Codierungen.
- **Kontextmenü:** Subcode anlegen, Farbe (optional für den ganzen Teilbaum), verschieben nach …, zusammenführen mit …, duplizieren, Subcodes alphabetisch sortieren, Teilbaum auf- oder zuklappen, als Gliederung kopieren.
- **Übersicht:** hierarchische Nummerierung (1, 1.1, 1.1.2), Hilfslinien für die Einrückung, Filter mit Anzeige der Vorfahren, Ansicht „Nur Hauptkategorien“ oder „bis Ebene n“.
- **Häufigkeiten:** Anzahl der Segmente je Code. Bei eingeklappten Codes erscheint die Summe inklusive aller Subcodes (Σ), wie in MAXQDA.
- **Farben:** Neue Hauptkategorien bekommen automatisch gut unterscheidbare Farben, Subcodes erben die Farbe ihres Elterncodes.

### Codieren

- Text markieren, dann im **Schnellcodier-Fenster** einen Code tippen und `Enter` drücken. Die Tasten `1` bis `9` vergeben zuletzt verwendete Codes. Existiert der Code noch nicht, wird er neu angelegt, wahlweise als Subcode des ausgewählten Codes.
- Alternativ einen Code im Baum anklicken, die Markierung auf einen Code ziehen oder das Rechtsklick-Menü nutzen.
- **In-Vivo-Codierung** sowie Erweiterung der Markierung auf ganze Sätze oder Absätze.
- Ein Klick auf die **Absatznummer** markiert den ganzen Absatz, `Umschalt`-Klick erweitert die Markierung. Wie bei `Alt`+`↓` und dem Knopf *Absatz* bleiben Sprecherkennungen („B:“) und Zeitmarken am Rand außen vor – codiert wird der Beitrag selbst.
- **Codierstreifen** am Rand zeigen alle Codierungen mit Codenamen. Überlappende Segmente liegen in eigenen Spalten. Ein Klick auf den Streifen wählt das Segment aus, beim Darüberfahren wird es im Text hervorgehoben. `Entf` (auf dem Mac `⌫`) entfernt die ausgewählte Codierung, sofern sie gerade zu sehen ist (im geöffneten Dokument, als Fundstelle oder im Detailbereich); die Meldung bietet *Rückgängig* an und nennt beim Darüberfahren den Schritt.
- Hervorhebung im Text: alle Codes, nur der ausgewählte Code (inklusive Subcodes) oder keine.
- Überlappende Codierungen desselben Codes werden automatisch zusammengefasst.
- Segmente lassen sich kommentieren, einem anderen Code zuordnen, in ihren Grenzen anpassen und **als Ankerbeispiel** in die Codedefinition übernehmen.
- **Gewichtung:** Im Detailbereich erhält ein Segment ein Gewicht von 0 bis 100, z. B. für Relevanz, Typikalität oder Ausprägung (wie in MAXQDA). Die Segmentliste filtert nach Mindestgewicht und sortiert nach Gewicht. So finden Sie die prägnantesten Stellen für Ankerbeispiele oder Zitate.

### Codierfortschritt

- **Nächste uncodierte Stelle** (`Alt+N` oder ⏭ über dem Text): markiert den nächsten Absatz ohne Codierung und öffnet das Schnellcodier-Fenster. Sprecherkennung und Zeitmarken bleiben außen vor, Interviewer-Beiträge werden übersprungen. So lässt sich ein Transkript zügig durcharbeiten: `Alt+N`, Code tippen, `Enter`, `Alt+N` …
- **Abdeckung:** Neben der Wortzahl steht, wie viel Prozent der zu codierenden Absätze mindestens eine Codierung tragen; im Detailbereich des Dokuments als Balken.
- **Fertig codiert:** Mit dem Haken über dem Text (oder im Dokumentmenü bzw. Detailbereich) markieren Sie ein Dokument als von Ihnen fertig codiert. Die Dokumentliste zeigt den Haken und zählt mit (✓ 3/12). Die Markierung gilt je Person und wird mit dem Team abgeglichen, sodass sichtbar ist, wer womit fertig ist – auch beim unabhängigen Codieren.

### Kategorien ausdifferenzieren

Für den Schritt von der groben Hauptkategorie zu Subkategorien (Kuckartz): In *Segmente* genau eine Kategorie auswählen und **Ausdifferenzieren** einschalten. Unter jedem Segment erscheinen die Subcodes als Knöpfe – ein Klick ordnet das Segment zu, ein zweiter legt es zurück. Schneller per Tastatur: Segment auswählen, Ziffer `1`–`9` des Subcodes drücken; die Auswahl springt zum nächsten noch nicht verteilten Segment. *Neuer Subcode …* legt einen an und ordnet gleich zu. Eine Zeile über der Liste zeigt, wie viele Segmente noch direkt in der Kategorie liegen, und hält die Ziffern der Subcodes im Blick; die Reihenfolge bleibt während des Verteilens stehen. Sind alle Segmente verteilt, sagt die Zeile das und bietet *Ausdifferenzieren beenden* an. Gewicht, Kommentar und Paraphrasen eines Segments bleiben beim Umcodieren erhalten (auch bei *Anderem Code zuordnen*).

### Codierleitfaden (Codebuch)

- Jeder Code hat **Definition**, **Ankerbeispiele**, **Kodierregeln/Abgrenzung** und ein **Memo**.
- Die Ansicht *Codebuch* zeigt das gesamte Kategoriensystem als bearbeitbare Tabelle, mit Filter „ohne Definition“ und einer Vollständigkeitsanzeige.
- Export als Word (`.doc`), HTML, Markdown, CSV/Excel, Gliederung (TXT) und REFI-QDA-Codebuch (`.qdc`) sowie Druck/PDF.

### Auswertung

- **Segmente** (Retrieval): alle codierten Textstellen nach Codes, Dokumenten, Dokumentvariablen und Gewicht filtern, nach Code, Dokument oder Gewicht ordnen, als CSV oder HTML exportieren.
- **Kombinierte Abfragen** (in der Segmentliste unter *Verknüpfung der Codes*):
  - **UND:** nur Stellen, an denen alle gewählten Codes zusammentreffen. Wählbar ist, ob sie sich überschneiden, im selben Absatz oder im selben Dokument liegen müssen.
  - **NICHT:** *Code ausschließen* blendet Stellen aus, die mit einem bestimmten Code zusammenfallen.
  - **Fälle nach Variablen:** beliebig viele Bedingungen wie `Branche = IT` und `Alter > 40` (Vergleiche `=`, `≠`, `enthält`, `<`, `>`).
  - Der Titel nennt die Abfrage, z. B. „Arbeitszeit UND Familie“; der Export übernimmt das Ergebnis.
  - Über der Liste stehen alle aktiven Filter jenseits der Codeauswahl (Dokumente, Gewicht, Verknüpfung, NICHT-Codes, Variablen, Textsuche) als Chips. Ein Klick auf das × hebt einen Filter auf, *Alle Filter zurücksetzen* alle auf einmal; die gewählten Codes bleiben.
- **Zusammenfassende Inhaltsanalyse nach Mayring** (Ansicht *Zusammenfassen*): Sie wählen einen Code als Material, z. B. eine Hauptkategorie mit Subcodes. Jede codierte Stelle wird zur Analyseeinheit und erhält in einer Tabelle **Paraphrase** (Z1), **Generalisierung** auf das oben festgelegte Abstraktionsniveau (Z2) und **Reduktion** (Z3/Z4). Gleichlautende Reduktionen bündeln sich zu Kategorien. *Kategorien anlegen …* macht daraus Codes, die Generalisierungen landen in deren Definition, und codiert die zugehörigen Stellen gleich mit: induktive Kategorienbildung direkt aus dem Material. Export als CSV/Excel oder Word-Tabelle.
- **Themenmatrix** (Ansicht *Themen*): Fälle × Kategorien nach Kuckartz. Zu jeder Zelle schreiben Sie eine **thematische Fallzusammenfassung**; die codierten Stellen stehen beim Schreiben daneben. Die Spalte *Fall gesamt* nimmt die fallbezogene Gesamtzusammenfassung auf und zeigt dabei die übrigen Zusammenfassungen des Falls. Spalten wählen Sie über *Kategorien …* (Hauptkategorien, Ebene 2 oder einzeln), die Fälle optional nach Dokumentgruppe. Mit den Pfeiltasten wechseln Sie zwischen den Zellen, *Fundstellen anhängen* ergänzt die Absatzangaben. Export als CSV/Excel (mit Dokumentvariablen) oder als Word-Tabelle im Querformat, etwa für fallübergreifende Vergleiche und Typenbildung.
- **Code-Matrix:** Häufigkeiten je Code und Dokument, Dokumentgruppe oder Variablenausprägung (z. B. Alter, Branche). Anzeige als Anzahl, Zeilen- oder Spaltenprozent oder ja/nein. Ein Klick auf eine Zelle zeigt die Segmente.
- **Überschneidungen:** Code-Relationen (überlappende Segmente oder gleicher Absatz) als Heatmap. Ein Klick auf eine Zelle zeigt die betreffenden Stellen.
- **Code-Landkarte:** das Kategoriensystem als Baumdiagramm mit Häufigkeiten, als SVG exportierbar (z. B. für die Abschlussarbeit).
- **Textsuche:** über alle Dokumente, mit Platzhalter `*`, `OR`, „ganzes Wort“ und regulären Ausdrücken. Treffer lassen sich als Wort, Satz oder Absatz **autocodieren**.
  - **KWIC** (Stichwort im Kontext): Die Treffer erscheinen als Konkordanz, mit dem Suchwort in der Mitte und dem Kontext links und rechts.
  - Die Option *ohne Interviewer-Beiträge* lässt Fragen der Interviewenden aus.
- **Wortliste** (Ansicht *Suche → Wortliste*):
  - Worthäufigkeiten über alle oder ausgewählte Dokumente, wahlweise nur innerhalb der Stellen eines Codes und ohne Interviewer-Beiträge.
  - Deutsche Stoppwörter und Füllwörter (äh, halt, irgendwie …) werden ausgeblendet; eigene Stoppwörter und eine Mindestlänge lassen sich ergänzen.
  - Darstellung als Liste (mit Promille-Anteil und Zahl der Dokumente) oder als **Wortwolke**.
  - Ein Klick auf ein Wort zeigt alle Stellen als KWIC.
  - Der CSV-Export enthält die Häufigkeit je Dokument.
- **Memos:** Übersicht über alle Projekt-, Code- und Dokumentmemos sowie Segmentkommentare, exportierbar als Markdown.
- **Projektlogbuch** (Ansicht *Memos → Logbuch*): datierte Einträge zu Entscheidungen im Analyseprozess, z. B. „Kategorie geteilt“, „Kodierregel nach Intercoder-Besprechung ergänzt“ oder „Interview 4 ausgeschlossen“. Jeder Eintrag hat eine Kategorie (Methode, Kategoriensystem, Material, Team & Absprachen, Reflexion, Sonstiges) und die Person, die ihn angelegt hat. Das Logbuch wird mit dem Team synchronisiert und lässt sich für den Methodenteil als Markdown oder Word exportieren.

### Mehrere Codierende und Intercoder-Übereinstimmung

- **Zuordnung:** Jede Codierung und jeder neu angelegte Code wird der Person zugeordnet, die ihn angelegt hat. Den eigenen Namen tragen Sie über das Kürzel oben rechts ein. Der Detailbereich, die Segmentliste und der CSV-Export zeigen „codiert von …“. Sobald mehrere Personen sichtbar sind, tragen die Codierstreifen Kürzel.
- **Unabhängig codieren:** Oben rechts *Nur meine* wählen. Dann blenden Dokument, Codebaum-Häufigkeiten, Segmentliste, Matrix und Überschneidungen die Codierungen der anderen aus; eine Leiste im Dokument weist darauf hin. Codierungen verschiedener Personen bleiben getrennt, auch wenn sie sich überlappen.
- **Ansicht „Intercoder“:** Vergleicht zwei Personen auf drei Ebenen:
  - **Segmente:** Hat die andere Person dieselbe Kategorie mit mindestens X % Überlappung (Schnittmenge ÷ Vereinigung, Standard 80 %) vergeben? Ausgewiesen werden Prozent und κ nach Brennan & Prediger.
  - **Absätze:** Kategorie im Absatz vergeben ja/nein, mit Cohens κ.
  - **Dokumente:** Kategorie im Dokument vorhanden, mit Cohens κ.
- **Auswertungsebene:** Hauptkategorien inklusive Subcodes, Ebene 2 oder 3, oder jeder Code einzeln. Standardmäßig zählen nur Dokumente, die beide bearbeitet haben. Die Einordnung folgt Landis & Koch; die Ergebnisse lassen sich als CSV exportieren.
- **Konsensbildung:** Die Abweichungsliste zeigt jede Stelle ohne Entsprechung mit der größten Überlappung. Eine Codierung lässt sich für die andere Person übernehmen (deren abweichende Grenzen werden ersetzt) oder verwerfen; mit „Im Text zeigen“ springt man zur Stelle.
- **Kategoriensystem sperren** (Codesystem → *Weitere Optionen → Kategoriensystem sperren …*): Danach kann nur die sperrende Person, z. B. die Projektleitung, Codes anlegen, umbenennen, verschieben, löschen, zusammenführen oder Definitionen ändern. Alle anderen codieren mit den vorhandenen Codes weiter und dürfen Code-Memos schreiben. Ein Schloss im Codesystem zeigt die Sperre, und das Schnellcodier-Fenster bietet dann keine neuen Codes an. Die Sperre wird mit dem Projekt geteilt und im Logbuch vermerkt. Sie ist eine Absprache im Team, keine Zugriffskontrolle: Nach Rückfrage kann jede Person sie aufheben, auch das steht im Logbuch.
- **Zum Ausprobieren:** In der Ansicht „Intercoder“ öffnet *Beispiel mit zwei Codierenden öffnen* eine Übung, in der zwei Personen zwei Interviews unabhängig codiert haben.
- Die Zuordnung wird bei Google Drive und beim gemeinsamen Ordner mit synchronisiert und beim REFI-QDA-Austausch als Benutzer (`creatingUser`) übertragen. Ältere oder importierte Codierungen ohne Zuordnung lassen sich über das Kürzelmenü sich selbst zuweisen.

### Dokumente und Daten

- Import von **DOCX, PDF, RTF** (z. B. aus f4transkript), **TXT, Markdown, HTML**, Untertiteln (**VTT, SRT**) oder per Einfügen. Dateien lassen sich auch einfach in die Dokumentliste ziehen. Über das Format entscheidet der Inhalt, nicht die Endung. In Word-Dateien bleiben Zeilenumbrüche erhalten, Tabellenzellen stehen in einer Zeile (`I:` und Text gehören zusammen), nachverfolgte Änderungen gelten als angenommen. Fuß- und Endnoten sowie Kopfzeilen werden nicht übernommen.
- **PDF:** Der Text wird mit pdf.js ausgelesen (erst beim ersten PDF geladen, danach auch offline). Weil PDF keine Absätze kennt, setzt QualiCode sie aus dem Layout wieder zusammen: Zeilen werden verbunden, Silbentrennungen am Zeilenende aufgelöst (`Arbeits-` + `zeit` → `Arbeitszeit`, `Online-` + `Status` bleibt `Online-Status`). Seitenzahlen und Kopf- oder Fußzeilen, die sich auf vielen Seiten wiederholen, werden entfernt. Ein neuer Absatz beginnt bei größerem Zeilenabstand, bei einer kurzen Zeile am Satzende, bei Einzug, bei Sprecherkennungen (`I:`, `B:`, `Name:`) und nach f4-Zeitmarken (`#00:01:23-4#`). Gescannte PDFs ohne Textebene müssen vorher per Texterkennung (OCR) umgewandelt werden. Prüfen Sie importierte PDFs kurz; der Text lässt sich vor dem Codieren noch bearbeiten.
- **PDF im Originallayout:** Beim PDF-Import wird das Original im Browser aufbewahrt. Über *Text | PDF* oben im Dokument wechseln Sie zur Seitenansicht und markieren und codieren dort wie im Text; Codierungen erscheinen farbig hinterlegt mit dem Codenamen am Rand, ein Klick auf codierten Text oder den Namen wählt das Segment. Gespeichert wird jede Codierung am Text, sodass Auswertung, Exporte, Abgleich und Intercoder-Vergleich unverändert funktionieren und Codierungen in beiden Ansichten sichtbar sind. Dafür gleicht QualiCode PDF und Text Zeichen für Zeichen ab, auch über aufgelöste Silbentrennungen, entfernte Kopfzeilen und spätere Bearbeitungen hinweg. Wurde der Text danach geändert (etwa anonymisiert), zeigt die PDF-Ansicht einen Hinweis: **Das PDF selbst wird nicht anonymisiert** – entfernen Sie das Original dann über das Dokumentmenü. Wie Aufnahmen werden Original-PDFs nicht mit dem Projekt weitergegeben; andere Beteiligte verknüpfen ihre Kopie über *Original-PDF verknüpfen …* (geht auch für Dokumente, die z. B. aus DOCX stammen, wenn der Text übereinstimmt). Die Schalter für Hervorhebung und Schnellcodier-Fenster gelten auch hier; *Im Dokument zeigen* springt zur Zeile der Fundstelle. Beim ersten Öffnen wird der Text aller Seiten ausgelesen (mit Fortschrittsanzeige) und im Browser zwischengespeichert, danach öffnen auch lange PDFs sofort; gezeichnet werden nur Seiten in Sichtnähe. Bilder und Grafiken im PDF lassen sich nicht als Bereich codieren, nur Text.
- **Dokument mit Codierungen exportieren** (Rechtsklick auf ein Dokument → *Mit Codierungen exportieren*, oder im Schnellzugriff „Codierungen exportieren“ für das geöffnete Dokument): Word- oder HTML-Dokument mit dem vollständigen Text. Codierte Stellen sind in der Farbe des Codes hinterlegt und mit nummerierten Klammern `[3 … 3]` begrenzt – so bleiben auch überlappende Codierungen eindeutig. Rechts neben jedem Absatz stehen die dort beginnenden Codierungen mit Code (ganzer Pfad), Gewicht, Person (bei mehreren Codierenden) und Kommentar; darüber eine Legende der verwendeten Codes mit Häufigkeit sowie Variablen und Memo des Dokuments. Zeitmarken erscheinen als `[1:23]`. Es gilt der eingestellte Filter der Codierenden. Gedacht für Anhänge, Teambesprechungen und Betreuende, die das Programm nicht nutzen.
- **Anonymisieren** (*Projektmenü → Anonymisieren …* oder *Pseudonym* im Schnellcodier-Fenster einer Markierung): Eine Ersetzungsliste tauscht Namen, Orte und Kontaktdaten in allen Dokumenten gegen Pseudonyme, z. B. `Müller` → `[Person A]`. Standardmäßig gelten nur ganze Wörter, wahlweise auch reguläre Ausdrücke. Die Trefferzahl erscheint schon vor dem Ersetzen. *Vorschläge suchen* findet typische Angaben: Namen nach Anrede (Frau, Herr, Dr. …), E-Mail-Adressen, Telefonnummern, Internetadressen, Straßen sowie Postleitzahl mit Ort. Namen ohne Anrede müssen Sie selbst eintragen. Codierungen bleiben an der richtigen Stelle und schließen das Pseudonym ein. Optional wird auch außerhalb der Texte ersetzt: in den Namen von Dokumenten, Gruppen, Codes und Projekt, in Memos, Kommentaren, Paraphrasen, Fallzusammenfassungen, Codedefinitionen, Variablenwerten, im Logbuch und im Änderungsverlauf. Schreibweisen mit zusammengesetzten Umlauten (wie sie macOS-Dateinamen und manche PDFs liefern) werden mitgefunden. Die Zuordnungsliste wird bewusst nicht im Projekt gespeichert: Laden Sie sie als CSV herunter, bewahren Sie sie getrennt auf und laden Sie sie für weitere Interviews wieder, damit die Pseudonyme einheitlich bleiben. Original-PDFs und Aufnahmen betroffener Dokumente werden nicht anonymisiert; der Dialog weist darauf hin und entfernt auf Wunsch die PDFs (voreingestellt) bzw. die Aufnahmen gleich mit. Die Ersetzung lässt sich mit `Strg+Z` rückgängig machen. Die Sicherungspunkte im Browser enthalten weiterhin die Originaltexte; löschen Sie sie vor der Weitergabe.
- **Sprecher** (*Projektmenü → Sprecher …*): Absätze, die mit einer Kennung wie `I:`, `B:`, `B2:`, `Interviewerin:`, `Anna:` oder `Anna Müller:` beginnen, auch nach einer f4-Zeitmarke, werden als Beiträge erkannt. Absätze ohne Kennung gehören zum vorherigen Beitrag. Ungewöhnliche Kennungen zählen erst ab zwei Vorkommen, damit z. B. `Fazit:` nicht als Sprecher gilt.
  - Die Übersicht zeigt je Person Dokumente, Beiträge und Wörter.
  - Die Rolle (Interviewer/in oder Befragte/r) ist voreingestellt (`I…` = Interviewer), lässt sich ändern und wird mit dem Projekt geteilt.
  - *Beiträge codieren* codiert alle Beiträge einer Person auf einmal (ohne die Kennung).
  - Die Textsuche kann Interviewer-Beiträge auslassen, und im Dokument lassen sie sich abblenden.
- Dokumentgruppen, Dokument-Memos, **Dokumentvariablen** (Fallmerkmale wie Alter, Geschlecht, Gruppe).
- **Variablen als Tabelle** (*Projektmenü → Dokumentvariablen (Tabelle) …*): alle Dokumente × Variablen in einem Raster. Werte tippen (`Enter`/Pfeiltasten wechseln die Zeile, vorhandene Werte werden vorgeschlagen), eine in Excel oder LibreOffice kopierte Spalte direkt einfügen, Variablen über den Spaltenkopf umbenennen oder löschen. **CSV-Import:** erste Spalte Dokumentname, erste Zeile Variablennamen; Dokumente werden am Namen erkannt (ohne Groß-/Kleinschreibung, Umlaute und Dateiendung; gleichnamige der Reihe nach, wenn ihre Anzahl passt), vor dem Import zeigt eine Übersicht Zuordnungen, neue Variablen und nicht gefundene Namen. Leere Zellen ändern nichts. Export als CSV; die Werte stehen in der Code-Matrix (Spalten nach Variable) und bei Abfragen (Fallauswahl) bereit.
- Dokumenttext bearbeiten: Die Segmentpositionen werden dabei automatisch angepasst.
- **Lange Dokumente:** Auch sehr lange Transkripte lassen sich flüssig bearbeiten. Gemessen in der Produktionsversion mit 3000 Absätzen (rund 120 000 Wörtern) und 2000 Codierungen: Öffnen etwa 3 s, eine Codierung etwa 0,25 s, flüssiges Scrollen. Typische Interviews sind um ein Vielfaches kürzer.
- **Rückgängig/Wiederholen** für alle Änderungen (`Strg+Z`, `Strg+Y`).
- **Änderungsverlauf** (*Projektmenü → Änderungsverlauf …*): Wer hat wann was geändert, nach Tagen gruppiert, filterbar nach Person und durchsuchbar. Gleichartige Änderungen derselben Person innerhalb von zwei Minuten werden zusammengefasst; aufbewahrt werden die letzten 500 Einträge. Der Verlauf wird mit dem Team synchronisiert, sodass Sie auch die Änderungen der anderen sehen.
- Automatische Speicherung im Browser sowie Sicherung als **Projektdatei** (`.qcproj`).
- **REFI-QDA-Projekt** (`.qdpx`) importieren und exportieren, einschließlich Codes, Farben, Segmenten, Kommentaren, Memos, Variablen und Dokumentgruppen (als Quellen-Sets). Das ermöglicht den Austausch mit MAXQDA, ATLAS.ti, NVivo, f4analyse und QDA Miner. Gewichte, Fallzusammenfassungen, Paraphrasen/Reduktionen, Logbuch und Codierfortschritt sieht der Standard nicht vor; die Meldung nach dem Export nennt, was davon im Projekt vorkommt. Es bleibt in der `.qcproj`-Datei und lässt sich als Tabelle exportieren. Beim Import werden nur Projektbeschreibung und Texte entpackt – eingebettete Aufnahmen und PDFs anderer Programme werden übersprungen.

### Audio und Video (Transkripte mit Zeitmarken)

- **Aufnahme und Transkript zusammen importieren:** Werden z. B. `Interview 1.mp3` und `Interview 1.docx` gemeinsam importiert, entsteht ein Dokument mit verknüpfter Aufnahme. Eine Aufnahme allein ergibt ein leeres Dokument, in das sich später ein Transkript einlesen oder schreiben lässt. Unterstützt wird, was der Browser abspielen kann (MP3, M4A/AAC, WAV, OGG/Opus, FLAC, MP4, WebM; MOV und MKV je nach Browser).
- **Untertitel als Transkript:** WebVTT- und SRT-Dateien (Teams, Zoom, Whisper, noScribe) werden in Absätze umgewandelt: aufeinanderfolgende Beiträge derselben Person werden zusammengefasst (`Anna Müller: …`), am Absatzende steht eine Zeitmarke.
- **Zeitmarken** im Text werden erkannt: `#00:01:23-4#` (f4/f5) immer; `[00:01:23]`, `[01:23]`, `(00:01:23.5)` und `00:01:23` am Absatzanfang nur, wenn ein Dokument mindestens drei davon in überwiegend aufsteigender Folge enthält – so werden Uhrzeiten in Feldnotizen („Treffen um (12:30)“) nicht als Zeitmarke missverstanden. Eine Marke bedeutet „an dieser Stelle ist die Aufnahme bei …“. QualiCode schreibt selbst das f4-Format, das auch f4analyse und MAXQDA lesen.
- **Abspielen:** Über dem Text erscheint ein Abspieler (Geschwindigkeit, ±5 s, Video vergrößerbar). Ein Klick auf eine Zeitmarke spielt ab dieser Stelle, das Kontextmenü bietet *Ab hier abspielen*. Während der Wiedergabe wird der aktuelle Absatz hervorgehoben und mitgescrollt (*Mitlaufen*). `F4` startet und pausiert und setzt dabei ein Stück zurück.
- **Segmente:** Im Detailbereich und in der Segmentliste steht die Aufnahmezeit jedes Segments (`0:07–0:12`); ein Klick spielt genau diese Stelle und hält am Ende an. Die Segment-Exporte enthalten die Zeiten. In Segmentlisten, Zitaten und Exporten erscheinen Zeitmarken kompakt als `[1:23]`, in Ankerbeispielen gar nicht, und sie zählen nicht als Wörter.
- **Transkribieren** (Kopfhörer-Symbol über dem Text → *Transkribieren …*): Editor mit Abspieler. `Esc` oder `F4` Wiedergabe/Pause mit einstellbarem Rücksprung, `Strg+J` (Mac: `⌘J`) oder `F8` Zeitmarke einfügen, `Strg+K` (`⌘K`) oder `F9` Aufnahme an die Cursorposition, `Enter` beendet den Absatz mit einer Zeitmarke (abschaltbar). Die Kürzel ohne Funktionstasten sind für Laptops und Macs gedacht, wo F-Tasten meist nur mit `Fn` gehen. Beim Öffnen hält der Abspieler im Dokument an; der Editor beginnt an derselben Stelle und gibt seine Position beim Schließen zurück. Beim Speichern bleiben vorhandene Codierungen an ihrer Stelle. Ungespeicherter Text wird laufend als Entwurf im Browser aufbewahrt: Nach einem Absturz oder versehentlichem Schließen bietet der Editor beim nächsten Öffnen an, ihn wiederherzustellen; beim Schließen des Tabs fragt der Browser nach.
- **Große Aufnahmen ohne Kopie:** In Chrome und Edge werden Aufnahmen ab 200 MB auf Wunsch nicht in den Browser kopiert, sondern direkt von Ihrem Rechner gelesen (einmal im Dateidialog bestätigen; beim Ziehen in die Dokumentliste geht es ohne Rückfrage). Ein Festplatten-Symbol am Abspieler zeigt das an. Nach einem Browser-Neustart wird der Zugriff einmal per Klick erlaubt; wird die Datei verschoben, wählen Sie sie neu aus. Firefox und Safari kopieren die Aufnahme wie bisher.
- **Die Aufnahme bleibt im Browser:** Audio- und Videodateien werden nur in diesem Browser gespeichert (IndexedDB), nicht in der Projektdatei, der Sicherung, dem gemeinsamen Ordner oder Google Drive. Das schont Speicherplatz und Datenschutz. Im Projekt steht nur der Dateiname. Wer im Team dieselbe Stelle hören möchte, verknüpft die eigene Kopie der Datei einmal über *Datei auswählen …*; weichen Name oder Größe ab, fragt QualiCode nach. *Aufnahme entfernen* löscht die Verknüpfung und die Datei im Browser. Wird ein Dokument gelöscht, verschwinden seine Aufnahme und sein Original-PDF beim Schließen des Projekts bzw. beim nächsten Start aus dem Browser; bis dahin lässt sich das Löschen rückgängig machen. Dateien, die durch Abgleich mit anderen gelöschter Dokumente übrig bleiben, werden ebenso aufgeräumt.
- Eine automatische Spracherkennung ist nicht eingebaut. Für lokale, datenschutzfreundliche Transkription eignen sich z. B. [noScribe](https://github.com/kaixxx/noScribe) oder Whisper. Deren VTT- oder SRT-Ausgabe lässt sich direkt einlesen.

### KI-Assistenz (optional, mit selbst gewähltem Dienst)

Ohne Einrichtung ist nichts davon sichtbar, und es werden keine Daten gesendet. Unter *Projektmenü → KI-Assistenz …* wählen Sie den Dienst:

- **OpenAI-kompatible Schnittstelle:** ein Modell auf dem eigenen Rechner (z. B. [Ollama](https://ollama.com) oder LM Studio), ein von der Hochschule oder dem Rechenzentrum betriebener Dienst, vLLM oder OpenAI. Anzugeben sind Adresse (bis `/v1`), Modell und bei Bedarf ein Schlüssel. Ollama muss Anfragen aus dem Browser erlauben, z. B. `OLLAMA_ORIGINS=https://ihre-adresse ollama serve`.
- **Anthropic (Claude):** mit eigenem API-Schlüssel; voreingestellt ist `claude-opus-5-5`, das Modell lässt sich ändern. Lehnt ein Modell eine Anfrage aus Sicherheitsgründen ab, übernimmt automatisch ein anderes Claude-Modell (serverseitige Ausweichlösung).

Die Claude-Bibliothek wird erst beim ersten Gebrauch geladen und nicht für den Offline-Betrieb vorgehalten; lokale Dienste wie Ollama funktionieren auch offline. Einstellungen und Schlüssel bleiben auf dem Gerät, nicht im Projekt und nicht im gemeinsamen Ordner. Der Schlüssel gilt zunächst nur, bis der Tab geschlossen wird; ein Häkchen speichert ihn auf dem Gerät (nicht an gemeinsam genutzten Rechnern). Ein Schlüssel geht nur an den Dienst, für den er eingegeben wurde – wechselt der Dienst, wird das Feld geleert. *Verbindung testen* prüft die Angaben.

Funktionen – jede nur auf Knopfdruck, jeder Vorschlag wird vor der Übernahme geprüft:

- **Codes vorschlagen:** *KI* im Schnellcodier-Fenster schlägt bis zu drei passende Codes aus dem Kategoriensystem vor, mit Begründung. Passt keiner, kommt ein Vorschlag für einen neuen Code.
- **Stellen finden** (Code-Menü oder Detailbereich eines Codes): Der Dienst liest das aktuelle Dokument oder alle Dokumente absatzweise und schlägt Stellen für diesen Code vor. Mitgesendet werden Definition, Ankerbeispiele und Kodierregeln; Interviewer-Beiträge lassen sich auslassen. Vor dem Start nennt QualiCode die Zahl der Anfragen, die Textmenge, die geschätzten Token und – bei Claude-Modellen – die ungefähren Kosten nach Listenpreis. In der Prüfliste haken Sie ab, was codiert werden soll. Nennt das Modell ein Zitat, das im Absatz nicht vorkommt, wird der ganze Absatz vorgeschlagen, gekennzeichnet und nicht vorab angehakt. Hat sich ein Dokument inzwischen geändert (Abgleich), werden die Stellen beim Übernehmen wiedergefunden oder übersprungen. Übernommene Stellen tragen den Kommentar *KI-Vorschlag (Modell): Begründung*, sind also auffindbar, und der Schritt lässt sich rückgängig machen.
- **Definition entwerfen:** Aus den codierten Stellen entstehen Entwürfe für Definition, Kodierregeln (mit Abgrenzung zu Nachbarkategorien) und ein wörtliches Ankerbeispiel. Sie wählen, was übernommen wird, und können es vorher bearbeiten.
- **KI-Entwurf in der Themenmatrix:** fasst die codierten Stellen eines Falls zu einer Kategorie zusammen, mit Fundstellen. Der Entwurf wird zuerst gezeigt; Sie wählen *Einfügen* bzw. bei vorhandenem Text *Anhängen* oder *Ersetzen*.

**Datenschutz und Nachvollziehbarkeit:** Beim ersten Gebrauch in einem Projekt fragt QualiCode, ob Texte an den gewählten Dienst gehen dürfen. Die Freigabe gilt für dieses Projekt auf diesem Gerät, bei einem anderen Dienst wird erneut gefragt. Freigabe, übernommene Vorcodierungen und überarbeitete Definitionen werden automatisch im **Projektlogbuch** vermerkt (Dienst, Modell, Anzahl), damit der KI-Einsatz im Methodenteil beschrieben werden kann. Senden Sie Interviewdaten nur, wenn Einwilligung und Datenschutzkonzept das abdecken; am sichersten ist ein lokaler oder hauseigener Dienst nach der Anonymisierung. **Unabhängiges Codieren:** Ist der Filter *Codierende* gesetzt, berücksichtigen alle KI-Funktionen nur die sichtbaren Codierungen – Stellen, die nur andere codiert haben, werden weiter vorgeschlagen, und Entwürfe beruhen nur auf den eigenen Codierungen. KI-Vorschläge ersetzen nicht die eigene Interpretation: Prüfen Sie sie am Material und dokumentieren Sie Abweichungen.

### Ein Projekt, ein Tab

Ein Projekt ist in einem Browser immer nur in **einem Tab oder Fenster** geöffnet. Öffnen Sie es in einem zweiten, weist QualiCode darauf hin; mit *Hier weiterarbeiten* speichert der erste Tab und schließt das Projekt. In zwei Tabs zugleich würde jeder seinen eigenen Stand speichern und abgleichen – Änderungen aus dem einen gingen im anderen (und bei den Beteiligten) verloren. Verschiedene Projekte lassen sich weiterhin nebeneinander öffnen.

### Automatische Sicherung (jede Minute)

Jede Änderung wird sofort im Browser gespeichert. Zusätzlich entsteht **jede Minute ein Sicherungspunkt**, sofern sich seit dem letzten etwas geändert hat. Das Intervall lässt sich auf 2, 5 oder 10 Minuten ändern. Ein Klick auf „Gespeichert“ oben links öffnet die Übersicht.

- **Aufbewahrung:** alle Sicherungen der letzten Stunde, danach eine pro Stunde (2 Tage) und eine pro Tag (30 Tage). Manuelle Sicherungen bleiben dauerhaft erhalten.
- **Wiederherstellen:** Ein früherer Stand lässt sich zurückholen (mit `Strg+Z` rückgängig zu machen), als eigenes Projekt öffnen (zum Vergleichen) oder als `.qcproj` herunterladen.
- **In geteilten Projekten** (gemeinsamer Ordner oder Google Drive) setzt das Wiederherstellen nicht alles zurück: Es gilt der Stand der Sicherung, aber was seither neu hinzugekommen ist – auch von anderen –, bleibt erhalten. Ein schlichtes Zurücksetzen würde beim nächsten Abgleich als „gelöscht“ gelten und die Arbeit der anderen bei allen entfernen. Den exakten alten Stand erhalten Sie mit *Als eigenes Projekt öffnen*.
- Die **Verschlüsselung** bleibt beim Wiederherstellen, wie sie heute ist: Eine Sicherung von vor dem Einschalten schaltet sie nicht aus, und heruntergeladene Sicherungspunkte werden mit dem heutigen Passwort verschlüsselt.
- **Sicherungsdatei auf dem Gerät** (Chrome, Edge, Opera): Sie wählen einmal einen Speicherort, z. B. im Dokumente-Ordner oder einem synchronisierten Ordner. Diese `.qcproj`-Datei wird dann jede Minute aktualisiert. Nach einem Browser-Neustart müssen Sie den Schreibzugriff einmal per Klick auf „Fortsetzen“ bestätigen. Firefox und Safari unterstützen das nicht; dort bleiben die Sicherungspunkte im Browser.
- Dokumenttexte werden in den Sicherungen nur einmal gespeichert. So bleiben minütliche Sicherungen auch bei großen Projekten klein.

### Taguette

[Taguette](https://www.taguette.org) speichert Projekte als SQLite-Datenbank (`.sqlite3`, in Taguette: *Projekt → Export project → SQLite3*).

- **Import** über „Datei öffnen“. Enthält die Datei mehrere Projekte, wählen Sie eines aus. Tags mit Trennzeichen werden zur Hierarchie, z. B. wird `Arbeit.Zeit` zum Subcode „Zeit“ unter „Arbeit“. Wählbar sind Punkt, `/`, `::` oder „flach“. Tag-Beschreibungen werden zu Definitionen, Dokumentbeschreibungen zu Memos.
- **Export** über *Projektmenü → Als Taguette-Projekt exportieren*. Die Datei öffnen Sie in Taguette über „Import project“. Codes werden zu Tag-Pfaden. Definition, Ankerbeispiele, Kodierregeln und Memo landen in der Tag-Beschreibung. Mehrere Codes auf genau demselben Textbereich ergeben eine Markierung mit mehreren Tags.
- Taguette kennt keine Codefarben, Segmentkommentare, Gewichte, Fallzusammenfassungen, Dokumentgruppen oder Variablen. Diese Angaben gehen beim Export verloren; QualiCode weist darauf hin.
- Technischer Hintergrund: Taguette speichert Markierungen als UTF-8-Byte-Positionen im HTML-Text. QualiCode rechnet diese exakt in Zeichenpositionen um. Geprüft ist das mit einer von Taguette 1.5.2 erzeugten Datei; außerdem wurden mit Taguettes eigenem Importcode erzeugte Dateien gegengeprüft (siehe `scripts/`).

### Gemeinsamer Ordner (Nextcloud, Seafile, Syncthing …)

Für Teams mit eigener Cloud, etwa der Nextcloud von ScaDS.AI, ist das der empfohlene Weg. Er kostet nichts, braucht keine Einrichtung durch Admins und hält die Daten auf euren Rechnern und eurer Nextcloud.

1. In der Nextcloud einen Ordner anlegen, z. B. „QualiCode-Projekt X“, und mit allen Beteiligten teilen.
2. Jede Person synchronisiert den Ordner mit dem **Nextcloud-Desktop-Client** auf ihren Rechner.
3. Eine Person öffnet das Projekt in QualiCode und wählt über das Personen-Symbol oben links *Gemeinsamer Ordner*. Dort trägt sie ihren Namen ein und verbindet den Ordner.
4. Die anderen wählen auf der Startseite **„Gemeinsamer Ordner“**, tragen ihren Namen ein und wählen ihren lokalen Ordner. Das Projekt wird geöffnet und verbunden.

So funktioniert es:

- Jede Person schreibt jede Minute nur **ihre eigene Datei** in den Ordner, z. B. `homeoffice-studie.anna-muller-3f2a.qcproj`. Weil nie zwei Personen dieselbe Datei schreiben, entstehen keine Nextcloud-Konfliktkopien.
- Die **Interviewtexte** liegen nur einmal im Unterordner `qualicode-texte/`, benannt nach ihrem Inhalt (SHA-256). Die Personendateien enthalten nur Codes, Codierungen und Memos und bleiben daher auch bei vielen langen Interviews klein; minütlich wird nur noch diese kleine Datei übertragen. Ist ein neuer Text noch nicht vollständig angekommen, wartet QualiCode bis zum nächsten Abgleich. Ältere Personendateien mit eingebetteten Texten werden weiterhin gelesen.
- QualiCode liest die Dateien der anderen und führt ihre Änderungen per **Drei-Wege-Abgleich** ein. Es ist dieselbe Zusammenführung wie bei Google Drive (Regeln siehe unten): keine verlorenen Codierungen, Konflikte werden angezeigt, und vor jeder Übernahme entsteht ein Sicherungspunkt.
- Der Abgleich ist **absturzsicher**: Erst wird der zusammengeführte Stand im Browser gespeichert, dann merkt sich QualiCode, was es von wem schon gelesen hat. Wird der Tab mitten im Abgleich geschlossen oder schlägt das Schreiben fehl, wiederholt der nächste Abgleich einfach alles.
- Der gemerkte Stand hängt an der **Person**, nicht am Dateinamen. Wird das Projekt umbenannt (und damit die Dateien), fehlt eine Datei kurz oder meldet der Server vorübergehend Unsinn, geht nichts verloren und Gelöschtes kommt nicht zurück.
- Der Unterordner `qualicode-texte/` wird **aufgeräumt**: Texte, auf die keine Projektdatei mehr verweist (frühere Fassungen, etwa vor dem Anonymisieren, und gelöschte Dokumente), werden entfernt, sobald ein Gerät sie einen Tag lang ohne Verweis gesehen hat (ein Text kann vor seiner Projektdatei ankommen) – in verschlüsselten Projekten verschwinden unverschlüsselte Texte sofort. Ältere Fassungen können trotzdem noch im Versionsverlauf oder Papierkorb der Cloud liegen.
- Abgeglichen wird jede Minute, beim Verlassen der Seite und auf Knopfdruck. Wie schnell Änderungen ankommen, hängt zusätzlich vom Sync-Client ab. Typisch sind ein bis zwei Minuten.
- Halb übertragene Dateien werden übersprungen und beim nächsten Durchlauf übernommen. Dateien anderer Projekte im selben Ordner werden ignoriert.
- Der Dialog zeigt, wer beteiligt ist und wann jede Person zuletzt gespeichert hat.

Grenzen:

- Der Ordner auf dem Rechner funktioniert nur in **Chrome, Edge oder Opera** (Desktop). Für Firefox und Safari gibt es den direkten Weg (siehe unten).
- Der Sync-Client muss laufen.
- Nach einem Browser-Neustart bestätigt man den Ordnerzugriff einmal per Klick auf „Fortsetzen“.
- Scheidet jemand aus, löscht man dessen Datei im Ordner. Bleibt sie liegen, schadet das nicht: Löschmarken im Projekt verhindern, dass eine alte Datei längst Gelöschtes zurückbringt – auch wenn später jemand neu dazukommt.

#### Nextcloud direkt (WebDAV) – auch in Firefox und Safari

Ohne Desktop-Client spricht QualiCode den Nextcloud-Ordner direkt über WebDAV an: *Gemeinsamer Ordner → Nextcloud direkt (WebDAV) …* bzw. auf der Startseite *Gemeinsamer Ordner → Nextcloud direkt*. Dateien, Abgleich, Verschlüsselung und Zusammenführung funktionieren genau wie beim Ordner auf dem Rechner.

- **Adresse:** In Nextcloud unter *Dateien → Dateieinstellungen (unten links) → WebDAV* die Adresse kopieren und den Pfad des geteilten Ordners anhängen, z. B. `https://cloud.example.org/remote.php/dav/files/NAME/Projekt/`. Bei einem Ordner, der mit Ihnen geteilt wurde, gilt der Pfad, unter dem er bei Ihnen erscheint.
- **Anmeldung:** Benutzername und ein eigenes **App-Passwort** (*Einstellungen → Sicherheit → Neues App-Passwort*). Es lässt sich jederzeit widerrufen. Damit der Abgleich jede Minute laufen kann, wird es in diesem Browser gespeichert.
- **Freigabe durch die Administration (einmalig):** Browser senden WebDAV-Anfragen an eine andere Adresse nur, wenn der Server das erlaubt (CORS). Am einfachsten ist es, QualiCode auf demselben Server wie die Nextcloud bereitzustellen, z. B. unter `https://cloud.example.org/qualicode/`; dann ist keine Freigabe nötig. Läuft QualiCode woanders, muss der Webserver der Nextcloud für die QualiCode-Adresse unter `/remote.php/dav/` die folgenden Header senden und Vorab-Anfragen (`OPTIONS`) ohne Anmeldung mit 204 beantworten:

  ```
  Access-Control-Allow-Origin:  https://qualicode.example.org
  Access-Control-Allow-Methods: GET, PUT, DELETE, PROPFIND, MKCOL, OPTIONS
  Access-Control-Allow-Headers: Authorization, Depth, Content-Type
  ```

  Vorlage für nginx (an die eigene Konfiguration anpassen):

  ```nginx
  location ^~ /remote.php/dav/ {
      if ($request_method = OPTIONS) {
          add_header Access-Control-Allow-Origin "https://qualicode.example.org" always;
          add_header Access-Control-Allow-Methods "GET, PUT, DELETE, PROPFIND, MKCOL, OPTIONS" always;
          add_header Access-Control-Allow-Headers "Authorization, Depth, Content-Type" always;
          return 204;
      }
      add_header Access-Control-Allow-Origin "https://qualicode.example.org" always;
      # … bestehende Nextcloud-Konfiguration (fastcgi_pass usw.)
  }
  ```

  Ohne diese Freigabe meldet QualiCode „Keine Verbindung zur Nextcloud … CORS-Freigabe nötig“. Getestet ist das gegen einen nachgebauten WebDAV-Server (`e2e/webdav.spec.ts`), nicht gegen eine echte Nextcloud.

### Google Drive: teilen und synchronisieren

Projekte lassen sich in Google Drive speichern, mit anderen teilen und gemeinsam bearbeiten. Das Wolkensymbol oben links zeigt den Status.

- **In Google Drive speichern:** Das Projekt wird als `.qcproj`-Datei in „Meine Ablage“ angelegt und danach **jede Minute synchronisiert**, außerdem beim Verlassen der Seite und auf Knopfdruck.
- **Gemeinsam arbeiten:** Haben mehrere Personen gleichzeitig geändert, führt QualiCode die Stände per Drei-Wege-Abgleich zusammen. Grundlage ist der Stand der letzten Synchronisation, verglichen wird je Code, Dokument, Segment und Feld. Vor jeder Übernahme entsteht ein Sicherungspunkt. Die Regeln (auch für den gemeinsamen Ordner):
  - Unterschiedliche Änderungen bleiben alle erhalten – auch verschiedene Variablen am selben Dokument und Textkorrekturen an **verschiedenen Stellen** desselben Dokuments.
  - Wird dasselbe Feld auf beiden Seiten geändert, gilt die neuere Änderung **dieses Feldes** (jedes Feld trägt seinen eigenen Änderungszeitpunkt), und der Konflikt wird angezeigt. Bei Gleichstand entscheidet der Inhalt. So erhalten **alle dieselbe Fassung** – auch zu dritt oder mehr, wenn die Beteiligten eine Kollision zu verschiedenen Zeitpunkten sehen.
  - Codierungen werden zuerst in den zusammengeführten Text umgerechnet und dann verglichen. Korrigiert jemand den Text, während andere codieren, bleibt jede Codierung an ihrer Textstelle.
  - Gelöscht gegen geändert: Die geänderte Fassung bleibt erhalten. Codes, mit denen auf der anderen Seite noch codiert wurde, und Dokumente, die auf der anderen Seite weiter codiert wurden, werden nicht gelöscht.
  - Gelöschtes bleibt gelöscht: Das Projekt führt **Löschmarken**. Sie verhindern, dass etwas zurückkommt, nur weil eine andere Person es noch nicht gelöscht hatte. Nehmen Sie ein Löschen mit `Strg+Z` zurück, gilt das auch bei den anderen. Jede Person gibt die Marken mit ihrer eigenen Datei weiter, auch wenn sich bei ihr sonst nichts geändert hat – so bleiben sie erhalten, wenn die Datei der löschenden Person später fehlt.
- Eine **beschädigte Datei** (z. B. ein Dokument ohne Text) wird nicht übernommen, sondern als „noch nicht lesbar“ gemeldet; nichts wird aus ihr „repariert“, was bei den anderen Daten löschen würde. In Google Drive wird sie mit einem Hinweis durch Ihren Stand ersetzt, damit der Abgleich weiterläuft; die beschädigte Fassung bleibt im Versionsverlauf von Drive.
- **Gleichzeitiges Speichern:** Google Drive kann nicht verhindern, dass zwei fast gleichzeitige Uploads einander überschreiben. Jede Fassung trägt deshalb ihre Abstammung; wurde Ihre letzte Fassung überschrieben, bringt QualiCode sie beim nächsten Abgleich wieder ein und meldet das.
- **Teilen:** Personen per E-Mail einladen (Bearbeiten oder Nur lesen) oder den Projektlink kopieren (`…#drive=<Datei-ID>`). Eingeladene öffnen den Link, melden sich mit Google an und bestätigen die Datei einmal in der Google-Dateiauswahl. Bei Nur-Lesezugriff werden Änderungen anderer übernommen; eigene Änderungen bleiben lokal.
- **Datenschutz:** QualiCode fordert nur das Recht `drive.file` an. Es sieht also ausschließlich Dateien, die es selbst angelegt hat oder die Sie in der Dateiauswahl ausgewählt haben, nicht Ihr übriges Drive. Prüfen Sie vor dem Hochladen vertraulicher Interviews, ob Google Drive für Ihre Daten zulässig ist (Einwilligungen, Vorgaben der Hochschule).

#### Einrichtung (einmalig)

QualiCode hat keinen eigenen Server und braucht deshalb eine eigene Google-OAuth-Client-ID:

1. In der [Google Cloud Console](https://console.cloud.google.com) ein Projekt anlegen und die **Google Drive API** und die **Google Picker API** aktivieren.
2. Den **OAuth-Zustimmungsbildschirm** einrichten: Typ „Intern“ für eine Hochschul-Organisation, sonst „Extern“ mit Testnutzern. Bereich: `…/auth/drive.file`.
3. Unter *Anmeldedaten* eine **OAuth-Client-ID** vom Typ *Webanwendung* erstellen. Als *autorisierten JavaScript-Ursprung* die Adresse eintragen, unter der QualiCode läuft (z. B. `http://localhost:5173` und Ihre Server-Adresse).
4. Für das Öffnen **geteilter** Projekte zusätzlich einen **API-Schlüssel** erstellen (beschränkt auf die Picker API) und die **Projektnummer** notieren.
5. Die Werte in QualiCode unter *Google Drive → Einstellungen* eintragen. Alternativ geben Administratoren sie beim Build vor:

```bash
VITE_GOOGLE_CLIENT_ID=123….apps.googleusercontent.com \
VITE_GOOGLE_API_KEY=AIza… \
VITE_GOOGLE_APP_ID=123456789 \
npm run build
```

Grenzen: Google Drive bietet kein bedingtes Schreiben. QualiCode prüft deshalb unmittelbar vor jedem Hochladen erneut, ob jemand anderes inzwischen gespeichert hat, und führt dann neu zusammen. Ein sehr kleines Zeitfenster für gleichzeitige Schreibvorgänge bleibt trotzdem.

Werden Änderungen anderer übernommen (über Drive oder einen gemeinsamen Ordner), rechnet QualiCode sie in die letzten 50 Rückgängig-Schritte ein. `Strg+Z` nimmt danach nur die eigenen Schritte zurück, nicht die Arbeit der anderen.

## Datenschutz

QualiCode selbst sendet keine Daten an einen Server; ein gemeinsamer Ordner wird ausschließlich von Ihrem Sync-Programm (z. B. Nextcloud) übertragen. Projekte und Sicherungspunkte liegen in der IndexedDB Ihres Browsers. Wenn Sie den Browserspeicher löschen oder in einem privaten Fenster arbeiten, gehen die Daten verloren. Verknüpfen Sie deshalb eine Sicherungsdatei auf dem Gerät oder sichern Sie Projekte regelmäßig über **Projektmenü → Als Projektdatei sichern**. Mit Google Drive verknüpfte Projekte werden zusätzlich in Ihrem Google-Konto gespeichert. Nur wenn Sie die optionale **KI-Assistenz** einrichten und für ein Projekt freigeben, gehen auf Knopfdruck Textstellen an den von Ihnen gewählten Dienst (siehe oben). Aufnahmen und Original-PDFs bleiben im Browser des jeweiligen Geräts.

**Schutz vor eingeschleustem Code:** Die ausgelieferte App erlaubt per Content-Security-Policy nur Skripte von ihrem eigenen Server und von Google (Anmeldung und Dateiauswahl für Drive). Exportierte HTML-/Word-Dateien und das Druckfenster verbieten Skripte ganz. Texte, Codenamen oder Farben aus fremden Projektdateien können so nichts ausführen. Liegt die App hinter einem eigenen Webserver, der zusätzlich eine Policy setzt, muss diese dieselben Quellen erlauben (`'wasm-unsafe-eval'` für den Taguette-Import, `worker-src 'self' blob:` für PDF).

**Projekt löschen** (Startseite → Papierkorb) entfernt alles, was in diesem Browser zum Projekt gehört: Projekt, Sicherungspunkte, Aufnahmen und Original-PDFs, die gemerkten Fassungen der anderen aus dem gemeinsamen Ordner, den Abgleichstand mit Google Drive, Ordnerzugriff und Nextcloud-App-Passwort, Transkriptionsentwürfe sowie den gemerkten Schlüssel der Verschlüsselung, sofern ihn kein anderes Projekt nutzt. Ist das Projekt in einem anderen Tab geöffnet, muss es dort zuerst geschlossen werden. Dateien außerhalb des Browsers (gemeinsamer Ordner, Drive, Sicherungsdatei) bleiben unberührt.

### Verschlüsselung mit Passwort

Unter *Projektmenü → Verschlüsselung …* lässt sich ein Projekt mit einem Passwort schützen. Verschlüsselt wird alles, was den Browser verlässt:

- die Dateien im **gemeinsamen Ordner**: Personendateien und Texte; Texte heißen dann `<HMAC>.enc` statt `<SHA-256>.txt`, damit der Dateiname nichts über den Inhalt verrät,
- die **Google-Drive-Datei**,
- die **Sicherungsdatei auf dem Gerät**,
- **exportierte Projektdateien** (`.qcproj`), auch heruntergeladene Sicherungspunkte.

Verfahren: AES-256-GCM, Schlüssel per PBKDF2-SHA-256 mit 600 000 Runden aus dem Passwort abgeleitet, Salz je Projekt. GCM erkennt Manipulation und unvollständig übertragene Dateien. Das Passwort wird nirgends gespeichert. Auf Wunsch merkt sich der Browser den abgeleiteten Schlüssel als nicht exportierbaren Web-Crypto-Schlüssel; an gemeinsam genutzten Rechnern das Häkchen weglassen oder später *Auf diesem Gerät vergessen* wählen.

- **Zusammenarbeit:** Die Einstellung wird mit synchronisiert. Wer das Projekt öffnet oder beim Abgleich auf verschlüsselte Dateien stößt, wird nach dem Passwort gefragt; es gilt für alle Beteiligten. Geben Sie es auf einem anderen Weg weiter als die Dateien. Bis zur Eingabe zeigt das Ordner- bzw. Drive-Symbol ein Schloss, ein Klick darauf fragt nach.
- **Fehlt das Passwort**, schreibt QualiCode für dieses Projekt nichts, und niemals unverschlüsselt. Das gilt auch, wenn jemand anderes die Verschlüsselung gerade erst eingeschaltet hat: Sobald im Ordner verschlüsselte Dateien des Projekts liegen, schreibt Ihr Rechner bis zur Passworteingabe nichts mehr im Klartext.
- **Ausschalten geht nur mit dem Passwort.** Wer ausschaltet, hinterlegt einen mit dem Schlüssel erzeugten Nachweis; nur damit übernehmen die anderen „unverschlüsselt“. Der Nachweis gilt nur für dieses Projekt und diese Verschlüsselungsphase – nicht für ein anderes Projekt mit demselben Passwort und nicht mehr, nachdem die Verschlüsselung wieder eingeschaltet wurde. Eine unverschlüsselte Datei ohne diesen Nachweis – eine alte Fassung aus dem Versionsverlauf, eine Konfliktkopie, eine untergeschobene Datei – wird für ein verschlüsseltes Projekt **nicht übernommen** (weder ihr Inhalt noch die Einstellung) und im Dialog gemeldet; in Google Drive wird sie durch die verschlüsselte Fassung ersetzt.
- **Passwort ändern** verschlüsselt alle Dateien neu; die anderen geben danach das neue Passwort ein. Einschalten, Ändern und Ausschalten lassen sich nicht mit `Strg+Z` rückgängig machen.
- **Nicht verschlüsselt** sind: die Daten im Browser selbst (nutzen Sie dafür die Festplattenverschlüsselung des Rechners), Dateinamen (Projekt- und Personenname im gemeinsamen Ordner) sowie Exporte für andere Programme (REFI-QDA, Taguette, CSV, Word, HTML).
- **Ohne Passwort keine Wiederherstellung:** Geht das Passwort verloren, lassen sich die verschlüsselten Dateien nicht mehr öffnen. Die Fassung im Browser bleibt lesbar; von dort aus lässt sich ein neues Passwort setzen.
- Ältere, unverschlüsselte Fassungen können noch im Versionsverlauf oder Papierkorb von Nextcloud bzw. Google Drive liegen. Löschen Sie sie dort, wenn nötig.

## Entwicklung

```bash
npm test           # Unit-Tests (Vitest)
npm run e2e        # Browser-Tests (Playwright; startet Entwicklungsserver und – nach einem Build – die Vorschau)
npm run typecheck  # TypeScript prüfen
npm run build      # Typprüfung + Produktions-Build
npm run test:all   # alles zusammen
```

Die Browser-Tests (`e2e/`) prüfen die wichtigsten Abläufe in Chromium:

- Codesystem per Tastatur anlegen, Drag & Drop, Zusammenführen, Gliederung einfügen, Mehrfachauswahl mit Sammelaktionen
- Codieren, alle Ansichten, Suche und Autocodierung
- Import und Export: DOCX, RTF, PDF, Taguette, REFI-QDA
- Themenmatrix (Zusammenfassungen schreiben, Navigation, Export) und Gewichtung
- Anonymisieren mit Erhalt der Codierungen
- Kombinierte Abfragen (UND, NICHT, Fallauswahl)
- Sprecher: Suche ohne Interviewer-Beiträge, Autocodieren, Abblenden
- Zusammenfassende Inhaltsanalyse: Paraphrase, Generalisierung, Reduktion → Kategorien
- Wortliste, Wortwolke und KWIC
- Projektlogbuch
- Gesperrtes Kategoriensystem (andere Person codiert, ändert aber keine Codes)
- Änderungsverlauf
- Nextcloud direkt per WebDAV (zwei Personen, falsches/richtiges App-Passwort, CORS)
- Tablet: Markieren per Touch, langes Drücken, Auswahlmodus
- Leistung bei langen Dokumenten (3000 Absätze, ~120 000 Wörter, 2000 Codierungen) als Wächter gegen Rückschritte
- Sprachwechsel Deutsch ↔ Englisch
- minütliche Sicherung und Wiederherstellen
- ein Projekt in zwei Tabs: Hinweis, Übernahme, Rückübernahme
- Zusammenarbeit zweier „Rechner“ über einen nachgebildeten Nextcloud-Ordner und über einen nachgebauten Google-Drive-Server
- Intercoder-Auswertung
- Produktionsversion: Manifest, Symbole, Service Worker, Start ohne Netz und PDF-Import offline
- Verschlüsselung: Einschalten, zwei Rechner im gemeinsamen Ordner (falsches und richtiges Passwort), verschlüsselter Export und Import

Zeitabhängige Abläufe laufen mit der Uhr-Simulation von Playwright in Sekunden. GitHub Actions führt bei jedem Push Typprüfung, Unit-Tests, Build und Browser-Tests aus (`.github/workflows/ci.yml`).

Technik: React 18, TypeScript, Vite (mit vite-plugin-pwa/Workbox), Zustand und Immer (Zustand und Undo/Redo), idb-keyval (Speicherung), pdf.js (PDF, bei Bedarf geladen), fflate (ZIP für QDPX), sql.js (SQLite/WebAssembly für Taguette, wird erst bei Bedarf geladen), Google Identity Services, Drive REST API v3 und Picker, lucide-react (Icons).

Die Taguette-Kompatibilität lässt sich gegen echtes Taguette prüfen:

```bash
python -m venv tv && tv/bin/pip install taguette==1.5.2 "setuptools<70"
TAGUETTE_VERIFY_DIR=/tmp/tv npx vitest run tests/taguette.test.ts
tv/bin/python scripts/verify_taguette.py /tmp/tv/qualicode_export.sqlite3 /tmp/tv/qualicode_export.expected.json
```

```
src/
  model/        Reine Logik ohne UI: Datentypen, Codebaum-Operationen, Segmente,
                Statistik, Gliederungs-Parser, Textsuche, Beispielprojekt
  model/merge.ts  Drei-Wege-Zusammenführung für die Synchronisation
  model/agreement.ts  Intercoder-Übereinstimmung (Segmente, Absätze, Dokumente; Kappa)
  model/summaries.ts  Themenmatrix: Fallzusammenfassungen je Fall und Kategorie
  io/           Speicherung (IndexedDB), Sicherungspunkte, Sicherungsdatei, Projektdatei,
                REFI-QDA, Taguette (SQLite), Dokumentimport, Exporte
  io/folderSync.ts  Abgleich über einen gemeinsamen Ordner (eine Datei je Person)
  io/crypto.ts, keystore.ts, secure.ts  Verschlüsselung (AES-GCM, PBKDF2), Schlüssel je Gerät
  io/webdav.ts  Nextcloud direkt (WebDAV) mit derselben Ordner-Schnittstelle
  i18n/         Übersetzung: t(), englischer Katalog en.json
  io/google/    Anmeldung, Drive-REST-Client, Dateiauswahl, Synchronisations-Engine
  store/        Anwendungszustand mit Undo/Redo, Aktionen, abgeleitete Daten (gecacht),
                Sicherungs- und Drive-Dienst (minütlich)
  components/
    codes/      Codesystem-Baum, Gliederungsimport, Farben, Kontextmenü
    viewer/     Dokument-Browser, Codierstreifen, Schnellcodier-Fenster
    inspector/  Detailbereich für Code, Segment, Dokument und Projekt
    views/      Codebuch, Segmente, Matrix, Themenmatrix, Überschneidungen, Landkarte,
                Suche, Memos, Intercoder
    drive/      Google-Drive-Dialog (Einrichtung, Teilen, Öffnen)
    collab/     Dialog „Gemeinsamer Ordner“, Kürzel/Personenmenü
tests/          Vitest-Tests: Modell, Import/Export, Taguette, Sicherungen,
                Zusammenführung, Synchronisation (simuliertes Drive und
                simulierter gemeinsamer Ordner)
scripts/        Erzeugen/Prüfen von Taguette-Dateien mit echtem Taguette, App-Symbole,
                PDF-Testdatei, Übersetzung (Umbau, Prüfung)
e2e/            Browser-Tests (Playwright)
```

### Datenmodell

- `Code`: `parentId` und `order` bilden den Baum. Dazu kommen Farbe, Definition, Ankerbeispiele, Kodierregeln und Memo.
- `Segment`: eine Codierung (Dokument, Code, Start, Ende, Kommentar, codierende Person, optional Gewicht 0–100). Die Positionen sind Zeichenindizes im Klartext, ein Absatz entspricht einer Zeile.
- `QDocument`: Klartext, Gruppe, Memo und Variablen.
- Segmente tragen optional `paraphrase`, `generalization` und `reduction` (zusammenfassende Inhaltsanalyse); das Projekt das `abstractionLevel`.
- `CaseSummary`: Zelle der Themenmatrix (Dokument × Code bzw. `null` für „Fall gesamt“), Schlüssel `dokument|code`.

- `fieldTimes` an Codes, Dokumenten, Gruppen, Codierungen, Zusammenfassungen und Logbuch-Einträgen: Änderungszeitpunkt je Feld (Variablen je Name), gesetzt von `update`; entscheidet beim Abgleich, welche von zwei gleichzeitigen Änderungen eines Feldes gilt (`src/model/fieldTimes.ts`).
- `Project.deleted`: Löschmarken (`<Kürzel>:<ID>` → Zeitpunkt) für Codes, Dokumente, Gruppen, Segmente, Zusammenfassungen, Logbuch und Fortschritt (`src/model/tombstones.ts`). Marken von Segmenten verfallen nach 120 Tagen.
- `Project.encryptionOff`: Nachweis für das absichtliche Ausschalten der Verschlüsselung (HMAC mit dem bisherigen Schlüssel).

Alle Änderungen laufen über `update(label, recipe)` im Store. Daraus entsteht ein Undo-Schritt, und das Projekt wird verzögert automatisch gespeichert. `update` setzt außerdem `updatedAt` an geänderten Codierungen, Dokumenten und Gruppen und führt die Löschmarken fort.

Abgleich: `src/model/merge.ts` (Regeln), `src/io/folderSync.ts` und `src/io/google/syncEngine.ts` (Ablauf), `src/store/syncApply.ts` (erst speichern, dann den Abgleichzustand fortschreiben). Die Tests `tests/sync*.test.ts` spielen die Fehlerfälle durch: geschlossener Tab mitten im Abgleich, fehlgeschlagener Schreibvorgang, überschneidende Uploads, fehlender Ausgangsstand, Klartextdateien in verschlüsselten Projekten.
