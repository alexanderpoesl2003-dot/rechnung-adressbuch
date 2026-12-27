const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { BELEG_TYPEN } = require('./beleg-typen');
const datenablage = require('./datenablage');

let db = null;
let aktuellerOrdner = null;

// Ordner der Geschäftsdaten (Datenbank, Logos) - siehe datenablage.js. Der Name ist historisch
// (früher immer app.getPath('userData')).
function getUserDataDir() {
    return aktuellerOrdner || datenablage.datenOrdner();
}

function getLogosDir() {
    const dir = path.join(getUserDataDir(), 'logos');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

// Öffnet die Datenbank exklusiv: Solange dieses Programm läuft, kann kein anderer Prozess sie lesen
// oder schreiben (SQLite locking_mode EXCLUSIVE, Sperre über das Betriebssystem; endet automatisch mit
// dem Prozess, auch nach einem Absturz). Damit können Store- und Direktdownload-Version oder zwei
// Fenster nie gleichzeitig mit derselben Datenbank arbeiten. Ist sie belegt, wirft initDatabase einen
// Fehler mit code 'DATENBANK_IN_BENUTZUNG'.
function initDatabase(ordner = aktuellerOrdner || datenablage.datenOrdner()) {
    fs.mkdirSync(ordner, { recursive: true });
    aktuellerOrdner = ordner;
    getLogosDir();

    const dbPath = path.join(ordner, datenablage.DB_DATEI);
    const neu = new Database(dbPath, { timeout: 3000 });
    try {
        neu.pragma('locking_mode = EXCLUSIVE');
        neu.pragma('journal_mode = WAL');
        neu.pragma('foreign_keys = ON');
        db = neu;

        const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
        db.exec(schema);

        runMigrations();
        seedBelegZaehler();
        seedMwstSaetze();

        // Erste Schreiboperation: sichert die exklusive Sperre sofort beim Start.
        db.prepare(`INSERT INTO einstellungen (schluessel, wert) VALUES ('db_zuletzt_geoeffnet', ?)
            ON CONFLICT(schluessel) DO UPDATE SET wert = excluded.wert`).run(new Date().toISOString());
    } catch (err) {
        db = null;
        try { neu.close(); } catch { /* bereits geschlossen */ }
        if (err.code === 'SQLITE_BUSY') {
            const fehler = new Error('Die Daten werden gerade von einem anderen Fenster des AP Rechnungstools verwendet '
                + '(zum Beispiel von der Microsoft-Store- oder der Direktdownload-Version). Bitte schließen Sie das andere Programm.');
            fehler.code = 'DATENBANK_IN_BENUTZUNG';
            throw fehler;
        }
        throw err;
    }

    return db;
}

// Schließt die Datenbank (vor einem Ordnerwechsel); getDb() wirft danach bis zum nächsten initDatabase().
function closeDatabase() {
    if (!db) return;
    try { db.close(); } finally { db = null; }
}

// Additive Spalten-Migrationen. SQLite kennt kein "ADD COLUMN IF NOT EXISTS",
// daher wird der Ist-Zustand vorher per PRAGMA geprüft, um die App auch bei
// bereits existierenden Datenbanken gefahrlos neu starten zu können.
function runMigrations() {
    addSpalteFallsFehlt('invoices', 'bezahlt', 'INTEGER NOT NULL DEFAULT 0');
    addSpalteFallsFehlt('invoices', 'bezahlt_am', 'TEXT');
    addSpalteFallsFehlt('invoices', 'bezahlt_betrag', 'REAL');
    addSpalteFallsFehlt('invoices', 'extra_text', 'TEXT');
    addSpalteFallsFehlt('invoices', 'freier_text', 'TEXT');
    addSpalteFallsFehlt('invoices', 'leistungsdatum', 'TEXT');
    addSpalteFallsFehlt('invoices', 'finalisiert_am', 'TEXT');
    addSpalteFallsFehlt('belege', 'extra_text', 'TEXT');
    addSpalteFallsFehlt('belege', 'freier_text', 'TEXT');
    migriereAlteVersendetRechnungen();
}

// Einmalige (aber gefahrlos wiederholbare) Migration für die neue
// Entwurf/Finalisiert-Logik (siehe invoices.js): Der bisherige Status
// "versendet" wurde automatisch nach PDF-Export/E-Mail-Versand gesetzt und
// bedeutet inhaltlich "kein Entwurf mehr" - genau das, was "finalisiert"
// jetzt technisch absichert (Inhalt gesperrt, nicht löschbar). Bestehende
// Rechnungen mit status='entwurf' bleiben unangetastet weiterhin Entwürfe.
// finalisiert_am bleibt für diese Altdatensätze bewusst leer, da der
// tatsächliche Versandzeitpunkt nicht zuverlässig bekannt ist - hier wird
// keine Annahme erfunden.
function migriereAlteVersendetRechnungen() {
    db.exec("UPDATE invoices SET status = 'finalisiert' WHERE status = 'versendet'");
}

function addSpalteFallsFehlt(tabelle, spalte, definition) {
    const spalten = db.prepare(`PRAGMA table_info(${tabelle})`).all().map((s) => s.name);
    if (!spalten.includes(spalte)) {
        db.exec(`ALTER TABLE ${tabelle} ADD COLUMN ${spalte} ${definition}`);
    }
}

const STANDARD_MWST_SAETZE = [
    { satz: 7, bezeichnung: 'ermäßigt' },
    { satz: 7.8, bezeichnung: 'Land-/Forstwirtschaft (§24 UStG)' },
    { satz: 19, bezeichnung: 'Standard' }
];

// Legt für jedes Absenderprofil die drei Standard-MwSt-Sätze an, falls noch
// keine Sätze existieren (eigene/gelöschte Sätze werden nicht überschrieben).
function seedMwstSaetze() {
    const profile = db.prepare('SELECT id FROM sender_profiles').all();
    const insert = db.prepare(`
        INSERT OR IGNORE INTO mwst_saetze (sender_profile_id, satz, bezeichnung) VALUES (?, ?, ?)
    `);
    for (const p of profile) {
        const anzahl = db.prepare('SELECT COUNT(*) AS n FROM mwst_saetze WHERE sender_profile_id = ?').get(p.id).n;
        if (anzahl > 0) continue;
        for (const s of STANDARD_MWST_SAETZE) {
            insert.run(p.id, s.satz, s.bezeichnung);
        }
    }
}

// Legt für jedes Absenderprofil und jede Belegart (außer Rechnung) einen
// Nummernkreis an, falls noch keiner existiert.
function seedBelegZaehler() {
    const profile = db.prepare('SELECT id FROM sender_profiles').all();
    const insert = db.prepare(`
        INSERT OR IGNORE INTO beleg_zaehler (sender_profile_id, typ, prefix, naechste_nummer)
        VALUES (?, ?, ?, 1)
    `);
    for (const p of profile) {
        for (const [typ, def] of Object.entries(BELEG_TYPEN)) {
            insert.run(p.id, typ, def.prefix);
        }
    }
}

function getDb() {
    if (!db) throw new Error('Datenbank ist noch nicht initialisiert.');
    return db;
}

module.exports = { initDatabase, closeDatabase, getDb, getLogosDir, getUserDataDir };
