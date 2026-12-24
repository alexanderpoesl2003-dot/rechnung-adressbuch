// Ende-zu-Ende-Test für den Chat (src/main/services/chat.js) gegen den echten Chat-Server
// (Projekt ap-chat) im Testmodus. Jede Installation läuft in einem eigenen Prozess mit eigener
// frischer Datenbank (test/hilfen/chat-client.js) - so wie zwei Rechner.
// Pfad zum Dienst: AP_CHAT_PROJEKT oder ../ap-chat
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { fork } = require('child_process');

const WURZEL = path.join(__dirname, '..');
const DIENST = process.env.AP_CHAT_PROJEKT || path.join(WURZEL, '..', 'ap-chat');
const vorhanden = fs.existsSync(path.join(DIENST, 'server.js'));
const { tokenPayloadErstellen, tokenSignieren } = require(path.join(WURZEL, 'src/main/services/aktivierung-format'));

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-chat-e2e-'));
const aktivierung = crypto.generateKeyPairSync('ed25519');
const tg = { gesendet: [], updates: [], id: 500 };
let tgServer;
let server;
let dienst;
let url;
const clients = [];

function token(serial) {
    return tokenSignieren(tokenPayloadErstellen({ serial, geraet: crypto.randomBytes(16).toString('hex') }), aktivierung.privateKey);
}

// Startet eine simulierte Installation; liefert eine Funktion für Aufrufe in chat.js
function installation(chatToken) {
    const kind = fork(path.join(__dirname, 'hilfen', 'chat-client.js'), [], {
        env: { ...process.env, AP_CHAT_URL: url, CHAT_TOKEN: chatToken || '' },
        stdio: ['ignore', 'ignore', 'inherit', 'ipc']
    });
    clients.push(kind);
    let nr = 0;
    const offen = new Map();
    let bereit;
    const istBereit = new Promise((r) => { bereit = r; });
    kind.on('message', (m) => {
        if (m.bereit) return bereit();
        const p = offen.get(m.nr);
        offen.delete(m.nr);
        if (m.fehler) {
            const err = new Error(m.fehler);
            err.code = m.code;
            p.reject(err);
        } else p.resolve(m.ergebnis);
    });
    const aufruf = async (fn, ...args) => {
        await istBereit;
        return new Promise((resolve, reject) => {
            offen.set(++nr, { resolve, reject });
            kind.send({ nr, fn, args });
        });
    };
    return aufruf;
}

before(async () => {
    if (!vorhanden) return;
    tgServer = http.createServer((req, res) => {
        let roh = '';
        req.on('data', (t) => { roh += t; });
        req.on('end', () => {
            res.setHeader('Content-Type', 'application/json');
            if (req.url.endsWith('/sendMessage')) {
                const id = tg.id++;
                tg.gesendet.push({ ...JSON.parse(roh), message_id: id });
                return res.end(JSON.stringify({ ok: true, result: { message_id: id } }));
            }
            res.end(JSON.stringify({ ok: true, result: tg.updates.splice(0) }));
        });
    });
    await new Promise((r) => tgServer.listen(0, '127.0.0.1', r));
    Object.assign(process.env, {
        DATA_DIR,
        AP_TESTMODUS: '1',
        AKTIVIERUNG_PUBLIC_KEY_PEM: aktivierung.publicKey.export({ type: 'spki', format: 'pem' }),
        TELEGRAM_API: `http://127.0.0.1:${tgServer.address().port}`
    });
    fs.writeFileSync(path.join(DATA_DIR, 'telegram.json'), JSON.stringify({ token: '1:test', adminChatId: 99 }));
    dienst = require(path.join(DIENST, 'server.js'));
    server = dienst.serverErstellen();
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
    for (const k of clients) k.disconnect();
    if (server) server.close();
    if (tgServer) tgServer.close();
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

const optionen = { skip: vorhanden ? false : `Chat-Dienst nicht gefunden (${DIENST})` };
const einschalten = (inst, name) => inst('teilnahmeSpeichern', { aktiv: true, name, ort: 'Pfarrkirchen', einwilligung: true });

test('Ohne Nutzung keine Verbindung zum Server', optionen, async () => {
    const neu = installation(token(1));
    await neu('abholen');
    await neu('einstellungen');
    assert.strictEqual(await neu('anfragen'), 0);
});

test('Testversion: Support ja, Chat unter Nutzern nein', optionen, async () => {
    const test = installation(null);
    await assert.rejects(test('supportSenden', 'Hallo'), /Einwilligung/);
    await assert.rejects(einschalten(test, 'Test'), /Nur in der Vollversion/);
    await assert.rejects(test('teilnehmerSuchen', ''), /Nur in der Vollversion/);
    tg.gesendet.length = 0;
    await test('supportSenden', 'Wie geht der Export?', { einwilligung: true });
    assert.match(tg.gesendet[0].text, /Testversion · App 0\.9\.0[\s\S]*Wie geht der Export\?/);

    // Betreiber antwortet in Telegram -> kommt in der App an
    tg.updates.push({ update_id: 1, message: { message_id: 800, chat: { id: 99 }, text: 'Über Einstellungen.', reply_to_message: { message_id: tg.gesendet[0].message_id } } });
    await dienst.telegram.abholen();
    const r = await test('abholen');
    assert.strictEqual(r.support, 1);
    assert.strictEqual(await test('ungelesen'), 1);
    assert.deepStrictEqual((await test('supportVerlauf')).map((m) => [m.von, m.text]), [['nutzer', 'Wie geht der Export?'], ['admin', 'Über Einstellungen.']]);
    assert.strictEqual(await test('ungelesen'), 0);
});

test('Zwei Nutzer: Nachricht Ende-zu-Ende verschlüsselt, Server kennt den Inhalt nicht', optionen, async () => {
    const anna = installation(token(10));
    const bernd = installation(token(11));
    await einschalten(anna, 'Biohof Anna');
    await einschalten(bernd, 'Metzgerei Bernd');
    const treffer = await anna('teilnehmerSuchen', 'bernd');
    assert.deepStrictEqual(treffer.map((t) => t.name), ['Metzgerei Bernd']);
    await anna('kontaktAnlegen', treffer[0]);
    await anna('nachrichtSenden', treffer[0].id, 'Geheim: Lieferung Freitag 7 Uhr');

    // Auf dem Server steht der Text nirgends
    const alles = fs.readdirSync(path.join(DATA_DIR, 'post')).map((f) => fs.readFileSync(path.join(DATA_DIR, 'post', f), 'utf8')).join()
        + fs.readFileSync(path.join(DATA_DIR, 'nachrichten.json'), 'utf8');
    assert.ok(!alles.includes('Geheim') && !alles.includes('Freitag'));

    const r = await bernd('abholen');
    assert.deepStrictEqual(r.chat, [{ von: 'Biohof Anna', art: 'text' }]);
    const { kontakte } = await bernd('unterhaltungen');
    assert.deepStrictEqual(kontakte.map((k) => [k.name, k.ungelesen, k.letzte]), [['Biohof Anna', 1, 'Geheim: Lieferung Freitag 7 Uhr']]);
    const v = await bernd('verlauf', kontakte[0].id);
    assert.deepStrictEqual(v.nachrichten.map((n) => [n.richtung, n.text]), [['ein', 'Geheim: Lieferung Freitag 7 Uhr']]);
    // Nach der Zustellung ist sie auf dem Server gelöscht
    assert.deepStrictEqual(fs.readdirSync(path.join(DATA_DIR, 'post')), []);

    // Antwort zurück
    await bernd('nachrichtSenden', kontakte[0].id, 'Passt!');
    await anna('abholen');
    const va = await anna('verlauf', treffer[0].id);
    assert.deepStrictEqual(va.nachrichten.map((n) => [n.richtung, n.text]), [['aus', 'Geheim: Lieferung Freitag 7 Uhr'], ['ein', 'Passt!']]);
});

test('Rechnung als E-Rechnung schicken: kommt lesbar an, eigene Rechnungsdaten unverändert', optionen, async () => {
    const anna = installation(token(20));
    const bernd = installation(token(21));
    await einschalten(anna, 'Anna Rechnung');
    await einschalten(bernd, 'Bernd Rechnung');
    const [b] = await anna('teilnehmerSuchen', 'Bernd Rechnung');
    await anna('kontaktAnlegen', b);
    const rechnung = await anna('rechnungAnlegen');
    const vorher = await anna('tabellen');
    await anna('rechnungSenden', b.id, rechnung.id, 'Anbei die Rechnung');
    assert.strictEqual(await anna('tabellen'), vorher);

    await bernd('abholen');
    const { kontakte } = await bernd('unterhaltungen');
    const v = await bernd('verlauf', kontakte[0].id);
    assert.strictEqual(v.nachrichten[0].art, 'rechnung');
    assert.strictEqual(v.nachrichten[0].rechnungsnummer, rechnung.rechnungsnummer);
    assert.strictEqual(v.nachrichten[0].text, 'Anbei die Rechnung');
    const gelesen = await bernd('dateiLesen', v.nachrichten[0].id);
    assert.strictEqual(gelesen.nummer, rechnung.rechnungsnummer);
    assert.strictEqual(gelesen.summen.brutto, rechnung.summen.brutto);
});

test('Blockieren und Melden', optionen, async () => {
    const anna = installation(token(30));
    const bernd = installation(token(31));
    await einschalten(anna, 'Anna Block');
    await einschalten(bernd, 'Bernd Block');
    const [b] = await anna('teilnehmerSuchen', 'Bernd Block');
    await anna('kontaktAnlegen', b);
    await anna('nachrichtSenden', b.id, 'Werbung!');
    await bernd('abholen');
    const annaId = (await bernd('unterhaltungen')).kontakte[0].id;
    await bernd('blockieren', annaId, true);
    await assert.rejects(anna('nachrichtSenden', b.id, 'Noch mehr Werbung'), /nicht zugestellt/);
    tg.gesendet.length = 0;
    await bernd('melden', annaId, 'Schickt Werbung');
    assert.match(tg.gesendet[0].text, /Meldung im Chat[\s\S]*Anna Block[\s\S]*Schickt Werbung/);
    await bernd('blockieren', annaId, false);
    await anna('nachrichtSenden', b.id, 'Entschuldigung');
    assert.deepStrictEqual((await bernd('abholen')).chat, [{ von: 'Anna Block', art: 'text' }]);
});

test('Haken entfernen: nicht mehr auffindbar; Daten auf dem Server löschen', optionen, async () => {
    const anna = installation(token(40));
    const bernd = installation(token(41));
    await einschalten(anna, 'Anna Weg');
    await einschalten(bernd, 'Bernd Bleibt');
    await anna('teilnahmeSpeichern', { aktiv: false });
    assert.deepStrictEqual(await bernd('teilnehmerSuchen', 'Anna Weg'), []);
    await anna('supportSenden', 'Bitte löschen', { einwilligung: true });
    const e = await anna('serverDatenLoeschen');
    assert.strictEqual(e.supportEinwilligung, false);
    assert.ok(!fs.readFileSync(path.join(DATA_DIR, 'support.json'), 'utf8').includes('Bitte löschen'));
    // Danach baut die App keine Verbindung mehr auf
    const vorher = await anna('anfragen');
    await anna('abholen');
    assert.strictEqual(await anna('anfragen'), vorher);
});
