// Chat (ab 0.9.0) - Verbindung zum Dienst ap-chat auf dem AP-Server.
//
// Zwei Bereiche:
//   - Support-Chat mit AP Services: für alle (auch Testversion). Nachrichten gehen über einen
//     Telegram-Bot an den Betreiber - daher NICHT Ende-zu-Ende-verschlüsselt (steht so in der
//     Einwilligung, die vor der ersten Nachricht abgefragt wird).
//   - Chat unter Nutzern: nur Vollversion und nur mit Einwilligung („im Chat sichtbar sein“).
//     Nachrichten und Rechnungen werden in der App Ende-zu-Ende verschlüsselt (chat-krypto.js);
//     der Server kann sie nicht lesen und löscht sie nach der Zustellung.
//
// Datenschutz: Ohne Nutzung (keine Einwilligung erteilt) baut dieses Modul keine Verbindung auf.
// Verbindung nur über HTTPS (Ausnahme: Testserver auf 127.0.0.1). Der Zugangsschlüssel und der
// private Chat-Schlüssel werden - wenn möglich - mit der sicheren Speicherung des Betriebssystems
// verschlüsselt abgelegt.
const fs = require('fs');
const path = require('path');
const settings = require('../models/settings');
const profiles = require('../models/profiles');
const invoices = require('../models/invoices');
const { getDb } = require('../db');
const secretStorage = require('./secret-storage');
const krypto = require('./chat-krypto');
const lizenz = require('./lizenz');

const STANDARD_URL = 'https://chat.ap-services-online.de';
const TIMEOUT_MS = 20000;
const TIMEOUT_UPLOAD_MS = 90000;
const MAX_DATEI = 5 * 1024 * 1024;
const MAX_TEXT = 4000;

// Müssen zu EINWILLIGUNG_CHAT / EINWILLIGUNG_SUPPORT im Server (ap-chat/server.js) passen.
const EINWILLIGUNG_CHAT_VERSION = '2026-12-chat-v1';
const EINWILLIGUNG_SUPPORT_VERSION = '2026-12-support-v1';
const EINWILLIGUNG_CHAT_TEXT =
    'Ich willige ein, dass der angegebene Name und Ort im AP Chat anderen Nutzern der Vollversion des ' +
    'AP Rechnungstools angezeigt werden, damit sie mir Nachrichten und Rechnungen schicken können. ' +
    'Nachrichten und Rechnungen werden Ende-zu-Ende verschlüsselt: AP Services kann ihren Inhalt nicht ' +
    'lesen. Der Server speichert verschlüsselte Nachrichten nur bis zur Zustellung, höchstens 30 Tage. ' +
    'Ich kann die Einwilligung jederzeit widerrufen, indem ich den Haken entferne; mein Eintrag und noch ' +
    'nicht zugestellte Nachrichten werden dann sofort gelöscht. Weitere Informationen: ' +
    'ap-services-online.de/datenschutz.';
const EINWILLIGUNG_SUPPORT_TEXT =
    'Ich willige ein, dass meine Nachrichten an den Support zusammen mit dem angegebenen Namen auf dem ' +
    'Server von AP Services gespeichert (höchstens 12 Monate) und über den Messenger Telegram an ' +
    'AP Services weitergeleitet werden. Telegram ist ein Anbieter außerhalb der EU (Vereinigte Arabische ' +
    'Emirate); für dieses Land gibt es keinen Angemessenheitsbeschluss der EU, es kann daher ein geringeres ' +
    'Datenschutzniveau bestehen, und die Nachrichten sind dort nicht Ende-zu-Ende verschlüsselt. Bitte schicken ' +
    'Sie deshalb keine sensiblen Daten (z. B. ' +
    'Passwörter oder Bankdaten) über den Support-Chat. Die Einwilligung kann ich jederzeit widerrufen ' +
    '(Einstellungen → Chat → Meine Chat-Daten löschen).';

const VOLLVERSION_TEXT = 'Nur in der Vollversion: Der Chat mit anderen Nutzern ist in der Vollversion enthalten. ' +
    'Mit einem Produktschlüssel (Einstellungen → Produktschlüssel) wird er sofort freigeschaltet. ' +
    'Den Support erreichen Sie auch in der Testversion.';

const FEHLERTEXTE = {
    zu_viele_anfragen: 'Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.',
    einwilligung_fehlt: 'Bitte zuerst die Einwilligung bestätigen.',
    nur_vollversion: VOLLVERSION_TEXT,
    token_ungueltig: 'Die Vollversion konnte nicht bestätigt werden. Bitte wenden Sie sich an den Support.',
    keine_teilnahme: 'Bitte zuerst in den Einstellungen unter „Chat“ den Chat mit anderen Nutzern einschalten.',
    empfaenger_unbekannt: 'Dieser Nutzer ist im Chat nicht mehr erreichbar.',
    blockiert: 'Die Nachricht kann nicht zugestellt werden.',
    postfach_voll: 'Das Postfach des Empfängers ist voll. Bitte später erneut versuchen.',
    gesperrt: 'Der Zugang zum Chat wurde gesperrt. Bitte wenden Sie sich per E-Mail an AP Services.',
    zu_gross: 'Die Datei ist zu groß.',
    'pflichtfeld:name': 'Bitte einen Namen angeben.',
    'zu_lang:name': 'Der Name ist zu lang.',
    'zu_lang:ort': 'Der Ort ist zu lang.',
    'zu_lang:text': 'Die Nachricht ist zu lang.',
    'pflichtfeld:text': 'Bitte eine Nachricht eingeben.',
    name_reserviert: 'Dieser Name ist nicht erlaubt (Namen mit „AP Services“, „Support“ oder „Admin“ sind reserviert).'
};

const S = {
    installation: 'chat_installation',
    privat: 'chat_privat',
    teilnahme: 'chat_teilnahme',
    support: 'chat_support_einwilligung',
    supportLetzte: 'chat_support_letzte'
};

// Für Tests und die Browser-Vorschau austauschbar.
const umgebung = {
    url: process.env.AP_CHAT_URL || STANDARD_URL,
    fetch: null,
    vollversionToken: () => lizenz.chatToken(),
    istVollversion: () => lizenz.istVollversion(),
    appVersion: () => {
        try {
            return require('electron').app.getVersion();
        } catch {
            return '';
        }
    }
};

function basisUrl() {
    const url = new URL(umgebung.url);
    const lokal = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    if (url.protocol !== 'https:' && !(lokal && url.protocol === 'http:')) {
        throw new Error('Der Chat darf nur über eine verschlüsselte Verbindung (HTTPS) angesprochen werden.');
    }
    return umgebung.url.replace(/\/$/, '');
}

function standardFetch(url, optionen) {
    const electron = require('electron');
    return electron.net && electron.net.fetch ? electron.net.fetch(url, optionen) : fetch(url, optionen);
}

// --- Geheimnisse lokal ablegen -----------------------------------------------

function sicherVerfuegbar() {
    try {
        return secretStorage.verschluesselungVerfuegbar();
    } catch {
        return false;
    }
}

function geheimLesen(schluessel) {
    const wert = settings.getWert(schluessel);
    if (!wert) return null;
    if (wert.startsWith('klar:')) return wert.slice(5);
    try {
        return secretStorage.entschluesseln(wert.replace(/^enc:/, ''));
    } catch {
        return null;
    }
}

function geheimSpeichern(schluessel, wert) {
    settings.setWert(schluessel, wert == null ? null
        : sicherVerfuegbar() ? `enc:${secretStorage.verschluesseln(wert)}` : `klar:${wert}`);
}

function jsonEinstellung(schluessel) {
    try {
        return JSON.parse(settings.getWert(schluessel) || 'null');
    } catch {
        return null;
    }
}

// --- Anfragen an den Server ----------------------------------------------------

async function rohAnfrage(methode, pfad, { body, schluessel, timeout = TIMEOUT_MS } = {}) {
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (schluessel) headers.Authorization = `Bearer ${schluessel}`;
    let antwort;
    try {
        antwort = await (umgebung.fetch || standardFetch)(`${basisUrl()}${pfad}`, {
            method: methode,
            headers,
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(timeout)
        });
    } catch (err) {
        if (err.message && err.message.includes('HTTPS')) throw err;
        const fehler = new Error('Der Chat ist gerade nicht erreichbar. Bitte Internetverbindung prüfen.');
        fehler.code = 'offline';
        throw fehler;
    }
    let daten = {};
    try {
        daten = await antwort.json();
    } catch {
        // leere Antwort - unten über den Status behandelt
    }
    if (!antwort.ok) {
        const fehler = new Error(FEHLERTEXTE[daten.fehler] || 'Der Chat-Server hat die Anfrage abgelehnt.');
        fehler.code = daten.fehler || `http_${antwort.status}`;
        throw fehler;
    }
    return daten;
}

async function installationsSchluessel() {
    let schluessel = geheimLesen(S.installation);
    if (!schluessel) {
        schluessel = (await rohAnfrage('POST', '/api/v1/installation')).schluessel;
        geheimSpeichern(S.installation, schluessel);
    }
    return schluessel;
}

// Mit Zugangsschlüssel; kennt der Server ihn nicht mehr (z.B. Daten gelöscht), einmal neu anmelden.
async function anfrage(methode, pfad, optionen = {}) {
    try {
        return await rohAnfrage(methode, pfad, { ...optionen, schluessel: await installationsSchluessel() });
    } catch (err) {
        if (err.code !== 'nicht_angemeldet') throw err;
        geheimSpeichern(S.installation, null);
        return rohAnfrage(methode, pfad, { ...optionen, schluessel: await installationsSchluessel() });
    }
}

// --- Vollversion und Teilnahme -------------------------------------------------

function vollversionsFehler() {
    const fehler = new Error(VOLLVERSION_TEXT);
    fehler.code = 'nur_vollversion';
    return fehler;
}

async function vollversionMelden() {
    const token = umgebung.vollversionToken();
    if (!token) {
        if (umgebung.istVollversion()) {
            throw new Error('Für den Chat muss Ihre Lizenz einmal online aktiviert sein. Bitte den Produktschlüssel unter ' +
                'Einstellungen → Produktschlüssel erneut eingeben oder den Support kontaktieren.');
        }
        throw vollversionsFehler();
    }
    await anfrage('POST', '/api/v1/vollversion', { body: { token } });
}

function eigenesSchluesselpaar() {
    let privat = geheimLesen(S.privat);
    if (!privat) {
        privat = krypto.schluesselpaarErzeugen().privateKey;
        geheimSpeichern(S.privat, privat);
    }
    return { privat, oeffentlich: krypto.oeffentlichAusPrivat(privat) };
}

function namensVorschlag() {
    const p = profiles.list()[0];
    return p ? { name: p.briefkopf_name || p.name || '', ort: p.ort || '' } : { name: '', ort: '' };
}

function teilnahme() {
    return jsonEinstellung(S.teilnahme) || { aktiv: false, name: '', ort: '' };
}

function supportEinwilligung() {
    const e = jsonEinstellung(S.support);
    return Boolean(e && e.version === EINWILLIGUNG_SUPPORT_VERSION);
}

function einstellungen() {
    const t = teilnahme();
    const vorschlag = namensVorschlag();
    return {
        vollversion: umgebung.istVollversion(),
        chatMoeglich: Boolean(umgebung.vollversionToken()),
        teilnahme: { aktiv: Boolean(t.aktiv), name: t.name || vorschlag.name, ort: t.ort || vorschlag.ort },
        supportEinwilligung: supportEinwilligung(),
        texte: { chat: EINWILLIGUNG_CHAT_TEXT, support: EINWILLIGUNG_SUPPORT_TEXT, vollversion: VOLLVERSION_TEXT }
    };
}

async function teilnahmeSpeichern({ aktiv, name, ort, einwilligung }) {
    if (!aktiv) {
        if (teilnahme().aktiv && geheimLesen(S.installation)) {
            await anfrage('DELETE', '/api/v1/teilnahme');
        }
        settings.setWert(S.teilnahme, JSON.stringify({ ...teilnahme(), aktiv: false }));
        return einstellungen();
    }
    if (einwilligung !== true) throw new Error(FEHLERTEXTE.einwilligung_fehlt);
    await vollversionMelden();
    const { oeffentlich } = eigenesSchluesselpaar();
    const r = await anfrage('PUT', '/api/v1/teilnahme', {
        body: { name, ort, publicKey: oeffentlich, einwilligung: { erteilt: true, version: EINWILLIGUNG_CHAT_VERSION } }
    });
    settings.setWert(S.teilnahme, JSON.stringify({
        aktiv: true, id: r.teilnahme.id, name: r.teilnahme.name, ort: r.teilnahme.ort,
        version: EINWILLIGUNG_CHAT_VERSION, am: new Date().toISOString()
    }));
    return einstellungen();
}

function teilnahmeNoetig() {
    if (!umgebung.istVollversion()) throw vollversionsFehler();
    if (!teilnahme().aktiv) throw new Error(FEHLERTEXTE.keine_teilnahme);
}

// Bei Antwort "nur_vollversion"/"keine_teilnahme" (z.B. Lizenz auf neuem Rechner angemeldet)
// einmal Vollversion und Teilnahme neu melden und wiederholen.
async function mitTeilnahme(fn) {
    try {
        return await fn();
    } catch (err) {
        if (!['nur_vollversion', 'keine_teilnahme'].includes(err.code)) throw err;
        const t = teilnahme();
        await teilnahmeSpeichern({ aktiv: true, name: t.name, ort: t.ort, einwilligung: true });
        return fn();
    }
}

// --- Kontakte -------------------------------------------------------------------

function kontaktMerken({ id, name, ort, publicKey }) {
    getDb().prepare(`
        INSERT INTO chat_kontakte (id, name, ort, public_key) VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, ort = excluded.ort, public_key = excluded.public_key
    `).run(id, String(name || '').slice(0, 100), String(ort || '').slice(0, 80), publicKey);
}

function kontakt(id) {
    return getDb().prepare('SELECT * FROM chat_kontakte WHERE id = ?').get(id);
}

async function teilnehmerSuchen(q) {
    teilnahmeNoetig();
    const r = await mitTeilnahme(() => anfrage('GET', `/api/v1/teilnehmer?q=${encodeURIComponent(String(q || '').slice(0, 100))}`));
    return r.teilnehmer.map((t) => {
        const bekannt = kontakt(t.id);
        return { id: t.id, name: t.name, ort: t.ort, publicKey: t.publicKey, blockiert: Boolean(bekannt && bekannt.blockiert) };
    });
}

// --- Nachrichten senden --------------------------------------------------------

async function verschluesseltSenden(kontaktId, inhalt, lokal) {
    teilnahmeNoetig();
    const k = kontakt(kontaktId);
    if (!k) throw new Error('Unbekannter Kontakt.');
    if (k.blockiert) throw new Error('Dieser Kontakt ist blockiert. Bitte zuerst die Blockierung aufheben.');
    const { privat, oeffentlich } = eigenesSchluesselpaar();
    const chiffre = krypto.verschluesseln(inhalt, privat, oeffentlich, k.public_key);
    const r = await mitTeilnahme(() => anfrage('POST', '/api/v1/nachrichten', {
        body: { an: kontaktId, chiffre }, timeout: inhalt.datei ? TIMEOUT_UPLOAD_MS : TIMEOUT_MS
    }));
    const zeit = new Date().toISOString();
    const info = getDb().prepare(`
        INSERT INTO chat_nachrichten (server_id, kontakt_id, richtung, art, text, datei_name, datei, rechnungsnummer, zeit, gelesen)
        VALUES (?, ?, 'aus', ?, ?, ?, ?, ?, ?, 1)
    `).run(r.id, kontaktId, inhalt.kopf.art, inhalt.kopf.text || '', lokal.dateiName || null, inhalt.datei || null,
        lokal.rechnungsnummer || null, zeit);
    getDb().prepare('UPDATE chat_kontakte SET zuletzt = ? WHERE id = ?').run(zeit, kontaktId);
    return { id: info.lastInsertRowid, zeit };
}

function textPruefen(text, pflicht = true) {
    const t = String(text || '').trim();
    if (pflicht && !t) throw new Error(FEHLERTEXTE['pflichtfeld:text']);
    if (t.length > MAX_TEXT) throw new Error(FEHLERTEXTE['zu_lang:text']);
    return t;
}

function nachrichtSenden(kontaktId, text) {
    return verschluesseltSenden(kontaktId, { kopf: { art: 'text', text: textPruefen(text) } }, {});
}

// Schickt eine abgeschlossene Rechnung als E-Rechnung (ZUGFeRD-PDF). renderInvoicePdfFn wird
// übergeben (wie beim E-Mail-Versand), damit dieses Modul invoice-pdf.js nicht selbst lädt.
async function rechnungSenden(kontaktId, invoiceId, text, renderInvoicePdfFn) {
    teilnahmeNoetig();
    const invoice = invoices.get(invoiceId);
    if (!invoice) throw new Error('Rechnung nicht gefunden.');
    if (invoice.status !== 'finalisiert') {
        throw new Error('Nur abgeschlossene Rechnungen können verschickt werden. Bitte die Rechnung zuerst abschließen.');
    }
    const dateiName = `Rechnung_${invoice.rechnungsnummer.replace(/[^\w.-]/g, '_')}.pdf`;
    const tempPfad = path.join(require('electron').app.getPath('temp'), `chat-${Date.now()}-${dateiName}`);
    let datei;
    try {
        await renderInvoicePdfFn(invoiceId, tempPfad, { eRechnung: true });
        datei = fs.readFileSync(tempPfad);
    } finally {
        fs.rmSync(tempPfad, { force: true });
    }
    if (datei.length > MAX_DATEI) throw new Error(FEHLERTEXTE.zu_gross);
    const kopf = {
        art: 'rechnung', text: textPruefen(text, false), dateiname: dateiName,
        rechnungsnummer: invoice.rechnungsnummer, betrag: invoice.summen.brutto
    };
    return verschluesseltSenden(kontaktId, { kopf, datei }, { dateiName, rechnungsnummer: invoice.rechnungsnummer });
}

// --- Abholen (regelmäßig vom Hauptprozess aufgerufen) --------------------------

// Nur wer eine Online-Funktion des Chats nutzt, wird verbunden.
function aktiv() {
    return Boolean(geheimLesen(S.installation)) && (teilnahme().aktiv || supportEinwilligung());
}

// Dateiname vom Absender: nur harmlose Zeichen, immer .pdf (nie z.B. .exe)
function sichererPdfName(name) {
    const basis = String(name || 'Rechnung').replace(/\.pdf$/i, '').replace(/[^\w-]/g, '_').replace(/^[_.-]+/, '').slice(0, 90);
    return `${basis || 'Rechnung'}.pdf`;
}

function nachrichtEinordnen(n) {
    const db = getDb();
    if (db.prepare('SELECT 1 FROM chat_nachrichten WHERE server_id = ?').get(n.id)) return null;
    let k = kontakt(n.von);
    if (k && k.blockiert) return null;
    // Schlüssel des Absenders: bekannter Kontakt, sonst die Angabe des Servers (neuer Kontakt).
    // Passt der Schlüssel nicht, schlägt die Entschlüsselung fehl und die Nachricht wird verworfen.
    const absenderKey = (k && k.public_key) || (n.absender && n.absender.publicKey);
    if (!absenderKey) return null;
    const { privat, oeffentlich } = eigenesSchluesselpaar();
    let inhalt;
    try {
        inhalt = krypto.entschluesseln(n.chiffre, privat, oeffentlich, absenderKey);
    } catch {
        // Hat der Absender einen neuen Schlüssel (neu eingerichtet), mit dem aktuellen probieren
        if (!n.absender || n.absender.publicKey === absenderKey) return null;
        try {
            inhalt = krypto.entschluesseln(n.chiffre, privat, oeffentlich, n.absender.publicKey);
        } catch {
            return null;
        }
    }
    if (n.absender) kontaktMerken({ id: n.von, ...n.absender });
    k = kontakt(n.von);
    const kopf = inhalt.kopf || {};
    // Als Rechnung nur echte PDF-Dateien annehmen (andere Anhänge werden verworfen)
    const istPdf = inhalt.datei && inhalt.datei.length <= MAX_DATEI && inhalt.datei.subarray(0, 5).toString('latin1') === '%PDF-';
    const art = kopf.art === 'rechnung' && istPdf ? 'rechnung' : 'text';
    const zeit = typeof n.zeit === 'string' ? n.zeit : new Date().toISOString();
    db.prepare(`
        INSERT INTO chat_nachrichten (server_id, kontakt_id, richtung, art, text, datei_name, datei, rechnungsnummer, zeit)
        VALUES (?, ?, 'ein', ?, ?, ?, ?, ?, ?)
    `).run(n.id, n.von, art, String(kopf.text || '').slice(0, MAX_TEXT),
        art === 'rechnung' ? sichererPdfName(kopf.dateiname) : null,
        art === 'rechnung' ? inhalt.datei : null,
        art === 'rechnung' ? String(kopf.rechnungsnummer || '').slice(0, 50) : null, zeit);
    db.prepare('UPDATE chat_kontakte SET zuletzt = ? WHERE id = ?').run(zeit, n.von);
    return { von: k.name, art };
}

async function abholen() {
    const ergebnis = { chat: [], support: 0 };
    if (!aktiv()) return ergebnis;
    for (let runde = 0; runde < 5; runde++) {
        const letzte = settings.getWert(S.supportLetzte) || '';
        const r = await anfrage('GET', `/api/v1/neu?support=${encodeURIComponent(letzte)}`, { timeout: TIMEOUT_UPLOAD_MS });
        const quittung = [];
        for (const n of r.nachrichten || []) {
            const neu = teilnahme().aktiv ? nachrichtEinordnen(n) : null;
            if (neu) ergebnis.chat.push(neu);
            quittung.push(n.id); // auch Unlesbares/Blockiertes quittieren, damit es nicht ewig liegt
        }
        if (quittung.length) await anfrage('POST', '/api/v1/quittung', { body: { ids: quittung } });
        const db = getDb();
        for (const s of r.support || []) {
            const info = db.prepare(`
                INSERT OR IGNORE INTO support_nachrichten (server_id, von, text, zeit, gelesen) VALUES (?, ?, ?, ?, ?)
            `).run(s.id, s.von === 'admin' ? 'admin' : 'nutzer', String(s.text).slice(0, MAX_TEXT), s.zeit, s.von === 'admin' ? 0 : 1);
            if (info.changes && s.von === 'admin') ergebnis.support++;
            settings.setWert(S.supportLetzte, s.id);
        }
        if (!r.mehr) break;
    }
    return ergebnis;
}

// --- Support ---------------------------------------------------------------------

async function supportSenden(text, { einwilligung } = {}) {
    if (einwilligung === true) {
        settings.setWert(S.support, JSON.stringify({ version: EINWILLIGUNG_SUPPORT_VERSION, am: new Date().toISOString() }));
    }
    if (!supportEinwilligung()) throw new Error(FEHLERTEXTE.einwilligung_fehlt);
    const t = textPruefen(text);
    const t2 = teilnahme();
    const name = (t2.aktiv && t2.name) || namensVorschlag().name;
    const r = await anfrage('POST', '/api/v1/support', {
        body: { text: t, name, appVersion: umgebung.appVersion(), einwilligung: { erteilt: true, version: EINWILLIGUNG_SUPPORT_VERSION } }
    });
    getDb().prepare('INSERT OR IGNORE INTO support_nachrichten (server_id, von, text, zeit, gelesen) VALUES (?, \'nutzer\', ?, ?, 1)')
        .run(r.id, t, r.zeit);
    return { id: r.id, zeit: r.zeit };
}

function supportVerlauf() {
    const db = getDb();
    db.prepare('UPDATE support_nachrichten SET gelesen = 1 WHERE gelesen = 0').run();
    return db.prepare('SELECT id, von, text, zeit FROM support_nachrichten ORDER BY zeit, id').all();
}

// --- Übersicht und Verlauf ---------------------------------------------------------

function unterhaltungen() {
    const db = getDb();
    const support = db.prepare(`
        SELECT (SELECT text FROM support_nachrichten ORDER BY zeit DESC, id DESC LIMIT 1) AS letzte,
               (SELECT zeit FROM support_nachrichten ORDER BY zeit DESC, id DESC LIMIT 1) AS zeit,
               (SELECT COUNT(*) FROM support_nachrichten WHERE gelesen = 0) AS ungelesen
    `).get();
    const kontakte = db.prepare(`
        SELECT k.id, k.name, k.ort, k.blockiert, k.zuletzt,
               (SELECT CASE WHEN n.art = 'rechnung' THEN 'Rechnung ' || COALESCE(n.rechnungsnummer, '') ELSE n.text END
                  FROM chat_nachrichten n WHERE n.kontakt_id = k.id ORDER BY n.id DESC LIMIT 1) AS letzte,
               (SELECT COUNT(*) FROM chat_nachrichten n WHERE n.kontakt_id = k.id AND n.gelesen = 0) AS ungelesen
        FROM chat_kontakte k
        WHERE EXISTS (SELECT 1 FROM chat_nachrichten n WHERE n.kontakt_id = k.id) OR k.zuletzt IS NOT NULL
        ORDER BY k.zuletzt DESC
    `).all();
    return { support, kontakte };
}

function verlauf(kontaktId) {
    const db = getDb();
    db.prepare('UPDATE chat_nachrichten SET gelesen = 1 WHERE kontakt_id = ? AND gelesen = 0').run(kontaktId);
    const k = kontakt(kontaktId);
    return {
        kontakt: k ? { id: k.id, name: k.name, ort: k.ort, blockiert: Boolean(k.blockiert) } : null,
        nachrichten: db.prepare(`
            SELECT id, richtung, art, text, datei_name, rechnungsnummer, zeit, (datei IS NOT NULL) AS hat_datei
            FROM chat_nachrichten WHERE kontakt_id = ? ORDER BY id
        `).all(kontaktId)
    };
}

// Neuen Kontakt aus der Teilnehmersuche übernehmen, damit man ihm schreiben kann.
function kontaktAnlegen(t) {
    if (!t || typeof t.id !== 'string' || typeof t.publicKey !== 'string') throw new Error('Unbekannter Kontakt.');
    kontaktMerken(t);
    getDb().prepare('UPDATE chat_kontakte SET zuletzt = COALESCE(zuletzt, ?) WHERE id = ?').run(new Date().toISOString(), t.id);
    return verlauf(t.id);
}

function datei(nachrichtId) {
    const n = getDb().prepare('SELECT datei_name, datei FROM chat_nachrichten WHERE id = ?').get(nachrichtId);
    if (!n || !n.datei) throw new Error('Datei nicht gefunden.');
    return { name: n.datei_name || 'Rechnung.pdf', inhalt: n.datei };
}

function ungelesen() {
    const db = getDb();
    return db.prepare('SELECT COUNT(*) AS n FROM chat_nachrichten WHERE gelesen = 0').get().n +
        db.prepare('SELECT COUNT(*) AS n FROM support_nachrichten WHERE gelesen = 0').get().n;
}

async function blockieren(kontaktId, blockiert) {
    teilnahmeNoetig();
    if (!kontakt(kontaktId)) throw new Error('Unbekannter Kontakt.');
    await mitTeilnahme(() => anfrage('POST', '/api/v1/blockieren', { body: { id: kontaktId, blockiert: Boolean(blockiert) } }));
    getDb().prepare('UPDATE chat_kontakte SET blockiert = ? WHERE id = ?').run(blockiert ? 1 : 0, kontaktId);
    return verlauf(kontaktId);
}

async function melden(kontaktId, grund) {
    teilnahmeNoetig();
    const g = String(grund || '').trim();
    if (!g) throw new Error('Bitte kurz angeben, was vorgefallen ist.');
    await mitTeilnahme(() => anfrage('POST', '/api/v1/melden', { body: { id: kontaktId, grund: g.slice(0, 1000) } }));
    return { gemeldet: true };
}

// Löscht alle Daten dieser Installation auf dem Chat-Server (Eintrag, offene Nachrichten,
// Support-Verlauf) und widerruft die Einwilligungen. Der Verlauf in der App bleibt erhalten.
async function serverDatenLoeschen() {
    if (geheimLesen(S.installation)) await rohAnfrage('DELETE', '/api/v1/installation', { schluessel: geheimLesen(S.installation) });
    geheimSpeichern(S.installation, null);
    settings.setWert(S.teilnahme, JSON.stringify({ ...teilnahme(), aktiv: false }));
    settings.setWert(S.support, null);
    settings.setWert(S.supportLetzte, null);
    return einstellungen();
}

module.exports = {
    einstellungen,
    teilnahmeSpeichern,
    teilnehmerSuchen,
    kontaktAnlegen,
    nachrichtSenden,
    rechnungSenden,
    abholen,
    aktiv,
    supportSenden,
    supportVerlauf,
    unterhaltungen,
    verlauf,
    datei,
    ungelesen,
    blockieren,
    melden,
    serverDatenLoeschen,
    VOLLVERSION_TEXT,
    _umgebung: umgebung
};
