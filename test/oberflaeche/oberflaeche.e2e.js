// Oberflächentest mit der ECHTEN App (Electron) über Playwright - `npm run test:oberflaeche`.
// Bedient die Oberfläche wie ein Nutzer und macht Bildschirmfotos (Ordner AP_BILDER, Standard
// test/oberflaeche/bilder). Daten liegen in einem eigenen Ordner (--user-data-dir), nie in echten Daten.
//
//   Entwicklung:   npm run test:oberflaeche                      (Electron aus node_modules)
//   Fertige App:   AP_APP_EXE="dist/win-unpacked/AP Rechnungstool.exe" npm run test:oberflaeche
//   Linux ohne Bildschirm: AP_ELECTRON_ARGS="--ozone-platform=headless --no-sandbox"
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright-core');

const WURZEL = path.join(__dirname, '..', '..');
const BILDER = path.resolve(process.env.AP_BILDER || path.join(__dirname, 'bilder'));
const DATEN = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-oberflaeche-'));
const zusatz = (process.env.AP_ELECTRON_ARGS || '').split(' ').filter(Boolean);
fs.mkdirSync(BILDER, { recursive: true });

let appProzess;
let fenster;

async function starten() {
    const exe = process.env.AP_APP_EXE;
    appProzess = await electron.launch({
        executablePath: exe ? path.resolve(exe) : require(path.join(WURZEL, 'node_modules', 'electron')),
        args: [...(exe ? [] : [WURZEL]), `--user-data-dir=${DATEN}`, ...zusatz],
        env: { ...process.env },
        timeout: 60000
    });
    fenster = await appProzess.firstWindow();
    // 1600×960: Bildschirmfotos genügen den Store-Vorgaben (mindestens 1366×768)
    await appProzess.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1600, 960));
    await fenster.setViewportSize({ width: 1600, height: 960 }).catch(() => {});
    await fenster.waitForLoadState('domcontentloaded');
}

async function beenden() {
    if (appProzess) await appProzess.close().catch(() => {});
    appProzess = null;
}

const foto = (name) => fenster.screenshot({ path: path.join(BILDER, `${name}.png`) });

// Einstellungswerte direkt in der Datenbank setzen (App vorher beendet)
function einstellungSetzen(werte) {
    const Database = require(path.join(WURZEL, 'node_modules', 'better-sqlite3'));
    const db = new Database(path.join(DATEN, 'rechnung-adressbuch.sqlite'));
    for (const [k, v] of Object.entries(werte)) {
        db.prepare(`INSERT INTO einstellungen (schluessel, wert) VALUES (?, ?)
            ON CONFLICT(schluessel) DO UPDATE SET wert = excluded.wert`).run(k, v);
    }
    db.close();
}

after(async () => {
    await beenden();
    fs.rmSync(DATEN, { recursive: true, force: true });
});

test('Erststart: erst Datenschutzhinweis, dann Testphase mit Ankündigung des Nur-Lese-Modus und „Lizenz kaufen“', async () => {
    await starten();
    assert.strictEqual(await fenster.title(), 'AP Rechnungstool');
    const haken = fenster.locator('#datenschutz-gelesen');
    await haken.waitFor({ timeout: 30000 });
    assert.strictEqual(await fenster.locator('#testzeitraum-overlay').count(), 0, 'Testphasen-Hinweis erst nach dem Datenschutzhinweis');
    await foto('0-erststart-datenschutz');
    await haken.check();
    await fenster.click('#btn-datenschutz-ok');
    const hinweis = fenster.locator('#testzeitraum-overlay');
    await hinweis.waitFor({ timeout: 15000 });
    assert.match(await hinweis.innerText(), /Testversion – Tag 1 von 30/);
    assert.match(await fenster.locator('#testzeitraum-ankuendigung').innerText(), /Nur-Lese-Modus.*ansehen, drucken/s);
    assert.ok(await fenster.locator('#testzeitraum-kaufen').isVisible());
    await foto('1-erststart-testphase');
    await fenster.click('#testzeitraum-schliessen');
    const willkommen = fenster.locator('.dialog [data-aktion="spaeter"]');
    await willkommen.waitFor({ timeout: 10000 });
    await willkommen.click();
    await fenster.waitForSelector('.nav-link[data-route="dashboard"]');
    await foto('1b-uebersicht');
});

test('Rechnung über die App-Schnittstelle anlegen und in der Rechnungsliste sehen', async () => {
    await fenster.evaluate(async () => {
        const p = await window.api.profiles.create({ name: 'Biohof', briefkopf_name: 'Biohof Muster', strasse: 'Hofweg 1', plz: '84347', ort: 'Pfarrkirchen', email: 'hof@example.com', iban: 'DE02120300000000202051', steuernummer: '141/234/56789' });
        const k = await window.api.customers.create({ nachname_firma: 'Gasthaus Zur Post', strasse: 'Markt 3', plz: '84347', ort: 'Pfarrkirchen', kontakt: 'post@example.com' });
        const r = await window.api.invoices.create({ sender_profile_id: p.id, customer_id: k.id, rechnungsdatum: '2026-12-20', positionen: [{ bezeichnung: 'Eier', menge: 30, einzelpreis_netto: 0.35, mwst_satz: 7 }] });
        await window.api.invoices.finalisieren(r.id);
    });
    await fenster.evaluate(() => { window.location.hash = '#/invoices'; });
    await fenster.waitForSelector('text=Gasthaus Zur Post', { timeout: 15000 });
    await foto('2-rechnungsliste');
});

test('Einstellungen → Datenspeicherort zeigt den aktuellen Ordner und die Wechsel-Möglichkeit', async () => {
    await fenster.evaluate(() => { window.location.hash = '#/einstellungen?bereich=datenablage'; });
    const ordner = fenster.locator('#datenablage-ordner');
    await ordner.waitFor({ timeout: 15000 });
    // realpath: unter macOS ist /var ein Verweis auf /private/var
    assert.strictEqual(fs.realpathSync(await ordner.innerText()), fs.realpathSync(DATEN));
    assert.ok(await fenster.locator('#btn-datenablage-wechseln').isVisible());
    await fenster.locator('#einstellungen-datenablage').scrollIntoViewIfNeeded();
    await foto('3-einstellungen-datenspeicherort');
});

test('Online-Adressbuch: Nutzungsregeln und Melde-Dialog', async () => {
    await fenster.evaluate(() => { window.location.hash = '#/online-adressbuch'; });
    await fenster.click('#online-nutzungsregeln');
    await fenster.waitForSelector('.nutzungsregeln li');
    assert.ok((await fenster.locator('.nutzungsregeln li').count()) >= 5);
    await foto('4-nutzungsregeln');
    await fenster.click('.dialog [data-aktion="ok"]');
    // Melde-Dialog direkt öffnen (ohne Server-Treffer) und abbrechen
    const ergebnis = fenster.evaluate(() => meldeDialog('Beispielhof melden'));
    await fenster.waitForSelector('select[name="grund"]');
    assert.strictEqual(await fenster.locator('select[name="grund"] option').count(), 4);
    await foto('5-melde-dialog');
    await fenster.click('.dialog [data-aktion="abbrechen"]');
    assert.strictEqual(await ergebnis, null);
});

test('Testphase in 3 Tagen zu Ende: deutliche Warnung', async () => {
    await beenden();
    einstellungSetzen({ lizenz_installiert_am: new Date(Date.now() - 27 * 86400000).toISOString() });
    await starten();
    await fenster.locator('#testzeitraum-overlay').waitFor({ timeout: 30000 });
    assert.match(await fenster.locator('#testzeitraum-overlay').innerText(), /Noch 3 Tage übrig/);
    await foto('6-testphase-endet-bald');
});

test('Nach Ablauf: Nur-Lese-Modus - Daten sichtbar, Anlegen gesperrt, Sicherung erreichbar', async () => {
    await beenden();
    einstellungSetzen({ lizenz_installiert_am: new Date(Date.now() - 40 * 86400000).toISOString() });
    await starten();
    const sperre = fenster.locator('#lizenz-sperre');
    await sperre.waitFor({ timeout: 30000 });
    assert.match(await sperre.innerText(), /Testzeitraum abgelaufen/);
    assert.ok(await fenster.locator('#lizenz-kaufen').isVisible());
    await foto('7-sperrseite-nach-ablauf');
    await fenster.click('#lizenz-nurlesen');
    await fenster.waitForSelector('#nurlesen-leiste');
    await fenster.evaluate(() => { window.location.hash = '#/invoices'; });
    await fenster.waitForSelector('text=Gasthaus Zur Post', { timeout: 15000 });
    await foto('8-nur-lese-modus-rechnungen');
    const fehler = await fenster.evaluate(async () => {
        try {
            await window.api.customers.create({ nachname_firma: 'Neu', strasse: 'Weg', plz: '84347', ort: 'Pfarrkirchen' });
            return null;
        } catch (err) {
            return err.message;
        }
    });
    assert.match(fehler, /Nur-Lese-Modus/);
    const liste = await fenster.evaluate(() => window.api.invoices.list());
    assert.strictEqual(liste.length, 1, 'Lesen weiter möglich');
    await fenster.evaluate(() => { window.location.hash = '#/einstellungen'; });
    await fenster.waitForSelector('#btn-backup');
    assert.ok(await fenster.locator('#btn-backup').isEnabled(), 'Datensicherung erreichbar');
});
