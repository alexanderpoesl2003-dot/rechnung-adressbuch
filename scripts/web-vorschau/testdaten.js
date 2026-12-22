// Erfundene Testdaten für die Browser-Vorschau (einmalig): ein Absenderprofil,
// einige Kunden und Rechnungen sowie - falls ADRESSBUCH_DATEN gesetzt ist -
// freigegebene Einträge im Online-Adressbuch-Testserver. Alle Namen sind erfunden.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ONLINE_EINTRAEGE = [
    { name: 'Bergerhof', vorname: 'Lena Berger', strasse: 'Hofweg 3', plz: '84347', ort: 'Pfarrkirchen', email: 'lena@bergerhof.example', telefon: '08561 1234' },
    { name: 'Maschinenring Rottal (Test)', vorname: '', strasse: 'Industriestr. 12', plz: '84307', ort: 'Eggenfelden', email: 'info@mr-rottal.example', telefon: '' },
    { name: 'Gruber', vorname: 'Josef', strasse: 'Am Anger 7', plz: '84364', ort: 'Bad Birnbach', email: 'j.gruber@mail.example', telefon: '' },
    { name: 'Hofkäserei Sonnleitn', vorname: 'Anna Huber', strasse: 'Sonnleitn 1', plz: '94086', ort: 'Bad Griesbach', email: 'kaese@sonnleitn.example', telefon: '08532 555' },
    { name: 'Biohof Am Bach', vorname: 'Markus Bachmeier', strasse: 'Bachstr. 20', plz: '84030', ort: 'Landshut', email: 'markus@biohof-bach.example', telefon: '' },
    { name: 'Gärtnerei Grünberger', vorname: 'Petra', strasse: 'Gartenweg 5', plz: '80331', ort: 'München', email: 'petra@gruenberger.example', telefon: '089 123456' }
];

function onlineEintraegeAnlegen() {
    const dir = process.env.ADRESSBUCH_DATEN;
    if (!dir) return;
    const datei = path.join(dir, 'eintraege.json');
    if (fs.existsSync(datei)) return;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const jetzt = new Date().toISOString();
    const liste = ONLINE_EINTRAEGE.map((d) => ({
        id: crypto.randomUUID(), installation: `testdaten-${crypto.randomUUID()}`, angelegtAm: jetzt, geaendertAm: jetzt,
        daten: { ...d }, einwilligung: { am: jetzt, version: '2026-12-v1' }, status: 'sichtbar', bestaetigtAm: jetzt
    }));
    fs.writeFileSync(datei, JSON.stringify(liste, null, 2), { mode: 0o600 });
}

function anlegen(wurzel) {
    onlineEintraegeAnlegen();
    const m = (name) => require(path.join(wurzel, 'src', 'main', 'models', name));
    const settings = m('settings');
    if (settings.getWert('vorschau_testdaten')) return;
    const profiles = m('profiles');
    const customers = m('customers');
    const invoices = m('invoices');

    const profil = profiles.create({
        name: 'Musterhof', briefkopf_name: 'Musterhof Beispiel', strasse: 'Dorfplatz 1', plz: '84347', ort: 'Pfarrkirchen',
        telefon: '08561 9999', email: 'info@musterhof.example', iban: 'DE02120300000000202051', bic: 'BYLADEM1001',
        bank_name: 'Testbank', steuernummer: '000/000/00000', rechnungsnummer_prefix: 'R', naechste_laufnummer: 1
    });
    const kunden = [
        { anrede: 'Firma', nachname_firma: 'Landgasthof Zur Linde (Test)', vorname_ansprechpartner: 'Maria Steiner', strasse: 'Marktplatz 1', plz: '84347', ort: 'Pfarrkirchen', kontakt: 'linde@gasthof.example' },
        { anrede: 'Herr', nachname_firma: 'Wagner', vorname_ansprechpartner: 'Thomas', strasse: 'Dorfstr. 8', plz: '84364', ort: 'Bad Birnbach', kontakt: 'wagner@mail.example' },
        { anrede: 'Firma', nachname_firma: 'Biomarkt Beispielstadt', vorname_ansprechpartner: 'Julia Lang', strasse: 'Wiesenstr. 12', plz: '84307', ort: 'Eggenfelden', kontakt: 'einkauf@biomarkt.example' }
    ].map((k) => customers.create(k));
    const heute = new Date().toISOString().slice(0, 10);
    invoices.create({ sender_profile_id: profil.id, customer_id: kunden[0].id, rechnungsdatum: heute, leistungsdatum: heute,
        positionen: [{ bezeichnung: 'Kartoffeln, 25-kg-Sack', menge: 10, einzelpreis_netto: 12.5, mwst_satz: 7 }] });
    invoices.create({ sender_profile_id: profil.id, customer_id: kunden[1].id, rechnungsdatum: heute, leistungsdatum: heute,
        positionen: [{ bezeichnung: 'Heu, Rundballen', menge: 4, einzelpreis_netto: 18, mwst_satz: 7.8 }] });
    // Stand „Update von 0.6.1“: Daten vorhanden, neue Version noch nicht gesehen
    settings.setWert('zuletzt_gesehene_version', '0.6.1');
    settings.setWert('vorschau_testdaten', new Date().toISOString());
}

module.exports = { anlegen };
