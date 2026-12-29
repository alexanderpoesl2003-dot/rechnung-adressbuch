// Wo liegen die Geschäftsdaten (Datenbank + Logos)? - Datenablage für alle Fassungen.
//
// Direktdownload (Website, Windows/macOS): wie bisher app.getPath('userData'), unter Windows
//   %APPDATA%\rechnung-adressbuch. Die Deinstallation lässt den Ordner stehen.
// Microsoft Store (MSIX): Windows leitet neue Dateien unter AppData in einen privaten Paketordner um
//   und LÖSCHT sie bei der Deinstallation. Die Store-Fassung speichert deshalb außerhalb von AppData,
//   standardmäßig in %USERPROFILE%\AP Rechnungstool (wird nicht umgeleitet, bleibt bei Deinstallation,
//   Neuinstallation und Updates erhalten). Eine Sonderfreigabe von Microsoft ist dafür nicht nötig.
//
// In beiden Fassungen kann der Nutzer einen eigenen Ordner wählen. Gemerkt wird die Wahl in
// speicherort.json im „Ankerordner“ (Standardordner der Fassung) - also an einem Ort, der eine
// Deinstallation übersteht.
//
// Kopieren (Ordnerwechsel, Übernahme aus der Direktdownload-Version) legt immer eine KOPIE an:
// Die Quelle wird nur gelesen und nie verändert oder gelöscht, im Ziel wird nie eine vorhandene
// Datenbank überschrieben. Jede Kopie wird vor der Verwendung geprüft (Bytevergleich bzw.
// Inhaltsprüfsumme und PRAGMA integrity_check).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DB_DATEI = 'rechnung-adressbuch.sqlite';
const ZEIGER_DATEI = 'speicherort.json';
const STORE_ORDNERNAME = 'AP Rechnungstool';
// Name des userData-Ordners der Direktdownload-Version (Paketname aus package.json)
const DIREKT_ORDNERNAME = 'rechnung-adressbuch';

// Für die Tests austauschbar
const umgebung = {
    windowsStore: () => process.windowsStore === true,
    execPath: () => process.execPath,
    homedir: () => os.homedir(),
    appPfad: (name) => require('electron').app.getPath(name),
    Database: null
};

function Database() {
    return umgebung.Database || require('better-sqlite3');
}

// Store-Fassung: Electron meldet process.windowsStore bei Start mit Paketidentität. Zusätzlich zählt
// der Installationsort im WindowsApps-Ordner - auch ein ohne Paketidentität gestarteter Prozess
// (z. B. nach app.relaunch) darf nie auf die Ablage der Direktdownload-Version ausweichen.
function istStoreVersion() {
    return umgebung.windowsStore() || /[\\/]WindowsApps[\\/]/i.test(umgebung.execPath());
}

// Anzeigename: Die Microsoft-Store-Fassung heißt „AP Rechnungstool Pro“ (reservierter Name im Partner
// Center), die Direktdownload-Fassungen behalten „AP Rechnungstool“.
function appName() {
    return istStoreVersion() ? 'AP Rechnungstool Pro' : 'AP Rechnungstool';
}

function edition() {
    return istStoreVersion() ? 'store' : 'direkt';
}

function ankerOrdner() {
    return istStoreVersion() ? path.join(umgebung.homedir(), STORE_ORDNERNAME) : umgebung.appPfad('userData');
}

function zeigerLesen(anker = ankerOrdner()) {
    try {
        const daten = JSON.parse(fs.readFileSync(path.join(anker, ZEIGER_DATEI), 'utf8'));
        return daten && typeof daten === 'object' ? daten : {};
    } catch {
        return {};
    }
}

// Atomar schreiben (erst Hilfsdatei, dann umbenennen), damit nie eine halbe Datei entsteht.
function zeigerSchreiben(daten, anker = ankerOrdner()) {
    fs.mkdirSync(anker, { recursive: true });
    const ziel = path.join(anker, ZEIGER_DATEI);
    const hilf = `${ziel}.${process.pid}.neu`;
    fs.writeFileSync(hilf, `${JSON.stringify(daten, null, 2)}\n`);
    fs.renameSync(hilf, ziel);
}

function gleicherPfad(a, b) {
    const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '');
    return process.platform === 'win32' || /^[a-z]:/i.test(a)
        ? norm(a).toLowerCase() === norm(b).toLowerCase()
        : norm(a) === norm(b);
}

function datenOrdner() {
    const zeiger = zeigerLesen();
    return typeof zeiger.ordner === 'string' && zeiger.ordner ? zeiger.ordner : ankerOrdner();
}

function dbPfad(ordner) {
    return path.join(ordner, DB_DATEI);
}

function dbVorhanden(ordner) {
    try {
        return fs.statSync(dbPfad(ordner)).isFile();
    } catch {
        return false;
    }
}

function liegtUnter(pfad, basis) {
    if (!basis) return false;
    const klein = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
    const rel = path.relative(klein(basis), klein(pfad));
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// AppData-Ordner, deren Inhalt die Store-Fassung bei der Deinstallation verlieren würde.
function appDataOrdner() {
    const liste = [];
    try { liste.push(umgebung.appPfad('appData')); } catch { /* nicht verfügbar */ }
    const lokal = process.env.LOCALAPPDATA || (process.platform === 'win32' ? path.join(umgebung.homedir(), 'AppData', 'Local') : null);
    if (lokal) liste.push(lokal);
    if (process.platform === 'win32') liste.push(path.join(umgebung.homedir(), 'AppData'));
    return liste;
}

// Hinweise zu einem (gewählten) Ordner. 'appdata' ist in der Store-Fassung ein harter Ausschluss.
function ordnerPruefen(ordner) {
    const hinweise = [];
    if (istStoreVersion() && appDataOrdner().some((basis) => liegtUnter(ordner, basis))) hinweise.push('appdata');
    if (/^\\\\|^\/\//.test(ordner)) hinweise.push('netzwerk');
    if (/[\\/]OneDrive[^\\/]*([\\/]|$)/i.test(ordner) || /[\\/](Dropbox|Google Drive|iCloud Drive)([\\/]|$)/i.test(ordner)) hinweise.push('cloud');
    return hinweise;
}

const HINWEISTEXTE = {
    appdata: 'Ordner innerhalb von „AppData“ sind in der Microsoft-Store-Version nicht dauerhaft: Windows löscht sie bei der Deinstallation. Bitte wählen Sie einen anderen Ordner.',
    netzwerk: 'Der Ordner liegt auf einem Netzlaufwerk. Die Datenbank funktioniert dort nur zuverlässig, wenn die Verbindung stabil ist und nur ein Computer gleichzeitig darauf zugreift.',
    cloud: 'Der Ordner wird von einem Cloud-Dienst (z. B. OneDrive) synchronisiert. Synchronisierungskonflikte können die Datenbank beschädigen - besser einen nicht synchronisierten Ordner wählen und regelmäßig Datensicherungen anlegen.'
};

function status() {
    const anker = ankerOrdner();
    const ordner = datenOrdner();
    let erreichbar = false;
    try { erreichbar = fs.statSync(ordner).isDirectory(); } catch { erreichbar = false; }
    return {
        edition: edition(),
        ordner,
        standardOrdner: anker,
        istStandard: gleicherPfad(ordner, anker),
        erreichbar,
        dbVorhanden: dbVorhanden(ordner),
        hinweise: ordnerPruefen(ordner).map((h) => HINWEISTEXTE[h])
    };
}

// Daten der Direktdownload-Version (nur aus Sicht der Store-Fassung): echter userData-Ordner der
// Direktdownload-Version, ggf. deren eigener gewählter Speicherort. Liefert null, wenn dort keine
// Datenbank liegt. Lesen ist auch in der Store-Fassung ohne Umleitung möglich (bestehende Dateien).
function direktVersionQuelle() {
    if (!istStoreVersion()) return null;
    let basis;
    try { basis = path.join(umgebung.appPfad('appData'), DIREKT_ORDNERNAME); } catch { return null; }
    const zeiger = zeigerLesen(basis);
    const ordner = typeof zeiger.ordner === 'string' && zeiger.ordner ? zeiger.ordner : basis;
    if (!dbVorhanden(ordner) || gleicherPfad(ordner, datenOrdner())) return null;
    const info = fs.statSync(dbPfad(ordner));
    return { ordner, groesse: info.size, geaendert: info.mtime.toISOString() };
}

// --- Kopieren -----------------------------------------------------------------

function dateiHash(datei) {
    if (!fs.existsSync(datei)) return null;
    return crypto.createHash('sha256').update(fs.readFileSync(datei)).digest('hex');
}

// Reihenfolgeunabhängige Prüfsumme über alle Tabellen (Zeilen als JSON, sortiert) und Zeilenzahlen.
function inhaltsPruefsumme(db) {
    const tabellen = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
    const gesamt = crypto.createHash('sha256');
    const zeilen = {};
    for (const name of tabellen) {
        const reihen = db.prepare(`SELECT * FROM "${name.replace(/"/g, '""')}"`).all()
            .map((r) => JSON.stringify(r, (_k, v) => (Buffer.isBuffer(v) ? `b64:${v.toString('base64')}` : v)))
            .sort();
        zeilen[name] = reihen.length;
        gesamt.update(`${name}\n${reihen.join('\n')}\n`);
    }
    return { pruefsumme: gesamt.digest('hex'), zeilen };
}

const GESCHAEFTSTABELLEN = ['invoices', 'belege', 'customers', 'profiles', 'artikel', 'mahnungen', 'notizen'];

// Enthält die Datenbank Geschäftsdaten? (leere Neuinstallation = false)
function enthaeltGeschaeftsdaten(db) {
    const vorhanden = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    return GESCHAEFTSTABELLEN.some((t) => vorhanden.has(t) && db.prepare(`SELECT 1 FROM "${t}" LIMIT 1`).get());
}

function zielVorbereiten(zielOrdner) {
    if (dbVorhanden(zielOrdner)) {
        throw new Error(`Im Zielordner liegt bereits eine Datenbank (${dbPfad(zielOrdner)}). Sie wird nicht überschrieben.`);
    }
    fs.mkdirSync(zielOrdner, { recursive: true });
    const arbeit = path.join(zielOrdner, `.kopie-${Date.now()}-${process.pid}`);
    fs.mkdirSync(arbeit);
    return arbeit;
}

// Prüft die fertige Arbeitskopie, schreibt das WAL in die Datei zurück und legt sie als Datenbank
// des Zielordners ab (COPYFILE_EXCL: überschreibt niemals eine vorhandene Datei).
function arbeitskopieUebernehmen(arbeitsDb, zielOrdner, erwartet) {
    const db = new (Database())(arbeitsDb);
    let ergebnis;
    try {
        const integritaet = db.pragma('integrity_check', { simple: true });
        if (integritaet !== 'ok') throw new Error(`Die kopierte Datenbank ist beschädigt (${integritaet}).`);
        db.pragma('wal_checkpoint(TRUNCATE)');
        ergebnis = inhaltsPruefsumme(db);
        if (erwartet && erwartet.pruefsumme !== ergebnis.pruefsumme) {
            throw new Error('Die Kopie stimmt inhaltlich nicht mit dem Original überein.');
        }
    } finally {
        db.close();
    }
    fs.copyFileSync(arbeitsDb, dbPfad(zielOrdner), fs.constants.COPYFILE_EXCL);
    return ergebnis;
}

function logosKopieren(quellOrdner, zielOrdner) {
    const quelle = path.join(quellOrdner, 'logos');
    const ziel = path.join(zielOrdner, 'logos');
    fs.mkdirSync(ziel, { recursive: true });
    let anzahl = 0;
    if (!fs.existsSync(quelle)) return anzahl;
    for (const eintrag of fs.readdirSync(quelle, { withFileTypes: true })) {
        if (!eintrag.isFile()) continue;
        const zielDatei = path.join(ziel, eintrag.name);
        if (fs.existsSync(zielDatei)) continue; // nie überschreiben
        fs.copyFileSync(path.join(quelle, eintrag.name), zielDatei, fs.constants.COPYFILE_EXCL);
        anzahl++;
    }
    return anzahl;
}

function aufraeumen(arbeit) {
    // Nur der eigene, gerade angelegte Arbeitsordner (.kopie-…) wird entfernt
    if (path.basename(arbeit).startsWith('.kopie-')) fs.rmSync(arbeit, { recursive: true, force: true });
}

// Kopiert die Datenbank eines ANDEREN Programms (z. B. der Direktdownload-Version), die gerade nicht
// geöffnet sein sollte. Die Quelle wird nicht mit SQLite geöffnet (das könnte Begleitdateien
// anlegen), sondern Byte für Byte kopiert. Ändert sie sich während des Kopierens (Programm läuft
// noch), wird bis zu dreimal neu kopiert und sonst abgebrochen.
function geschlosseneDatenKopieren(quellOrdner, zielOrdner) {
    if (!dbVorhanden(quellOrdner)) throw new Error(`In ${quellOrdner} wurde keine Datenbank gefunden.`);
    if (gleicherPfad(quellOrdner, zielOrdner)) throw new Error('Quelle und Ziel sind derselbe Ordner.');
    const arbeit = zielVorbereiten(zielOrdner);
    try {
        const quelle = dbPfad(quellOrdner);
        const kopie = path.join(arbeit, DB_DATEI);
        let stabil = false;
        for (let versuch = 0; versuch < 3 && !stabil; versuch++) {
            const vorher = [dateiHash(quelle), dateiHash(`${quelle}-wal`)];
            fs.copyFileSync(quelle, kopie);
            fs.rmSync(`${kopie}-wal`, { force: true });
            if (vorher[1]) fs.copyFileSync(`${quelle}-wal`, `${kopie}-wal`);
            const nachher = [dateiHash(quelle), dateiHash(`${quelle}-wal`)];
            const kopiert = [dateiHash(kopie), dateiHash(`${kopie}-wal`)];
            stabil = vorher[0] === nachher[0] && vorher[1] === nachher[1] && kopiert[0] === vorher[0] && kopiert[1] === vorher[1];
        }
        if (!stabil) {
            throw new Error('Die Datenbank wird gerade verändert - bitte die andere Programmversion schließen und es erneut versuchen.');
        }
        const ergebnis = arbeitskopieUebernehmen(kopie, zielOrdner, null);
        const logos = logosKopieren(quellOrdner, zielOrdner);
        return { ...ergebnis, logos, quelle: quellOrdner, ziel: zielOrdner };
    } finally {
        aufraeumen(arbeit);
    }
}

// Kopiert die gerade GEÖFFNETE eigene Datenbank (Ordnerwechsel): konsistenter Stand per VACUUM INTO
// über die bestehende Verbindung, danach Vergleich der Inhaltsprüfsummen.
function offeneDatenKopieren(db, quellOrdner, zielOrdner) {
    if (gleicherPfad(quellOrdner, zielOrdner)) throw new Error('Quelle und Ziel sind derselbe Ordner.');
    const arbeit = zielVorbereiten(zielOrdner);
    try {
        const kopie = path.join(arbeit, DB_DATEI);
        db.prepare('VACUUM INTO ?').run(kopie);
        const erwartet = inhaltsPruefsumme(db);
        const ergebnis = arbeitskopieUebernehmen(kopie, zielOrdner, erwartet);
        const logos = logosKopieren(quellOrdner, zielOrdner);
        return { ...ergebnis, logos, quelle: quellOrdner, ziel: zielOrdner };
    } finally {
        aufraeumen(arbeit);
    }
}

// Merkt sich den neuen Datenordner (oder den Standardordner, wenn ordner == Anker).
function ordnerFestlegen(ordner) {
    const anker = ankerOrdner();
    const zeiger = zeigerLesen(anker);
    if (gleicherPfad(ordner, anker)) delete zeiger.ordner;
    else zeiger.ordner = path.resolve(ordner);
    zeiger.geaendert = new Date().toISOString();
    zeigerSchreiben(zeiger, anker);
}

// Logos werden mit absolutem Pfad im Absenderprofil gespeichert. Nach einem Ordnerwechsel oder einer
// Übernahme liegt dieselbe Datei im logos-Ordner der aktuellen Ablage - dann diese verwenden.
function logoPfadAufloesen(pfad, aktuellerOrdner = datenOrdner()) {
    if (!pfad) return null;
    if (fs.existsSync(pfad)) return pfad;
    const einheitlich = pfad.replace(/\\/g, '/');
    if (path.posix.basename(path.posix.dirname(einheitlich)).toLowerCase() !== 'logos') return null;
    const kandidat = path.join(aktuellerOrdner, 'logos', path.posix.basename(einheitlich));
    return fs.existsSync(kandidat) ? kandidat : null;
}

module.exports = {
    DB_DATEI,
    HINWEISTEXTE,
    istStoreVersion,
    appName,
    edition,
    ankerOrdner,
    datenOrdner,
    dbVorhanden,
    status,
    ordnerPruefen,
    direktVersionQuelle,
    inhaltsPruefsumme,
    enthaeltGeschaeftsdaten,
    geschlosseneDatenKopieren,
    offeneDatenKopieren,
    ordnerFestlegen,
    logoPfadAufloesen,
    gleicherPfad,
    _umgebung: umgebung
};
