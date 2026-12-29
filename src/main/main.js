const { app, BrowserWindow, Menu, MenuItem, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { datenStarten } = require('./datenstart');
const settings = require('./models/settings');
const { registerIpcHandlers } = require('./ipc/register');
const { checkForUpdates } = require('./updater');
const { migriereSmtpPasswortFallsNoetig } = require('./services/rechnung-versand');
const { autoBackupFallsFaelligAusfuehren } = require('./services/auto-backup');
const { hintergrundAbgleich } = require('./services/lizenz');
const chat = require('./services/chat');
const { istStoreVersion } = require('./datenablage');

// Die Microsoft-Store-Fassung heißt „AP Rechnungstool Pro“ (reservierter Name im Partner Center);
// die Direktdownload-Fassungen behalten „AP Rechnungstool“.
const APP_NAME = istStoreVersion() ? 'AP Rechnungstool Pro' : 'AP Rechnungstool';

let mainWindow = null;

// Selbsttest für die Windows-Prüfung (nur in Testbauten vorhanden, siehe scripts/selbsttest/)
const selbsttestDatei = path.join(__dirname, '..', '..', 'selbsttest', 'selbsttest.js');
const selbsttest = process.argv.some((a) => a.startsWith('--ap-selbsttest=')) && fs.existsSync(selbsttestDatei)
    ? require(selbsttestDatei) : null;

// Bekannter Electron/Windows-Bug: Bei manchen GPU-Treibern bricht die
// Hardware-Beschleunigung den Fokus/Text-Cursor in Inputs, obwohl Klicks auf
// Buttons/Menüs weiterhin funktionieren (Klick landet, aber kein Cursor
// blinkt, Tippen bleibt wirkungslos). app.disableHardwareAcceleration()
// alleine reicht auf manchen Geräten/Treiberversionen nicht aus - die beiden
// zusätzlichen Chromium-Schalter unten sind der verbreitete Rest der
// Community-Lösung für genau dieses Symptom. Nur für Windows, macOS ist
// davon nicht betroffen. Muss vor app.whenReady() gesetzt werden.
if (process.platform === 'win32') {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch('disable-gpu');
    app.commandLine.appendSwitch('disable-gpu-compositing');
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        minWidth: 900,
        minHeight: 600,
        title: APP_NAME,
        icon: path.join(__dirname, '..', '..', 'assets', 'icons', 'icon.png'),
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, '..', 'preload', 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        }
    });

    Menu.setApplicationMenu(null);
    // <title> der Seite würde den Fenstertitel sonst überschreiben
    mainWindow.on('page-title-updated', (event) => event.preventDefault());

    // Bugfix "Rechtsklick geht nicht (Einfügen)": Electron bringt anders als
    // ein normaler Browser KEIN eingebautes Rechtsklick-Kontextmenü mit (auch
    // nicht für einfache Textfelder) - ohne diesen Handler passiert bei einem
    // Rechtsklick schlicht gar nichts, "Einfügen" war also nie erreichbar.
    // Zeigt je nach Feldtyp/Auswahl ein passendes Menü (Ausschneiden/Kopieren/
    // Einfügen/Alles auswählen für Eingabefelder, Kopieren für reinen Text).
    mainWindow.webContents.on('context-menu', (_event, params) => {
        const menu = new Menu();

        if (params.isEditable) {
            menu.append(new MenuItem({ label: 'Ausschneiden', role: 'cut', enabled: params.editFlags.canCut }));
            menu.append(new MenuItem({ label: 'Kopieren', role: 'copy', enabled: params.editFlags.canCopy }));
            menu.append(new MenuItem({ label: 'Einfügen', role: 'paste', enabled: params.editFlags.canPaste }));
            menu.append(new MenuItem({ type: 'separator' }));
            menu.append(new MenuItem({ label: 'Alles auswählen', role: 'selectAll', enabled: params.editFlags.canSelectAll }));
        } else if (params.selectionText) {
            menu.append(new MenuItem({ label: 'Kopieren', role: 'copy' }));
        } else {
            return; // kein Eingabefeld, keine Auswahl - kein Menü nötig
        }

        menu.popup();
    });

    mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

// Chat (ab 0.9.0): alle 30 Sekunden neue Nachrichten abholen - aber nur, wenn der Nutzer den
// Chat oder den Support verwendet (sonst keine Verbindung, siehe services/chat.js).
const CHAT_INTERVALL_MS = 30000;
let chatLaeuft = false;
async function chatAbholen() {
    if (chatLaeuft || !chat.aktiv()) return;
    chatLaeuft = true;
    try {
        const neu = await chat.abholen();
        const anzahl = neu.chat.length + neu.support;
        if (!anzahl || !mainWindow || mainWindow.isDestroyed()) return;
        mainWindow.webContents.send('chat:neu', { ...neu, ungelesen: chat.ungelesen() });
        if (!mainWindow.isFocused() && Notification.isSupported()) {
            // Nur der Absender, nie der Inhalt (könnte vertraulich sein)
            const text = neu.support ? 'Neue Antwort vom Support' : `Neue Nachricht von ${neu.chat[0].von}`;
            const hinweis = new Notification({ title: APP_NAME, body: anzahl > 1 ? `${text} (+${anzahl - 1})` : text });
            hinweis.on('click', () => {
                mainWindow.show();
                mainWindow.focus();
                mainWindow.webContents.send('chat:oeffnen');
            });
            hinweis.show();
        }
    } catch (err) {
        // offline o.ä. - beim nächsten Durchlauf erneut
        if (err.code !== 'offline') console.error('Chat-Abholung fehlgeschlagen:', err.message);
    } finally {
        chatLaeuft = false;
    }
}

// Nur ein Fenster je Programmfassung: ein zweiter Start holt das vorhandene Fenster nach vorn.
// (Gegen gleichzeitige Nutzung derselben Daten durch Store- UND Direktdownload-Version schützt
// zusätzlich die exklusive Datenbanksperre, siehe db.js.)
const einzigeInstanz = app.requestSingleInstanceLock();
if (!einzigeInstanz) {
    app.quit();
} else {
    app.on('second-instance', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
    });
}

app.whenReady().then(async () => {
    if (!einzigeInstanz) return;
    if (selbsttest) {
        app.exit(await selbsttest.ausfuehren());
        return;
    }
    const start = await datenStarten();
    if (!start.ok) {
        app.quit();
        return;
    }
    if (start.uebernahme) {
        settings.setWert('datenuebernahme', JSON.stringify({
            von: start.uebernahme.quelle, am: new Date().toISOString(), zeilen: start.uebernahme.zeilen
        }));
    }
    // Einmalige, gefahrlos wiederholbare Migration eines noch vorhandenen
    // Klartext-SMTP-Passworts auf sichere Speicherung (siehe Auftrag "SMTP-
    // Sicherheit, Secret-Handling und IPC-Härtung") - läuft bei jedem Start,
    // analog zu den Datenbank-Migrationen in initDatabase().
    migriereSmtpPasswortFallsNoetig();
    // Einfache Prüfung "wann war das letzte automatische Backup" bei jedem
    // Start - kein Scheduler (siehe Auftrag Block 3, Punkt 7).
    autoBackupFallsFaelligAusfuehren();
    registerIpcHandlers();
    createWindow();
    checkForUpdates();
    // Lizenz-Aktivierung/Nachprüfung im Hintergrund (siehe services/lizenz.js) -
    // blockiert nie. Ändert sich dadurch der Freischaltzustand (z.B. Lizenz
    // gesperrt), wird die Oberfläche neu geladen, damit die Sperre greift.
    hintergrundAbgleich().then((geaendert) => {
        if (geaendert && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
    }).catch((err) => console.error('Lizenz-Abgleich fehlgeschlagen:', err.message));

    setTimeout(chatAbholen, 5000);
    setInterval(chatAbholen, CHAT_INTERVALL_MS);

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
