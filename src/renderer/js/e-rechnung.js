// E-Rechnung (ab 0.8.0): Dialoge für einzelne Rechnungen, Sammel-Export
// älterer Rechnungen, Anzeige empfangener E-Rechnungen sowie die
// Zusatzfelder in Absenderprofil und Kunde.
// Rechnungen werden dabei nie verändert - die E-Rechnung wird nur aus den
// vorhandenen Daten erzeugt.

// Mehrzeilige Meldungen (z. B. Liste fehlender Angaben) als Dialog statt als
// kurz eingeblendetes Banner.
// Hinweis „Nur in der Vollversion“ (E-Rechnung, Chat) mit Weg zum Produktschlüssel
function zeigeVollversionHinweis(meldung) {
    const text = String(meldung).replace(/^.*?Nur in der Vollversion:\s*/, '');
    const d = dialogOeffnen(`
        <h2>Nur in der Vollversion</h2>
        <p>${escapeHtml(text)}</p>
        <div class="dialog-aktionen">
            <button class="btn" data-aktion="schliessen">Schließen</button>
            <button class="btn btn-primary" data-aktion="schluessel">Produktschlüssel eingeben</button>
        </div>`);
    d.querySelector('[data-aktion="schliessen"]').addEventListener('click', () => d.remove());
    d.querySelector('[data-aktion="schluessel"]').addEventListener('click', () => {
        d.remove();
        window.location.hash = '#/einstellungen?bereich=lizenz';
    });
}

// Vor E-Rechnungs-Aktionen: im Testzeitraum gleich den Hinweis zeigen
async function eRechnungFreigegeben() {
    if (await window.api.app.vollversion()) return true;
    zeigeVollversionHinweis('Nur in der Vollversion: Die E-Rechnung (ZUGFeRD und XRechnung) ist in der Vollversion enthalten. ' +
        'Alles andere können Sie im Testzeitraum ausprobieren – mit einem Produktschlüssel wird die E-Rechnung sofort freigeschaltet.');
    return false;
}

function zeigeFehlerOderDialog(meldung) {
    if (String(meldung).includes('Nur in der Vollversion')) return zeigeVollversionHinweis(meldung);
    if (!String(meldung).includes('\n')) return showFehler(meldung);
    const d = dialogOeffnen(`
        <h2>Bitte Angaben ergänzen</h2>
        <p class="mehrzeilig">${escapeHtml(meldung)}</p>
        <div class="dialog-aktionen"><button class="btn btn-primary" data-aktion="schliessen">OK</button></div>`);
    d.querySelector('[data-aktion="schliessen"]').addEventListener('click', () => d.remove());
}

function pruefungHtml(pruefung) {
    if (pruefung.ok) {
        return `<p class="e-ok">✓ Alle Pflichtangaben sind vorhanden.</p>
            ${pruefung.hinweise.length ? `<ul class="e-hinweise">${pruefung.hinweise.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>` : ''}`;
    }
    return `<p class="e-fehlt">Es fehlen noch Angaben:</p>
        <ul class="e-fehlerliste">${pruefung.fehler.map((f) => `
            <li><strong>${escapeHtml(f.ort)}:</strong> ${escapeHtml(f.text)}
            ${f.profilId ? `<a href="#/profiles?bearbeiten=${f.profilId}" data-schliessen>ergänzen</a>` : ''}
            ${f.kundeId ? `<a href="#/customers?bearbeiten=${f.kundeId}" data-schliessen>ergänzen</a>` : ''}</li>`).join('')}
        </ul>`;
}

async function zeigeERechnungDialog(rechnung) {
    if (!(await eRechnungFreigegeben())) return;
    let zugferd;
    let xrechnung;
    try {
        [zugferd, xrechnung] = await Promise.all([
            window.api.eRechnung.pruefen(rechnung.id, 'zugferd'),
            window.api.eRechnung.pruefen(rechnung.id, 'xrechnung')
        ]);
    } catch (err) {
        return showFehler(err.message);
    }
    const d = dialogOeffnen(`
        <h2>E-Rechnung ${escapeHtml(rechnung.rechnungsnummer)}</h2>
        <p>Die E-Rechnung enthält genau den Inhalt dieser Rechnung. Die Rechnung selbst wird dabei nicht verändert.</p>
        <div class="e-format" id="e-format-zugferd">
            <h3>ZUGFeRD-PDF <span class="e-empfohlen">empfohlen</span></h3>
            <p class="e-erklaerung">Sieht aus wie Ihre gewohnte PDF-Rechnung, enthält aber zusätzlich die Rechnungsdaten für die Buchhaltung des Empfängers. Für Geschäftskunden.</p>
            ${pruefungHtml(zugferd)}
            <button class="btn btn-primary" data-format="zugferd" ${zugferd.ok ? '' : 'disabled'}>ZUGFeRD-PDF speichern…</button>
        </div>
        <div class="e-format">
            <h3>XRechnung (XML)</h3>
            <p class="e-erklaerung">Reine Datendatei ohne Druckbild – vor allem für Behörden und öffentliche Auftraggeber.</p>
            ${pruefungHtml(xrechnung)}
            <button class="btn" data-format="xrechnung" ${xrechnung.ok ? '' : 'disabled'}>XRechnung speichern…</button>
        </div>
        <div class="dialog-aktionen"><button class="btn" data-aktion="schliessen">Schließen</button></div>`);
    d.querySelector('[data-aktion="schliessen"]').addEventListener('click', () => d.remove());
    d.querySelectorAll('[data-schliessen]').forEach((a) => a.addEventListener('click', () => d.remove()));
    d.querySelectorAll('[data-format]').forEach((btn) => btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
            const ergebnis = await window.api.eRechnung.exportieren(rechnung.id, btn.dataset.format);
            if (ergebnis) d.remove();
        } catch (err) {
            zeigeFehlerOderDialog(err.message);
        } finally {
            btn.disabled = false;
        }
    }));
}

// Ältere Rechnungen nachträglich als E-Rechnung ausgeben (Zeitraum wählbar).
async function zeigeSammelExportDialog() {
    if (!(await eRechnungFreigegeben())) return;
    const jahr = new Date().getFullYear();
    const d = dialogOeffnen(`
        <h2>Rechnungen als E-Rechnung exportieren</h2>
        <p>Erstellt für alle Rechnungen im gewählten Zeitraum – auch für bereits abgeschlossene – eine E-Rechnung
           in einem Ordner Ihrer Wahl. Ihre Rechnungen bleiben dabei unverändert; vorhandene Dateien im Ordner werden nicht überschrieben.</p>
        <form id="e-sammel-formular" class="formular-raster">
            <label>Von <input type="date" name="von" value="${jahr}-01-01" /></label>
            <label>Bis <input type="date" name="bis" value="${heute()}" /></label>
            <label>Format
                <select name="format">
                    <option value="zugferd">ZUGFeRD-PDF (empfohlen)</option>
                    <option value="xrechnung">XRechnung (XML)</option>
                </select>
            </label>
        </form>
        <div id="e-sammel-ergebnis"></div>
        <div class="dialog-aktionen">
            <button class="btn" data-aktion="schliessen">Schließen</button>
            <button class="btn btn-primary" data-aktion="start">Ordner wählen und exportieren…</button>
        </div>`);
    const form = d.querySelector('#e-sammel-formular');
    const ergebnisBereich = d.querySelector('#e-sammel-ergebnis');
    d.querySelector('[data-aktion="schliessen"]').addEventListener('click', () => d.remove());
    d.querySelector('[data-aktion="start"]').addEventListener('click', async (event) => {
        const btn = event.target;
        btn.disabled = true;
        ergebnisBereich.innerHTML = '<p>Wird erstellt…</p>';
        try {
            const e = await window.api.eRechnung.sammelExport({ von: form.von.value, bis: form.bis.value, format: form.format.value });
            if (!e) { ergebnisBereich.innerHTML = ''; return; }
            if (e.anzahl === 0) { ergebnisBereich.innerHTML = '<p>Im gewählten Zeitraum gibt es keine Rechnungen.</p>'; return; }
            ergebnisBereich.innerHTML = `
                <p class="${e.fehler.length ? 'e-fehlt' : 'e-ok'}">${e.erstellt.length} von ${e.anzahl} Rechnungen als E-Rechnung gespeichert.</p>
                ${e.uebersprungen.length ? `<p>Übersprungen (Datei war schon vorhanden): ${e.uebersprungen.map(escapeHtml).join(', ')}</p>` : ''}
                ${e.fehler.length ? `<p>Nicht möglich:</p><ul class="e-fehlerliste">${e.fehler.map((f) => `<li><strong>${escapeHtml(f.nummer)}</strong>: <span class="mehrzeilig">${escapeHtml(f.text)}</span></li>`).join('')}</ul>` : ''}`;
        } catch (err) {
            ergebnisBereich.innerHTML = '';
            zeigeFehlerOderDialog(err.message);
        } finally {
            btn.disabled = false;
        }
    });
}

// --- Empfangene E-Rechnung anzeigen -----------------------------------------

function dateiAlsBase64(datei) {
    return new Promise((resolve, reject) => {
        const leser = new FileReader();
        leser.onload = () => resolve(String(leser.result).replace(/^data:[^,]*,/, ''));
        leser.onerror = () => reject(new Error('Die Datei konnte nicht gelesen werden.'));
        leser.readAsDataURL(datei);
    });
}

function oeffneEmpfangeneERechnung() {
    const eingabe = document.createElement('input');
    eingabe.type = 'file';
    eingabe.accept = '.xml,.pdf,application/xml,text/xml,application/pdf';
    eingabe.addEventListener('change', async () => {
        const datei = eingabe.files && eingabe.files[0];
        if (!datei) return;
        if (datei.size > 20 * 1024 * 1024) return showFehler('Die Datei ist zu groß (höchstens 20 MB).');
        try {
            const rechnung = await window.api.eRechnung.lesen(datei.name, await dateiAlsBase64(datei));
            zeigeEmpfangeneERechnung(rechnung, datei.name);
        } catch (err) {
            zeigeFehlerOderDialog(err.message);
        }
    });
    eingabe.click();
}

function betragText(wert, waehrung) {
    if (wert == null) return '';
    return waehrung && waehrung !== 'EUR' ? `${EUR.format(wert)} ${escapeHtml(waehrung)}` : formatEur(wert);
}

function parteiHtml(titel, p) {
    if (!p) return '';
    const zeilen = [
        p.name && `<strong>${escapeHtml(p.name)}</strong>`,
        p.ansprechpartner && escapeHtml(p.ansprechpartner),
        p.strasse && escapeHtml(p.strasse),
        [p.plz, p.ort].filter(Boolean).map(escapeHtml).join(' '),
        p.land && p.land !== 'DE' && escapeHtml(p.land),
        p.ustId && `USt-IdNr.: ${escapeHtml(p.ustId)}`,
        p.steuernummer && `Steuernummer: ${escapeHtml(p.steuernummer)}`,
        p.telefon && `Tel.: ${escapeHtml(p.telefon)}`,
        p.email && `E-Mail: ${escapeHtml(p.email)}`
    ].filter(Boolean);
    return `<div><div class="e-partei-titel">${titel}</div>${zeilen.join('<br>')}</div>`;
}

function zeigeEmpfangeneERechnung(r, dateiname) {
    const w = r.waehrung;
    const datumOderLeer = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? formatDatum(iso) : escapeHtml(iso || ''));
    const kopf = [
        ['Rechnungsnummer', escapeHtml(r.nummer)],
        ['Rechnungsdatum', datumOderLeer(r.datum)],
        r.leistungsdatum && ['Leistungsdatum', datumOderLeer(r.leistungsdatum)],
        r.faelligAm && ['Fällig am', datumOderLeer(r.faelligAm)],
        r.referenz && ['Käuferreferenz / Leitweg-ID', escapeHtml(r.referenz)],
        r.bestellnummer && ['Bestellnummer', escapeHtml(r.bestellnummer)]
    ].filter(Boolean);
    const d = dialogOeffnen(`
        <div class="e-ansicht">
            <h2>${escapeHtml(r.art)} ${escapeHtml(r.nummer)}</h2>
            <p class="e-quelle">${escapeHtml(dateiname)} · ${escapeHtml(r.quelle)} · ${escapeHtml(r.syntax)}</p>
            <div class="e-parteien">
                ${parteiHtml('Von (Rechnungssteller)', r.verkaeufer)}
                ${parteiHtml('An (Rechnungsempfänger)', r.kaeufer)}
            </div>
            <table class="e-kopf">${kopf.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
            <table class="tabelle e-positionen">
                <thead><tr><th>Pos.</th><th>Bezeichnung</th><th class="zahl">Menge</th><th class="zahl">Einzelpreis</th><th class="zahl">MwSt</th><th class="zahl">Netto</th></tr></thead>
                <tbody>${r.positionen.map((p) => `
                    <tr>
                        <td>${escapeHtml(p.nr)}</td>
                        <td>${escapeHtml(p.bezeichnung)}${p.artikelNr ? ` <span class="e-klein">(${escapeHtml(p.artikelNr)})</span>` : ''}
                            ${p.beschreibung ? `<div class="e-klein">${escapeHtml(p.beschreibung)}</div>` : ''}</td>
                        <td class="zahl">${p.menge != null ? escapeHtml(String(p.menge).replace('.', ',')) : ''} ${escapeHtml(p.einheit)}</td>
                        <td class="zahl">${betragText(p.preis, w)}</td>
                        <td class="zahl">${p.satz != null ? `${formatSatzDe(p.satz)} %` : ''}</td>
                        <td class="zahl">${betragText(p.netto, w)}</td>
                    </tr>`).join('')}
                </tbody>
            </table>
            <table class="e-summen">
                <tr><th>Nettobetrag</th><td>${betragText(r.summen.netto, w)}</td></tr>
                ${r.steuern.map((s) => `<tr><th>MwSt ${s.satz != null ? `${formatSatzDe(s.satz)} %` : ''} auf ${betragText(s.basis, w)}${s.grund ? ` <span class="e-klein">(${escapeHtml(s.grund)})</span>` : ''}</th><td>${betragText(s.betrag, w)}</td></tr>`).join('')}
                <tr class="e-gesamt"><th>Gesamtbetrag</th><td>${betragText(r.summen.brutto, w)}</td></tr>
                ${r.summen.vorausbezahlt ? `<tr><th>Bereits bezahlt</th><td>${betragText(r.summen.vorausbezahlt, w)}</td></tr>` : ''}
                ${r.summen.faellig != null && r.summen.faellig !== r.summen.brutto ? `<tr class="e-gesamt"><th>Zu zahlen</th><td>${betragText(r.summen.faellig, w)}</td></tr>` : ''}
            </table>
            ${r.zahlung.iban || r.zahlung.bedingungen ? `
            <div class="e-zahlung">
                <div class="e-partei-titel">Zahlung</div>
                ${r.zahlung.bedingungen ? `${escapeHtml(r.zahlung.bedingungen)}<br>` : ''}
                ${r.zahlung.iban ? `IBAN: ${escapeHtml(r.zahlung.iban)}${r.zahlung.bic ? ` · BIC: ${escapeHtml(r.zahlung.bic)}` : ''}<br>` : ''}
                ${r.zahlung.kontoinhaber ? `Kontoinhaber: ${escapeHtml(r.zahlung.kontoinhaber)}<br>` : ''}
                ${r.zahlung.verwendungszweck ? `Verwendungszweck: ${escapeHtml(r.zahlung.verwendungszweck)}` : ''}
            </div>` : ''}
            ${r.notizen.length ? `<div class="e-notizen"><div class="e-partei-titel">Hinweise</div>${r.notizen.map((n) => `<p class="mehrzeilig">${escapeHtml(n)}</p>`).join('')}</div>` : ''}
        </div>
        <div class="dialog-aktionen"><button class="btn btn-primary" data-aktion="schliessen">Schließen</button></div>`);
    d.querySelector('.dialog').classList.add('dialog-breit');
    d.querySelector('[data-aktion="schliessen"]').addEventListener('click', () => d.remove());
}

// --- Zusatzfelder in Absenderprofil und Kunde -------------------------------

function eRechnungProfilHtml(werte) {
    return `
        <fieldset class="e-bereich" id="e-rechnung-profil">
            <legend>E-Rechnung</legend>
            <label class="checkbox-zeile">
                <input type="checkbox" name="e_aktiv" ${werte.aktiv ? 'checked' : ''} />
                Rechnungen automatisch als E-Rechnung (ZUGFeRD-PDF) erstellen – beim PDF-Export und beim E-Mail-Versand
            </label>
            <div class="formular-raster">
                <label>Zahlungsziel in Tagen
                    <input type="number" name="e_zahlungsziel_tage" min="0" max="365" value="${Number(werte.zahlungsziel_tage)}" />
                </label>
                <label>Grund, falls Positionen mit 0 % MwSt vorkommen
                    <input name="e_befreiungsgrund" value="${escapeHtml(werte.befreiungsgrund)}" placeholder="z. B. Kleinunternehmer gemäß § 19 UStG" />
                </label>
            </div>
        </fieldset>`;
}

function eRechnungProfilWerte(form) {
    return {
        aktiv: form.querySelector('[name="e_aktiv"]').checked,
        zahlungsziel_tage: form.querySelector('[name="e_zahlungsziel_tage"]').value,
        befreiungsgrund: form.querySelector('[name="e_befreiungsgrund"]').value
    };
}

function eRechnungKundeHtml(werte) {
    return `
        <fieldset class="e-bereich" id="e-rechnung-kunde">
            <legend>E-Rechnung (optional)</legend>
            <div class="formular-raster">
                <label>Leitweg-ID (nur bei Behörden)
                    <input name="e_leitweg_id" value="${escapeHtml(werte.leitweg_id)}" placeholder="z. B. 991-12345-67" />
                </label>
                <label>E-Mail-Adresse für E-Rechnungen (falls abweichend)
                    <input name="e_email" type="email" value="${escapeHtml(werte.email)}" />
                </label>
            </div>
        </fieldset>`;
}

function eRechnungKundeWerte(form) {
    return {
        leitweg_id: form.querySelector('[name="e_leitweg_id"]').value,
        email: form.querySelector('[name="e_email"]').value
    };
}

// Entfernt die Zusatzfelder aus den Formulardaten für Profil/Kunde
function ohneERechnungsFelder(daten) {
    return Object.fromEntries(Object.entries(daten).filter(([k]) => !k.startsWith('e_')));
}
