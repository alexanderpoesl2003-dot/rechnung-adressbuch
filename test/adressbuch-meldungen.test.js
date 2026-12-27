// Melden und Ausblenden im Online-Adressbuch (Microsoft-Store-Richtlinie 11.12):
// src/main/services/online-adressbuch.js gegen den ECHTEN Adressbuch-Dienst mit Meldefunktion
// (ap-adressbuch, POST /api/v1/meldung, Moderation per Kommandozeile). Fehlt dem Dienst die
// Meldefunktion noch (nicht eingespielt), werden diese Tests übersprungen; der Rückfallweg per
// E-Mail wird immer geprüft.
// Pfad zum Dienst: AP_ADRESSBUCH_PROJEKT oder ../ap-adressbuch
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const WURZEL = path.join(__dirname, '..');
const DIENST = process.env.AP_ADRESSBUCH_PROJEKT || path.join(WURZEL, '..', 'ap-adressbuch');
const serverDatei = path.join(DIENST, 'server.js');
const mitMeldungen = fs.existsSync(serverDatei) && fs.readFileSync(serverDatei, 'utf8').includes("'POST /api/v1/meldung'");
const optionen = { skip: mitMeldungen ? false : `Adressbuch-Dienst mit Meldefunktion nicht gefunden (${DIENST})` };
const PORT = 26087;
const URL_DIENST = `http://127.0.0.1:${PORT}`;

function ersetzen(relativ, exports) {
    const pfad = require.resolve(path.join(WURZEL, relativ));
    const m = new Module(pfad);
    m.filename = pfad;
    m.loaded = true;
    m.exports = exports;
    require.cache[pfad] = m;
}

const installationen = { a: new Map(), b: new Map(), c: new Map(), d: new Map() };
let speicher = installationen.a;
const ALS = (name) => { speicher = installationen[name]; };
ersetzen('src/main/models/settings', {
    getWert: (k) => (speicher.has(k) ? speicher.get(k) : null),
    setWert: (k, v) => (v == null ? speicher.delete(k) : speicher.set(k, v))
});
ersetzen('src/main/models/customers', { list: () => [], create: (d) => d });
ersetzen('src/main/models/profiles', { list: () => [{ name: 'Test', plz: '84347' }] });
ersetzen('src/main/services/secret-storage', {
    verschluesselungVerfuegbar: () => false,
    verschluesseln: () => { throw new Error('nicht verfügbar'); },
    entschluesseln: () => { throw new Error('nicht verfügbar'); }
});

const adressbuch = require(path.join(WURZEL, 'src/main/services/online-adressbuch'));
adressbuch.umgebung.url = URL_DIENST;
adressbuch.umgebung.fetch = (url, opt) => fetch(url, opt);
const geoeffnet = [];
adressbuch.umgebung.mailOeffnen = async (adresse) => { geoeffnet.push(adresse); };

let datenOrdner;
let dienst;
const umgebungDienst = () => ({ ...process.env, PORT: String(PORT), DATA_DIR: datenOrdner, MAIL_MODUS: 'testpostfach', OEFFENTLICHE_URL: URL_DIENST, BETREIBER_EMAIL: 'betreiber@ap.example' });
const postfach = () => JSON.parse(fs.readFileSync(path.join(datenOrdner, 'testpostfach.json'), 'utf8'));
const verwaltung = (...args) => spawnSync(process.execPath, [serverDatei, ...args], { env: umgebungDienst(), encoding: 'utf8' }).stdout;

before(async () => {
    if (!mitMeldungen) return;
    datenOrdner = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-adressbuch-meldung-'));
    dienst = spawn(process.execPath, [serverDatei], { env: umgebungDienst(), stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((resolve, reject) => {
        dienst.stdout.on('data', (d) => { if (String(d).includes('läuft')) resolve(); });
        dienst.on('exit', (code) => reject(new Error(`Dienst beendet (${code})`)));
    });
    // Installation A veröffentlicht einen Eintrag und bestätigt ihn
    ALS('a');
    await adressbuch.speichern({ name: 'Spamhof', strasse: 'Weg 1', plz: '84347', ort: 'Pfarrkirchen', email: 'spam@hof.example' }, true);
    const link = /bestaetigen\?t=([A-Za-z0-9_-]+)/.exec(postfach()[0].text)[1];
    assert.strictEqual((await fetch(`${URL_DIENST}/bestaetigen?t=${link}`)).status, 200);
});

after(() => {
    if (!mitMeldungen) return;
    dienst.kill();
    fs.rmSync(datenOrdner, { recursive: true, force: true });
});

let treffer;

test('Melden: Meldung landet beim Betreiber, doppelte Meldung derselben Installation zählt nicht', optionen, async () => {
    ALS('b');
    [treffer] = (await adressbuch.suche('Spamhof')).treffer;
    assert.ok(treffer && treffer.id);
    const erg = await adressbuch.melden(treffer, 'missbrauch', 'Schickt Werbung');
    assert.deepStrictEqual(erg, { gemeldet: true, weg: 'server', bereits: false });
    const mail = postfach()[0];
    assert.strictEqual(mail.an, 'betreiber@ap.example');
    assert.match(mail.text, /Missbrauch, Werbung oder Belästigung/);
    assert.match(mail.text, /Schickt Werbung/);
    assert.match(mail.text, new RegExp(treffer.id));
    assert.strictEqual((await adressbuch.melden(treffer, 'falsch', '')).bereits, true);
    assert.match(verwaltung('--meldungen'), /Spamhof/);
});

test('Melden: eigener Eintrag und fehlender Grund werden abgelehnt', optionen, async () => {
    ALS('a');
    const eigener = { ...treffer };
    await assert.rejects(adressbuch.melden(eigener, 'falsch', ''), /eigenen Eintrag/);
    await assert.rejects(adressbuch.melden(eigener, 'gibtsnicht', ''), /Grund/);
});

test('Drei Meldungen verschiedener Nutzer: Eintrag bis zur Prüfung ausgeblendet, Inhaber erfährt es', optionen, async () => {
    for (const wer of ['c', 'd']) {
        ALS(wer);
        await adressbuch.melden(treffer, 'fremd', '');
    }
    ALS('b');
    assert.deepStrictEqual((await adressbuch.suche('Spamhof')).treffer, []);
    ALS('a');
    assert.strictEqual((await adressbuch.status()).eintrag.moderation, 'pruefung');
});

test('Moderation per Kommandozeile: freigeben und sperren', optionen, async () => {
    assert.match(verwaltung('--freigeben', treffer.id), /freigegeben/);
    ALS('b');
    assert.strictEqual((await adressbuch.suche('Spamhof')).treffer.length, 1);
    assert.match(verwaltung('--sperren', treffer.id), /gesperrt/);
    assert.deepStrictEqual((await adressbuch.suche('Spamhof')).treffer, []);
    ALS('a');
    assert.strictEqual((await adressbuch.status()).eintrag.moderation, 'gesperrt');
    // Speichert der Inhaber erneut, bleibt die Sperre bestehen
    await adressbuch.speichern({ name: 'Spamhof', strasse: 'Weg 2', plz: '84347', ort: 'Pfarrkirchen', email: 'spam@hof.example' }, true);
    assert.strictEqual((await adressbuch.status()).eintrag.moderation, 'gesperrt');
    assert.match(verwaltung('--meldungen'), /Keine offenen Meldungen/);
    verwaltung('--freigeben', treffer.id);
});

test('Ausblenden: Eintrag erscheint nur für mich nicht mehr, wieder einblenden möglich', optionen, async () => {
    ALS('b');
    assert.strictEqual((await adressbuch.suche('Spamhof')).treffer.length, 1);
    adressbuch.ausblenden(treffer.id, true);
    const erg = await adressbuch.suche('Spamhof');
    assert.deepStrictEqual(erg.treffer, []);
    assert.strictEqual(erg.ausgeblendet, 1);
    ALS('c');
    assert.strictEqual((await adressbuch.suche('Spamhof')).treffer.length, 1, 'andere Nutzer unberührt');
    ALS('b');
    adressbuch.ausblenden(null, false);
    assert.strictEqual((await adressbuch.suche('Spamhof')).treffer.length, 1);
});

test('Rückfallweg: älterer Dienst ohne Meldefunktion -> vorbereitete E-Mail an AP Services', async () => {
    const vorher = adressbuch.umgebung.fetch;
    adressbuch.umgebung.fetch = async (url) => {
        if (String(url).endsWith('/api/v1/installation')) return new Response(JSON.stringify({ schluessel: `${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}.${'a'.repeat(43)}` }), { status: 201 });
        return new Response(JSON.stringify({ fehler: 'nicht_gefunden' }), { status: 404 });
    };
    try {
        ALS('d');
        speicher.clear();
        const erg = await adressbuch.melden({ id: 'abc-123', name: 'Hof', plz: '84347', ort: 'Pfarrkirchen' }, 'falsch', 'Adresse stimmt nicht');
        assert.deepStrictEqual(erg, { gemeldet: true, weg: 'email' });
        const adresse = geoeffnet.pop();
        assert.match(adresse, /^mailto:ap-handel@gmx\.de\?subject=/);
        assert.match(decodeURIComponent(adresse), /abc-123/);
        assert.match(decodeURIComponent(adresse), /Adresse stimmt nicht/);
    } finally {
        adressbuch.umgebung.fetch = vorher;
    }
});
