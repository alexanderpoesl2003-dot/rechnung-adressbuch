// Eine simulierte Installation des Rechnungstools für test/chat.test.js: eigener Prozess,
// eigene frische Datenbank. Befehle kommen per process.send ({nr, fn, args}).
// Umgebung: AP_CHAT_URL, CHAT_TOKEN (Aktivierungs-Token, leer = Testversion)
const path = require('path');
const umgebung = require('./echte-datenbank').starten();
const W = umgebung.wurzel;
const chat = require(path.join(W, 'src/main/services/chat'));
const profiles = require(path.join(W, 'src/main/models/profiles'));
const customers = require(path.join(W, 'src/main/models/customers'));
const invoices = require(path.join(W, 'src/main/models/invoices'));
const { renderInvoicePdf } = require(path.join(W, 'src/main/services/invoice-pdf'));
const { lesen } = require(path.join(W, 'src/main/services/e-rechnung-lesen'));
const { getDb } = require(path.join(W, 'src/main/db'));

let anfragen = 0;
chat._umgebung.url = process.env.AP_CHAT_URL;
chat._umgebung.fetch = (...a) => { anfragen++; return fetch(...a); };
chat._umgebung.vollversionToken = () => process.env.CHAT_TOKEN || null;
chat._umgebung.istVollversion = () => Boolean(process.env.CHAT_TOKEN);
chat._umgebung.appVersion = () => '0.9.0';

const zusatz = {
    anfragen: () => anfragen,
    rechnungAnlegen() {
        const p = profiles.create({
            name: 'Biohof', briefkopf_name: 'Biohof Muster', strasse: 'Hofweg 1', plz: '84347', ort: 'Pfarrkirchen',
            telefon: '08561 1234', email: 'hof@example.com', iban: 'DE02120300000000202051', steuernummer: '141/234/56789'
        });
        const k = customers.create({ nachname_firma: 'Gasthaus Post', strasse: 'Markt 3', plz: '84347', ort: 'Pfarrkirchen', kontakt: 'post@example.com' });
        const r = invoices.create({
            sender_profile_id: p.id, customer_id: k.id, rechnungsdatum: '2026-12-20',
            positionen: [{ bezeichnung: 'Eier', menge: 30, einzelpreis_netto: 0.35, mwst_satz: 7 }]
        });
        invoices.finalisieren(r.id);
        return invoices.get(r.id);
    },
    rechnungSenden: (kontaktId, invoiceId, text) => chat.rechnungSenden(kontaktId, invoiceId, text, renderInvoicePdf),
    async dateiLesen(nachrichtId) {
        const d = chat.datei(nachrichtId);
        return lesen(d.inhalt, d.name);
    },
    tabellen: () => JSON.stringify(['invoices', 'invoice_positions', 'invoice_history', 'sender_profiles', 'customers']
        .map((t) => getDb().prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()))
};

process.on('message', async ({ nr, fn, args }) => {
    try {
        const ziel = zusatz[fn] || chat[fn];
        const ergebnis = await ziel(...(args || []));
        process.send({ nr, ergebnis: ergebnis === undefined ? null : JSON.parse(JSON.stringify(ergebnis)) });
    } catch (err) {
        process.send({ nr, fehler: err.message, code: err.code });
    }
});
process.on('disconnect', () => { umgebung.aufraeumen(); process.exit(0); });
process.send({ bereit: true });
