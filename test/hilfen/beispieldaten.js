// Legt typische Geschäftsdaten an (Profil mit Logo, Kunde, Rechnungen, Beleg) - für Tests der
// Datenablage, des Nur-Lese-Modus und den Windows-Selbsttest. Erwartet eine geöffnete Datenbank.
const fs = require('fs');
const path = require('path');

// Kleinstes gültiges PNG (1×1 Pixel)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function anlegen(wurzel) {
    const profiles = require(path.join(wurzel, 'src/main/models/profiles'));
    const customers = require(path.join(wurzel, 'src/main/models/customers'));
    const invoices = require(path.join(wurzel, 'src/main/models/invoices'));
    const belege = require(path.join(wurzel, 'src/main/models/belege'));
    const { getLogosDir } = require(path.join(wurzel, 'src/main/db'));

    const logo = path.join(getLogosDir(), 'hof-logo.png');
    fs.writeFileSync(logo, PNG);
    const profil = profiles.create({
        name: 'Biohof', briefkopf_name: 'Biohof Muster', strasse: 'Hofweg 1', plz: '84347', ort: 'Pfarrkirchen',
        telefon: '08561 1234', email: 'hof@example.com', iban: 'DE02 1203 0000 0000 2020 51', bic: 'BYLADEM1001',
        bank_name: 'Testbank', steuernummer: '141/234/56789', ust_id: 'DE123456789', logo_pfad: logo
    });
    const kunde = customers.create({
        nachname_firma: 'Gasthaus Zur Post GmbH', vorname_ansprechpartner: 'Anna Wirt', strasse: 'Marktplatz 3',
        plz: '84347', ort: 'Pfarrkirchen', kontakt: 'post@example.com'
    });
    const rechnungen = [];
    for (const [i, menge] of [[1, 30], [2, 12], [3, 5]]) {
        const r = invoices.create({
            sender_profile_id: profil.id, customer_id: kunde.id, rechnungsdatum: `2026-12-1${i}`, leistungsdatum: `2026-12-1${i}`,
            positionen: [
                { bezeichnung: 'Eier', menge, einzelpreis_netto: 0.35, mwst_satz: 7 },
                { bezeichnung: 'Transport', menge: 1, einzelpreis_netto: 12.5, mwst_satz: 19 }
            ]
        });
        if (i < 3) invoices.finalisieren(r.id);
        rechnungen.push(invoices.get(r.id));
    }
    const beleg = belege.create('angebot', {
        sender_profile_id: profil.id, customer_id: kunde.id, belegdatum: '2026-12-20',
        positionen: [{ bezeichnung: 'Kartoffeln', menge: 50, einzelpreis_netto: 1.2, mwst_satz: 7 }]
    });
    return { profil, kunde, rechnungen, beleg, logo };
}

// Schnappschuss der Rechnungsdaten (Inhalt und Tabellenaufbau) zum Vergleich vor/nach Kopien.
function rechnungsSchnappschuss(db) {
    const tabellen = ['invoices', 'invoice_positions', 'invoice_history', 'invoice_textbausteine', 'sender_profiles', 'customers', 'belege'];
    const vorhanden = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    return JSON.stringify(tabellen.filter((t) => vorhanden.has(t)).map((t) => ({
        t,
        aufbau: db.prepare(`PRAGMA table_info(${t})`).all(),
        zeilen: db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all().map((z) => (t === 'sender_profiles' ? { ...z, logo_pfad: z.logo_pfad && path.basename(z.logo_pfad) } : z))
    })));
}

module.exports = { anlegen, rechnungsSchnappschuss, PNG };
