// Tests für das Online-Adressbuch (src/main/services/online-adressbuch.js).
// Läuft mit plain Node (node --test test/), ohne Electron und ohne Datenbank:
// settings, customers, profiles und secret-storage werden durch einfache
// Ersatzmodule im Arbeitsspeicher ersetzt. Gegenstelle ist der ECHTE
// Adressbuch-Dienst (ap-adressbuch/server.js) mit eigenem Testdatenordner.
// Pfad zum Dienst: AP_ADRESSBUCH_PROJEKT oder ../ap-adressbuch
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const WURZEL = path.join(__dirname, '..');
const DIENST = process.env.AP_ADRESSBUCH_PROJEKT || path.join(WURZEL, '..', 'ap-adressbuch');
const vorhanden = fs.existsSync(path.join(DIENST, 'server.js'));
const optionen = { skip: vorhanden ? false : `Adressbuch-Dienst nicht gefunden (${DIENST})` };
const PORT = 26086;
const URL_DIENST = `http://127.0.0.1:${PORT}`;

// --- Ersatzmodule ------------------------------------------------------------
function ersetzen(relativ, exports) {
    const pfad = require.resolve(path.join(WURZEL, relativ));
    const m = new Module(pfad);
    m.filename = pfad;
    m.loaded = true;
    m.exports = exports;
    require.cache[pfad] = m;
}

// Je „Installation“ ein eigener Einstellungsspeicher, um mehrere Nutzer zu simulieren.
const installationen = { a: new Map(), b: new Map() };
let speicher = installationen.a;
const kunden = [];
ersetzen('src/main/models/settings', {
    getWert: (k) => (speicher.has(k) ? speicher.get(k) : null),
    setWert: (k, v) => (v == null ? speicher.delete(k) : speicher.set(k, v))
});
ersetzen('src/main/models/customers', {
    list: () => kunden.slice(),
    create: (d) => { const k = { id: kunden.length + 1, kundennummer: `K${kunden.length + 1}`, ...d }; kunden.push(k); return k; }
});
ersetzen('src/main/models/profiles', { list: () => [{ name: 'Test', plz: '84347' }] });
ersetzen('src/main/services/secret-storage', {
    verschluesselungVerfuegbar: () => false,
    verschluesseln: () => { throw new Error('nicht verfügbar'); },
    entschluesseln: () => { throw new Error('nicht verfügbar'); }
});

const adressbuch = require(path.join(WURZEL, 'src/main/services/online-adressbuch'));
adressbuch.umgebung.url = URL_DIENST;
let anfragen = 0;
adressbuch.umgebung.fetch = (url, opt) => { anfragen++; return fetch(url, opt); };

let datenOrdner;
let dienst;

before(async () => {
    if (!vorhanden) return;
    datenOrdner = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-adressbuch-test-'));
    dienst = spawn(process.execPath, [path.join(DIENST, 'server.js')], {
        env: { ...process.env, PORT: String(PORT), DATA_DIR: datenOrdner, MAIL_MODUS: 'testpostfach', OEFFENTLICHE_URL: URL_DIENST },
        stdio: ['ignore', 'pipe', 'inherit']
    });
    await new Promise((resolve, reject) => {
        dienst.stdout.on('data', (d) => { if (String(d).includes('läuft')) resolve(); });
        dienst.on('exit', (code) => reject(new Error(`Dienst beendet (${code})`)));
    });
});

after(() => {
    if (!vorhanden) return;
    dienst.kill();
    fs.rmSync(datenOrdner, { recursive: true, force: true });
});

const ALS = (name) => { speicher = installationen[name]; };
const DATEN = { name: 'Bergerhof', vorname: 'Lena', strasse: 'Hofweg 3', plz: '84347', ort: 'Pfarrkirchen', email: 'Lena@Bergerhof.example' };
const letzteMail = () => JSON.parse(fs.readFileSync(path.join(datenOrdner, 'testpostfach.json'), 'utf8'))[0];
const linkAus = (mail, art) => new RegExp(`${art}\\?t=([A-Za-z0-9_-]+)`).exec(mail.text)[1];

test('Status ohne bisherige Nutzung nimmt keinen Kontakt zum Server auf', optionen, async () => {
    ALS('a');
    const s = await adressbuch.status();
    assert.strictEqual(s.eintrag, null);
    assert.strictEqual(anfragen, 0);
    assert.ok(s.einwilligung.text.includes('widerrufen'));
});

test('Ohne Einwilligung wird nichts veröffentlicht', optionen, async () => {
    ALS('a');
    await assert.rejects(adressbuch.speichern(DATEN, false), /Einwilligung/);
    await assert.rejects(adressbuch.speichern(DATEN), /Einwilligung/);
    assert.strictEqual(anfragen, 0);
});

test('Eintrag ist erst nach Bestätigung per E-Mail auffindbar', optionen, async () => {
    ALS('a');
    const r = await adressbuch.speichern(DATEN, true);
    assert.strictEqual(r.eintrag.status, 'unbestaetigt');
    assert.strictEqual(r.bestaetigungsmail, true);
    assert.strictEqual(r.eintrag.daten.email, 'lena@bergerhof.example');
    assert.ok(speicher.get('online_adressbuch_schluessel').startsWith('klar:'));

    ALS('b');
    assert.deepStrictEqual((await adressbuch.suche('Berger')).treffer, []);

    const mail = letzteMail();
    assert.strictEqual(mail.an, 'lena@bergerhof.example');
    const antwort = await fetch(`${URL_DIENST}/bestaetigen?t=${linkAus(mail, 'bestaetigen')}`);
    assert.strictEqual(antwort.status, 200);
    // Link nur einmal verwendbar
    assert.strictEqual((await fetch(`${URL_DIENST}/bestaetigen?t=${linkAus(mail, 'bestaetigen')}`)).status, 404);

    const { treffer } = await adressbuch.suche('berger');
    assert.strictEqual(treffer.length, 1);
    assert.strictEqual(treffer[0].name, 'Bergerhof');
    assert.strictEqual(treffer[0].installation, undefined, 'keine internen Felder nach außen');

    ALS('a');
    assert.deepStrictEqual((await adressbuch.suche('berger')).treffer, [], 'eigener Eintrag erscheint nicht in der eigenen Suche');
    assert.strictEqual((await adressbuch.status()).eintrag.status, 'sichtbar');
});

test('Änderung der E-Mail-Adresse verlangt erneute Bestätigung, andere Änderungen nicht', optionen, async () => {
    ALS('a');
    let r = await adressbuch.speichern({ ...DATEN, telefon: '08561 1234' }, true);
    assert.strictEqual(r.eintrag.status, 'sichtbar');
    assert.strictEqual(r.bestaetigungsmail, false);
    r = await adressbuch.speichern({ ...DATEN, email: 'neu@bergerhof.example' }, true);
    assert.strictEqual(r.eintrag.status, 'unbestaetigt');
    ALS('b');
    assert.deepStrictEqual((await adressbuch.suche('berger')).treffer, []);
    await fetch(`${URL_DIENST}/bestaetigen?t=${linkAus(letzteMail(), 'bestaetigen')}`);
    assert.strictEqual((await adressbuch.suche('berger')).treffer.length, 1);
});

test('Ungültige Eingaben werden mit verständlicher Meldung abgelehnt', optionen, async () => {
    ALS('b');
    await assert.rejects(adressbuch.speichern({ ...DATEN, email: 'keine-mail' }, true), /E-Mail-Adresse ist ungültig/);
    await assert.rejects(adressbuch.speichern({ ...DATEN, ort: '' }, true), /Ort/);
    assert.deepStrictEqual((await adressbuch.suche('be')).treffer, [], 'unter 3 Zeichen keine Suche');
});

test('Übernehmen legt einen Kunden an, ein zweites Mal kein Duplikat', optionen, async () => {
    ALS('b');
    const [t] = (await adressbuch.suche('berger')).treffer;
    const erst = adressbuch.uebernehmen(t);
    assert.strictEqual(erst.neu, true);
    assert.strictEqual(erst.kunde.nachname_firma, 'Bergerhof');
    assert.ok(erst.kunde.kontakt.includes('neu@bergerhof.example'));
    const zweit = adressbuch.uebernehmen(t);
    assert.strictEqual(zweit.neu, false);
    assert.strictEqual(kunden.length, 1);
});

test('Löschlink löscht erst nach Bestätigung (POST), nicht beim bloßen Aufruf', optionen, async () => {
    ALS('b');
    await adressbuch.speichern({ ...DATEN, name: 'Gruberhof', email: 'gruber@hof.example' }, true);
    const mail = letzteMail();
    await fetch(`${URL_DIENST}/bestaetigen?t=${linkAus(mail, 'bestaetigen')}`);
    const t = linkAus(mail, 'loeschen');
    assert.strictEqual((await fetch(`${URL_DIENST}/loeschen?t=${t}`)).status, 200);
    ALS('a');
    assert.strictEqual((await adressbuch.suche('gruber')).treffer.length, 1, 'GET darf nicht löschen');
    const post = await fetch(`${URL_DIENST}/loeschen`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `t=${t}` });
    assert.strictEqual(post.status, 200);
    assert.strictEqual((await adressbuch.suche('gruber')).treffer.length, 0);
});

test('Widerruf in der App löscht den Eintrag sofort', optionen, async () => {
    ALS('a');
    assert.deepStrictEqual(await adressbuch.loeschen(), { geloescht: true });
    assert.strictEqual((await adressbuch.status()).eintrag, null);
    ALS('b');
    assert.deepStrictEqual((await adressbuch.suche('berger')).treffer, []);
});

test('Unbekannter Schlüssel wird automatisch ersetzt', optionen, async () => {
    ALS('a');
    speicher.set('online_adressbuch_schluessel', 'klar:00000000-0000-0000-0000-000000000000.' + 'x'.repeat(43));
    const s = await adressbuch.status();
    assert.strictEqual(s.eintrag, null);
    assert.notStrictEqual(speicher.get('online_adressbuch_schluessel').slice(5, 41), '00000000-0000-0000-0000-000000000000');
});

test('Server lehnt Anfragen ohne gültigen Schlüssel ab', optionen, async () => {
    assert.strictEqual((await fetch(`${URL_DIENST}/api/v1/suche?q=berger`)).status, 401);
    const r = await fetch(`${URL_DIENST}/api/v1/eintrag`, { headers: { Authorization: 'Bearer quatsch' } });
    assert.strictEqual(r.status, 401);
});

test('Unverschlüsseltes HTTP zu einem fremden Server wird verweigert', optionen, async () => {
    const vorher = adressbuch.umgebung.url;
    adressbuch.umgebung.url = 'http://adressbuch.example';
    try {
        await assert.rejects(adressbuch.suche('berger'), /HTTPS/);
    } finally {
        adressbuch.umgebung.url = vorher;
    }
});
