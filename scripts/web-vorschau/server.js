// Browser-Vorschau des AP Rechnungstools - NUR zum Ansehen/Testen neuer Funktionen.
//
// Startet die echte Programmlogik (src/main, gleiche Datenbank-Logik und IPC-Handler)
// in normalem Node.js statt Electron und liefert die unveränderte Oberfläche
// (src/renderer) an den Browser. Electron-Funktionen werden durch einfache
// Platzhalter ersetzt (keine Dateidialoge, kein echter Druck, kein Mailprogramm,
// keine Verschlüsselung über den Schlüsselbund).
//
//   VORSCHAU_PORT=5085 VORSCHAU_HOSTS=192.168.178.90,10.10.10.1 VORSCHAU_PASSWORT=… \
//   AP_ADRESSBUCH_URL=http://127.0.0.1:5086 node scripts/web-vorschau/server.js
//
// Chat: AP_CHAT_URL=http://127.0.0.1:5093 (Test-Chat-Server, ap-chat mit AP_TESTMODUS=1) und
// VORSCHAU_CHAT_SCHLUESSEL=<privater Test-Aktivierungsschlüssel, PEM> - dann gilt die Vorschau
// als Vollversion und kann mit anderen Test-Nutzern chatten.
//
// Daten liegen in VORSCHAU_DATEN (Standard ~/rechnung-vorschau-daten), nie in der echten App.
const Module = require('module');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const WURZEL = path.resolve(__dirname, '..', '..');
const RENDERER = path.join(WURZEL, 'src', 'renderer');
const DATEN = path.resolve(process.env.VORSCHAU_DATEN || path.join(os.homedir(), 'rechnung-vorschau-daten'));
const TEMP = path.join(DATEN, 'tmp');
const PORT = Number(process.env.VORSCHAU_PORT || 5085);
const HOSTS = (process.env.VORSCHAU_HOSTS || '127.0.0.1').split(',');
const PASSWORT = process.env.VORSCHAU_PASSWORT || '';
const ADRESSBUCH = (process.env.AP_ADRESSBUCH_URL || 'http://127.0.0.1:5086').replace(/\/$/, '');
const ADRESSBUCH_DATEN = process.env.ADRESSBUCH_DATEN || '';
const pkg = require(path.join(WURZEL, 'package.json'));
fs.mkdirSync(TEMP, { recursive: true });

// --- Platzhalter für Electron ------------------------------------------------

const handler = new Map();
let letztePdf = null;
let letzteDatei = null;
let letzterLink = null;
const electronErsatz = {
    app: {
        getPath: (name) => (name === 'temp' ? TEMP : DATEN),
        getVersion: () => pkg.version,
        getAppPath: () => WURZEL,
        getName: () => pkg.name,
        relaunch() {},
        exit() {}
    },
    ipcMain: { handle: (kanal, fn) => handler.set(kanal, fn), on: () => {} },
    dialog: {
        // Nur Ordnerwahl (Sammel-Export E-Rechnung): neuer Ordner im Vorschau-Temp
        showOpenDialog: async (o = {}) => {
            if (!(o.properties || []).includes('openDirectory')) return { canceled: true, filePaths: [] };
            const ordner = path.join(TEMP, `ordner-${Date.now()}`);
            fs.mkdirSync(ordner, { recursive: true });
            return { canceled: false, filePaths: [ordner] };
        },
        // Speichern landet im Vorschau-Temp und wird danach im Browser geöffnet
        showSaveDialog: async (o = {}) => ({ canceled: false, filePath: path.join(TEMP, `${Date.now()}-${path.basename(o.defaultPath || 'datei')}`) }),
        showMessageBox: async () => ({ response: 0 })
    },
    shell: {
        showItemInFolder(p) { letzteDatei = p; },
        openExternal: async (url) => { letzterLink = url; },
        openPath: async () => ''
    },
    // Nur Vorschau: keine echte Verschlüsselung
    safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (t) => Buffer.from(`vorschau:${t}`),
        decryptString: (b) => b.toString().replace(/^vorschau:/, '')
    },
    net: null,
    BrowserWindow: class {}
};
const ersatzModule = {
    [path.join(WURZEL, 'src', 'main', 'updater.js')]: {
        checkForUpdates() {},
        checkForUpdatesManuell: async () => ({ hinweis: 'In der Browser-Vorschau nicht verfügbar.' })
    },
    [path.join(WURZEL, 'src', 'main', 'pdf-fenster.js')]: {
        oeffneVorschauFenster: (pdfPfad) => { letztePdf = pdfPfad; },
        druckePdf: async (pdfPfad) => { letztePdf = pdfPfad; }
    }
};
const originalLaden = Module._load;
Module._load = function laden(anfrage, eltern, istHaupt) {
    if (anfrage === 'electron') return electronErsatz;
    if (eltern && anfrage.startsWith('.')) {
        const voll = Module._resolveFilename(anfrage, eltern);
        if (ersatzModule[voll]) return ersatzModule[voll];
    }
    return originalLaden.call(this, anfrage, eltern, istHaupt);
};

process.env.AP_CHAT_URL = process.env.AP_CHAT_URL || 'http://127.0.0.1:5093'; // nie der echte Chat-Server
const { initDatabase } = require(path.join(WURZEL, 'src', 'main', 'db'));
const { registerIpcHandlers } = require(path.join(WURZEL, 'src', 'main', 'ipc', 'register'));
const settings = require(path.join(WURZEL, 'src', 'main', 'models', 'settings'));
initDatabase();
registerIpcHandlers();
require('./testdaten').anlegen(WURZEL);

// Vorschau als Vollversion für den Chat (Token mit Test-Schlüssel, passt nur zum Test-Chat-Server)
if (process.env.VORSCHAU_CHAT_SCHLUESSEL) {
    const crypto = require('crypto');
    const { tokenPayloadErstellen, tokenSignieren } = require(path.join(WURZEL, 'src', 'main', 'services', 'aktivierung-format'));
    const lizenz = require(path.join(WURZEL, 'src', 'main', 'services', 'lizenz'));
    const chat = require(path.join(WURZEL, 'src', 'main', 'services', 'chat'));
    const schluessel = crypto.createPrivateKey(fs.readFileSync(process.env.VORSCHAU_CHAT_SCHLUESSEL));
    const token = tokenSignieren(tokenPayloadErstellen({ serial: 900001, geraet: 'f'.repeat(32) }), schluessel);
    lizenz.istVollversion = () => true;
    chat._umgebung.istVollversion = () => true;
    chat._umgebung.vollversionToken = () => token;
}

// Vorschau-Schalter: Start als Neuinstallation vortäuschen (siehe /vorschau/modus)
const statusOriginal = handler.get('neuigkeiten:status');
handler.set('neuigkeiten:status', async (e) => {
    const antwort = await statusOriginal(e);
    if (antwort.ok && settings.getWert('vorschau_neuinstallation') === '1') {
        antwort.data.neuinstallation = true;
        settings.setWert('vorschau_neuinstallation', null);
    }
    return antwort;
});

// --- Brücke im Browser (ersetzt preload.js) ---------------------------------

const preload = fs.readFileSync(path.join(WURZEL, 'src', 'preload', 'preload.js'), 'utf8');
const bruecke = `// Browser-Vorschau: ersetzt preload.js (Electron-IPC -> HTTP)
(function () {
    // Meldungen: im Browser die normalen alert/confirm-Fenster
    var nativAlert = window.alert.bind(window);
    var nativConfirm = window.confirm.bind(window);
    function require() {
        return {
            contextBridge: { exposeInMainWorld: function (k, v) { window[k] = v; } },
            ipcRenderer: {
                on: function () {},
                removeListener: function () {},
                sendSync: function (kanal, text) {
                    if (kanal === 'meldung:bestaetigen') return nativConfirm(text);
                    nativAlert(text);
                    return true;
                },
                invoke: async function (kanal) {
                    var args = Array.prototype.slice.call(arguments, 1);
                    var r = await fetch('ipc/' + encodeURIComponent(kanal), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
                    var antwort = await r.json();
                    if (antwort.ok && antwort.data && antwort.data.vorschauPdf) window.open('vorschau/pdf?d=' + encodeURIComponent(antwort.data.vorschauPdf), '_blank');
                    if (antwort.ok && antwort.data && antwort.data.vorschauDatei) window.open('vorschau/datei?d=' + encodeURIComponent(antwort.data.vorschauDatei), '_blank');
                    if (antwort.ok && antwort.data && antwort.data.vorschauHinweis) alert(antwort.data.vorschauHinweis);
                    return antwort;
                }
            }
        };
    }
${preload}
})();
`;

const NICHT_IN_VORSCHAU = /:(exportPdf|exportSteuerberaterCsv|importCsv|chooseLogo|erstellen|auswaehlenUndValidieren|autoVerzeichnisWaehlen|sendEmail)$/;

async function ipcAusfuehren(kanal, args) {
    const fn = handler.get(kanal);
    if (!fn) return { ok: false, error: `Unbekannte Funktion: ${kanal}` };
    if (NICHT_IN_VORSCHAU.test(kanal) || kanal === 'backup:erstellen') {
        return { ok: false, error: 'Diese Funktion (Dateien speichern/öffnen, E-Mail) ist in der Browser-Vorschau nicht verfügbar – in der echten App schon.' };
    }
    letztePdf = null;
    letzteDatei = null;
    letzterLink = null;
    const antwort = await fn({}, ...args);
    if (antwort.ok && letztePdf) {
        antwort.data = { ...(antwort.data || {}), vorschauPdf: path.basename(letztePdf) };
    }
    if (antwort.ok && letzteDatei && path.dirname(letzteDatei) === TEMP) {
        antwort.data = { ...(antwort.data || {}), vorschauDatei: path.basename(letzteDatei) };
    }
    if (antwort.ok && letzterLink) {
        antwort.data = { vorschauHinweis: `In der echten App wird jetzt geöffnet:\n${letzterLink}` };
    }
    return antwort;
}

// --- HTTP --------------------------------------------------------------------

const TYPEN = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.pdf': 'application/pdf' };

function senden(res, status, inhalt, typ = 'text/plain; charset=utf-8', extra = {}) {
    res.writeHead(status, { 'Content-Type': typ, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(inhalt);
}

function angemeldet(req) {
    if (!PASSWORT) return true;
    const m = /^Basic (.+)$/.exec(req.headers.authorization || '');
    if (!m) return false;
    const [, pw] = Buffer.from(m[1], 'base64').toString().split(/:(.*)/s);
    const a = crypto.createHash('sha256').update(pw || '').digest();
    const b = crypto.createHash('sha256').update(PASSWORT).digest();
    return crypto.timingSafeEqual(a, b);
}

function body(req) {
    return new Promise((resolve, reject) => {
        let roh = '';
        req.on('data', (t) => { roh += t; if (roh.length > 30e6) reject(new Error('zu groß')); });
        req.on('end', () => resolve(roh));
        req.on('error', reject);
    });
}

const VORSCHAU_LEISTE = `
<div id="vorschau-leiste" style="position:fixed;bottom:0;left:0;right:0;z-index:900;background:#fffbeb;border-top:1px solid #fcd34d;color:#78350f;font:12px system-ui,sans-serif;padding:6px 12px;display:flex;gap:14px;align-items:center;flex-wrap:wrap">
  <b>Testversion im Browser</b>
  <span>E-Mail-Versand und Druck nur in der echten App. Gespeicherte E-Rechnungen öffnen sich in einem neuen Tab.</span>
  <a href="vorschau/modus?m=neu">Als Neuinstallation starten</a>
  <a href="vorschau/modus?m=update">Als Update von 0.6.1 starten</a>
  <a href="test-postfach" target="_blank">Test-Postfach (Bestätigungsmails)</a>
</div>`;

function indexHtml() {
    let html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
    html = html.replace('<script src="js/helpers.js"></script>', '<script src="vorschau-bruecke.js"></script>\n    <script src="js/helpers.js"></script>');
    return html.replace('</body>', `${VORSCHAU_LEISTE}\n</body>`);
}

function postfachHtml() {
    const datei = ADRESSBUCH_DATEN && path.join(ADRESSBUCH_DATEN, 'testpostfach.json');
    let mails = [];
    try { mails = JSON.parse(fs.readFileSync(datei, 'utf8')); } catch { /* noch leer */ }
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const verlinken = (s) => esc(s).replace(/https:\/\/adressbuch\.ap-services-online\.de\//g, 'adressbuch/').replace(/(adressbuch\/[^\s]+)/g, (u) => `<a href="${u}" target="_blank">${u}</a>`);
    return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>Test-Postfach</title>
<style>body{font-family:system-ui,sans-serif;background:#f4f5f7;margin:0;padding:24px}main{max-width:820px;margin:auto}
.mail{background:#fff;border-radius:8px;padding:16px 20px;margin-bottom:14px;box-shadow:0 1px 4px rgba(0,0,0,.08)}
pre{white-space:pre-wrap;font:13px/1.5 system-ui,sans-serif}.kopf{color:#667085;font-size:12px}</style></head>
<body><main><h1>Test-Postfach</h1><p>Hier landen in der Testversion die E-Mails des Online-Adressbuchs, statt verschickt zu werden. Seite neu laden für neue Mails.</p>
${mails.length ? mails.map((m) => `<div class="mail"><div class="kopf">An: ${esc(m.an)} · ${new Date(m.zeit).toLocaleString('de-DE')}</div><h3>${esc(m.betreff)}</h3><pre>${verlinken(m.text)}</pre></div>`).join('') : '<p><i>Noch keine Mails.</i></p>'}
</main></body></html>`;
}

function weiterleiten(req, res, pfad) {
    const ziel = new URL(ADRESSBUCH + pfad);
    const p = http.request(ziel, { method: req.method, headers: { 'content-type': req.headers['content-type'] || '', 'x-real-ip': req.socket.remoteAddress } }, (antwort) => {
        res.writeHead(antwort.statusCode, antwort.headers);
        antwort.pipe(res);
    });
    p.on('error', () => senden(res, 502, 'Adressbuch-Testserver nicht erreichbar'));
    req.pipe(p);
}

async function bearbeiten(req, res) {
    if (!angemeldet(req)) {
        return senden(res, 401, 'Anmeldung erforderlich', 'text/plain; charset=utf-8', { 'WWW-Authenticate': 'Basic realm="AP Rechnungstool Testversion", charset="UTF-8"' });
    }
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;

    if (req.method === 'POST' && p.startsWith('/ipc/')) {
        let args;
        try { args = JSON.parse(await body(req) || '[]'); } catch { return senden(res, 400, 'ungültig'); }
        const antwort = await ipcAusfuehren(decodeURIComponent(p.slice(5)), Array.isArray(args) ? args : []);
        return senden(res, 200, JSON.stringify(antwort), 'application/json; charset=utf-8');
    }
    if (p.startsWith('/adressbuch/')) return weiterleiten(req, res, p.slice('/adressbuch'.length) + url.search);
    if (p === '/' || p === '/index.html') return senden(res, 200, indexHtml(), TYPEN['.html']);
    if (p === '/vorschau-bruecke.js') return senden(res, 200, bruecke, TYPEN['.js']);
    if (p === '/test-postfach') return senden(res, 200, postfachHtml(), TYPEN['.html']);
    if (p === '/vorschau/modus') {
        settings.setWert('zuletzt_gesehene_version', url.searchParams.get('m') === 'update' ? '0.6.1' : null);
        settings.setWert('vorschau_neuinstallation', url.searchParams.get('m') === 'neu' ? '1' : null);
        return senden(res, 302, '', 'text/plain', { Location: '../#/dashboard' });
    }
    if (p === '/vorschau/pdf') {
        const name = path.basename(url.searchParams.get('d') || '');
        const datei = path.join(TEMP, name);
        if (!name.endsWith('.pdf') || !fs.existsSync(datei)) return senden(res, 404, 'nicht gefunden');
        return senden(res, 200, fs.readFileSync(datei), TYPEN['.pdf']);
    }
    if (p === '/vorschau/datei') {
        const name = path.basename(url.searchParams.get('d') || '');
        const datei = path.join(TEMP, name);
        if (!/\.(pdf|xml)$/.test(name) || !fs.existsSync(datei)) return senden(res, 404, 'nicht gefunden');
        return senden(res, 200, fs.readFileSync(datei), name.endsWith('.pdf') ? TYPEN['.pdf'] : 'text/plain; charset=utf-8');
    }
    // Statische Dateien der Oberfläche
    const datei = path.normalize(path.join(RENDERER, decodeURIComponent(p)));
    if (!datei.startsWith(RENDERER + path.sep) || !fs.existsSync(datei) || !fs.statSync(datei).isFile()) return senden(res, 404, 'nicht gefunden');
    return senden(res, 200, fs.readFileSync(datei), TYPEN[path.extname(datei)] || 'application/octet-stream');
}

for (const host of HOSTS) {
    http.createServer((req, res) => {
        bearbeiten(req, res).catch((err) => {
            console.error(err);
            senden(res, 500, 'Fehler in der Vorschau');
        });
    }).listen(PORT, host, () => console.log(`Vorschau: http://${host}:${PORT} (Daten: ${DATEN})`));
}
