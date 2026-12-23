import { openModal, ModalHeader } from '../common/modal';
import { t } from '../../i18n';
import { MOD, MOD_ALT, isMac } from '../keys';

const GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: t("Codesystem (Baum fokussiert)"),
    items: [
      [t("Enter"), t("Neuer Code auf gleicher Ebene darunter")],
      [t("{0}Enter / Einfg", [MOD]), t("Neuer Subcode")],
      [t("F2 / Doppelklick"), t("Umbenennen")],
      [t("{0}→ / {0}←", [MOD_ALT]), t("Einrücken (zum Subcode machen) / Ausrücken")],
      [t("Tab"), t("Codebaum verlassen (zum nächsten Bereich)")],
      [t("{0}↑ / {0}↓", [MOD_ALT]), t("Code unter Geschwistern verschieben")],
      ['↑ ↓', t("Auswahl bewegen")],
      ['← →', t("Einklappen / Ausklappen")],
      [t("Entf"), t("Code löschen")],
      [t("{0}D", [MOD]), t("Code duplizieren")],
      // ⌘M minimiert auf dem Mac das Fenster – dort gilt ⌃M
      [isMac ? '⌃M' : t("{0}M", [MOD]), t("Mit anderem Code zusammenführen")],
    ],
  },
  {
    title: t("Beim Umbenennen (Schnelleingabe wie in einem Outliner)"),
    items: [
      [t("Enter"), t("Speichern und nächsten Code anlegen")],
      [t("Tab / Umschalt+Tab"), t("Während der Eingabe ein- bzw. ausrücken")],
      [t("Enter in leerer Zeile"), t("Schnelleingabe beenden")],
      [t("Esc"), t("Abbrechen")],
    ],
  },
  {
    title: t("Codieren"),
    items: [
      [t("Text markieren"), t("Schnellcodier-Fenster öffnet sich")],
      [t("Tippen + Enter"), t("Code suchen bzw. neu anlegen und zuweisen")],
      [t("1 – 9 (im Fenster)"), t("Zuletzt verwendeten Code zuweisen")],
      [t("Code im Baum anklicken"), t("Markierung mit diesem Code codieren")],
      [t("Markierung auf Code ziehen"), t("Per Drag & Drop codieren")],
      [t("Absatznummer anklicken"), t("Ganzen Absatz markieren (Umschalt: erweitern)")],
      [t("{0}↓ / {0}↑ (im Text)", [MOD_ALT]), t("Nächsten / vorigen Absatz markieren (Umschalt: erweitern)")],
      [t("{0}N", [MOD_ALT]), t("Nächste uncodierte Stelle markieren (Interviewer-Beiträge werden übersprungen)")],
      [t("Esc"), t("Markierung aufheben")],
      [isMac ? '⌫' : t("Entf"), t("Ausgewählte Codierung entfernen (Codierstreifen oder Segment anklicken)")],
    ],
  },
  {
    title: t("Audio und Video"),
    items: [
      [t("F4"), t("Wiedergabe / Pause (beim Fortsetzen ein Stück zurück; Umschalt+F4 ohne Rücksprung)")],
      [t("Zeitmarke anklicken"), t("Aufnahme ab dieser Stelle abspielen")],
      [t("Esc oder F4 (beim Transkribieren)"), t("Wiedergabe / Pause")],
      [t("{0}J oder F8 (beim Transkribieren)", [MOD]), t("Zeitmarke an der Cursorposition einfügen")],
      [t("{0}K oder F9 (beim Transkribieren)", [MOD]), t("Aufnahme an die Cursorposition setzen")],
      [t("Enter (beim Transkribieren)"), t("Neuer Absatz mit Zeitmarke am Ende (abschaltbar)")],
    ],
  },
  {
    title: t("Allgemein"),
    items: [
      [t("{0}K", [MOD]), t("Schnellzugriff: Dokument, Code, Ansicht oder Befehl suchen")],
      [t("{0}Z", [MOD]), t("Rückgängig")],
      [isMac ? '⌘⇧Z' : t("Strg+Y / Strg+Umschalt+Z"), t("Wiederholen")],
      [t("Pfeiltasten (in Matrix, Überschneidungen und Themen)"), t("Zur nächsten Zelle; Enter öffnet sie")],
    ],
  },
];

export function showShortcuts() {
  void openModal<void>((close) => (
    <>
      <ModalHeader title={t("Tastenkürzel")} onClose={() => close(null)} />
      <div className="modal-body shortcuts" tabIndex={0}>
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h3>{g.title}</h3>
            <table>
              <tbody>
                {g.items.map(([k, v]) => (
                  <tr key={k}>
                    <td>
                      <kbd>{k}</kbd>
                    </td>
                    <td>{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </>
  ));
}
