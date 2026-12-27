// Erzeugt Screenshots für den Microsoft-Store-Eintrag aus der ECHTEN App mit erfundenen Beispieldaten
// (PNG, 1600×960 - Store-Vorgabe: mindestens 1366×768). Eigener Datenordner, echte Daten bleiben unberührt.
//
//   node scripts/store-bilder.js [Zielordner]                 (Standard: dist/store-bilder)
//   AP_APP_EXE="dist/win-unpacked/AP Rechnungstool.exe" node scripts/store-bilder.js
//   Linux ohne Bildschirm: AP_ELECTRON_ARGS="--ozone-platform=headless --no-sandbox"
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright-core');

const WURZEL = path.join(__dirname, '..');
const ZIEL = path.resolve(process.argv[2] || path.join(WURZEL, 'dist', 'store-bilder'));
const DATEN = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-store-bilder-'));
const heute = new Date();
const tag = (minus) => new Date(heute.getTime() - minus * 86400000).toISOString().slice(0, 10);

async function main() {
    fs.mkdirSync(ZIEL, { recursive: true });
    const exe = process.env.AP_APP_EXE;
    const app = await electron.launch({
        executablePath: exe ? path.resolve(exe) : require(path.join(WURZEL, 'node_modules', 'electron')),
        args: [...(exe ? [] : [WURZEL]), `--user-data-dir=${DATEN}`, ...(process.env.AP_ELECTRON_ARGS || '').split(' ').filter(Boolean)]
    });
    const f = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1600, 960));
    await f.setViewportSize({ width: 1600, height: 960 }).catch(() => {});

    // Startdialoge schließen
    await f.locator('#datenschutz-gelesen').check({ timeout: 30000 });
    await f.click('#btn-datenschutz-ok');
    await f.click('#testzeitraum-schliessen', { timeout: 15000 });
    await f.click('.dialog [data-aktion="spaeter"]', { timeout: 15000 });

    // Erfundene Beispieldaten über die normale App-Schnittstelle
    await f.evaluate(async ({ tage }) => {
        const api = window.api;
        const p = await api.profiles.create({ name: 'Musterhof', briefkopf_name: 'Musterhof Beispiel', strasse: 'Dorfplatz 1', plz: '84347', ort: 'Pfarrkirchen',
            telefon: '08561 9999', email: 'info@musterhof.example', iban: 'DE02120300000000202051', bic: 'BYLADEM1001', bank_name: 'Beispielbank', steuernummer: '000/000/00000' });
        const kunden = [];
        for (const k of [
            { nachname_firma: 'Landgasthof Zur Linde', vorname_ansprechpartner: 'Maria Steiner', strasse: 'Marktplatz 1', plz: '84347', ort: 'Pfarrkirchen', kontakt: 'linde@gasthof.example' },
            { nachname_firma: 'Biomarkt Beispielstadt', vorname_ansprechpartner: 'Julia Lang', strasse: 'Wiesenstr. 12', plz: '84307', ort: 'Eggenfelden', kontakt: 'einkauf@biomarkt.example' },
            { nachname_firma: 'Wagner', vorname_ansprechpartner: 'Thomas', strasse: 'Dorfstr. 8', plz: '84364', ort: 'Bad Birnbach', kontakt: 'wagner@mail.example' },
            { nachname_firma: 'Hofladen Sonnleitn', vorname_ansprechpartner: 'Anna Huber', strasse: 'Sonnleitn 1', plz: '94086', ort: 'Bad Griesbach', kontakt: 'laden@sonnleitn.example' }
        ]) kunden.push(await api.customers.create(k));
        const posten = [
            [{ bezeichnung: 'Kartoffeln, 25-kg-Sack', menge: 10, einzelpreis_netto: 12.5, mwst_satz: 7 }],
            [{ bezeichnung: 'Freilandeier, 30 Stück', menge: 20, einzelpreis_netto: 9.8, mwst_satz: 7 }, { bezeichnung: 'Lieferung', menge: 1, einzelpreis_netto: 15, mwst_satz: 19 }],
            [{ bezeichnung: 'Heu, Rundballen', menge: 6, einzelpreis_netto: 18, mwst_satz: 7.8 }],
            [{ bezeichnung: 'Rindfleisch, Mischpaket 5 kg', menge: 3, einzelpreis_netto: 79, mwst_satz: 7 }],
            [{ bezeichnung: 'Apfelsaft, Kiste 6 × 1 l', menge: 12, einzelpreis_netto: 11.5, mwst_satz: 19 }]
        ];
        for (let i = 0; i < posten.length; i++) {
            const r = await api.invoices.create({ sender_profile_id: p.id, customer_id: kunden[i % kunden.length].id, rechnungsdatum: tage[i], leistungsdatum: tage[i], positionen: posten[i] });
            if (i < 4) await api.invoices.finalisieren(r.id);
        }
    }, { tage: [tag(40), tag(25), tag(14), tag(6), tag(1)] });

    const bilder = [
        ['1-uebersicht', '#/dashboard'],
        ['2-rechnungen', '#/invoices'],
        ['3-adressbuch', '#/customers'],
        ['4-statistik', '#/statistik'],
        ['5-datenspeicherort', '#/einstellungen?bereich=datenablage']
    ];
    for (const [name, ziel] of bilder) {
        await f.evaluate((h) => { window.location.hash = h; return router(); }, ziel);
        await f.waitForTimeout(1500);
        await f.screenshot({ path: path.join(ZIEL, `${name}.png`) });
        console.log(`${name}.png`);
    }
    // Neue Rechnung (Formular)
    await f.evaluate(() => { window.location.hash = '#/invoices?neu=1'; });
    await f.waitForTimeout(1500);
    await f.screenshot({ path: path.join(ZIEL, '6-neue-rechnung.png') });
    console.log('6-neue-rechnung.png');
    await app.close();
    fs.rmSync(DATEN, { recursive: true, force: true });
    console.log(`Fertig: ${ZIEL}`);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
