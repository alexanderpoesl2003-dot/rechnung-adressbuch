// Nutzungsregeln für die Online-Funktionen (Online-Adressbuch, Chat) und der Melden-Dialog.
// Microsoft-Store-Richtlinie 11.12 (nutzergenerierte Inhalte): Regeln in der App und auf der Website,
// Meldemöglichkeit in der App. Der Text ist ein ENTWURF zur Freigabe durch AP Services
// (docs/entwuerfe/nutzungsregeln-online-funktionen.md) - bei Änderungen dort und hier anpassen.
const NUTZUNGSREGELN_STAND = 'Entwurf Dezember 2026';

const NUTZUNGSREGELN = [
    ['Nur eigene, zutreffende Angaben', 'Im Online-Adressbuch veröffentlichen Sie nur Ihre eigenen geschäftlichen Kontaktdaten. Daten anderer Personen oder Firmen tragen Sie nicht ein.'],
    ['Respektvoller Umgang', 'Keine Beleidigungen, Drohungen, Belästigung oder Diskriminierung - weder im Chat noch in Einträgen.'],
    ['Keine Werbung und kein Spam', 'Keine unerwünschte Werbung, Massennachrichten oder Kettenbriefe.'],
    ['Nichts Rechtswidriges', 'Keine strafbaren Inhalte, keine Schadsoftware und keine Verletzung von Rechten anderer (z. B. Urheber- oder Persönlichkeitsrechte).'],
    ['Rechnungen im Chat', 'Verschicken Sie nur echte geschäftliche Dokumente an den richtigen Empfänger.'],
    ['Melden, Blockieren, Ausblenden', 'Verstöße melden Sie mit „Melden“ an AP Services. Chat-Kontakte können Sie blockieren, Einträge im Online-Adressbuch für sich ausblenden. AP Services prüft jede Meldung und kann Einträge sperren oder Nutzer von den Online-Funktionen ausschließen.'],
    ['Verschlüsselung', 'Chat-Nachrichten unter Nutzern sind Ende-zu-Ende verschlüsselt; AP Services kann sie nicht lesen. Bei einer Meldung zählt deshalb, was Sie in der Meldung selbst beschreiben.']
];

const MELDEGRUENDE_TEXT = {
    falsch: 'Falsche oder veraltete Angaben',
    fremd: 'Fremde Daten ohne Zustimmung',
    missbrauch: 'Missbrauch, Werbung oder Belästigung',
    sonstiges: 'Sonstiges'
};

function zeigeNutzungsregeln() {
    const d = el(`<div class="dialog-hintergrund"><div class="dialog" role="dialog" aria-modal="true" style="max-width:620px;">
        <h2>Nutzungsregeln für die Online-Funktionen</h2>
        <p class="hinweis-text">Gilt für das Online-Adressbuch und den Chat. Stand: ${escapeHtml(NUTZUNGSREGELN_STAND)}.</p>
        <ol class="nutzungsregeln">${NUTZUNGSREGELN.map(([t, text]) => `<li><strong>${escapeHtml(t)}:</strong> ${escapeHtml(text)}</li>`).join('')}</ol>
        <p class="hinweis-text">Fragen oder Hinweise: ap-handel@gmx.de</p>
        <div class="dialog-aktionen"><button class="btn btn-primary" data-aktion="ok">Schließen</button></div>
    </div></div>`);
    d.querySelector('[data-aktion="ok"]').addEventListener('click', () => d.remove());
    d.addEventListener('click', (e) => { if (e.target === d) d.remove(); });
    document.body.appendChild(d);
}

// Liefert { grund, text } oder null bei „Abbrechen“.
function meldeDialog(titel) {
    return new Promise((resolve) => {
        const d = el(`<div class="dialog-hintergrund"><form class="dialog eingabe-dialog" role="dialog" aria-modal="true">
            <h2>${escapeHtml(titel)}</h2>
            <p class="hinweis-text">Die Meldung geht an AP Services und wird geprüft. Ihr Name wird dabei nicht weitergegeben.</p>
            <label>Grund
                <select name="grund">${Object.entries(MELDEGRUENDE_TEXT).map(([k, t]) => `<option value="${k}">${escapeHtml(t)}</option>`).join('')}</select>
            </label>
            <label>Was ist falsch? (freiwillig, höchstens 500 Zeichen)
                <textarea name="text" rows="3" maxlength="500"></textarea>
            </label>
            <p class="hinweis-text klein"><a href="#" data-aktion="regeln">Nutzungsregeln ansehen</a></p>
            <div class="dialog-aktionen">
                <button type="button" class="btn" data-aktion="abbrechen">Abbrechen</button>
                <button type="submit" class="btn btn-primary">Melden</button>
            </div>
        </form></div>`);
        const fertig = (ergebnis) => { d.remove(); resolve(ergebnis); };
        d.querySelector('form').addEventListener('submit', (e) => {
            e.preventDefault();
            fertig({ grund: e.target.grund.value, text: e.target.text.value.trim() });
        });
        d.querySelector('[data-aktion="abbrechen"]').addEventListener('click', () => fertig(null));
        d.querySelector('[data-aktion="regeln"]').addEventListener('click', (e) => { e.preventDefault(); zeigeNutzungsregeln(); });
        document.body.appendChild(d);
    });
}
