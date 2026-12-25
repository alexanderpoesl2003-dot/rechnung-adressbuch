// Tests für die feste Kopie (CC/BCC) beim E-Mail-Versand von Rechnungen
// (src/main/services/rechnung-versand.js, ab 0.9.1) mit einer echten, frischen
// Datenbank. Der SMTP-Versand wird abgefangen - es geht keine echte E-Mail raus.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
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

before(() => {
    nodemailer.createTransport = () => ({
        sendMail: async (mail) => { gesendet = mail; },
        close: () => {}
    });
    settings.setWert('smtp_host', 'smtp.example.com');
    settings.setWert('smtp_absender_email', 'rechnung@example.com');

    const profil = profiles.create({
        name: 'Biohof', briefkopf_name: 'Biohof Muster', strasse: 'Hofweg 1', plz: '84347', ort: 'Pfarrkirchen',
        email: 'hof@example.com', iban: 'DE02 1203 0000 0000 2020 51', steuernummer: '141/234/56789'
    });
    const kunde = customers.create({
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

lizenz.istVollversion = () => true;

async function senden() {
    gesendet = null;
    const ergebnis = await versand.rechnungPerEmailSenden(rechnung.id, renderInvoicePdf);
    assert.strictEqual(ergebnis.versendet, true, ergebnis.fehler);
    return ergebnis;
}

test('Ohne Einstellung: keine Kopie (bisheriges Verhalten)', async () => {
    assert.deepStrictEqual(versand.getKopie(), { adressen: '', art: 'cc' });
    const ergebnis = await senden();
    assert.strictEqual(gesendet.to, 'post@example.com');
    assert.strictEqual('cc' in gesendet, false);
    assert.strictEqual('bcc' in gesendet, false);
    assert.deepStrictEqual(ergebnis.kopie, []);
});

test('CC an eine feste Adresse', async () => {
    versand.saveEmailEinstellungen({ kopie: { adressen: ' buchhaltung@example.com ', art: 'cc' } });
    const ergebnis = await senden();
    assert.deepStrictEqual(gesendet.cc, ['buchhaltung@example.com']);
    assert.strictEqual('bcc' in gesendet, false);
    assert.deepStrictEqual(ergebnis.kopie, ['buchhaltung@example.com']);
});

test('BCC an mehrere Adressen, doppelte und der Empfänger selbst werden ausgelassen', async () => {
    const einstellungen = versand.saveEmailEinstellungen({
        kopie: { adressen: 'belege@buchfuehrung.example; stb@example.com,\nbelege@buchfuehrung.example, POST@example.com', art: 'bcc' }
    });
    assert.deepStrictEqual(einstellungen.kopie, {
        adressen: 'belege@buchfuehrung.example, stb@example.com, POST@example.com', art: 'bcc'
    });
    await senden();
    assert.deepStrictEqual(gesendet.bcc, ['belege@buchfuehrung.example', 'stb@example.com']);
    assert.strictEqual('cc' in gesendet, false);
});

test('Ungültige Adresse wird abgelehnt und nichts halb gespeichert', () => {
    const vorher = versand.getEmailEinstellungen();
    assert.throws(
        () => versand.saveEmailEinstellungen({ emailText: 'Neu', anhaenge: { pdf: 'normal', xrechnung: false }, kopie: { adressen: 'buchhaltung@', art: 'cc' } }),
        /keine gültige E-Mail-Adresse/
    );
    assert.throws(() => versand.saveEmailEinstellungen({ kopie: { adressen: '', art: 'an' } }), /Unbekannte Art/);
    const nachher = versand.getEmailEinstellungen();
    assert.deepStrictEqual(nachher.kopie, vorher.kopie);
    assert.deepStrictEqual(nachher.anhaenge, vorher.anhaenge);
    assert.strictEqual(nachher.emailText, vorher.emailText);
});

test('Leeren schaltet die Kopie wieder ab', async () => {
    versand.saveEmailEinstellungen({ kopie: { adressen: '', art: 'cc' } });
    await senden();
    assert.strictEqual('cc' in gesendet, false);
    assert.strictEqual('bcc' in gesendet, false);
});

test('Testmail geht nicht in Kopie', async () => {
    versand.saveEmailEinstellungen({ kopie: { adressen: 'buchhaltung@example.com', art: 'cc' } });
    gesendet = null;
    const ergebnis = await versand.testmailSenden('test@example.com', '', { pdf: 'normal', xrechnung: false });
    assert.strictEqual(ergebnis.ok, true, ergebnis.fehler);
    assert.strictEqual(gesendet.to, 'test@example.com');
    assert.strictEqual('cc' in gesendet, false);
    assert.strictEqual('bcc' in gesendet, false);
});
