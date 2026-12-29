const { app, ipcMain, dialog, shell, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const profiles = require('../models/profiles');
const customers = require('../models/customers');
const invoices = require('../models/invoices');
const artikel = require('../models/artikel');
const belege = require('../models/belege');
const mahnungen = require('../models/mahnungen');
const notizen = require('../models/notizen');
const search = require('../models/search');
const { erstelleBackup, backupLesenUndValidieren, wiederherstellen } = require('../services/backup');
const autoBackup = require('../services/auto-backup');
const settings = require('../models/settings');
const mwstSaetze = require('../models/mwst-saetze');
const { BELEG_TYPEN } = require('../beleg-typen');
const { importCustomersFromBuffer } = require('../services/csv-import');
const { renderInvoicePdf } = require('../services/invoice-pdf');
const { renderBelegPdf } = require('../services/beleg-pdf');
const { renderMahnungPdf } = require('../services/mahnung-pdf');
const { extractEmail, buildMailto } = require('../services/email');
const rechnungVersand = require('../services/rechnung-versand');
const lizenz = require('../services/lizenz');
const { oeffneVorschauFenster, druckePdf } = require('../pdf-fenster');
const { getLogosDir, getDb, getUserDataDir } = require('../db');
const datenablage = require('../datenablage');
const datenordner = require('../services/datenordner');
const { checkForUpdatesManuell } = require('../updater');
const textBausteine = require('../models/text-bausteine');
const onlineAdressbuch = require('../services/online-adressbuch');
const neuigkeiten = require('../services/neuigkeiten');
const eRechnung = require('../services/e-rechnung');
const eRechnungLesen = require('../services/e-rechnung-lesen');
const eRechnungDaten = require('../models/e-rechnung-daten');
const entwicklerKontakt = require('../entwickler-kontakt');
const chat = require('../services/chat');
const datenschutz = require('../services/datenschutz');

// Die E-Rechnung ist in der Vollversion enthalten; im Testzeitraum bleibt der Knopf sichtbar und
// zeigt diesen Hinweis (die Oberfläche erkennt ihn am Anfang „Nur in der Vollversion“).
const E_RECHNUNG_VOLLVERSION = 'Nur in der Vollversion: Die E-Rechnung (ZUGFeRD und XRechnung) ist in der Vollversion enthalten. ' +
    'Alles andere können Sie im Testzeitraum ausprobieren – mit einem Produktschlüssel (Einstellungen → Produktschlüssel) ' +
    'wird die E-Rechnung sofort freigeschaltet.';
function eRechnungFreigabeNoetig() {
    if (!lizenz.istVollversion()) throw new Error(E_RECHNUNG_VOLLVERSION);
}

// Rendert eine PDF an einen temporären, eindeutig benannten Ort.
async function renderTempPdf(nummer, renderFn, id) {
    const dateiname = `${nummer.replace(/[^\w-]/g, '_')}-${Date.now()}.pdf`;
    const pdfPfad = path.join(app.getPath('temp'), dateiname);
    await renderFn(id, pdfPfad);
    return pdfPfad;
}

// Erzeugt die PDF eines Belegs an einem temporären Ort, zeigt sie im
// Explorer an (zum manuellen Anhängen) und öffnet das Standard-Mailprogramm
// mit vorausgefülltem Betreff/Text. mailto: kann keine Anhänge übertragen.
async function bereiteEmailVor({ nummer, kontakt, betreffPrefix, renderFn, id }) {
    const pdfPfad = await renderTempPdf(nummer, renderFn, id);
    shell.showItemInFolder(pdfPfad);

    const empfaenger = extractEmail(kontakt);
    const betreff = `${betreffPrefix} ${nummer}`;
    const text = `Guten Tag,\n\nanbei erhalten Sie ${betreffPrefix.toLowerCase()} ${nummer} als PDF.\n` +
        `Die Datei wurde im Explorer geöffnet - bitte an diese E-Mail anhängen.\n\nMit freundlichen Grüßen`;
    shell.openExternal(buildMailto(empfaenger, betreff, rechnungVersand.mitSoftwareZeile(text)));

    return { pdfPfad, empfaenger };
}

// Öffnet die Vorschau eines Belegs (eigenes Fenster, Chromium-PDF-Viewer).
async function zeigeVorschau(nummer, renderFn, id) {
    const pdfPfad = await renderTempPdf(nummer, renderFn, id);
    oeffneVorschauFenster(pdfPfad, nummer);
    return { pdfPfad };
}

// Druckt einen Beleg direkt über den nativen Systemdruckdialog.
async function druckeBeleg(nummer, renderFn, id) {
    const pdfPfad = await renderTempPdf(nummer, renderFn, id);
    await druckePdf(pdfPfad);
    return { pdfPfad };
}

function formatDatumDe(iso) {
    if (!iso) return '';
    const [jahr, monat, tag] = iso.split('-');
    return `${tag}.${monat}.${jahr}`;
}

function formatZahlDe(n) {
    return (Number(n) || 0).toFixed(2).replace('.', ',');
}

function csvFeld(wert) {
    const s = String(wert ?? '');
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function handle(channel, fn) {
    ipcMain.handle(channel, async (_event, ...args) => {
        try {
            return { ok: true, data: await fn(...args) };
        } catch (err) {
            return { ok: false, error: err.message };
        }
    });
}

// IPC-Härtung (siehe Auftrag "SMTP-Sicherheit, Secret-Handling und
// IPC-Härtung", Punkt 9/10/11): Kanäle wurden in drei Kategorien eingeteilt -
//   A) reine Lesefunktionen           -> handle()            (unverändert)
//   B) normale Schreibfunktionen      -> handle()            (unverändert)
//   C) sensible/zentrale Funktionen   -> handleAuth()/handleGeschuetzt()
// KEIN Rollen-/Berechtigungssystem, kein JWT/OAuth/Session-Server - nur zwei
// einfache, zentrale Prüfungen an genau der Stelle, an der ohnehin jeder
// IPC-Aufruf vorbeikommt.

// Für Aktionen aus der expliziten "sensibel"-Liste (SMTP-Einstellungen
// ändern, Passwortschutz ändern, Backup) - verlangt eine main-seitige
// Anmeldung, FALLS überhaupt ein Passwortschutz aktiv ist (siehe
// settings.requireAuthentication()). Schützt vor einem direkten IPC-Aufruf,
// der die Renderer-Sperre in login-gate.js umgeht.
function handleAuth(channel, fn) {
    handle(channel, (...args) => {
        settings.requireAuthentication();
        return fn(...args);
    });
}

// Für zentrale Schreib-/Nutzfunktionen, die den eigentlichen Geschäftswert
// der Software ausmachen (Kunden/Rechnungen/Belege/... anlegen, ändern,
// versenden) - verlangt einen aktiven Lizenzstatus (siehe
// lizenz.requireLizenz()), damit ein abgelaufener Testzeitraum nicht durch
// simples Überspringen der UI umgangen werden kann. Ändert nichts am
// Lizenzformat/-algorithmus selbst (siehe Block 3).
function handleGeschuetzt(channel, fn) {
    handle(channel, (...args) => {
        lizenz.requireLizenz();
        return fn(...args);
    });
}

function registerIpcHandlers() {
    // Meldungen/Rückfragen der Oberfläche (ersetzen alert/confirm, die sonst
    // den internen Projektnamen als Fenstertitel zeigen)
    const meldung = (event, text, buttons) => dialog.showMessageBoxSync(BrowserWindow.fromWebContents(event.sender), {
        type: 'none', title: 'AP Rechnungstool', message: String(text), buttons,
        defaultId: 0, cancelId: buttons.length - 1, noLink: true
    });
    ipcMain.on('meldung:hinweis', (event, text) => {
        meldung(event, text, ['OK']);
        event.returnValue = true;
    });
    ipcMain.on('meldung:bestaetigen', (event, text) => {
        event.returnValue = meldung(event, text, ['OK', 'Abbrechen']) === 0;
    });

    // Absenderprofile
    handle('profiles:list', () => profiles.list());
    handle('profiles:get', (id) => profiles.get(id));
    handleGeschuetzt('profiles:create', (data) => profiles.create(data));
    handleGeschuetzt('profiles:update', (id, data) => profiles.update(id, data));
    handleGeschuetzt('profiles:remove', (id) => profiles.remove(id));

    // Adressbuch
    handle('customers:list', () => customers.list());
    handle('customers:get', (id) => customers.get(id));
    handleGeschuetzt('customers:create', (data) => customers.create(data));
    handleGeschuetzt('customers:update', (id, data) => customers.update(id, data));
    handleGeschuetzt('customers:remove', (id) => customers.remove(id));
    handle('customers:nextKundennummer', () => customers.nextKundennummer());
    handle('customers:lookupOrtByPlz', (plz) => customers.lookupOrtByPlz(plz));

    // CSV-Import
    handleGeschuetzt('customers:importCsv', async () => {
        const result = await dialog.showOpenDialog({
            title: 'Adressbuch-CSV importieren',
            filters: [{ name: 'CSV-Dateien', extensions: ['csv'] }],
            properties: ['openFile']
        });
        if (result.canceled || result.filePaths.length === 0) return null;

        const buffer = fs.readFileSync(result.filePaths[0]);
        return importCustomersFromBuffer(buffer);
    });

    // Rechnungen
    handle('invoices:list', () => invoices.list());
    handle('invoices:get', (id) => invoices.get(id));
    handleGeschuetzt('invoices:create', (data) => invoices.create(data));
    handleGeschuetzt('invoices:update', (id, data) => invoices.update(id, data));
    handleGeschuetzt('invoices:finalisieren', (id) => invoices.finalisieren(id));
    handle('invoices:history', (id) => invoices.getHistory(id));
    handleGeschuetzt('invoices:remove', (id) => invoices.remove(id));
    handle('invoices:listTextBausteine', () => invoices.listTextBausteine());
    handle('invoices:listByCustomer', (customerId) => invoices.listByCustomer(customerId));
    handle('invoices:statistik', (params) => invoices.statistik(params || {}));

    // Übergreifende Suche über Kunden, Rechnungen und Notizen
    handle('search:global', (query) => search.globalSearch(query));

    // Steuerberater-Export: frei wählbarer Zeitraum, optional je Absenderprofil
    handle('invoices:exportSteuerberaterCsv', async (params) => {
        const rows = invoices.exportSteuerberaterRows(params || {});
        const zeitstempel = new Date().toISOString().slice(0, 10);
        const result = await dialog.showSaveDialog({
            title: 'Steuerberater-Export speichern',
            defaultPath: `Steuerberater-Export-${zeitstempel}.csv`,
            filters: [{ name: 'CSV-Dateien', extensions: ['csv'] }]
        });
        if (result.canceled || !result.filePath) return null;

        const header = ['Rechnungsnummer', 'Datum', 'Absenderprofil', 'Kunde', 'Netto', 'MwSt', 'Brutto', 'Status', 'Bezahlt', 'Bezahlt am'];
        const zeilen = [header.join(';')];
        for (const r of rows) {
            zeilen.push([
                r.rechnungsnummer,
                formatDatumDe(r.rechnungsdatum),
                r.profil,
                r.kunde,
                formatZahlDe(r.netto),
                formatZahlDe(r.mwst),
                formatZahlDe(r.brutto),
                r.status,
                r.bezahlt,
                formatDatumDe(r.bezahltAm)
            ].map(csvFeld).join(';'));
        }

        const bom = Buffer.from([0xEF, 0xBB, 0xBF]);
        fs.writeFileSync(result.filePath, Buffer.concat([bom, Buffer.from(zeilen.join('\r\n'), 'utf8')]));
        shell.showItemInFolder(result.filePath);
        return { pfad: result.filePath, anzahl: rows.length };
    });

    // PDF-Export
    handle('invoices:exportPdf', async (id) => {
        const invoice = invoices.get(id);
        const result = await dialog.showSaveDialog({
            title: 'Rechnung als PDF speichern',
            defaultPath: `${invoice.rechnungsnummer}.pdf`,
            filters: [{ name: 'PDF-Dateien', extensions: ['pdf'] }]
        });
        if (result.canceled || !result.filePath) return null;

        await renderInvoicePdf(id, result.filePath);
        shell.showItemInFolder(result.filePath);
        return { pfad: result.filePath };
    });

    // Rechnung: Vorschau & Direktdruck
    // Vorschau und Druck immer als normale PDF: sie sollen auch funktionieren,
    // wenn für die E-Rechnung noch Angaben fehlen (Inhalt und Aussehen sind gleich).
    const renderNormalePdf = (id, pfad) => renderInvoicePdf(id, pfad, { eRechnung: false });
    handle('invoices:previewPdf', (id) => zeigeVorschau(invoices.get(id).rechnungsnummer, renderNormalePdf, id));
    handle('invoices:print', (id) => druckeBeleg(invoices.get(id).rechnungsnummer, renderNormalePdf, id));

    // Rechnung per E-Mail versenden - echter SMTP-Versand (siehe Auftrag
    // "E-Mail-Versand im Rechnungstool", services/rechnung-versand.js),
    // löst den bisherigen mailto:-Weg für Rechnungen ab. Belege/Mahnungen
    // (weiter unten) nutzen unverändert den mailto:-Weg, da dafür nicht
    // gefragt wurde.
    handleGeschuetzt('invoices:sendEmail', (id) => rechnungVersand.rechnungPerEmailSenden(id, renderInvoicePdf));

    // E-Mail-Versand-Einstellungen (SMTP, Vorlagentext) - global für die
    // ganze App, siehe Auftrag "E-Mail-Versand im Rechnungstool". get() liefert
    // seit "SMTP-Sicherheit"-Auftrag nie mehr ein Passwort (siehe
    // rechnung-versand.js), save() ändert sensible Zugangsdaten -> Auth-Pflicht.
    handle('emailVersand:get', () => rechnungVersand.getEmailEinstellungen());
    handleAuth('emailVersand:save', (daten) => rechnungVersand.saveEmailEinstellungen(daten));
    handle('emailVersand:testmail', (empfaenger, emailText, anhaenge) => rechnungVersand.testmailSenden(empfaenger, emailText, anhaenge));

    // Artikel-Stammdaten
    handle('artikel:list', () => artikel.list());
    handle('artikel:get', (id) => artikel.get(id));
    handle('artikel:findByNr', (nr) => artikel.findByNr(nr));
    handleGeschuetzt('artikel:create', (data) => artikel.create(data));
    handleGeschuetzt('artikel:update', (id, data) => artikel.update(id, data));
    handleGeschuetzt('artikel:remove', (id) => artikel.remove(id));

    // Weitere Belegarten (Angebot, Auftragsbestätigung, Lieferschein, Korrektur-Rechnung)
    handle('belege:typen', () => BELEG_TYPEN);
    handle('belege:list', (typ) => belege.list(typ));
    handle('belege:get', (id) => belege.get(id));
    handleGeschuetzt('belege:create', (typ, data) => belege.create(typ, data));
    handleGeschuetzt('belege:remove', (id) => belege.remove(id));
    handle('belege:exportPdf', async (id) => {
        const beleg = belege.get(id);
        const result = await dialog.showSaveDialog({
            title: 'Beleg als PDF speichern',
            defaultPath: `${beleg.belegnummer}.pdf`,
            filters: [{ name: 'PDF-Dateien', extensions: ['pdf'] }]
        });
        if (result.canceled || !result.filePath) return null;

        await renderBelegPdf(id, result.filePath);
        shell.showItemInFolder(result.filePath);
        return { pfad: result.filePath };
    });

    // Beleg: Vorschau & Direktdruck
    handle('belege:previewPdf', (id) => zeigeVorschau(belege.get(id).belegnummer, renderBelegPdf, id));
    handle('belege:print', (id) => druckeBeleg(belege.get(id).belegnummer, renderBelegPdf, id));

    // Beleg per E-Mail versenden
    handleGeschuetzt('belege:sendEmail', async (id) => {
        const beleg = belege.get(id);
        const customer = customers.get(beleg.customer_id);
        return bereiteEmailVor({
            nummer: beleg.belegnummer,
            kontakt: customer.kontakt,
            betreffPrefix: BELEG_TYPEN[beleg.typ].bezeichnung,
            renderFn: renderBelegPdf,
            id
        });
    });

    // Mahnungen
    handle('mahnungen:list', () => mahnungen.list());
    handle('mahnungen:get', (id) => mahnungen.get(id));
    handleGeschuetzt('mahnungen:create', (data) => mahnungen.create(data));
    handleGeschuetzt('mahnungen:remove', (id) => mahnungen.remove(id));
    handle('mahnungen:exportPdf', async (id) => {
        const mahnung = mahnungen.get(id);
        const result = await dialog.showSaveDialog({
            title: 'Mahnung als PDF speichern',
            defaultPath: `${mahnung.belegnummer}.pdf`,
            filters: [{ name: 'PDF-Dateien', extensions: ['pdf'] }]
        });
        if (result.canceled || !result.filePath) return null;

        await renderMahnungPdf(id, result.filePath);
        shell.showItemInFolder(result.filePath);
        return { pfad: result.filePath };
    });

    // Mahnung: Vorschau & Direktdruck
    handle('mahnungen:previewPdf', (id) => zeigeVorschau(mahnungen.get(id).belegnummer, renderMahnungPdf, id));
    handle('mahnungen:print', (id) => druckeBeleg(mahnungen.get(id).belegnummer, renderMahnungPdf, id));

    // Mahnung per E-Mail versenden
    handleGeschuetzt('mahnungen:sendEmail', async (id) => {
        const mahnung = mahnungen.get(id);
        const customer = customers.get(mahnung.customer_id);
        return bereiteEmailVor({
            nummer: mahnung.belegnummer,
            kontakt: customer.kontakt,
            betreffPrefix: 'Mahnung',
            renderFn: renderMahnungPdf,
            id
        });
    });

    // App-Info
    handle('app:version', () => app.getVersion());
    handle('app:name', () => datenablage.appName());
    handle('app:checkForUpdates', () => checkForUpdatesManuell());

    // Rechnung bezahlt / Offene-Posten
    handle('invoices:markBezahlt', (id, data) => invoices.markBezahlt(id, data));
    handle('invoices:offenePosten', () => invoices.offenePosten());

    // Notizen
    handle('notizen:list', () => notizen.list());
    handleGeschuetzt('notizen:create', (data) => notizen.create(data));
    handleGeschuetzt('notizen:update', (id, data) => notizen.update(id, data));
    // setErledigt ist reine Verwaltung eines bestehenden Eintrags (wie
    // Zahlungsstatus bei Rechnungen) - bewusst nicht lizenzgesperrt.
    handle('notizen:setErledigt', (id, erledigt) => notizen.setErledigt(id, erledigt));
    handleGeschuetzt('notizen:remove', (id) => notizen.remove(id));

    // Datensicherung/Wiederherstellung - erfordert Anmeldung (siehe Auftrag
    // Punkt 9: "Backup-/Restore-nahe Funktionen"), aber bewusst KEINE
    // Lizenzprüfung: der Zugriff auf die eigenen Daten darf nicht durch einen
    // abgelaufenen Testzeitraum blockiert werden (siehe Auftrag Punkt 8/28).
    handleAuth('backup:erstellen', async () => {
        const zeitstempel = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
        const result = await dialog.showSaveDialog({
            title: 'Datensicherung speichern',
            defaultPath: `AP-Rechnungstool-Backup-${zeitstempel}.apbackup`,
            filters: [{ name: 'AP-Rechnungstool-Backup', extensions: ['apbackup'] }]
        });
        if (result.canceled || !result.filePath) return null;

        const { manifest } = erstelleBackup(result.filePath);
        shell.showItemInFolder(result.filePath);
        return { pfad: result.filePath, manifest };
    });

    // Restore, Schritt 1: Datei auswählen und NUR validieren (liest/prüft,
    // verändert nichts) - Ergebnis dient der Bestätigungsabfrage in der UI.
    handleAuth('backup:auswaehlenUndValidieren', async () => {
        const result = await dialog.showOpenDialog({
            title: 'Backup-Datei auswählen',
            filters: [{ name: 'AP-Rechnungstool-Backup', extensions: ['apbackup'] }],
            properties: ['openFile']
        });
        if (result.canceled || result.filePaths.length === 0) return null;

        const { manifest } = backupLesenUndValidieren(result.filePaths[0]);
        return { pfad: result.filePaths[0], manifest };
    });

    // Restore, Schritt 2: die eigentliche, geführte Wiederherstellung (siehe
    // services/backup.js: legt zuerst automatisch ein Sicherheitsbackup des
    // aktuellen Zustands an, rollt bei jedem Fehler darauf zurück).
    handleAuth('backup:wiederherstellen', (pfad) => wiederherstellen(pfad));

    // Automatische Backups (siehe Auftrag Punkt 7)
    handle('backup:autoEinstellungenGet', () => autoBackup.getAutoBackupEinstellungen());
    handleAuth('backup:autoEinstellungenSave', (daten) => autoBackup.saveAutoBackupEinstellungen(daten));
    handleAuth('backup:autoVerzeichnisWaehlen', async () => {
        const result = await dialog.showOpenDialog({
            title: 'Verzeichnis für automatische Backups wählen',
            properties: ['openDirectory', 'createDirectory']
        });
        if (result.canceled || result.filePaths.length === 0) return null;
        // Store-Fassung: Backups in AppData würden bei der Deinstallation mit gelöscht
        if (datenablage.ordnerPruefen(result.filePaths[0]).includes('appdata')) {
            throw new Error('Ordner innerhalb von „AppData“ sind in der Microsoft-Store-Version nicht dauerhaft: Windows löscht sie bei '
                + 'der Deinstallation. Bitte wählen Sie für Backups einen anderen Ordner, am besten auf einem externen Laufwerk.');
        }
        return result.filePaths[0];
    });

    // Datenspeicherort (siehe datenablage.js und services/datenordner.js)
    handle('datenablage:status', () => ({
        ...datenablage.status(),
        ordner: getUserDataDir(),
        standardHatDaten: datenablage.dbVorhanden(datenablage.ankerOrdner()),
        direktQuelle: datenablage.direktVersionQuelle(),
        enthaeltDaten: datenablage.enthaeltGeschaeftsdaten(getDb())
    }));
    handleAuth('datenablage:ordnerWaehlen', async () => {
        const result = await dialog.showOpenDialog({
            title: 'Datenordner wählen',
            properties: ['openDirectory', 'createDirectory']
        });
        if (result.canceled || result.filePaths.length === 0) return null;
        const ordner = result.filePaths[0];
        const hinweise = datenablage.ordnerPruefen(ordner);
        return {
            ordner,
            dbVorhanden: datenablage.dbVorhanden(ordner),
            aktuell: datenablage.gleicherPfad(ordner, getUserDataDir()),
            gesperrt: hinweise.includes('appdata'),
            hinweise: hinweise.map((h) => datenablage.HINWEISTEXTE[h])
        };
    });
    handleAuth('datenablage:wechseln', (ordner, modus) => datenordner.wechseln(ordner, modus));
    handleAuth('datenablage:standard', () => {
        const standard = datenablage.ankerOrdner();
        return datenordner.wechseln(standard, datenablage.dbVorhanden(standard) ? 'verwenden' : 'kopieren');
    });
    handleAuth('datenablage:direktUebernehmen', () => datenordner.direktUebernehmen());
    handle('datenablage:oeffnen', () => shell.openPath(getUserDataDir()).then((fehler) => {
        if (fehler) throw new Error(fehler);
        return true;
    }));

    // Programmneustart (z.B. nach erfolgreicher Wiederherstellung, siehe
    // Auftrag Punkt 5, Schritt 10). Store-Fassung: kein Prozessneustart (app.relaunch startet die
    // Programmdatei ohne Paketidentität), die Datenbank ist dort bereits neu geöffnet - Fenster neu laden.
    handle('app:neustart', () => {
        if (datenablage.istStoreVersion()) {
            for (const fenster of BrowserWindow.getAllWindows()) fenster.webContents.reload();
            return true;
        }
        app.relaunch();
        app.exit(0);
        return true;
    });

    // Produktschlüssel/Testzeitraum (siehe Auftrag "Produktschlüssel für
    // Weitergabe")
    handle('lizenz:status', () => lizenz.lizenzstatus());
    handle('lizenz:kaufen', () => shell.openExternal(lizenz.KAUF_URL).then(() => true));
    handle('lizenz:einloesen', (schluessel) => lizenz.schluesselEinloesen(schluessel));
    handle('lizenz:aktivieren', () => lizenz.gespeichertenSchluesselAktivieren());

    // Passwortschutz - verifyPassword ist der Anmeldevorgang selbst (darf nie
    // die Anmeldung voraussetzen); setPassword/removePassword ändern den
    // Schutz und erfordern daher eine bestehende Anmeldung, FALLS bereits ein
    // Passwort aktiv ist (siehe settings.requireAuthentication() - bei der
    // allerersten Aktivierung ohne bisheriges Passwort ist das ein No-op).
    handle('settings:isPasswordSet', () => settings.isPasswordSet());
    handleAuth('settings:setPassword', (passwort) => settings.setPassword(passwort));
    handle('settings:verifyPassword', (passwort) => settings.verifyPassword(passwort));
    handleAuth('settings:removePassword', (aktuellesPasswort) => settings.removePassword(aktuellesPasswort));

    // MwSt-Sätze je Profil
    handle('mwstSaetze:list', (profileId) => mwstSaetze.list(profileId));
    handle('mwstSaetze:alle', () => mwstSaetze.alleProfile());
    handleGeschuetzt('mwstSaetze:create', (profileId, data) => mwstSaetze.create(profileId, data));
    handleGeschuetzt('mwstSaetze:remove', (id) => mwstSaetze.remove(id));

    // Textbausteine (frei verwaltbar in den Einstellungen)
    handle('textBausteine:list', () => textBausteine.list());
    handleGeschuetzt('textBausteine:create', (data) => textBausteine.create(data));
    handleGeschuetzt('textBausteine:update', (schluessel, data) => textBausteine.update(schluessel, data));
    handleGeschuetzt('textBausteine:remove', (schluessel) => textBausteine.remove(schluessel));

    // Online-Adressbuch (ab 0.7.0, siehe services/online-adressbuch.js) -
    // Veröffentlichen nur mit ausdrücklicher Einwilligung (zweites Argument).
    handle('onlineAdressbuch:status', () => onlineAdressbuch.status());
    handle('onlineAdressbuch:speichern', (daten, einwilligung) => onlineAdressbuch.speichern(daten, einwilligung));
    handle('onlineAdressbuch:loeschen', () => onlineAdressbuch.loeschen());
    handle('onlineAdressbuch:suche', (begriff) => onlineAdressbuch.suche(begriff));
    handle('onlineAdressbuch:uebernehmen', (treffer) => onlineAdressbuch.uebernehmen(treffer));
    handle('onlineAdressbuch:melden', (treffer, grund, text) => onlineAdressbuch.melden(treffer, grund, text));
    handle('onlineAdressbuch:ausblenden', (id, aus) => onlineAdressbuch.ausblenden(id, aus));

    // Entwickler kontaktieren (Einstellungen) - öffnet nur feste Ziele
    handle('kontakt:daten', () => entwicklerKontakt.kontakt());
    handle('kontakt:oeffnen', (art) => shell.openExternal(entwicklerKontakt.ziel(art, app.getVersion())).then(() => true));

    // E-Rechnung (ab 0.8.0). Rechnungen werden dabei nur gelesen - auch ältere,
    // abgeschlossene Rechnungen lassen sich so nachträglich als E-Rechnung ausgeben.
    handle('einheiten:list', () => require('../models/einheiten').EINHEITEN);
    handle('eRechnung:pruefen', (id, format) => eRechnung.pruefen(id, format));
    handle('eRechnung:exportieren', async (id, format) => {
        eRechnungFreigabeNoetig();
        const invoice = invoices.get(id);
        if (!invoice) throw new Error('Rechnung nicht gefunden.');
        const xml = format === 'xrechnung';
        eRechnung.erzeugeXml(id, xml ? 'xrechnung' : 'zugferd'); // Prüfung vor dem Speichern-Dialog
        const result = await dialog.showSaveDialog({
            title: xml ? 'XRechnung speichern' : 'E-Rechnung (ZUGFeRD-PDF) speichern',
            defaultPath: `${invoice.rechnungsnummer.replace(/[^\w.-]/g, '_')}${xml ? '-xrechnung.xml' : '.pdf'}`,
            filters: xml ? [{ name: 'XRechnung (XML)', extensions: ['xml'] }] : [{ name: 'PDF-Dateien', extensions: ['pdf'] }]
        });
        if (result.canceled || !result.filePath) return null;
        if (xml) fs.writeFileSync(result.filePath, eRechnung.erzeugeXml(id, 'xrechnung'), 'utf8');
        else await renderInvoicePdf(id, result.filePath, { eRechnung: true });
        shell.showItemInFolder(result.filePath);
        return { pfad: result.filePath };
    });
    // Mehrere (auch ältere) Rechnungen auf einmal als E-Rechnung in einen
    // Ordner schreiben. Vorhandene Dateien werden nie überschrieben.
    handle('eRechnung:sammelExport', async ({ von, bis, format } = {}) => {
        eRechnungFreigabeNoetig();
        const xml = format === 'xrechnung';
        const auswahl = invoices.list()
            .filter((r) => (!von || r.rechnungsdatum >= von) && (!bis || r.rechnungsdatum <= bis))
            .sort((a, b) => a.rechnungsdatum.localeCompare(b.rechnungsdatum));
        if (auswahl.length === 0) return { anzahl: 0, erstellt: [], fehler: [], uebersprungen: [] };
        const result = await dialog.showOpenDialog({
            title: 'Ordner für die E-Rechnungen wählen',
            properties: ['openDirectory', 'createDirectory']
        });
        if (result.canceled || !result.filePaths || !result.filePaths[0]) return null;
        const ordner = result.filePaths[0];
        const erstellt = [];
        const fehler = [];
        const uebersprungen = [];
        for (const r of auswahl) {
            const ziel = path.join(ordner, `${r.rechnungsnummer.replace(/[^\w.-]/g, '_')}${xml ? '-xrechnung.xml' : '-e-rechnung.pdf'}`);
            if (fs.existsSync(ziel)) { uebersprungen.push(r.rechnungsnummer); continue; }
            try {
                if (xml) fs.writeFileSync(ziel, eRechnung.erzeugeXml(r.id, 'xrechnung'), { encoding: 'utf8', flag: 'wx' });
                else await renderInvoicePdf(r.id, ziel, { eRechnung: true });
                erstellt.push(r.rechnungsnummer);
            } catch (err) {
                fehler.push({ nummer: r.rechnungsnummer, text: err.message });
            }
        }
        if (erstellt.length) shell.openPath(ordner);
        return { anzahl: auswahl.length, ordner, erstellt, fehler, uebersprungen };
    });
    handle('eRechnung:lesen', (name, base64) => {
        if (typeof base64 !== 'string') throw new Error('Keine Datei übergeben.');
        return eRechnungLesen.lesen(Buffer.from(base64, 'base64'), String(name || ''));
    });
    handle('app:vollversion', () => lizenz.istVollversion());

    // Datenschutzhinweis (ab 0.9.0)
    handle('datenschutz:status', () => datenschutz.status());
    handle('datenschutz:bestaetigen', (version) => datenschutz.bestaetigen(version));

    // Chat (ab 0.9.0): Support für alle, Chat unter Nutzern nur Vollversion (Prüfung in chat.js)
    handle('chat:einstellungen', () => chat.einstellungen());
    handle('chat:teilnahmeSpeichern', (daten) => chat.teilnahmeSpeichern(daten || {}));
    handle('chat:suchen', (q) => chat.teilnehmerSuchen(q));
    handle('chat:kontaktAnlegen', (t) => chat.kontaktAnlegen(t));
    handle('chat:unterhaltungen', () => chat.unterhaltungen());
    handle('chat:verlauf', (kontaktId) => chat.verlauf(kontaktId));
    handle('chat:senden', (kontaktId, text) => chat.nachrichtSenden(kontaktId, text));
    handleGeschuetzt('chat:rechnungSenden', (kontaktId, invoiceId, text) => {
        eRechnungFreigabeNoetig();
        return chat.rechnungSenden(kontaktId, invoiceId, text, renderInvoicePdf);
    });
    handle('chat:dateiLesen', (nachrichtId) => {
        const d = chat.datei(nachrichtId);
        return eRechnungLesen.lesen(d.inhalt, d.name);
    });
    handle('chat:dateiSpeichern', async (nachrichtId) => {
        const d = chat.datei(nachrichtId);
        const result = await dialog.showSaveDialog({
            title: 'Rechnung speichern', defaultPath: d.name, filters: [{ name: 'PDF-Dateien', extensions: ['pdf'] }]
        });
        if (result.canceled || !result.filePath) return null;
        fs.writeFileSync(result.filePath, d.inhalt);
        shell.showItemInFolder(result.filePath);
        return { pfad: result.filePath };
    });
    handle('chat:blockieren', (kontaktId, blockiert) => chat.blockieren(kontaktId, blockiert));
    handle('chat:melden', (kontaktId, grund) => chat.melden(kontaktId, grund));
    handle('chat:support', () => chat.supportVerlauf());
    handle('chat:supportSenden', (text, optionen) => chat.supportSenden(text, optionen || {}));
    handle('chat:abholen', () => chat.abholen());
    handle('chat:ungelesen', () => chat.ungelesen());
    handleAuth('chat:serverDatenLoeschen', () => chat.serverDatenLoeschen());

    handle('eRechnung:profil', (profileId) => eRechnungDaten.profil(profileId));
    handleGeschuetzt('eRechnung:profilSpeichern', (profileId, daten) => eRechnungDaten.profilSpeichern(profileId, daten));
    handle('eRechnung:kunde', (customerId) => eRechnungDaten.kunde(customerId));
    handleGeschuetzt('eRechnung:kundeSpeichern', (customerId, daten) => eRechnungDaten.kundeSpeichern(customerId, daten));

    // Einführung und „Neu in dieser Version“ (siehe services/neuigkeiten.js)
    handle('neuigkeiten:status', () => neuigkeiten.status());
    handle('neuigkeiten:gesehen', () => neuigkeiten.gesehen());

    // Logo-Upload für Absenderprofile
    handle('profiles:chooseLogo', async () => {
        const result = await dialog.showOpenDialog({
            title: 'Logo auswählen',
            filters: [{ name: 'Bilder', extensions: ['png', 'jpg', 'jpeg'] }],
            properties: ['openFile']
        });
        if (result.canceled || result.filePaths.length === 0) return null;

        const sourcePath = result.filePaths[0];
        const destPath = path.join(getLogosDir(), path.basename(sourcePath));
        fs.copyFileSync(sourcePath, destPath);
        return destPath;
    });
}

module.exports = { registerIpcHandlers };
