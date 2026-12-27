// Schutz bestehender Rechnungen bei Updates und bei Sicherung/Wiederherstellung:
//  1. Update: Eine Datenbank wird mit dem ECHTEN Code von Version 0.9.2 (Git-Stand 247cf55) angelegt
//     und danach mit dem aktuellen Code geöffnet. Rechnungen, Positionen, Historie, Profile, Kunden
//     und Belege müssen unverändert bleiben; E-Rechnung und neue Rechnungen müssen funktionieren.
//     Übersprungen, wenn der Git-Stand nicht verfügbar ist (z. B. flacher Checkout).
//  2. Archiv: Datensicherung -> Änderungen -> Wiederherstellung ergibt exakt den gesicherten Stand,
//     die E-Rechnung einer alten Rechnung ist danach identisch.
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { spawnSync, execFileSync } = require('child_process');

const WURZEL = path.join(__dirname, '..');
const ALT = '247cf55';
const basis = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-update-test-'));
const daten = path.join(basis, 'daten');
fs.mkdirSync(daten);

let altVerfuegbar = false;
try {
    execFileSync('git', ['cat-file', '-e', `${ALT}^{commit}`], { cwd: WURZEL, stdio: 'ignore' });
    altVerfuegbar = true;
} catch {
    altVerfuegbar = false;
}

const electronErsatz = { app: { getPath: () => daten, getVersion: () => '0.10.0' } };
const original = Module._load;
Module._load = function laden(anfrage, ...rest) {
    if (anfrage === 'electron') return electronErsatz;
    return original.call(this, anfrage, ...rest);
};

after(() => fs.rmSync(basis, { recursive: true, force: true }));

test(`Update von 0.9.2: bestehende Rechnungen bleiben unverändert`, { skip: !altVerfuegbar && `Git-Stand ${ALT} nicht verfügbar` }, async () => {
    // Code von 0.9.2 auspacken (nur src/) und mit den aktuellen node_modules ausführen
    const altCode = path.join(basis, 'alt');
    fs.mkdirSync(altCode);
    const archiv = execFileSync('git', ['archive', '--format=tar', ALT, 'src'], { cwd: WURZEL, maxBuffer: 64 * 1024 * 1024 });
    fs.writeFileSync(path.join(basis, 'alt.tar'), archiv);
    execFileSync('tar', ['-xf', path.join(basis, 'alt.tar'), '-C', altCode]);
    fs.symlinkSync(path.join(WURZEL, 'node_modules'), path.join(altCode, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');

    const skript = `
        const Module = require('module');
        const path = require('path');
        const original = Module._load;
        Module._load = function (a, ...r) { if (a === 'electron') return { app: { getPath: () => ${JSON.stringify(daten)}, getVersion: () => '0.9.2' } }; return original.call(this, a, ...r); };
        const W = ${JSON.stringify(altCode)};
        const db = require(path.join(W, 'src/main/db'));
        db.initDatabase();
        const { anlegen, rechnungsSchnappschuss } = require(${JSON.stringify(path.join(__dirname, 'hilfen', 'beispieldaten'))});
        anlegen(W);
        const eRechnung = require(path.join(W, 'src/main/services/e-rechnung'));
        const invoices = require(path.join(W, 'src/main/models/invoices'));
        const erste = invoices.list().find((r) => r.status === 'finalisiert');
        process.stdout.write(JSON.stringify({ schnappschuss: rechnungsSchnappschuss(db.getDb()), xml: eRechnung.erzeugeXml(erste.id, 'xrechnung'), id: erste.id }));
        db.getDb().close();`;
    const lauf = spawnSync(process.execPath, ['-e', skript], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    assert.strictEqual(lauf.status, 0, lauf.stderr);
    const alt = JSON.parse(lauf.stdout);

    const db = require(path.join(WURZEL, 'src/main/db'));
    const { rechnungsSchnappschuss } = require('./hilfen/beispieldaten');
    db.initDatabase(daten);
    assert.strictEqual(rechnungsSchnappschuss(db.getDb()), alt.schnappschuss, 'Rechnungsdaten nach dem Update verändert');
    const eRechnung = require(path.join(WURZEL, 'src/main/services/e-rechnung'));
    assert.strictEqual(eRechnung.erzeugeXml(alt.id, 'xrechnung'), alt.xml, 'E-Rechnung einer alten Rechnung weicht ab');
    // Mit der neuen Version weiterarbeiten
    const invoices = require(path.join(WURZEL, 'src/main/models/invoices'));
    const vorhandene = invoices.get(alt.id);
    const neu = invoices.create({ sender_profile_id: vorhandene.sender_profile_id, customer_id: vorhandene.customer_id, rechnungsdatum: '2026-12-27',
        positionen: [{ bezeichnung: 'Honig', menge: 2, einzelpreis_netto: 6, mwst_satz: 7 }] });
    invoices.finalisieren(neu.id);
    assert.strictEqual(invoices.get(neu.id).status, 'finalisiert');
    db.closeDatabase();
});

test('Datensicherung und Wiederherstellung: exakt der gesicherte Stand, E-Rechnung identisch', async () => {
    const db = require(path.join(WURZEL, 'src/main/db'));
    const archivOrdner = path.join(basis, 'archiv');
    db.initDatabase(archivOrdner);
    const { anlegen, rechnungsSchnappschuss } = require('./hilfen/beispieldaten');
    const invoices = require(path.join(WURZEL, 'src/main/models/invoices'));
    const customers = require(path.join(WURZEL, 'src/main/models/customers'));
    const eRechnung = require(path.join(WURZEL, 'src/main/services/e-rechnung'));
    const backup = require(path.join(WURZEL, 'src/main/services/backup'));
    if (!invoices.list().length) anlegen(WURZEL);
    const erste = invoices.list().find((r) => r.status === 'finalisiert');
    const vorher = rechnungsSchnappschuss(db.getDb());
    const xmlVorher = eRechnung.erzeugeXml(erste.id, 'xrechnung');
    const datei = path.join(basis, 'sicherung.apbackup');
    backup.erstelleBackup(datei);

    customers.create({ nachname_firma: 'Nach der Sicherung', strasse: 'Weg 1', plz: '84347', ort: 'Pfarrkirchen' });
    const offen = invoices.list().find((r) => r.status !== 'finalisiert');
    invoices.finalisieren(offen.id);
    assert.notStrictEqual(rechnungsSchnappschuss(db.getDb()), vorher);

    const erg = backup.wiederherstellen(datei);
    assert.ok(fs.existsSync(erg.sicherheitsBackupPfad), 'Sicherheitsbackup des vorherigen Stands angelegt');
    assert.strictEqual(rechnungsSchnappschuss(db.getDb()), vorher);
    assert.strictEqual(eRechnung.erzeugeXml(erste.id, 'xrechnung'), xmlVorher);
    assert.strictEqual(db.getDb().pragma('integrity_check', { simple: true }), 'ok');
    db.closeDatabase();
});
