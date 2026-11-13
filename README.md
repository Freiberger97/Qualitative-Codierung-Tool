# QualiCode – Qualitative Inhaltsanalyse

QualiCode ist ein browserbasiertes Werkzeug zum Codieren von Texten nach den Verfahren der qualitativen Inhaltsanalyse (z. B. Mayring, Kuckartz). Funktionen und Bedienkonzepte sind von MAXQDA, ATLAS.ti und f4analyse inspiriert. Der Schwerpunkt liegt darauf, **hierarchische Codesysteme übersichtlich, leicht anlegbar und gut verwaltbar** zu machen.

- Läuft vollständig im Browser, ohne Server und ohne Installation.
- Alle Daten bleiben lokal im Browser (IndexedDB). Das ist wichtig für vertrauliche Interviewdaten.
- Austausch mit anderer QDA-Software über das REFI-QDA-Standardformat (`.qdpx`, `.qdc`).

## Schnellstart

```bash
npm install
npm run dev        # Entwicklungsserver auf http://localhost:5173
```

Auf der Startseite können Sie das **Beispielprojekt** öffnen (drei fiktive Interviews zum Thema Homeoffice mit fertigem Kategoriensystem) oder ein leeres Projekt anlegen.

Für den Produktivbetrieb:

```bash
npm run build      # statische Dateien in dist/
```

Den Ordner `dist/` können Sie auf jedem statischen Webserver ablegen, etwa GitHub Pages, einem Uni-Webspace oder `npx serve dist`. Die Pfade sind relativ, ein Unterverzeichnis funktioniert also auch.

## Funktionen

### Hierarchisches Codesystem

Das Codesystem bedienen Sie wie einen Outliner (Workflowy, Word-Gliederung):

| Taste | Wirkung |
| --- | --- |
| `Enter` | neuer Code auf gleicher Ebene; beim Benennen: speichern und direkt den nächsten Code anlegen |
| `Tab` / `Umschalt+Tab` | einrücken (zum Subcode machen) / ausrücken, auch während der Eingabe |
| `Strg+Enter`, `Einfg` | neuer Subcode |
| `F2`, Doppelklick | umbenennen |
| `Alt+↑` / `Alt+↓` | unter Geschwistern verschieben |
| `←` `→` `↑` `↓` | navigieren, ein-/ausklappen |
| `Entf` | löschen (mit Wahl: Subcodes behalten oder mitlöschen) |
| `Strg+D` / `Strg+M` | duplizieren / zusammenführen |

So entsteht eine ganze Hierarchie, ohne dass Sie die Tastatur verlassen: Code tippen, `Enter`, nächster Code, `Tab` für eine Ebene tiefer, und `Enter` in einer leeren Zeile beendet die Eingabe.

Weitere Funktionen:

- **Gliederung einfügen:** eine eingerückte Liste aus Word, einem Theoriekapitel oder einem bestehenden Kategoriensystem einfügen, mit Live-Vorschau. Erkannt werden Einrückungen, Aufzählungszeichen, Nummerierungen (`1.2.3`) und Markdown-Überschriften. Text nach `::` wird zur Definition. Gleichnamige Codes werden zusammengeführt statt doppelt angelegt.
- **Drag & Drop:** Codes vor, hinter oder in andere Codes ziehen.
- **Kontextmenü:** Subcode anlegen, Farbe (optional für den ganzen Teilbaum), verschieben nach …, zusammenführen mit …, duplizieren, Subcodes alphabetisch sortieren, Teilbaum auf- oder zuklappen, als Gliederung kopieren.
- **Übersicht:** hierarchische Nummerierung (1, 1.1, 1.1.2), Hilfslinien für die Einrückung, Filter mit Anzeige der Vorfahren, Ansicht „Nur Hauptkategorien“ oder „bis Ebene n“.
- **Häufigkeiten:** Anzahl der Segmente je Code. Bei eingeklappten Codes erscheint die Summe inklusive aller Subcodes (Σ), wie in MAXQDA.
- **Farben:** Neue Hauptkategorien bekommen automatisch gut unterscheidbare Farben, Subcodes erben die Farbe ihres Elterncodes.

### Codieren

- Text markieren, dann im **Schnellcodier-Fenster** einen Code tippen und `Enter` drücken. Die Tasten `1` bis `9` vergeben zuletzt verwendete Codes. Existiert der Code noch nicht, wird er neu angelegt, wahlweise als Subcode des ausgewählten Codes.
- Alternativ einen Code im Baum anklicken, die Markierung auf einen Code ziehen oder das Rechtsklick-Menü nutzen.
- **In-Vivo-Codierung** sowie Erweiterung der Markierung auf ganze Sätze oder Absätze.
- Ein Klick auf die **Absatznummer** markiert den ganzen Absatz, `Umschalt`-Klick erweitert die Markierung.
- **Codierstreifen** am Rand zeigen alle Codierungen mit Codenamen. Überlappende Segmente liegen in eigenen Spalten. Ein Klick auf den Streifen wählt das Segment aus, beim Darüberfahren wird es im Text hervorgehoben.
- Hervorhebung im Text: alle Codes, nur der ausgewählte Code (inklusive Subcodes) oder keine.
- Überlappende Codierungen desselben Codes werden automatisch zusammengefasst.
- Segmente lassen sich kommentieren, einem anderen Code zuordnen, in ihren Grenzen anpassen und **als Ankerbeispiel** in die Codedefinition übernehmen.

### Codierleitfaden (Codebuch)

- Jeder Code hat **Definition**, **Ankerbeispiele**, **Kodierregeln/Abgrenzung** und ein **Memo**.
- Die Ansicht *Codebuch* zeigt das gesamte Kategoriensystem als bearbeitbare Tabelle, mit Filter „ohne Definition“ und einer Vollständigkeitsanzeige.
- Export als Word (`.doc`), HTML, Markdown, CSV/Excel, Gliederung (TXT) und REFI-QDA-Codebuch (`.qdc`) sowie Druck/PDF.

### Auswertung

- **Segmente** (Retrieval): alle codierten Textstellen nach Codes, Dokumenten und Dokumentvariablen filtern, nach Code oder Dokument gruppieren, als CSV oder HTML exportieren.
- **Code-Matrix:** Häufigkeiten je Code und Dokument, Dokumentgruppe oder Variablenausprägung (z. B. Alter, Branche). Anzeige als Anzahl, Zeilen- oder Spaltenprozent oder ja/nein. Ein Klick auf eine Zelle zeigt die Segmente.
- **Überschneidungen:** Code-Relationen (überlappende Segmente oder gleicher Absatz) als Heatmap. Ein Klick auf eine Zelle zeigt die betreffenden Stellen.
- **Code-Landkarte:** das Kategoriensystem als Baumdiagramm mit Häufigkeiten, als SVG exportierbar (z. B. für die Abschlussarbeit).
- **Textsuche:** über alle Dokumente, mit Platzhalter `*`, `OR`, „ganzes Wort“ und regulären Ausdrücken. Treffer lassen sich als Wort, Satz oder Absatz **autocodieren**.
- **Memos:** Übersicht über alle Projekt-, Code- und Dokumentmemos sowie Segmentkommentare, exportierbar als Markdown.

### Dokumente und Daten

- Import von **DOCX, RTF** (z. B. aus f4transkript), **TXT, Markdown, HTML** oder per Einfügen. Dateien lassen sich auch einfach in die Dokumentliste ziehen.
- Dokumentgruppen, Dokument-Memos, **Dokumentvariablen** (Fallmerkmale).
- Dokumenttext bearbeiten: Die Segmentpositionen werden dabei automatisch angepasst.
- **Rückgängig/Wiederholen** für alle Änderungen (`Strg+Z`, `Strg+Y`).
- Automatische Speicherung im Browser sowie Sicherung als **Projektdatei** (`.qcproj`).
- **REFI-QDA-Projekt** (`.qdpx`) importieren und exportieren, einschließlich Codes, Farben, Segmenten, Kommentaren, Memos und Variablen. Das ermöglicht den Austausch mit MAXQDA, ATLAS.ti, NVivo, f4analyse und QDA Miner.

## Datenschutz

QualiCode sendet keine Daten an einen Server. Projekte liegen in der IndexedDB Ihres Browsers. Wenn Sie den Browserspeicher löschen oder in einem privaten Fenster arbeiten, gehen die Daten verloren. Sichern Sie Projekte deshalb regelmäßig über **Projektmenü → Als Projektdatei sichern**.

## Entwicklung

```bash
npm test           # Unit-Tests (Vitest)
npm run typecheck  # TypeScript prüfen
npm run build      # Typprüfung + Produktions-Build
```

Technik: React 18, TypeScript, Vite, Zustand und Immer (Zustand und Undo/Redo), idb-keyval (Speicherung), mammoth (DOCX), fflate (ZIP für QDPX), lucide-react (Icons).

```
src/
  model/        Reine Logik ohne UI: Datentypen, Codebaum-Operationen, Segmente,
                Statistik, Gliederungs-Parser, Textsuche, Beispielprojekt
  io/           Speicherung (IndexedDB), Projektdatei, REFI-QDA, Dokumentimport, Exporte
  store/        Anwendungszustand mit Undo/Redo, Aktionen, abgeleitete Daten (gecacht)
  components/
    codes/      Codesystem-Baum, Gliederungsimport, Farben, Kontextmenü
    viewer/     Dokument-Browser, Codierstreifen, Schnellcodier-Fenster
    inspector/  Detailbereich für Code, Segment, Dokument und Projekt
    views/      Codebuch, Segmente, Matrix, Überschneidungen, Landkarte, Suche, Memos
tests/          Vitest-Tests für Modell und Import/Export
```

### Datenmodell

- `Code`: `parentId` und `order` bilden den Baum. Dazu kommen Farbe, Definition, Ankerbeispiele, Kodierregeln und Memo.
- `Segment`: eine Codierung (Dokument, Code, Start, Ende, Kommentar). Die Positionen sind Zeichenindizes im Klartext, ein Absatz entspricht einer Zeile.
- `QDocument`: Klartext, Gruppe, Memo und Variablen.

Alle Änderungen laufen über `update(label, recipe)` im Store. Daraus entsteht ein Undo-Schritt, und das Projekt wird verzögert automatisch gespeichert.
