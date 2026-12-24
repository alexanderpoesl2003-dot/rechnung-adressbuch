// Tests für die E-Rechnung (src/main/services/e-rechnung.js, e-rechnung-lesen.js
// und die ZUGFeRD-Ausgabe in invoice-pdf.js) mit einer ECHTEN, frischen Datenbank.
//
// Wichtigster Test: Das Erzeugen von E-Rechnungen verändert vorhandene
// Rechnungen nicht - weder Inhalte noch Tabellenaufbau noch Historie.
//
// Optional werden die erzeugten Dateien mit dem offiziellen Prüfprogramm
// Mustang (enthält KoSIT-/EN-16931-Regeln und veraPDF) geprüft, wenn
// MUSTANG_JAR und JAVA gesetzt sind:
//   JAVA=/pfad/zu/java MUSTANG_JAR=/pfad/zu/Mustang-CLI.jar node --test test/
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const umgebung = require('./hilfen/echte-datenbank').starten();
const W = umgebung.wurzel;
const { getDb } = require(path.join(W, 'src/main/db'));
const profiles = require(path.join(W, 'src/main/models/profiles'));
const customers = require(path.join(W, 'src/main/models/customers'));
const invoices = require(path.join(W, 'src/main/models/invoices'));
const eDaten = require(path.join(W, 'src/main/models/e-rechnung-daten'));
const eRechnung = require(path.join(W, 'src/main/services/e-rechnung'));
const { lesen, lesenXml } = require(path.join(W, 'src/main/services/e-rechnung-lesen'));
const { renderInvoicePdf } = require(path.join(W, 'src/main/services/invoice-pdf'));

let profil;
let kunde;
let rechnung;
let datei;

const PROFIL = {
    name: 'Biohof', briefkopf_name: 'Biohof Muster', strasse: 'Hofweg 1', plz: '84347', ort: 'Pfarrkirchen',
    telefon: '08561 1234', email: 'hof@example.com', iban: 'DE02 1203 0000 0000 2020 51', bic: 'BYLADEM1001',
    bank_name: 'Testbank', steuernummer: '141/234/56789', ust_id: 'DE123456789'
};

function schnappschuss() {
    const db = getDb();
    const tabellen = ['invoices', 'invoice_positions', 'invoice_history', 'invoice_textbausteine', 'sender_profiles', 'customers'];
    return JSON.stringify(tabellen.map((t) => ({
        t,
        aufbau: db.prepare(`PRAGMA table_info(${t})`).all(),
        zeilen: db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()
    })));
}

before(() => {
    datei = (name) => path.join(umgebung.ordner, name);
    profil = profiles.create(PROFIL);
    kunde = customers.create({
        nachname_firma: 'Gasthaus Zur Post GmbH', vorname_ansprechpartner: 'Anna Wirt', strasse: 'Marktplatz 3',
        plz: '84347', ort: 'Pfarrkirchen', kontakt: 'Tel. 0851 99, post@example.com'
    });
    rechnung = invoices.create({
        sender_profile_id: profil.id, customer_id: kunde.id, rechnungsdatum: '2026-12-20', leistungsdatum: '2026-12-18',
        extra_text: 'Lieferung frei Haus', freier_text: 'Danke & bis bald <3',
        textBausteineSchluessel: ['geschaeftsbedingungen'],
        positionen: [
            { artikel_nr: 'K1', bezeichnung: 'Kalb "Biokreis" & <Bio>', menge: 2, einzelpreis_netto: 450, mwst_satz: 7.8 },
            { bezeichnung: 'Transport', menge: 1, einzelpreis_netto: 35.5, mwst_satz: 19 },
            { bezeichnung: 'Eier', menge: 30, einzelpreis_netto: 0.35, mwst_satz: 7 }
        ]
    });
    invoices.finalisieren(rechnung.id);
});

after(() => umgebung.aufraeumen());

test('E-Rechnung erzeugen verändert vorhandene Rechnungen nicht', async () => {
    const vorher = schnappschuss();
    eRechnung.pruefen(rechnung.id, 'zugferd');
    eRechnung.pruefen(rechnung.id, 'xrechnung');
    eRechnung.erzeugeXml(rechnung.id, 'zugferd');
    eRechnung.erzeugeXml(rechnung.id, 'xrechnung');
    await renderInvoicePdf(rechnung.id, datei('a.pdf'), { eRechnung: true });
    await renderInvoicePdf(rechnung.id, datei('b.pdf'), { eRechnung: false });
    await lesen(fs.readFileSync(datei('a.pdf')), 'a.pdf');
    assert.strictEqual(schnappschuss(), vorher);
});

test('XRechnung enthält die Werte der Rechnung (CII, XRechnung 3.0)', () => {
    eDaten.kundeSpeichern(kunde.id, { leitweg_id: '991-12345-67' });
    const xml = eRechnung.erzeugeXml(rechnung.id, 'xrechnung');
    assert.match(xml, /urn:xeinkauf\.de:kosit:xrechnung_3\.0/);
    assert.match(xml, /<ram:ID>R26-0001<\/ram:ID><ram:TypeCode>380<\/ram:TypeCode>/);
    assert.match(xml, /<ram:BuyerReference>991-12345-67<\/ram:BuyerReference>/);
    assert.match(xml, /<ram:IBANID>DE02120300000000202051<\/ram:IBANID>/);
    assert.match(xml, /Kalb &quot;Biokreis&quot; &amp; &lt;Bio&gt;/);
    assert.match(xml, /<ram:RateApplicablePercent>7\.8<\/ram:RateApplicablePercent>/);
    // 900 * 7,8 % = 70,20; 35,50 * 19 % = 6,75; 10,50 * 7 % = 0,74
    assert.match(xml, /<ram:TaxTotalAmount currencyID="EUR">77\.69<\/ram:TaxTotalAmount>/);
    assert.match(xml, /<ram:GrandTotalAmount>1023\.69<\/ram:GrandTotalAmount>/);
    assert.match(xml, /<ram:DueDateDateTime><udt:DateTimeString format="102">20270103<\/udt:DateTimeString>/);
    assert.strictEqual(invoices.get(rechnung.id).summen.brutto, 1023.69);
    eDaten.kundeSpeichern(kunde.id, { leitweg_id: '' });
});

test('ZUGFeRD-PDF enthält die Rechnungsdaten und lässt sich wieder lesen', async () => {
    await renderInvoicePdf(rechnung.id, datei('zugferd.pdf'), { eRechnung: true });
    const pdf = fs.readFileSync(datei('zugferd.pdf'));
    assert.match(pdf.toString('latin1'), /PDF\/A|pdfaid/);
    const r = await lesen(pdf, 'zugferd.pdf');
    assert.strictEqual(r.nummer, 'R26-0001');
    assert.strictEqual(r.verkaeufer.name, 'Biohof Muster');
    assert.strictEqual(r.kaeufer.email, 'post@example.com');
    assert.strictEqual(r.positionen.length, 3);
    assert.strictEqual(r.positionen[0].bezeichnung, 'Kalb "Biokreis" & <Bio>');
    assert.deepStrictEqual(r.summen, { netto: 946, steuer: 77.69, brutto: 1023.69, vorausbezahlt: null, faellig: 1023.69 });
    assert.ok(r.notizen.some((n) => n.includes('Danke & bis bald <3')));
});

test('Mengeneinheiten: neue Rechnungen mit Einheit, ältere als Stück', async () => {
    const r = invoices.create({
        sender_profile_id: profil.id, customer_id: kunde.id, rechnungsdatum: '2026-12-23',
        positionen: [
            { bezeichnung: 'Rindfleisch', menge: 12.5, einheit: 'KGM', einzelpreis_netto: 18, mwst_satz: 7 },
            { bezeichnung: 'Arbeitszeit', menge: 2, einheit: 'HUR', einzelpreis_netto: 45, mwst_satz: 19 },
            { bezeichnung: 'Kiste', menge: 1, einzelpreis_netto: 5, mwst_satz: 19 }
        ]
    });
    assert.deepStrictEqual(invoices.get(r.id).positionen.map((p) => p.einheit), ['KGM', 'HUR', 'C62']);
    const xml = eRechnung.erzeugeXml(r.id, 'zugferd');
    assert.match(xml, /unitCode="KGM">12\.5</);
    assert.match(xml, /unitCode="HUR">2</);
    assert.deepStrictEqual(eRechnung.pruefen(r.id, 'zugferd').hinweise.filter((h) => h.includes('Einheit')), []);
    await renderInvoicePdf(r.id, datei('einheiten.pdf'), { eRechnung: true });
    const gelesen = await lesen(fs.readFileSync(datei('einheiten.pdf')), 'einheiten.pdf');
    assert.deepStrictEqual(gelesen.positionen.map((p) => p.einheit), ['kg', 'Std.', 'Stück']);
    assert.throws(() => invoices.create({ sender_profile_id: profil.id, customer_id: kunde.id, rechnungsdatum: '2026-12-23',
        positionen: [{ bezeichnung: 'X', menge: 1, einheit: 'QUATSCH', einzelpreis_netto: 1, mwst_satz: 19 }] }), /Mengeneinheit/);

    // Rechnung aus einer älteren Version: keine gespeicherten Einheiten
    getDb().prepare('DELETE FROM invoice_position_einheiten WHERE invoice_id = ?').run(r.id);
    assert.deepStrictEqual(invoices.get(r.id).positionen.map((p) => p.einheit), [null, null, null]);
    assert.match(eRechnung.erzeugeXml(r.id, 'zugferd'), /unitCode="C62">12\.5</);
    assert.ok(eRechnung.pruefen(r.id, 'zugferd').hinweise.some((h) => h.includes('älteren Version')));
});

test('Normale PDF wird als „keine E-Rechnung“ erkannt', async () => {
    await renderInvoicePdf(rechnung.id, datei('normal.pdf'), { eRechnung: false });
    await assert.rejects(lesen(fs.readFileSync(datei('normal.pdf')), 'normal.pdf'), /keine E-Rechnung/);
});

test('Profil-Einstellung schaltet die E-Rechnung beim normalen PDF-Export ein (nur Vollversion)', async () => {
    eDaten.profilSpeichern(profil.id, { aktiv: true, zahlungsziel_tage: 30, befreiungsgrund: '' });
    await renderInvoicePdf(rechnung.id, datei('auto.pdf'), { vollversion: true });
    const r = await lesen(fs.readFileSync(datei('auto.pdf')), 'auto.pdf');
    assert.strictEqual(r.faelligAm, '2027-01-19');
    // Testzeitraum (frische Datenbank): normale PDF trotz eingeschalteter E-Rechnung
    await assert.rejects(lesen(fs.readFileSync(await renderInvoicePdf(rechnung.id, datei('test.pdf'))), 'test.pdf'), /keine E-Rechnung/);
    eDaten.profilSpeichern(profil.id, { aktiv: false, zahlungsziel_tage: 14, befreiungsgrund: '' });
    await assert.rejects(lesen(fs.readFileSync((await renderInvoicePdf(rechnung.id, datei('aus.pdf')))), 'aus.pdf'), /keine E-Rechnung/);
});

test('Fehlende Angaben werden verständlich gemeldet', () => {
    const p2 = profiles.create({ name: 'Klein', briefkopf_name: 'Kleinbetrieb', strasse: 'Weg 2', plz: '84347', ort: 'Pfarrkirchen', rechnungsnummer_prefix: 'KB' });
    const k2 = customers.create({ nachname_firma: 'Privat Maier' });
    const r2 = invoices.create({
        sender_profile_id: p2.id, customer_id: k2.id, rechnungsdatum: '2026-12-21',
        positionen: [{ bezeichnung: 'Honig', menge: 1, einzelpreis_netto: 8, mwst_satz: 0 }]
    });
    // mwst_satz 0 wird beim Anlegen (wie bisher) zu 19 - für den Test direkt auf 0 setzen
    getDb().prepare('UPDATE invoice_positions SET mwst_satz = 0 WHERE invoice_id = ?').run(r2.id);
    const p = eRechnung.pruefen(r2.id, 'xrechnung');
    assert.strictEqual(p.ok, false);
    const texte = p.fehler.map((f) => f.text).join(' | ');
    assert.match(texte, /Steuernummer oder USt-IdNr\. fehlt/);
    assert.match(texte, /0 % MwSt/);
    assert.match(texte, /IBAN fehlt/);
    assert.match(texte, /E-Mail-Adresse fehlt/);
    assert.ok(p.fehler.some((f) => f.kundeId === k2.id));
    assert.throws(() => eRechnung.erzeugeXml(r2.id, 'zugferd'), /kann nicht erstellt werden/);
    assert.throws(() => renderInvoicePdf(r2.id, datei('x.pdf'), { eRechnung: true }), /kann nicht erstellt werden/);
    assert.ok(!fs.existsSync(datei('x.pdf')), 'bei fehlenden Angaben entsteht keine halbe Datei');

    profiles.update(p2.id, { ...profiles.get(p2.id), steuernummer: '123/456/78901' });
    eDaten.profilSpeichern(p2.id, { aktiv: false, zahlungsziel_tage: 0, befreiungsgrund: 'Kleinunternehmer gemäß § 19 UStG' });
    customers.update(k2.id, { ...k2, strasse: 'Dorf 1', plz: '84347', ort: 'Pfarrkirchen' });
    const xml = eRechnung.erzeugeXml(r2.id, 'zugferd');
    assert.match(xml, /<ram:CategoryCode>E<\/ram:CategoryCode>/);
    assert.match(xml, /<ram:ExemptionReason>Kleinunternehmer gemäß § 19 UStG<\/ram:ExemptionReason>/);
    assert.match(xml, /Zahlbar sofort/);
});

test('Rundungsdifferenz: lieber keine E-Rechnung als ein abweichender Betrag', () => {
    const r3 = invoices.create({
        sender_profile_id: profil.id, customer_id: kunde.id, rechnungsdatum: '2026-12-22',
        positionen: [
            { bezeichnung: 'A', menge: 1, einzelpreis_netto: 0.004, mwst_satz: 19 },
            { bezeichnung: 'B', menge: 1, einzelpreis_netto: 0.004, mwst_satz: 19 }
        ]
    });
    const p = eRechnung.pruefen(r3.id, 'zugferd');
    assert.strictEqual(p.ok, false);
    assert.match(p.fehler[0].text, /Rundungsdifferenz/);
});

test('Empfangene XRechnung in UBL-Syntax wird gelesen', () => {
    const ubl = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
 xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
 xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
 <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</cbc:CustomizationID>
 <cbc:ID>RE-4711</cbc:ID><cbc:IssueDate>2026-12-01</cbc:IssueDate><cbc:DueDate>2026-12-15</cbc:DueDate>
 <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode><cbc:Note>Vielen Dank</cbc:Note>
 <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cbc:BuyerReference>04011000-12345-03</cbc:BuyerReference>
 <cac:AccountingSupplierParty><cac:Party><cbc:EndpointID schemeID="EM">info@lieferant.example</cbc:EndpointID>
  <cac:PostalAddress><cbc:StreetName>Industriestr. 5</cbc:StreetName><cbc:CityName>Passau</cbc:CityName><cbc:PostalZone>94032</cbc:PostalZone><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
  <cac:PartyTaxScheme><cbc:CompanyID>DE999999999</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
  <cac:PartyLegalEntity><cbc:RegistrationName>Lieferant GmbH</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
 <cac:AccountingCustomerParty><cac:Party><cac:PostalAddress><cbc:CityName>Pfarrkirchen</cbc:CityName><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
  <cac:PartyLegalEntity><cbc:RegistrationName>Biohof Muster</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
 <cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cbc:PaymentID>RE-4711</cbc:PaymentID><cac:PayeeFinancialAccount><cbc:ID>DE02120300000000202051</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>
 <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">19.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="EUR">100.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="EUR">19.00</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
 <cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="EUR">100.00</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="EUR">100.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="EUR">119.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="EUR">119.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
 <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="HUR">2</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="EUR">100.00</cbc:LineExtensionAmount>
  <cac:Item><cbc:Name>Wartung</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item>
  <cac:Price><cbc:PriceAmount currencyID="EUR">50.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
</Invoice>`;
    const r = lesenXml(ubl);
    assert.strictEqual(r.syntax, 'UBL');
    assert.strictEqual(r.nummer, 'RE-4711');
    assert.strictEqual(r.verkaeufer.name, 'Lieferant GmbH');
    assert.strictEqual(r.verkaeufer.ustId, 'DE999999999');
    assert.strictEqual(r.referenz, '04011000-12345-03');
    assert.deepStrictEqual(r.positionen[0], { nr: '1', artikelNr: '', bezeichnung: 'Wartung', beschreibung: '', menge: 2, einheit: 'Std.', preis: 50, satz: 19, netto: 100 });
    assert.strictEqual(r.summen.brutto, 119);
    assert.strictEqual(r.zahlung.iban, 'DE02120300000000202051');
});

test('Fremde Dateien: DOCTYPE und Nicht-Rechnungen werden abgelehnt', async () => {
    assert.throws(() => lesenXml('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>'), /DOCTYPE/);
    assert.throws(() => lesenXml('<html><body>hallo</body></html>'), /keine E-Rechnung/);
    await assert.rejects(lesen(Buffer.from('%PDF-1.4 kaputt'), 'kaputt.pdf'), /nicht gelesen werden/);
});

test('Zusatzangaben werden geprüft', () => {
    assert.throws(() => eDaten.kundeSpeichern(kunde.id, { leitweg_id: 'kein gültiges format!' }), /Leitweg-ID/);
    assert.throws(() => eDaten.kundeSpeichern(kunde.id, { email: 'keine-mail' }), /E-Mail/);
    assert.throws(() => eDaten.profilSpeichern(profil.id, { zahlungsziel_tage: 400 }), /Zahlungsziel/);
    assert.deepStrictEqual(eDaten.kundeSpeichern(kunde.id, { leitweg_id: '991-12345-67', email: 'rechnung@post.example' }),
        { leitweg_id: '991-12345-67', email: 'rechnung@post.example' });
    assert.match(eRechnung.erzeugeXml(rechnung.id, 'xrechnung'), /schemeID="EM">rechnung@post\.example</);
    eDaten.kundeSpeichern(kunde.id, {});
});

const mustang = process.env.MUSTANG_JAR && process.env.JAVA;
test('Offizielle Prüfung mit Mustang (ZUGFeRD-PDF und XRechnung)', { skip: !mustang && 'MUSTANG_JAR/JAVA nicht gesetzt' }, async () => {
    eDaten.kundeSpeichern(kunde.id, { leitweg_id: '991-12345-67' });
    await renderInvoicePdf(rechnung.id, datei('pruef.pdf'), { eRechnung: true });
    fs.writeFileSync(datei('pruef.xml'), eRechnung.erzeugeXml(rechnung.id, 'xrechnung'));
    for (const name of ['pruef.pdf', 'pruef.xml']) {
        let ausgabe;
        try {
            ausgabe = execFileSync(process.env.JAVA, ['-Xmx1g', '-jar', process.env.MUSTANG_JAR, '--action', 'validate', '--source', datei(name), '--no-notices'],
                { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000 });
        } catch (err) {
            ausgabe = String(err.stdout || '') + String(err.stderr || '');
        }
        const ende = ausgabe.slice(ausgabe.lastIndexOf('<summary'));
        assert.match(ende, /<summary status="valid"\/>/, `${name} ist nicht gültig:\n${ausgabe.slice(-3000)}`);
        assert.doesNotMatch(ausgabe, /isCompliant="false"/, `${name}: PDF/A nicht konform`);
    }
});
