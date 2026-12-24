// Datenschutzhinweis (ab 0.9.0): erscheint nach der Neuinstallation und nach jedem Update, bei
// dem sich der Hinweis geändert hat. Der Haken bestätigt „gelesen“ - keine Einwilligung
// (die wird bei Online-Adressbuch, Chat und Support jeweils getrennt abgefragt).
// Inhalt und Version: src/main/services/datenschutz.js

function datenschutzInhaltHtml(status) {
    return status.abschnitte.map((a) => `
        <h3>${escapeHtml(a.titel)}</h3>
        <p class="mehrzeilig">${escapeHtml(a.text)}</p>`).join('');
}

// Liefert ein Promise, das erst nach der Bestätigung erfüllt ist
async function pruefeDatenschutz() {
    let status;
    try {
        status = await window.api.datenschutz.status();
    } catch {
        return;
    }
    if (!status.anzeigen) return;
    await new Promise((resolve) => {
        const d = dialogOeffnen(`
            <h2>${status.erstmals ? 'Datenschutz – kurz und verständlich' : 'Der Datenschutzhinweis wurde aktualisiert'}</h2>
            <div class="datenschutz-inhalt">${datenschutzInhaltHtml(status)}</div>
            <label class="checkbox-zeile datenschutz-haken">
                <input type="checkbox" id="datenschutz-gelesen" />
                <span>Ich habe den Datenschutzhinweis gelesen und zur Kenntnis genommen.</span>
            </label>
            <div class="dialog-aktionen">
                <button class="btn btn-primary" id="btn-datenschutz-ok" disabled>Weiter</button>
            </div>`);
        d.classList.add('datenschutz-dialog');
        const haken = d.querySelector('#datenschutz-gelesen');
        const knopf = d.querySelector('#btn-datenschutz-ok');
        haken.addEventListener('change', () => { knopf.disabled = !haken.checked; });
        knopf.addEventListener('click', async () => {
            try {
                await window.api.datenschutz.bestaetigen(status.version);
                d.remove();
                resolve();
            } catch (err) {
                showFehler(err.message);
            }
        });
    });
}

// Jederzeit unter Einstellungen → Datenschutz ansehen
async function zeigeDatenschutzHinweis() {
    const status = await window.api.datenschutz.status();
    const d = dialogOeffnen(`
        <h2>Datenschutzhinweis</h2>
        <div class="datenschutz-inhalt">${datenschutzInhaltHtml(status)}</div>
        <div class="dialog-aktionen"><button class="btn btn-primary" data-aktion="schliessen">Schließen</button></div>`);
    d.querySelector('[data-aktion="schliessen"]').addEventListener('click', () => d.remove());
}
