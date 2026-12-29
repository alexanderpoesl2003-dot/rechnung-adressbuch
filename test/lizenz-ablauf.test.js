// Lizenz, Testphase und Nur-Lese-Modus (src/main/services/lizenz.js, ipc/register.js) mit echter
// Datenbank und einer Nachbildung des Aktivierungsdienstes (test/hilfen/aktivierung-nachbildung.js) -
// läuft also auch dort, wo der echte Dienst nicht verfügbar ist (GitHub).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const umgebungDb = require('./hilfen/echte-datenbank').starten();
const W = umgebungDb.wurzel;
const settings = require(path.join(W, 'src/main/models/settings'));
const lizenz = require(path.join(W, 'src/main/services/lizenz'));
const invoices = require(path.join(W, 'src/main/models/invoices'));
const { renderInvoicePdf } = require(path.join(W, 'src/main/services/invoice-pdf'));
const { erstelleBackup } = require(path.join(W, 'src/main/services/backup'));
const { geraetAusRohId } = require(path.join(W, 'src/main/services/aktivierung-format'));
const nachbildung = require('./hilfen/aktivierung-nachbildung');
const { anlegen } = require('./hilfen/beispieldaten');

const TAG = 24 * 60 * 60 * 1000;
const u = lizenz._umgebung;
let dienst;
let schluessel;
let beispiel;

function frisch({ tageSeitInstallation }) {
    for (const k of ['lizenz_schluessel', 'lizenz_aktivierung_token', 'lizenz_aktivierung_frist_ab', 'lizenz_letzte_pruefung', 'lizenz_widerruf']) {
        settings.setWert(k, null);
    }
    settings.setWert('lizenz_installiert_am', new Date(Date.now() - tageSeitInstallation * TAG).toISOString());
}

before(async () => {
    beispiel = anlegen(W);
    schluessel = nachbildung.testSchluessel(W);
    dienst = await nachbildung.starten(W, schluessel);
    u.lizenzPublicKeyPem = schluessel.lizenzPublicPem;
    u.aktivierungPublicKeyPem = schluessel.aktivierungPublicPem;
    u.aktivierungUrl = dienst.url;
    u.fetch = fetch;
});

after(async () => {
    await dienst.schliessen();
    umgebungDb.aufraeumen();
});

beforeEach(() => {
    u.geraetKennung = () => geraetAusRohId('rechner-a');
});

test('Öffentliche Schlüssel im Programm unverändert - bereits verkaufte Lizenzen bleiben gültig', () => {
    // Zeilenenden vereinheitlichen (Git kann unter Windows CRLF auschecken)
    const quelle = fs.readFileSync(path.join(W, 'src/main/services/lizenz.js'), 'utf8').replace(/\r\n/g, '\n');
    const pem = (name) => quelle.match(new RegExp(`const ${name} = \`([^\`]+)\``))[1];
    const kurz = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
    // Werte zum Stand 0.9.2 (Lizenzen seit 14.09.2026, Aktivierung seit 0.6.0)
    assert.strictEqual(kurz(pem('ED25519_PUBLIC_KEY_PEM')), kurz(`-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEALPcGLoht1nfw4DxdOMu2fGbf/jH2Ay7D9vpjnpXeSLY=
-----END PUBLIC KEY-----
`));
    assert.strictEqual(kurz(pem('AKTIVIERUNG_PUBLIC_KEY_PEM')), kurz(`-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAxKSkaCRYOgSofWL+dvEUgjc9QUeIVEQR2WIf+9sdk0Y=
-----END PUBLIC KEY-----
`));
    assert.match(quelle, /const AKTIVIERUNG_URL = 'https:\/\/lizenz\.ap-services-online\.de';/);
});

test('Testphase: alles freigeschaltet, Hinweis kennt die verbleibenden Tage', () => {
    frisch({ tageSeitInstallation: 25 });
    const st = lizenz.lizenzstatus();
    assert.strictEqual(st.grund, 'testzeitraum');
    assert.strictEqual(st.tageVerbleibend, 5);
    assert.doesNotThrow(() => lizenz.requireLizenz());
});

test('Nach der Testphase: Bearbeiten gesperrt (Nur-Lese-Modus), Lesen, PDF und Datensicherung weiter möglich', async () => {
    frisch({ tageSeitInstallation: 31 });
    assert.strictEqual(lizenz.lizenzstatus().grund, 'abgelaufen');
    assert.throws(() => lizenz.requireLizenz(), /Nur-Lese-Modus: .*ansehen, drucken, exportieren und sichern/);
    // Lesen
    assert.strictEqual(invoices.list().length, 3);
    // PDF-Export einer vorhandenen Rechnung
    const pdf = path.join(umgebungDb.ordner, 'nurlesen.pdf');
    await renderInvoicePdf(beispiel.rechnungen[0].id, pdf);
    assert.ok(fs.statSync(pdf).size > 1000);
    // Datensicherung
    const sicherung = path.join(umgebungDb.ordner, 'nurlesen.apbackup');
    erstelleBackup(sicherung);
    assert.ok(fs.statSync(sicherung).size > 1000);
});

test('IPC: im Nur-Lese-Modus bleiben Lesen, Export, Druck, Sicherung und Datenablage erreichbar; Anlegen/Ändern ist gesperrt', () => {
    const quelle = fs.readFileSync(path.join(W, 'src/main/ipc/register.js'), 'utf8');
    const art = {};
    for (const [, fn, kanal] of quelle.matchAll(/(handle|handleAuth|handleGeschuetzt)\('([^']+)'/g)) art[kanal] = fn;
    const offen = ['invoices:list', 'invoices:get', 'invoices:exportPdf', 'invoices:previewPdf', 'invoices:print',
        'invoices:exportSteuerberaterCsv', 'belege:list', 'belege:exportPdf', 'belege:print', 'mahnungen:exportPdf',
        'customers:list', 'search:global', 'backup:erstellen', 'backup:wiederherstellen', 'datenablage:status',
        'datenablage:wechseln', 'lizenz:status', 'lizenz:einloesen', 'lizenz:kaufen', 'eRechnung:lesen', 'chat:support'];
    for (const kanal of offen) {
        assert.ok(art[kanal], `${kanal} fehlt`);
        assert.notStrictEqual(art[kanal], 'handleGeschuetzt', `${kanal} muss im Nur-Lese-Modus erreichbar bleiben`);
    }
    const gesperrt = ['invoices:create', 'invoices:update', 'invoices:finalisieren', 'invoices:remove', 'customers:create',
        'customers:update', 'belege:create', 'mahnungen:create', 'artikel:create', 'profiles:update', 'invoices:sendEmail'];
    for (const kanal of gesperrt) assert.strictEqual(art[kanal], 'handleGeschuetzt', `${kanal} muss die Lizenz prüfen`);
});

test('Gekaufter Schlüssel: Aktivierung beim Dienst, danach offline freigeschaltet, Kaufseite über HTTPS', async () => {
    frisch({ tageSeitInstallation: 40 });
    const { schluessel: text } = schluessel.neueLizenz();
    assert.strictEqual(await lizenz.schluesselEinloesen(text), true);
    assert.strictEqual(lizenz.lizenzstatus().grund, 'lizenziert');
    assert.doesNotThrow(() => lizenz.requireLizenz());
    u.fetch = async () => { throw new TypeError('fetch failed'); };
    assert.strictEqual(lizenz.lizenzstatus().grund, 'lizenziert', 'offline weiter frei');
    u.fetch = fetch;
    assert.match(lizenz.KAUF_URL, /^https:\/\/ap-services-online\.de\//);
});

test('Datenbank auf denselben Computer kopiert (z. B. Wechsel zur Store-Version): Lizenz gilt weiter; anderer Computer: Aktivierung nötig', async () => {
    frisch({ tageSeitInstallation: 40 });
    const { schluessel: text } = schluessel.neueLizenz();
    await lizenz.schluesselEinloesen(text);
    // gleiche Gerätekennung (Store- und Direktdownload-Version lesen dieselbe MachineGuid)
    assert.strictEqual(lizenz.lizenzstatus().grund, 'lizenziert');
    // anderer Computer
    u.geraetKennung = () => geraetAusRohId('rechner-b');
    assert.strictEqual(lizenz.lizenzstatus().grund, 'aktivierung_noetig');
    assert.throws(() => lizenz.requireLizenz(), /Nur-Lese-Modus/);
    await assert.rejects(lizenz.gespeichertenSchluesselAktivieren(), /bereits auf einem anderen Computer/);
    assert.strictEqual(invoices.list().length, 3, 'Daten unangetastet');
});

test('Gesperrte Lizenz: Nur-Lese-Modus, Daten bleiben erhalten', async () => {
    frisch({ tageSeitInstallation: 40 });
    const lizenzNeu = schluessel.neueLizenz();
    await lizenz.schluesselEinloesen(lizenzNeu.schluessel);
    dienst.sperren(lizenzNeu.serial);
    settings.setWert('lizenz_letzte_pruefung', new Date(Date.now() - 8 * TAG).toISOString());
    await lizenz.hintergrundAbgleich();
    assert.strictEqual(lizenz.lizenzstatus().grund, 'gesperrt');
    assert.throws(() => lizenz.requireLizenz(), /Nur-Lese-Modus: Dieser Lizenzschlüssel wurde gesperrt/);
    assert.strictEqual(invoices.list().length, 3);
});
