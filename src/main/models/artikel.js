const { getDb } = require('../db');
const einheiten = require('./einheiten');

// Mengeneinheit liegt in eigener Tabelle (ab 0.8.0); ohne Eintrag: Stück
const mitEinheit = (a) => (a ? { ...a, einheit: einheiten.fuerArtikel(a.id) || einheiten.STANDARD } : a);

function list() {
    return getDb().prepare('SELECT * FROM artikel ORDER BY artikel_nr').all().map(mitEinheit);
}

function get(id) {
    return mitEinheit(getDb().prepare('SELECT * FROM artikel WHERE id = ?').get(id));
}

function findByNr(artikelNr) {
    return mitEinheit(getDb().prepare('SELECT * FROM artikel WHERE artikel_nr = ?').get(artikelNr));
}

function create(data) {
    const stmt = getDb().prepare(`
        INSERT INTO artikel
            (artikel_nr, bezeichnung, verkaufspreis_netto, einkaufspreis_netto, mwst_satz, warenbestand, mindestmenge)
        VALUES
            (@artikel_nr, @bezeichnung, @verkaufspreis_netto, @einkaufspreis_netto, @mwst_satz, @warenbestand, @mindestmenge)
    `);
    const info = stmt.run(normalize(data));
    if (data.einheit) einheiten.setzeFuerArtikel(info.lastInsertRowid, data.einheit);
    return get(info.lastInsertRowid);
}

function update(id, data) {
    const stmt = getDb().prepare(`
        UPDATE artikel SET
            artikel_nr = @artikel_nr,
            bezeichnung = @bezeichnung,
            verkaufspreis_netto = @verkaufspreis_netto,
            einkaufspreis_netto = @einkaufspreis_netto,
            mwst_satz = @mwst_satz,
            warenbestand = @warenbestand,
            mindestmenge = @mindestmenge
        WHERE id = @id
    `);
    stmt.run({ ...normalize(data), id });
    if (data.einheit) einheiten.setzeFuerArtikel(id, data.einheit);
    return get(id);
}

function remove(id) {
    getDb().prepare('DELETE FROM artikel WHERE id = ?').run(id);
}

// Leer = 19 %; 0 % ist ein gültiger Satz (früher wurde er zu 19 %)
function mwstSatz(wert) {
    if (wert === '' || wert == null) return 19;
    const satz = Number(String(wert).replace(',', '.'));
    if (!Number.isFinite(satz) || satz < 0 || satz > 100) throw new Error('Ungültiger MwSt-Satz.');
    return satz;
}

function normalize(data) {
    return {
        artikel_nr: data.artikel_nr,
        bezeichnung: data.bezeichnung,
        verkaufspreis_netto: Number(data.verkaufspreis_netto) || 0,
        einkaufspreis_netto: data.einkaufspreis_netto === '' || data.einkaufspreis_netto == null
            ? null
            : Number(data.einkaufspreis_netto),
        mwst_satz: mwstSatz(data.mwst_satz),
        warenbestand: data.warenbestand === '' || data.warenbestand == null ? null : Number(data.warenbestand),
        mindestmenge: data.mindestmenge === '' || data.mindestmenge == null ? null : Number(data.mindestmenge)
    };
}

module.exports = { list, get, findByNr, create, update, remove };
