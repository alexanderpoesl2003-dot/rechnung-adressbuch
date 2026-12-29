// Startet die echte Datenbank-Logik (src/main/db.js) ohne Electron in einem
// frischen temporären Ordner - für Tests, die echte Rechnungen brauchen.
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

function starten() {
    const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-rechnung-test-'));
    const electronErsatz = { app: { getPath: () => ordner } };
    const original = Module._load;
    Module._load = function laden(anfrage, ...rest) {
        if (anfrage === 'electron') return electronErsatz;
        return original.call(this, anfrage, ...rest);
    };
    const wurzel = path.join(__dirname, '..', '..');
    const db = require(path.join(wurzel, 'src/main/db'));
    db.initDatabase();
    // Windows: geöffnete Dateien lassen sich nicht löschen - Datenbank vorher schließen
    const aufraeumen = () => {
        try { db.closeDatabase(); } catch { /* schon geschlossen */ }
        fs.rmSync(ordner, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    };
    return { ordner, wurzel, aufraeumen };
}

module.exports = { starten };
