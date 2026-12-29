// Tests der Datenablage (src/main/datenablage.js, src/main/services/datenordner.js, src/main/db.js):
// Standardordner je Fassung, gewählter Speicherort, geprüfte Kopien, nie Überschreiben, Rückfall
// bei Fehlern, exklusive Datenbanksperre und Übernahme aus der Direktdownload-Version.
// Läuft ohne Electron mit echter Datenbank-Logik in temporären Ordnern.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const { spawnSync } = require('child_process');

const WURZEL = path.join(__dirname, '..');
const basis = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-datenablage-test-'));
const pfade = {
    userData: path.join(basis, 'appdata', 'Roaming', 'rechnung-adressbuch'),
    appData: path.join(basis, 'appdata', 'Roaming'),
    home: path.join(basis, 'home')
};
const electronErsatz = { app: { getPath: (name) => (name === 'appData' ? pfade.appData : pfade.userData) } };
const original = Module._load;
Module._load = function laden(anfrage, ...rest) {
    if (anfrage === 'electron') return electronErsatz;
    return original.call(this, anfrage, ...rest);
};

const datenablage = require(path.join(WURZEL, 'src/main/datenablage'));
const db = require(path.join(WURZEL, 'src/main/db'));
const datenordner = require(path.join(WURZEL, 'src/main/services/datenordner'));
const invoices = require(path.join(WURZEL, 'src/main/models/invoices'));
const customers = require(path.join(WURZEL, 'src/main/models/customers'));
const eRechnung = require(path.join(WURZEL, 'src/main/services/e-rechnung'));
const { renderInvoicePdf } = require(path.join(WURZEL, 'src/main/services/invoice-pdf'));
const { anlegen, rechnungsSchnappschuss } = require('./hilfen/beispieldaten');
const umgebung = datenablage._umgebung;

const hash = (datei) => (fs.existsSync(datei) ? crypto.createHash('sha256').update(fs.readFileSync(datei)).digest('hex') : null);
function alsDirekt() {
    umgebung.windowsStore = () => false;
    umgebung.execPath = () => '/opt/ap/AP Rechnungstool';
    umgebung.homedir = () => pfade.home;
}
function alsStore() {
    umgebung.windowsStore = () => true;
    umgebung.homedir = () => pfade.home;
}

let beispiel;

before(() => {
    alsDirekt();
    db.initDatabase();
    beispiel = anlegen(WURZEL);
});

after(() => {
    db.closeDatabase();
    fs.rmSync(basis, { recursive: true, force: true });
});

test('Direktdownload: Standardordner bleibt userData (wie bisher), Datenbank liegt dort', () => {
    alsDirekt();
    assert.strictEqual(datenablage.edition(), 'direkt');
    assert.strictEqual(datenablage.ankerOrdner(), pfade.userData);
    assert.strictEqual(db.getUserDataDir(), pfade.userData);
    assert.ok(fs.existsSync(path.join(pfade.userData, 'rechnung-adressbuch.sqlite')));
});

test('Store: Standardordner außerhalb von AppData; Erkennung auch über den WindowsApps-Pfad', () => {
    alsStore();
    assert.strictEqual(datenablage.edition(), 'store');
    assert.strictEqual(datenablage.ankerOrdner(), path.join(pfade.home, 'AP Rechnungstool'));
    umgebung.windowsStore = () => false;
    umgebung.execPath = () => 'C:\\Program Files\\WindowsApps\\APHandel.APRechnungstool_0.10.0.0_x64__abc\\AP Rechnungstool.exe';
    assert.strictEqual(datenablage.edition(), 'store', 'Prozess ohne Paketidentität im WindowsApps-Ordner');
    alsDirekt();
});

test('Anzeigename: Store-Fassung „AP Rechnungstool Pro“, Direktdownload bleibt „AP Rechnungstool“', () => {
    alsStore();
    assert.strictEqual(datenablage.appName(), 'AP Rechnungstool Pro');
    alsDirekt();
    assert.strictEqual(datenablage.appName(), 'AP Rechnungstool');
    const identitaet = JSON.parse(fs.readFileSync(path.join(WURZEL, 'build/appx/store-identitaet.json'), 'utf8'));
    alsStore();
    assert.strictEqual(datenablage.appName(), identitaet.produktname, 'gleicher Name wie im Partner Center reserviert');
    alsDirekt();
});

test('Ordnerprüfung: AppData in der Store-Fassung ausgeschlossen, Hinweise für Cloud und Netzlaufwerk', () => {
    alsStore();
    assert.deepStrictEqual(datenablage.ordnerPruefen(path.join(pfade.appData, 'irgendwas')), ['appdata']);
    assert.deepStrictEqual(datenablage.ordnerPruefen(path.join(pfade.home, 'Daten')), []);
    alsDirekt();
    assert.deepStrictEqual(datenablage.ordnerPruefen(path.join(pfade.appData, 'irgendwas')), [], 'Direktdownload: AppData ist dauerhaft');
    assert.ok(datenablage.ordnerPruefen('C:\\Users\\Max\\OneDrive - Firma\\Rechnungen').includes('cloud'));
    assert.ok(datenablage.ordnerPruefen('\\\\nas\\buero\\rechnungen').includes('netzwerk'));
});

test('Kopie einer geschlossenen Datenbank (Direktdownload -> Store): Bytevergleich, Original unverändert', () => {
    const quelle = path.join(basis, 'quelle-geschlossen');
    const ziel = path.join(basis, 'ziel-geschlossen');
    fs.mkdirSync(path.join(quelle, 'logos'), { recursive: true });
    // Kopie der aktuellen Datenbank als „andere Installation“ anlegen (mit WAL-Inhalt)
    db.getDb().prepare('VACUUM INTO ?').run(path.join(quelle, 'rechnung-adressbuch.sqlite'));
    fs.copyFileSync(beispiel.logo, path.join(quelle, 'logos', 'hof-logo.png'));
    const Database = require('better-sqlite3');
    const fremd = new Database(path.join(quelle, 'rechnung-adressbuch.sqlite'));
    fremd.pragma('journal_mode = WAL');
    fremd.pragma('wal_autocheckpoint = 0');
    fremd.prepare("UPDATE customers SET ort = 'Eggenfelden' WHERE id = ?").run(beispiel.kunde.id); // steht nur im WAL
    const vorher = [hash(path.join(quelle, 'rechnung-adressbuch.sqlite')), hash(path.join(quelle, 'rechnung-adressbuch.sqlite-wal'))];
    assert.ok(vorher[1], 'WAL-Datei vorhanden');

    const ergebnis = datenablage.geschlosseneDatenKopieren(quelle, ziel);
    const nachher = [hash(path.join(quelle, 'rechnung-adressbuch.sqlite')), hash(path.join(quelle, 'rechnung-adressbuch.sqlite-wal'))];
    fremd.close();

    assert.deepStrictEqual(nachher, vorher, 'Original (Datenbank und WAL) unverändert');
    assert.strictEqual(ergebnis.zeilen.invoices, 3);
    assert.strictEqual(ergebnis.logos, 1);
    const kopie = new Database(path.join(ziel, 'rechnung-adressbuch.sqlite'), { readonly: true });
    assert.strictEqual(kopie.prepare('SELECT ort FROM customers WHERE id = ?').get(beispiel.kunde.id).ort, 'Eggenfelden', 'WAL-Inhalt übernommen');
    assert.strictEqual(kopie.pragma('integrity_check', { simple: true }), 'ok');
    kopie.close();
    assert.deepStrictEqual(fs.readdirSync(ziel).filter((n) => n.startsWith('.kopie-')), [], 'Arbeitsordner aufgeräumt');
});

test('Kopie überschreibt nie eine vorhandene Datenbank', () => {
    const quelle = path.join(basis, 'quelle-geschlossen');
    const ziel = path.join(basis, 'ziel-geschlossen'); // enthält seit dem vorigen Test eine Datenbank
    const vorher = hash(path.join(ziel, 'rechnung-adressbuch.sqlite'));
    assert.throws(() => datenablage.geschlosseneDatenKopieren(quelle, ziel), /wird nicht überschrieben/);
    assert.throws(() => datenablage.offeneDatenKopieren(db.getDb(), db.getUserDataDir(), ziel), /wird nicht überschrieben/);
    assert.strictEqual(hash(path.join(ziel, 'rechnung-adressbuch.sqlite')), vorher);
});

test('Ordnerwechsel „kopieren“: Inhalt identisch, bisheriger Ordner unverändert, E-Rechnung gleich', async () => {
    alsDirekt();
    const bisher = db.getUserDataDir();
    const neu = path.join(basis, 'eigener-ordner');
    const schnappschuss = rechnungsSchnappschuss(db.getDb());
    const xmlVorher = eRechnung.erzeugeXml(beispiel.rechnungen[0].id, 'xrechnung');
    db.getDb().pragma('wal_checkpoint(TRUNCATE)');
    const altHash = hash(path.join(bisher, 'rechnung-adressbuch.sqlite'));

    const erg = datenordner.wechseln(neu, 'kopieren');
    assert.strictEqual(erg.ordner, path.resolve(neu));
    assert.strictEqual(db.getUserDataDir(), path.resolve(neu));
    assert.strictEqual(datenablage.datenOrdner(), path.resolve(neu), 'Wahl gemerkt (speicherort.json)');
    assert.strictEqual(rechnungsSchnappschuss(db.getDb()), schnappschuss);
    assert.strictEqual(eRechnung.erzeugeXml(beispiel.rechnungen[0].id, 'xrechnung'), xmlVorher);
    assert.strictEqual(hash(path.join(bisher, 'rechnung-adressbuch.sqlite')), altHash, 'alte Datenbank unverändert');
    assert.ok(fs.existsSync(path.join(neu, 'logos', 'hof-logo.png')));

    // Logo wird nach dem Wechsel im neuen Ordner gefunden, auch wenn der alte Pfad fehlt
    const fremderPfad = 'C:\\Users\\Alt\\AppData\\Roaming\\rechnung-adressbuch\\logos\\hof-logo.png';
    assert.strictEqual(datenablage.logoPfadAufloesen(fremderPfad, neu), path.join(neu, 'logos', 'hof-logo.png'));
    await renderInvoicePdf(beispiel.rechnungen[0].id, path.join(basis, 'nach-wechsel.pdf'), { eRechnung: true });
    assert.ok(fs.statSync(path.join(basis, 'nach-wechsel.pdf')).size > 1000);
});

test('Ordnerwechsel „verwenden“ und zurück zum Standard; neue Daten landen im gewählten Ordner', () => {
    const eigener = db.getUserDataDir();
    customers.create({ nachname_firma: 'Nur im eigenen Ordner', strasse: 'Weg 1', plz: '84347', ort: 'Pfarrkirchen' });
    const erg = datenordner.wechseln(datenablage.ankerOrdner(), 'verwenden');
    assert.strictEqual(erg.ordner, pfade.userData);
    assert.ok(!customers.list().some((k) => k.nachname_firma === 'Nur im eigenen Ordner'), 'Standardordner hat den alten Stand');
    assert.strictEqual(datenablage.status().istStandard, true);
    datenordner.wechseln(eigener, 'verwenden');
    assert.ok(customers.list().some((k) => k.nachname_firma === 'Nur im eigenen Ordner'));
    datenordner.wechseln(datenablage.ankerOrdner(), 'verwenden');
});

test('Fehlgeschlagener Wechsel: bisheriger Ordner bleibt aktiv', () => {
    const kaputt = path.join(basis, 'kaputt');
    fs.mkdirSync(kaputt, { recursive: true });
    fs.writeFileSync(path.join(kaputt, 'rechnung-adressbuch.sqlite'), 'keine Datenbank');
    const bisher = db.getUserDataDir();
    assert.throws(() => datenordner.wechseln(kaputt, 'verwenden'), /bisherige Ordner/);
    assert.strictEqual(db.getUserDataDir(), bisher);
    assert.strictEqual(datenablage.datenOrdner(), bisher);
    assert.strictEqual(invoices.list().length, 3);
    assert.strictEqual(fs.readFileSync(path.join(kaputt, 'rechnung-adressbuch.sqlite'), 'utf8'), 'keine Datenbank', 'nichts überschrieben');
});

test('Exklusive Sperre: ein zweiter Prozess kann die geöffnete Datenbank weder lesen noch schreiben', () => {
    const datei = path.join(db.getUserDataDir(), 'rechnung-adressbuch.sqlite');
    const skript = `
        const D = require(${JSON.stringify(require.resolve('better-sqlite3'))});
        const d = new D(${JSON.stringify(datei)}, { timeout: 300 });
        try { d.pragma('locking_mode = EXCLUSIVE'); d.pragma('journal_mode = WAL'); d.prepare('SELECT count(*) FROM invoices').get(); console.log('OFFEN'); }
        catch (e) { console.log(e.code); }`;
    const lauf = spawnSync(process.execPath, ['-e', skript], { encoding: 'utf8' });
    assert.strictEqual(lauf.stdout.trim(), 'SQLITE_BUSY');
    // Auch ohne Sperrmodus (z. B. eine ältere Programmversion) kein Zugriff
    const ohne = spawnSync(process.execPath, ['-e', skript.replace("d.pragma('locking_mode = EXCLUSIVE'); ", '')], { encoding: 'utf8' });
    assert.strictEqual(ohne.stdout.trim(), 'SQLITE_BUSY');
});

test('Belegte Datenbank: initDatabase meldet DATENBANK_IN_BENUTZUNG und verändert nichts', () => {
    const ordner = path.join(basis, 'belegt');
    const Database = require('better-sqlite3');
    fs.mkdirSync(ordner, { recursive: true });
    const anderer = new Database(path.join(ordner, 'rechnung-adressbuch.sqlite'));
    anderer.pragma('locking_mode = EXCLUSIVE');
    anderer.pragma('journal_mode = WAL');
    anderer.exec('CREATE TABLE fremd (x); INSERT INTO fremd VALUES (1)');
    const bisher = db.getUserDataDir();
    db.closeDatabase();
    try {
        assert.throws(() => db.initDatabase(ordner), (err) => err.code === 'DATENBANK_IN_BENUTZUNG');
    } finally {
        anderer.close();
        db.initDatabase(bisher);
    }
    assert.strictEqual(invoices.list().length, 3);
});

test('Store-Fassung: Übernahme der Direktdownload-Daten als Kopie, nur ohne eigene Daten', () => {
    // Direktdownload-Daten liegen in pfade.userData (= %APPDATA%\rechnung-adressbuch)
    db.getDb().pragma('wal_checkpoint(TRUNCATE)');
    const schnappschuss = rechnungsSchnappschuss(db.getDb());
    db.closeDatabase();
    const quellHash = hash(path.join(pfade.userData, 'rechnung-adressbuch.sqlite'));

    alsStore();
    const storeOrdner = datenablage.datenOrdner();
    assert.strictEqual(storeOrdner, path.join(pfade.home, 'AP Rechnungstool'));
    const quelle = datenablage.direktVersionQuelle();
    assert.ok(quelle && quelle.ordner === pfade.userData, 'Direktdownload-Daten gefunden');

    // Erststart ohne Übernahme -> leere Store-Datenbank
    db.initDatabase(storeOrdner);
    assert.strictEqual(datenablage.enthaeltGeschaeftsdaten(db.getDb()), false);
    const erg = datenordner.direktUebernehmen();
    assert.strictEqual(erg.zeilen.invoices, 3);
    assert.strictEqual(rechnungsSchnappschuss(db.getDb()), schnappschuss);
    assert.ok(fs.readdirSync(storeOrdner).some((n) => /^rechnung-adressbuch\.leer-.*\.sqlite$/.test(n)), 'leere Datenbank nur umbenannt');
    assert.strictEqual(hash(path.join(pfade.userData, 'rechnung-adressbuch.sqlite')), quellHash, 'Original unverändert');
    assert.ok(JSON.parse(require(path.join(WURZEL, 'src/main/models/settings')).getWert('datenuebernahme')).von === pfade.userData);

    // Jetzt sind Daten vorhanden -> keine zweite Übernahme
    assert.throws(() => datenordner.direktUebernehmen(), /bereits eigene Daten/);
    db.closeDatabase();
    alsDirekt();
    db.initDatabase(pfade.userData);
});
