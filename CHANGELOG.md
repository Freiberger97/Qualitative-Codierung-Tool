# Änderungen

Versionsnummern: *Haupt.Neben.Fehler*. Projektdateien älterer Versionen lassen sich immer öffnen.

## 1.0.1

- Android-App: Beendet Android bei knappem Speicher den Anzeigeprozess, schließt sich die App nicht mehr. Sie baut die Oberfläche neu auf und öffnet das Projekt wieder.

## 1.0.0

Erste Fassung für den produktiven Einsatz. Gegenüber 0.1.0:

**Datensicherheit**
- Schlägt das Speichern fehl (z. B. Speicher voll), erscheint eine Meldung, die stehen bleibt und das Sichern als Datei anbietet.
- Lässt sich ein Projekt nicht lesen, bietet QualiCode den letzten Sicherungspunkt an.
- Vor dem Ersetzen durch einen Import entsteht ein Sicherungspunkt. Begonnene Eingaben überstehen Neuladen und Esc.

**Import und Austausch**
- Word: Zeilenumbrüche, Tabellen und nachverfolgte Änderungen werden richtig übernommen. RTF: auch nicht-westliche Zeichensätze.
- Untertitel mit mehreren Personen je Abschnitt; Variablen für gleichnamige Dokumente.
- REFI-QDA entspricht dem Schema des Standards; Notizen an Codierungen und aus Textdateien werden gelesen.
- Verständliche Meldungen bei beschädigten, geschützten oder falsch benannten Dateien.

**Auswertung**
- Codierungen bleiben nach Textänderungen am richtigen Wort.
- Überschneidungen zählen jedes Segmentpaar einmal, auch mit Subcodes. *Werte können dadurch kleiner sein als in 0.1.0.*
- Die Textsuche zählt alle Treffer (bisher höchstens 5000).

**Bedienung**
- Ansichten sind immer beschriftet; Menüs, Tabellen und Dialoge lassen sich ganz per Tastatur bedienen.
- Leseposition und Suche bleiben beim Wechsel der Ansicht erhalten.
- Neue Codes und Einträge verschwinden nicht mehr hinter Filtern.
