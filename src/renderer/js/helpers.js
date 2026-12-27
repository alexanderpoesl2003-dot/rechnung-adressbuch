// alert()/confirm() zeigen in Electron den internen Projektnamen als
// Fenstertitel - in der App laufen sie deshalb über eigene Meldungsfenster mit
// dem Titel „AP Rechnungstool“ (in der Browser-Vorschau bleibt alles normal).
if (window.api && window.api.meldung) {
    window.alert = (text) => { window.api.meldung.hinweis(text); };
    window.confirm = (text) => window.api.meldung.bestaetigen(text);
}

const EUR = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function formatEur(value) {
    return `${EUR.format(value || 0)} €`;
}

function formatDatum(isoDatum) {
    if (!isoDatum) return '';
    const [jahr, monat, tag] = isoDatum.split('-');
    return `${tag}.${monat}.${jahr}`;
}

function heute() {
    return new Date().toISOString().slice(0, 10);
}

function el(html) {
    const template = document.createElement('template');
    template.innerHTML = html.trim();
    return template.content.firstElementChild;
}

function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// Füllt Bezeichnung/Preis/MwSt einer Positionszeile automatisch, sobald eine
// bekannte Artikel-Nr. eingegeben und das Feld verlassen wird.
function aktiviereArtikelAutofill(zeile, aktualisiereSummenFn) {
    const artikelFeld = zeile.querySelector('[name="artikel_nr"]');
    artikelFeld.addEventListener('blur', async () => {
        const nr = artikelFeld.value.trim();
        if (!nr) return;
        try {
            const artikel = await window.api.artikel.findByNr(nr);
            if (!artikel) return;
            zeile.querySelector('[name="bezeichnung"]').value = artikel.bezeichnung;
            zeile.querySelector('[name="einzelpreis_netto"]').value = artikel.verkaufspreis_netto;
            setzeMwstWertOderErgaenze(zeile.querySelector('[name="mwst_satz"]'), artikel.mwst_satz);
            const einheitFeld = zeile.querySelector('[name="einheit"]');
            if (einheitFeld && artikel.einheit) einheitFeld.value = artikel.einheit;
            aktualisiereSummenFn();
        } catch (err) {
            // Unbekannte Artikel-Nr. oder Nachschlage-Fehler - Zeile bleibt unverändert
        }
    });
}

// <option>-Elemente für die Mengeneinheit (Code nach UN/ECE, Anzeige: Name)
function baueEinheitenOptionsHtml(einheiten, ausgewaehlt) {
    const wert = ausgewaehlt || 'C62';
    return einheiten.map((e) => `<option value="${escapeHtml(e.code)}" ${e.code === wert ? 'selected' : ''}>${escapeHtml(e.name)}</option>`).join('');
}

// Baut die <option>-Elemente für ein MwSt-Auswahlfeld aus den Sätzen eines
// Profils. ausgewaehlterSatz wird als selected markiert; ist er nicht in der
// Liste enthalten (z.B. abweichender Wert aus einem Artikel-Datensatz), wird
// er trotzdem als zusätzliche Option ergänzt, damit er nicht verloren geht.
function baueMwstOptionsHtml(saetze, ausgewaehlterSatz) {
    const vorhanden = saetze.some((s) => Number(s.satz) === Number(ausgewaehlterSatz));
    const optionen = saetze.map((s) => `<option value="${s.satz}" ${Number(s.satz) === Number(ausgewaehlterSatz) ? 'selected' : ''}>${formatSatzDe(s.satz)}%${s.bezeichnung ? ' – ' + escapeHtml(s.bezeichnung) : ''}</option>`);
    if (!vorhanden && ausgewaehlterSatz != null && ausgewaehlterSatz !== '') {
        optionen.push(`<option value="${ausgewaehlterSatz}" selected>${formatSatzDe(ausgewaehlterSatz)}%</option>`);
    }
    return optionen.join('');
}

function formatSatzDe(satz) {
    return String(satz).replace('.', ',');
}

// Setzt den Wert eines MwSt-<select> und ergänzt bei Bedarf eine passende
// Option, falls der Satz aktuell nicht in der Liste enthalten ist.
function setzeMwstWertOderErgaenze(select, satz) {
    select.value = String(satz);
    if (select.value !== String(satz)) {
        select.appendChild(el(`<option value="${satz}" selected>${formatSatzDe(satz)}%</option>`));
        select.value = String(satz);
    }
}

// Aktualisiert die Options aller MwSt-Selects innerhalb eines Containers auf
// die Sätze eines neu gewählten Profils, behält dabei die bisherige Auswahl
// bei, falls der Satz im neuen Profil ebenfalls existiert.
function aktualisiereMwstOptionenInContainer(container, saetze) {
    container.querySelectorAll('select[name="mwst_satz"]').forEach((select) => {
        const bisheriger = select.value;
        select.innerHTML = baueMwstOptionsHtml(saetze, bisheriger);
    });
}

// Baut Checkboxen für die Mehrfachauswahl von Textbausteinen. ausgewaehlt ist
// ein optionales Set bereits ausgewählter Schlüssel (z.B. beim Duplizieren
// einer Rechnung, um die bisherige Auswahl zu übernehmen).
function baueTextbausteinCheckboxenHtml(textBausteine, ausgewaehlt) {
    const ausgewaehltSet = ausgewaehlt || new Set();
    return textBausteine.map((t) => `
        <label style="display:flex;flex-direction:row;align-items:center;gap:6px;font-weight:normal;">
            <input type="checkbox" name="textbaustein" value="${escapeHtml(t.schluessel)}" ${ausgewaehltSet.has(t.schluessel) ? 'checked' : ''} />
            ${escapeHtml(t.titel)}
        </label>
    `).join('');
}

function sammleAusgewaehlteTextbausteine(form) {
    return Array.from(form.querySelectorAll('input[name="textbaustein"]:checked')).map((cb) => cb.value);
}

// Client-seitige Vorschau-Berechnung, spiegelt calculateTotals() im Hauptprozess
// (invoices.js): Aufteilung nach beliebigen, tatsächlich verwendeten MwSt-Sätzen.
function berechneSummenClientseitig(positionen) {
    const runden = (n) => Math.round(n * 100) / 100;
    const nachSatz = new Map();
    let netto = 0;

    for (const pos of positionen) {
        const satz = Number(pos.mwst_satz) || 0;
        const zeilenNetto = Number(pos.menge) * Number(pos.einzelpreis_netto) || 0;
        netto += zeilenNetto;
        const eintrag = nachSatz.get(satz) || { satz, netto: 0, mwstBetrag: 0 };
        eintrag.netto += zeilenNetto;
        eintrag.mwstBetrag += zeilenNetto * (satz / 100);
        nachSatz.set(satz, eintrag);
    }

    const aufteilung = Array.from(nachSatz.values())
        .sort((a, b) => a.satz - b.satz)
        .map((a) => ({ satz: a.satz, netto: runden(a.netto), mwstBetrag: runden(a.mwstBetrag) }));
    const mwstGesamt = aufteilung.reduce((sum, a) => sum + a.mwstBetrag, 0);

    return { netto: runden(netto), mwstGesamt: runden(mwstGesamt), brutto: runden(netto + mwstGesamt), aufteilung };
}

function summenHtml(summen) {
    const zeilen = summen.aufteilung.map((a) => `<div>MwSt ${formatSatzDe(a.satz)}%: ${formatEur(a.mwstBetrag)}</div>`).join('');
    return `
        <div>Nettosumme: ${formatEur(summen.netto)}</div>
        ${zeilen}
        <div class="summe-gesamt">Gesamtbetrag: ${formatEur(summen.brutto)}</div>
    `;
}

// Eingabefenster (Ersatz für prompt(), das es in Electron nicht gibt).
// Liefert den eingegebenen Text oder null bei „Abbrechen“/Escape.
function eingabeDialog({ titel, text = '', typ = 'text', wert = '', okText = 'OK' }) {
    return new Promise((resolve) => {
        const d = el(`<div class="dialog-hintergrund"><form class="dialog eingabe-dialog" role="dialog" aria-modal="true">
            <h2>${escapeHtml(titel)}</h2>
            <label>${escapeHtml(text)}
                <input name="wert" type="${typ === 'password' ? 'password' : 'text'}" autocomplete="off"
                    ${typ === 'betrag' ? 'inputmode="decimal"' : ''} value="${escapeHtml(wert)}" />
            </label>
            <div class="dialog-aktionen">
                <button type="button" class="btn" data-aktion="abbrechen">Abbrechen</button>
                <button type="submit" class="btn btn-primary">${escapeHtml(okText)}</button>
            </div>
        </form></div>`);
        const feld = d.querySelector('[name="wert"]');
        const fertig = (ergebnis) => {
            document.removeEventListener('keydown', escape, true);
            d.remove();
            resolve(ergebnis);
        };
        const escape = (e) => { if (e.key === 'Escape') { e.preventDefault(); fertig(null); } };
        d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); fertig(feld.value); });
        d.querySelector('[data-aktion="abbrechen"]').addEventListener('click', () => fertig(null));
        document.addEventListener('keydown', escape, true);
        document.body.appendChild(d);
        feld.focus();
        feld.select();
    });
}

// "12,50" / "1.234,50" / "12.5" -> Zahl, sonst NaN
function parseBetrag(text) {
    let t = String(text).trim().replace(/\s|€/g, '');
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

function showFehler(message) {
    const banner = el(`<div class="fehler-banner">${escapeHtml(message)}</div>`);
    document.body.appendChild(banner);
    setTimeout(() => banner.remove(), 4000);
}
