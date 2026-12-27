// Selbsttest im ECHTEN Programm (Electron-Hauptprozess, in der Store-Fassung mit Paketidentität) -
// für die Windows-Prüfung auf GitHub (.github/workflows/msix.yml). Nur in Testbauten enthalten:
// scripts/msix-bauen.ps1 -Art test bzw. der Workflow kopieren diesen Ordner nach
// resources/app/selbsttest/. Im Store-Paket und im Website-Installer fehlt er; dann ignoriert das
// Programm den Schalter --ap-selbsttest (siehe src/main/main.js).
//
//   "AP Rechnungstool.exe" --ap-selbsttest=<phase> --ap-ergebnis=<datei.json> --ap-arbeit=<ordner>
//
// Phasen:
//   direkt-anlegen          Direktdownload-Fassung (ohne Paket): Beispieldaten im echten %APPDATA%,
//                           Lizenz gegen eine Nachbildung des Aktivierungsdienstes aktivieren
//   store-erststart         Store-Fassung: Standardordner außerhalb von AppData, Übernahme der
//                           Direktdownload-Daten als Kopie, Gerätekennung, Lizenz, Rechnungen,
//                           E-Rechnung, Datensicherung/Wiederherstellung, Nur-Lese-Modus, Sperre
//   store-nach-neuinstallation  nach Deinstallation + Neuinstallation: Daten und Lizenz noch da
//
// Die Lizenz-Schlüssel sind TEST-Schlüssel (in --ap-arbeit gespeichert); die echten öffentlichen
// Schlüssel werden nur in diesem Prozess ersetzt.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Im Programm: resources/app/selbsttest -> resources/app; im Repository: scripts/selbsttest -> Wurzel
const WURZEL = fs.existsSync(path.join(__dirname, '..', 'src', 'main')) ? path.join(__dirname, '..') : path.join(__dirname, '..', '..');
const app = (name) => require(path.join(WURZEL, 'src', 'main', name));
// Hilfen liegen im Programm neben dieser Datei, im Repository unter test/hilfen
const hilfe = (name) => require(fs.existsSync(path.join(__dirname, `${name}.js`)) ? `./${name}` : path.join(WURZEL, 'test', 'hilfen', name));

function argument(name) {
    const treffer = process.argv.find((a) => a.startsWith(`--${name}=`));
    return treffer ? treffer.slice(name.length + 3) : null;
}

function hash(datei) {
    return fs.existsSync(datei) ? crypto.createHash('sha256').update(fs.readFileSync(datei)).digest('hex') : null;
}

class Protokoll {
    constructor(phase) {
        this.ergebnis = { phase, start: new Date().toISOString(), pruefungen: [], werte: {} };
    }

    async pruefe(name, fn) {
        try {
            const detail = await fn();
            this.ergebnis.pruefungen.push({ name, ok: true, detail: detail === undefined ? null : detail });
        } catch (err) {
            this.ergebnis.pruefungen.push({ name, ok: false, detail: `${err.message}\n${(err.stack || '').split('\n').slice(1, 4).join('\n')}` });
        }
    }

    wert(name, inhalt) {
        this.ergebnis.werte[name] = inhalt;
    }

    get ok() {
        return this.ergebnis.pruefungen.length > 0 && this.ergebnis.pruefungen.every((p) => p.ok);
    }
}

function sicher(bedingung, text) {
    if (!bedingung) throw new Error(text);
}

// Test-Schlüssel über alle Phasen hinweg (Datei im Arbeitsordner)
function testSchluessel(arbeit) {
    const datei = path.join(arbeit, 'test-schluessel.json');
    const nachbildung = hilfe('aktivierung-nachbildung');
    if (fs.existsSync(datei)) {
        const d = JSON.parse(fs.readFileSync(datei, 'utf8'));
        const lizenzPaar = { privateKey: crypto.createPrivateKey(d.lizenz), publicKey: crypto.createPublicKey(d.lizenz) };
        const aktivierungPaar = { privateKey: crypto.createPrivateKey(d.aktivierung), publicKey: crypto.createPublicKey(d.aktivierung) };
        const s = nachbildung.testSchluessel(WURZEL);
        return Object.assign(s, {
            lizenzPaar,
            aktivierungPaar,
            lizenzPublicPem: lizenzPaar.publicKey.export({ type: 'spki', format: 'pem' }),
            aktivierungPublicPem: aktivierungPaar.publicKey.export({ type: 'spki', format: 'pem' })
        });
    }
    const s = nachbildung.testSchluessel(WURZEL);
    fs.writeFileSync(datei, JSON.stringify({
        lizenz: s.lizenzPaar.privateKey.export({ type: 'pkcs8', format: 'pem' }),
        aktivierung: s.aktivierungPaar.privateKey.export({ type: 'pkcs8', format: 'pem' })
    }));
    return s;
}

// Neue Lizenz mit den (ggf. geladenen) Test-Schlüsseln
function neueLizenz(s, serial) {
    const format = app('services/lizenz-format');
    const payload = format.payloadErstellen({ serial, ref: 'Selbsttest' });
    return format.envelopeBauen(payload, crypto.sign(null, format.payloadZuBytes(payload), s.lizenzPaar.privateKey));
}

async function lizenzUmgebung(s) {
    const nachbildung = hilfe('aktivierung-nachbildung');
    const dienst = await nachbildung.starten(WURZEL, s);
    const lizenz = app('services/lizenz');
    lizenz._umgebung.lizenzPublicKeyPem = s.lizenzPublicPem;
    lizenz._umgebung.aktivierungPublicKeyPem = s.aktivierungPublicPem;
    lizenz._umgebung.aktivierungUrl = dienst.url;
    return { dienst, lizenz };
}

// Versucht in einem zweiten Prozess, die geöffnete Datenbank zu lesen (muss SQLITE_BUSY liefern).
function zweiterProzessGesperrt(dbDatei) {
    const { spawnSync } = require('child_process');
    const skript = `
        const D = require(${JSON.stringify(require.resolve('better-sqlite3', { paths: [WURZEL] }))});
        const d = new D(${JSON.stringify(dbDatei)}, { timeout: 500 });
        try { d.pragma('journal_mode'); d.prepare('SELECT count(*) FROM invoices').get(); console.log('OFFEN'); }
        catch (e) { console.log(e.code || e.message); }`;
    const lauf = spawnSync(process.execPath, ['-e', skript], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 60000 });
    return (lauf.stdout || '').trim() || `kein Ergebnis (${lauf.status}) ${(lauf.stderr || '').slice(0, 300)}`;
}

function geschaeftsPruefsumme(db) {
    const { rechnungsSchnappschuss } = hilfe('beispieldaten');
    return crypto.createHash('sha256').update(rechnungsSchnappschuss(db)).digest('hex');
}

async function phaseDirektAnlegen(p, arbeit) {
    const datenablage = app('datenablage');
    const db = app('db');
    await p.pruefe('Fassung ist Direktdownload', () => {
        sicher(datenablage.edition() === 'direkt', `edition=${datenablage.edition()}`);
        return { windowsStore: process.windowsStore === true, execPath: process.execPath };
    });
    await p.pruefe('Datenordner = %APPDATA%\\rechnung-adressbuch', () => {
        const erwartet = path.join(require('electron').app.getPath('appData'), 'rechnung-adressbuch');
        sicher(datenablage.gleicherPfad(datenablage.datenOrdner(), erwartet), datenablage.datenOrdner());
        return datenablage.datenOrdner();
    });
    db.initDatabase();
    const { anlegen } = hilfe('beispieldaten');
    await p.pruefe('Beispieldaten angelegt (Profil mit Logo, Kunde, 3 Rechnungen, Angebot)', () => {
        const b = anlegen(WURZEL);
        return { rechnungen: b.rechnungen.map((r) => r.rechnungsnummer || r.id) };
    });
    await p.pruefe('Gerätekennung (MachineGuid über reg.exe)', () => {
        const g = app('services/geraete-kennung').geraetKennung();
        sicher(/^[0-9a-f]{32}$/.test(g), g);
        p.wert('geraet', g);
        return g;
    });
    const s = testSchluessel(arbeit);
    const { dienst, lizenz } = await lizenzUmgebung(s);
    await p.pruefe('Lizenz online aktivieren (Nachbildung des Dienstes, net.fetch)', async () => {
        sicher(await lizenz.schluesselEinloesen(neueLizenz(s, 4711)) === true, 'Einlösen fehlgeschlagen');
        const st = lizenz.lizenzstatus();
        sicher(st.grund === 'lizenziert', st.grund);
        return dienst.protokoll;
    });
    await dienst.schliessen();
    await p.pruefe('Datenbank exklusiv gesperrt (zweiter Prozess)', () => {
        const antwort = zweiterProzessGesperrt(path.join(db.getUserDataDir(), 'rechnung-adressbuch.sqlite'));
        sicher(antwort === 'SQLITE_BUSY', antwort);
        return antwort;
    });
    p.wert('pruefsumme', geschaeftsPruefsumme(db.getDb()));
    p.wert('ordner', db.getUserDataDir());
    db.closeDatabase();
}

async function phaseStoreErststart(p, arbeit, vorher) {
    const datenablage = app('datenablage');
    const db = app('db');
    const electronApp = require('electron').app;
    await p.pruefe('Fassung ist Microsoft Store (Paketidentität)', () => {
        sicher(datenablage.edition() === 'store', `edition=${datenablage.edition()}`);
        sicher(process.windowsStore === true, `process.windowsStore=${process.windowsStore}`);
        return { execPath: process.execPath };
    });
    const erwartet = path.join(require('os').homedir(), 'AP Rechnungstool');
    await p.pruefe('Standard-Datenordner = %USERPROFILE%\\AP Rechnungstool (außerhalb von AppData)', () => {
        sicher(datenablage.gleicherPfad(datenablage.datenOrdner(), erwartet), datenablage.datenOrdner());
        sicher(!datenablage.dbVorhanden(erwartet), 'Store-Ordner enthält schon Daten');
        return erwartet;
    });
    let quelle;
    await p.pruefe('Daten der Direktdownload-Version gefunden', () => {
        quelle = datenablage.direktVersionQuelle();
        sicher(quelle, 'nicht gefunden');
        sicher(datenablage.gleicherPfad(quelle.ordner, path.join(electronApp.getPath('appData'), 'rechnung-adressbuch')), quelle.ordner);
        return quelle;
    });
    const quellHash = quelle && hash(path.join(quelle.ordner, 'rechnung-adressbuch.sqlite'));
    await p.pruefe('Übernahme als geprüfte Kopie', () => {
        const erg = datenablage.geschlosseneDatenKopieren(quelle.ordner, erwartet);
        sicher(erg.zeilen.invoices === 3, JSON.stringify(erg.zeilen));
        return { zeilen: erg.zeilen, logos: erg.logos };
    });
    await p.pruefe('Original der Direktdownload-Version unverändert', () => {
        sicher(hash(path.join(quelle.ordner, 'rechnung-adressbuch.sqlite')) === quellHash, 'Hash geändert');
        return quellHash;
    });
    db.initDatabase();
    await p.pruefe('Geschäftsdaten identisch mit der Direktdownload-Version', () => {
        const summe = geschaeftsPruefsumme(db.getDb());
        sicher(summe === vorher.werte.pruefsumme, `${summe} != ${vorher.werte.pruefsumme}`);
        return summe;
    });
    await p.pruefe('Gerätekennung im Paket identisch (Lizenz bleibt beim Wechsel gültig)', () => {
        const g = app('services/geraete-kennung').geraetKennung();
        sicher(g === vorher.werte.geraet, `${g} != ${vorher.werte.geraet}`);
        return g;
    });
    const s = testSchluessel(arbeit);
    const { dienst, lizenz } = await lizenzUmgebung(s);
    await p.pruefe('Lizenz nach Übernahme freigeschaltet (offline, Token aus der Kopie)', () => {
        const st = lizenz.lizenzstatus();
        sicher(st.grund === 'lizenziert', st.grund);
        return st.grund;
    });
    await p.pruefe('Nachprüfung beim Dienst aus dem Paket heraus (net.fetch auf 127.0.0.1)', async () => {
        app('models/settings').setWert('lizenz_letzte_pruefung', new Date(Date.now() - 8 * 86400000).toISOString());
        await lizenz.hintergrundAbgleich();
        sicher(dienst.protokoll.some((e) => e.route === 'POST /api/pruefen' && e.status === 200), JSON.stringify(dienst.protokoll));
        sicher(lizenz.lizenzstatus().grund === 'lizenziert', lizenz.lizenzstatus().grund);
        return dienst.protokoll;
    });

    const invoices = app('models/invoices');
    const eRechnung = app('services/e-rechnung');
    const { lesen } = app('services/e-rechnung-lesen');
    const { renderInvoicePdf } = app('services/invoice-pdf');
    let neueRechnung;
    await p.pruefe('Rechnung anlegen und abschließen', () => {
        const alt = invoices.list()[0];
        const voll = invoices.get(alt.id);
        const r = invoices.create({
            sender_profile_id: voll.sender_profile_id, customer_id: voll.customer_id, rechnungsdatum: '2026-12-27',
            positionen: [{ bezeichnung: 'Honig', menge: 6, einzelpreis_netto: 5.5, mwst_satz: 7 }]
        });
        invoices.finalisieren(r.id);
        neueRechnung = invoices.get(r.id);
        sicher(neueRechnung.status === 'finalisiert', neueRechnung.status);
        return { nummer: neueRechnung.rechnungsnummer, brutto: neueRechnung.summen && neueRechnung.summen.brutto };
    });
    await p.pruefe('E-Rechnung: XRechnung, ZUGFeRD-PDF erzeugen und wieder einlesen; Rechnung unverändert', async () => {
        const { rechnungsSchnappschuss } = hilfe('beispieldaten');
        const davor = rechnungsSchnappschuss(db.getDb());
        const xml = eRechnung.erzeugeXml(neueRechnung.id, 'xrechnung');
        const xmlDatei = path.join(db.getUserDataDir(), 'selbsttest-xrechnung.xml');
        fs.writeFileSync(xmlDatei, xml);
        const pdf = path.join(db.getUserDataDir(), 'selbsttest-zugferd.pdf');
        await renderInvoicePdf(neueRechnung.id, pdf, { eRechnung: true });
        const gelesen = await lesen(fs.readFileSync(pdf), 'selbsttest-zugferd.pdf');
        sicher(JSON.stringify(gelesen).includes(neueRechnung.rechnungsnummer), 'Rechnungsnummer nicht im eingelesenen ZUGFeRD');
        sicher(rechnungsSchnappschuss(db.getDb()) === davor, 'Rechnungsdaten verändert');
        return { xmlBytes: xml.length, pdfBytes: fs.statSync(pdf).size };
    });
    const backup = app('services/backup');
    const customers = app('models/customers');
    await p.pruefe('Datensicherung erstellen und wiederherstellen', () => {
        const datei = path.join(db.getUserDataDir(), 'selbsttest.apbackup');
        backup.erstelleBackup(datei);
        const vorherKunden = customers.list().length;
        customers.create({ nachname_firma: 'Nach der Sicherung', strasse: 'Weg 2', plz: '84347', ort: 'Pfarrkirchen' });
        sicher(customers.list().length === vorherKunden + 1, 'Kunde nicht angelegt');
        const erg = backup.wiederherstellen(datei);
        sicher(customers.list().length === vorherKunden, 'Wiederherstellung hat den Stand nicht zurückgesetzt');
        return { backupBytes: fs.statSync(datei).size, sicherheitsBackup: erg.sicherheitsBackupPfad };
    });
    await p.pruefe('Nur-Lese-Modus nach Ablauf der Testphase (Lesen/PDF ja, Anlegen nein)', async () => {
        const settings = app('models/settings');
        const gemerkt = ['lizenz_schluessel', 'lizenz_aktivierung_token', 'lizenz_installiert_am'].map((k) => [k, settings.getWert(k)]);
        settings.setWert('lizenz_schluessel', null);
        settings.setWert('lizenz_aktivierung_token', null);
        settings.setWert('lizenz_installiert_am', new Date(Date.now() - 40 * 86400000).toISOString());
        try {
            sicher(lizenz.lizenzstatus().grund === 'abgelaufen', lizenz.lizenzstatus().grund);
            let gesperrt = false;
            try { lizenz.requireLizenz(); } catch (err) { gesperrt = /Nur-Lese-Modus/.test(err.message); }
            sicher(gesperrt, 'Bearbeiten nicht gesperrt');
            sicher(invoices.list().length === 4, 'Lesen nicht möglich');
            const pdf = path.join(db.getUserDataDir(), 'selbsttest-nurlesen.pdf');
            await renderInvoicePdf(neueRechnung.id, pdf);
            return { pdfBytes: fs.statSync(pdf).size };
        } finally {
            for (const [k, v] of gemerkt) settings.setWert(k, v);
        }
    });
    await dienst.schliessen();
    await p.pruefe('Datenbank exklusiv gesperrt (zweiter Prozess im Paket)', () => {
        const antwort = zweiterProzessGesperrt(path.join(db.getUserDataDir(), 'rechnung-adressbuch.sqlite'));
        sicher(antwort === 'SQLITE_BUSY', antwort);
        return antwort;
    });
    db.getDb().pragma('wal_checkpoint(TRUNCATE)');
    p.wert('pruefsumme', geschaeftsPruefsumme(db.getDb()));
    p.wert('ordner', db.getUserDataDir());
    p.wert('rechnungen', invoices.list().length);
    db.closeDatabase();
}

async function phaseStoreNachNeuinstallation(p, arbeit, vorher) {
    const datenablage = app('datenablage');
    const db = app('db');
    await p.pruefe('Fassung ist Microsoft Store', () => {
        sicher(datenablage.edition() === 'store' && process.windowsStore === true, datenablage.edition());
        return true;
    });
    await p.pruefe('Daten nach Deinstallation und Neuinstallation vorhanden', () => {
        sicher(datenablage.dbVorhanden(datenablage.datenOrdner()), `keine Datenbank in ${datenablage.datenOrdner()}`);
        return datenablage.datenOrdner();
    });
    db.initDatabase();
    await p.pruefe('Geschäftsdaten unverändert (Prüfsumme wie vor der Deinstallation)', () => {
        const summe = geschaeftsPruefsumme(db.getDb());
        sicher(summe === vorher.werte.pruefsumme, `${summe} != ${vorher.werte.pruefsumme}`);
        sicher(app('models/invoices').list().length === vorher.werte.rechnungen, 'Anzahl Rechnungen abweichend');
        return summe;
    });
    const s = testSchluessel(arbeit);
    const { dienst, lizenz } = await lizenzUmgebung(s);
    await p.pruefe('Lizenz nach Neuinstallation weiter freigeschaltet', () => {
        sicher(lizenz.lizenzstatus().grund === 'lizenziert', lizenz.lizenzstatus().grund);
        return true;
    });
    await dienst.schliessen();
    db.closeDatabase();
}

async function ausfuehren() {
    const phase = argument('ap-selbsttest');
    const ergebnisDatei = argument('ap-ergebnis');
    const arbeit = argument('ap-arbeit') || path.dirname(ergebnisDatei);
    fs.mkdirSync(arbeit, { recursive: true });
    const p = new Protokoll(phase);
    const vorherige = (name) => JSON.parse(fs.readFileSync(path.join(arbeit, `${name}.json`), 'utf8'));
    try {
        if (phase === 'direkt-anlegen') await phaseDirektAnlegen(p, arbeit);
        else if (phase === 'store-erststart') await phaseStoreErststart(p, arbeit, vorherige('direkt-anlegen'));
        else if (phase === 'store-nach-neuinstallation') await phaseStoreNachNeuinstallation(p, arbeit, vorherige('store-erststart'));
        else throw new Error(`Unbekannte Phase: ${phase}`);
    } catch (err) {
        p.ergebnis.pruefungen.push({ name: 'Ablauf', ok: false, detail: `${err.message}\n${err.stack}` });
    }
    p.ergebnis.ende = new Date().toISOString();
    p.ergebnis.ok = p.ok;
    p.ergebnis.version = require('electron').app.getVersion();
    fs.writeFileSync(ergebnisDatei, JSON.stringify(p.ergebnis, null, 2));
    fs.writeFileSync(path.join(arbeit, `${phase}.json`), JSON.stringify(p.ergebnis, null, 2));
    return p.ok ? 0 : 1;
}

module.exports = { ausfuehren };
