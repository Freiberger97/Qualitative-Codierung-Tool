import { openModal, ModalHeader } from '../common/modal';
import { t } from '../../i18n';

const GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: t("Codesystem (Baum fokussiert)"),
    items: [
      ['Enter', 'Neuer Code auf gleicher Ebene darunter'],
      ['Strg+Enter / Einfg', 'Neuer Subcode'],
      ['F2 / Doppelklick', 'Umbenennen'],
      ['Tab / Umschalt+Tab', 'Einrücken (zum Subcode machen) / Ausrücken'],
      ['Alt+↑ / Alt+↓', 'Code unter Geschwistern verschieben'],
      ['↑ ↓', 'Auswahl bewegen'],
      ['← →', 'Einklappen / Ausklappen'],
      ['Entf', 'Code löschen'],
      ['Strg+D', 'Code duplizieren'],
      ['Strg+M', 'Mit anderem Code zusammenführen'],
    ],
  },
  {
    title: t("Beim Umbenennen (Schnelleingabe wie in einem Outliner)"),
    items: [
      ['Enter', 'Speichern und nächsten Code anlegen'],
      ['Tab / Umschalt+Tab', 'Während der Eingabe ein- bzw. ausrücken'],
      ['Enter in leerer Zeile', 'Schnelleingabe beenden'],
      ['Esc', 'Abbrechen'],
    ],
  },
  {
    title: t("Codieren"),
    items: [
      ['Text markieren', 'Schnellcodier-Fenster öffnet sich'],
      ['Tippen + Enter', 'Code suchen bzw. neu anlegen und zuweisen'],
      ['1 – 9 (im Fenster)', 'Zuletzt verwendeten Code zuweisen'],
      ['Code im Baum anklicken', 'Markierung mit diesem Code codieren'],
      ['Markierung auf Code ziehen', 'Per Drag & Drop codieren'],
      ['Absatznummer anklicken', 'Ganzen Absatz markieren (Umschalt: erweitern)'],
      ['Esc', 'Markierung aufheben'],
    ],
  },
  {
    title: t("Allgemein"),
    items: [
      ['Strg+Z', 'Rückgängig'],
      ['Strg+Y / Strg+Umschalt+Z', 'Wiederholen'],
    ],
  },
];

export function showShortcuts() {
  void openModal<void>((close) => (
    <>
      <ModalHeader title={t("Tastenkürzel")} onClose={() => close(null)} />
      <div className="modal-body shortcuts">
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
