// Tests für die Auswahl der Rechnungsarten im E-Mail-Anhang
// (src/main/services/rechnung-versand.js) mit einer echten, frischen Datenbank.
// Der SMTP-Versand wird abgefangen - es geht keine echte E-Mail raus.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const umgebung = require('./hilfen/echte-datenbank').starten();
const W = umgebung.wurzel;
const nodemailer = require(path.join(W, 'node_modules/nodemailer'));
const settings = require(path.join(W, 'src/main/models/settings'));
const profiles = require(path.join(W, 'src/main/models/profiles'));
const customers = require(path.join(W, 'src/main/models/customers'));
const invoices = require(path.join(W, 'src/main/models/invoices'));
const versand = require(path.join(W, 'src/main/services/rechnung-versand'));
const { renderInvoicePdf } = require(path.join(W, 'src/main/services/invoice-pdf'));

let gesendet;
let rechnung;
let kunde;
let profil;

before(() => {
    nodemailer.createTransport = () => ({
        sendMail: async (mail) => {
            // Anhänge sofort lesen, die temporäre PDF wird nach dem Versand gelöscht
            gesendet = {
                ...mail,
                attachments: mail.attachments.map((a) => ({
                    filename: a.filename,
                    inhalt: a.path ? fs.readFileSync(a.path) : Buffer.from(a.content)
                }))
            };
        },
        close: () => {}
    });
    settings.setWert('smtp_host', 'smtp.example.com');
    settings.setWert('smtp_absender_email', 'rechnung@example.com');

    profil = profiles.create({
        name: 'Biohof', briefkopf_name: 'Biohof Muster', strasse: 'Hofweg 1', plz: '84347', ort: 'Pfarrkirchen',
        telefon: '08561 1234', email: 'hof@example.com', iban: 'DE02 1203 0000 0000 2020 51', bic: 'BYLADEM1001',
        bank_name: 'Testbank', steuernummer: '141/234/56789', ust_id: 'DE123456789'
    });
    kunde = customers.create({
        nachname_firma: 'Gasthaus Zur Post GmbH', strasse: 'Marktplatz 3', plz: '84347', ort: 'Pfarrkirchen',
        kontakt: 'post@example.com'
    });
    rechnung = invoices.create({
        sender_profile_id: profil.id, customer_id: kunde.id, rechnungsdatum: '2026-12-20',
        positionen: [{ bezeichnung: 'Eier', menge: 30, einzelpreis_netto: 0.35, mwst_satz: 7 }]
    });
    invoices.finalisieren(rechnung.id);
});

after(() => umgebung.aufraeumen());

async function senden(anhaenge) {
    versand.saveEmailEinstellungen({ anhaenge });
    gesendet = null;
    return versand.rechnungPerEmailSenden(rechnung.id, renderInvoicePdf);
}

const istZugferd = (pdf) => pdf.includes('factur-x.xml');

test('Ohne Einstellung: PDF wie im Absenderprofil (bisheriges Verhalten)', async () => {
    assert.deepStrictEqual(versand.getAnhaenge(), { pdf: 'profil', xrechnung: false });
    const ergebnis = await versand.rechnungPerEmailSenden(rechnung.id, renderInvoicePdf);
    assert.strictEqual(ergebnis.versendet, true, ergebnis.fehler);
    assert.deepStrictEqual(gesendet.attachments.map((a) => a.filename), [`Rechnung_${rechnung.rechnungsnummer}.pdf`]);
    assert.strictEqual(istZugferd(gesendet.attachments[0].inhalt.toString('latin1')), false);
});

test('Normale PDF, ZUGFeRD-PDF und XRechnung einzeln wählbar', async () => {
    await senden({ pdf: 'zugferd', xrechnung: false });
    assert.strictEqual(gesendet.attachments.length, 1);
    assert.strictEqual(istZugferd(gesendet.attachments[0].inhalt.toString('latin1')), true);

    await senden({ pdf: 'normal', xrechnung: false });
    assert.strictEqual(istZugferd(gesendet.attachments[0].inhalt.toString('latin1')), false);

    const ergebnis = await senden({ pdf: 'normal', xrechnung: true });
    assert.strictEqual(ergebnis.versendet, true, ergebnis.fehler);
    assert.deepStrictEqual(gesendet.attachments.map((a) => a.filename), [
        `Rechnung_${rechnung.rechnungsnummer}.pdf`, `Rechnung_${rechnung.rechnungsnummer}-xrechnung.xml`
    ]);
    assert.match(gesendet.attachments[1].inhalt.toString('utf8'), /xrechnung_3\.0/);

    await senden({ pdf: 'keine', xrechnung: true });
    assert.deepStrictEqual(gesendet.attachments.map((a) => a.filename), [`Rechnung_${rechnung.rechnungsnummer}-xrechnung.xml`]);
});

test('Fehlende Pflichtangaben für die E-Rechnung: verständlicher Fehler, keine E-Mail', async () => {
    profiles.update(profil.id, { ...profiles.get(profil.id), telefon: '' });
    const ergebnis = await senden({ pdf: 'normal', xrechnung: true });
    assert.strictEqual(ergebnis.versendet, false);
    assert.match(ergebnis.fehler, /E-Rechnung kann nicht erstellt werden/);
    assert.strictEqual(gesendet, null);
    profiles.update(profil.id, { ...profiles.get(profil.id), telefon: '08561 1234' });
});

test('Ungültige Auswahl wird abgelehnt und nichts gespeichert', () => {
    versand.saveEmailEinstellungen({ anhaenge: { pdf: 'normal', xrechnung: false } });
    assert.throws(() => versand.saveEmailEinstellungen({ anhaenge: { pdf: 'keine', xrechnung: false }, emailText: 'X' }),
        /mindestens eine Rechnungsart/);
    assert.throws(() => versand.saveEmailEinstellungen({ anhaenge: { pdf: 'quatsch' } }), /Unbekannte/);
    assert.deepStrictEqual(versand.getAnhaenge(), { pdf: 'normal', xrechnung: false });
    assert.notStrictEqual(versand.getEmailEinstellungen().emailText, 'X');
});

test('Feste Zeile mit Link zur Software steht immer am Ende, auch bei geändertem Text', async () => {
    versand.saveEmailEinstellungen({ emailText: 'Hallo {kundenname}', anhaenge: { pdf: 'normal', xrechnung: false } });
    gesendet = null;
    const ergebnis = await versand.rechnungPerEmailSenden(rechnung.id, renderInvoicePdf);
    assert.strictEqual(ergebnis.versendet, true, ergebnis.fehler);
    assert.match(gesendet.text, /^Hallo Gasthaus Zur Post GmbH\n\n--\nErstellt mit dem AP Rechnungstool: https:\/\/ap-services-online\.de\/software\/rechnungssoftware$/);
    // nicht über die Einstellungen änderbar
    versand.saveEmailEinstellungen({ softwareZeile: 'anders' });
    assert.match(versand.getEmailEinstellungen().softwareZeile, /ap-services-online\.de\/software\/rechnungssoftware/);
});
