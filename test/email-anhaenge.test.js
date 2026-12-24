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
const lizenz = require(path.join(W, 'src/main/services/lizenz'));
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

// Die Tests laufen als Vollversion; der Testzeitraum wird im letzten Test geprüft
lizenz.istVollversion = () => true;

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

test('Fester Hinweis mit Link zur Software steht immer am Ende, auch bei geändertem Text', async () => {
    versand.saveEmailEinstellungen({ emailText: 'Hallo {kundenname}\n<Gruß>', anhaenge: { pdf: 'normal', xrechnung: false } });
    gesendet = null;
    const ergebnis = await versand.rechnungPerEmailSenden(rechnung.id, renderInvoicePdf);
    assert.strictEqual(ergebnis.versendet, true, ergebnis.fehler);
    assert.strictEqual(gesendet.text, 'Hallo Gasthaus Zur Post GmbH\n<Gruß>\n\n' +
        'Erstellt mit dem AP Rechnungstool: https://ap-services-online.de/software/rechnungssoftware');
    // HTML-Fassung: Text maskiert, „AP Rechnungstool“ als Link
    assert.match(gesendet.html, /Hallo Gasthaus Zur Post GmbH<br>\n&lt;Gruß&gt;/);
    assert.match(gesendet.html, /Erstellt mit dem <a href="https:\/\/ap-services-online\.de\/software\/rechnungssoftware"[^>]*>AP Rechnungstool<\/a>/);
    // nicht über die Einstellungen änderbar
    versand.saveEmailEinstellungen({ softwareLink: 'https://example.com', softwareName: 'X' });
    assert.strictEqual(versand.getEmailEinstellungen().softwareLink, 'https://ap-services-online.de/software/rechnungssoftware');
});

test('Testmail: gewählte Anhänge aus einer Muster-Rechnung, Datenbank bleibt unverändert', async () => {
    const { getDb } = require(path.join(W, 'src/main/db'));
    const db = getDb();
    const stand = () => JSON.stringify(['invoices', 'invoice_positions', 'invoice_history', 'sender_profiles', 'customers']
        .map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
    const vorher = stand();

    gesendet = null;
    const ergebnis = await versand.testmailSenden('test@example.com', 'Rechnung {rechnungsnummer} über {betrag}',
        { pdf: 'zugferd', xrechnung: true });
    assert.strictEqual(ergebnis.ok, true, ergebnis.fehler);
    assert.deepStrictEqual(ergebnis.anhaenge, ['Beispiel-Rechnung.pdf', 'Beispiel-Rechnung-xrechnung.xml']);
    assert.deepStrictEqual(gesendet.attachments.map((a) => a.filename), ergebnis.anhaenge);
    assert.strictEqual(istZugferd(gesendet.attachments[0].inhalt.toString('latin1')), true);
    assert.match(gesendet.attachments[1].inhalt.toString('utf8'), /MUSTER-VORSCHAU/);
    assert.match(gesendet.text, /^Rechnung MUSTER-VORSCHAU über 19,99 €/);
    assert.match(gesendet.html, /AP Rechnungstool<\/a>/);

    // Noch nicht gespeicherte Auswahl gilt nur für die Testmail
    await versand.testmailSenden('test@example.com', '', { pdf: 'normal', xrechnung: false });
    assert.strictEqual(istZugferd(gesendet.attachments[0].inhalt.toString('latin1')), false);
    assert.deepStrictEqual(versand.getAnhaenge(), { pdf: 'normal', xrechnung: false });

    const falsch = await versand.testmailSenden('test@example.com', '', { pdf: 'keine', xrechnung: false });
    assert.strictEqual(falsch.ok, false);
    assert.strictEqual(stand(), vorher);
});

test('Testzeitraum: E-Rechnung als Anhang nur in der Vollversion, normale PDF geht', async () => {
    lizenz.istVollversion = () => false;
    try {
        let ergebnis = await senden({ pdf: 'normal', xrechnung: true });
        assert.strictEqual(ergebnis.versendet, false);
        assert.match(ergebnis.fehler, /^Nur in der Vollversion/);
        ergebnis = await senden({ pdf: 'zugferd', xrechnung: false });
        assert.match(ergebnis.fehler, /^Nur in der Vollversion/);
        ergebnis = await senden({ pdf: 'normal', xrechnung: false });
        assert.strictEqual(ergebnis.versendet, true, ergebnis.fehler);
    } finally {
        lizenz.istVollversion = () => true;
    }
});
