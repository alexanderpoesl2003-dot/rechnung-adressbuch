// Mengeneinheiten für Rechnungspositionen und Artikel (ab 0.8.0).
// Gespeichert wird der UN/ECE-Code (Empfehlung 20), den auch die E-Rechnung
// verlangt; auf PDF und Oberfläche erscheint die Kurzform.
const { getDb } = require('../db');

const STANDARD = 'C62';
const EINHEITEN = [
    { code: 'C62', name: 'Stück', kurz: 'Stk' },
    { code: 'KGM', name: 'Kilogramm', kurz: 'kg' },
    { code: 'GRM', name: 'Gramm', kurz: 'g' },
    { code: 'TNE', name: 'Tonne', kurz: 't' },
    { code: 'LTR', name: 'Liter', kurz: 'l' },
    { code: 'MTR', name: 'Meter', kurz: 'm' },
    { code: 'MTK', name: 'Quadratmeter', kurz: 'm²' },
    { code: 'MTQ', name: 'Kubikmeter', kurz: 'm³' },
    { code: 'KMT', name: 'Kilometer', kurz: 'km' },
    { code: 'HAR', name: 'Hektar', kurz: 'ha' },
    { code: 'MIN', name: 'Minute', kurz: 'Min.' },
    { code: 'HUR', name: 'Stunde', kurz: 'Std.' },
    { code: 'DAY', name: 'Tag', kurz: 'Tag(e)' },
    { code: 'WEE', name: 'Woche', kurz: 'Wo.' },
    { code: 'MON', name: 'Monat', kurz: 'Mon.' },
    { code: 'ANN', name: 'Jahr', kurz: 'Jahr(e)' },
    { code: 'KWH', name: 'Kilowattstunde', kurz: 'kWh' },
    { code: 'SET', name: 'Satz', kurz: 'Satz' },
    { code: 'LS', name: 'Pauschale', kurz: 'pausch.' }
];
const CODES = new Set(EINHEITEN.map((e) => e.code));

function pruefen(code) {
    const c = String(code || '').trim() || STANDARD;
    if (!CODES.has(c)) throw new Error(`Unbekannte Mengeneinheit: ${c}`);
    return c;
}

// Map Position -> Code; leer bei Rechnungen ohne gespeicherte Einheiten
function fuerRechnung(invoiceId) {
    const rows = getDb().prepare('SELECT position, einheit FROM invoice_position_einheiten WHERE invoice_id = ?').all(invoiceId);
    return new Map(rows.map((r) => [r.position, r.einheit]));
}

// Nur aus invoices.create()/update() (Entwürfe) innerhalb derselben Transaktion.
function setzeFuerRechnung(invoiceId, codes, db = getDb()) {
    db.prepare('DELETE FROM invoice_position_einheiten WHERE invoice_id = ?').run(invoiceId);
    const insert = db.prepare('INSERT INTO invoice_position_einheiten (invoice_id, position, einheit) VALUES (?, ?, ?)');
    codes.forEach((code, index) => insert.run(invoiceId, index + 1, pruefen(code)));
}

function fuerArtikel(artikelId) {
    const row = getDb().prepare('SELECT einheit FROM artikel_einheiten WHERE artikel_id = ?').get(artikelId);
    return row ? row.einheit : null;
}

function setzeFuerArtikel(artikelId, code) {
    getDb().prepare(`
        INSERT INTO artikel_einheiten (artikel_id, einheit) VALUES (?, ?)
        ON CONFLICT(artikel_id) DO UPDATE SET einheit = excluded.einheit
    `).run(artikelId, pruefen(code));
}

module.exports = { EINHEITEN, STANDARD, pruefen, fuerRechnung, setzeFuerRechnung, fuerArtikel, setzeFuerArtikel };
