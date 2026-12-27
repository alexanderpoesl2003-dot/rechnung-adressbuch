// Öffnet beim Programmstart die Datenbank (siehe datenablage.js) und klärt vorher mit dem Nutzer:
//   - gewählter Datenordner nicht erreichbar (z. B. USB-Laufwerk/Netzlaufwerk getrennt)
//   - Store-Fassung ohne eigene Daten, aber Daten der Direktdownload-Version vorhanden -> Kopie anbieten
//   - Datenbank von einem anderen Programmfenster belegt (Store- und Direktdownload-Version)
// Es wird nie still eine neue, leere Datenbank an einer anderen Stelle angelegt, wenn die gewählte
// nicht erreichbar ist - sonst würde der Nutzer unbemerkt in getrennten Beständen arbeiten.
const { dialog } = require('electron');
const datenablage = require('./datenablage');
const { initDatabase } = require('./db');

function groesseText(bytes) {
    return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function datumText(iso) {
    return new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
}

function zeilenText(zeilen) {
    const teile = [['invoices', 'Rechnungen'], ['belege', 'weitere Belege'], ['customers', 'Kunden'], ['artikel', 'Artikel']]
        .filter(([t]) => zeilen[t] !== undefined)
        .map(([t, name]) => `${zeilen[t]} ${name}`);
    return teile.join(', ');
}

// Liefert false, wenn der Nutzer beenden möchte.
async function ordnerErreichbarMachen() {
    for (;;) {
        const st = datenablage.status();
        if (st.istStandard || st.erreichbar) return true;
        const { response } = await dialog.showMessageBox({
            type: 'warning',
            title: 'AP Rechnungstool',
            message: 'Der Datenordner ist nicht erreichbar.',
            detail: `${st.ordner}\n\nIst das Laufwerk (z. B. USB-Stick oder Netzlaufwerk) verbunden? Ihre Daten werden nicht `
                + 'verändert. Sie können es erneut versuchen oder einen anderen Ordner mit Ihren Daten auswählen.',
            buttons: ['Erneut versuchen', 'Ordner mit meinen Daten wählen…', 'Beenden'],
            defaultId: 0,
            cancelId: 2,
            noLink: true
        });
        if (response === 2) return false;
        if (response === 1) {
            const wahl = await dialog.showOpenDialog({ title: 'Ordner mit Ihren Daten wählen', properties: ['openDirectory'] });
            const ordner = !wahl.canceled && wahl.filePaths[0];
            if (!ordner) continue;
            if (!datenablage.dbVorhanden(ordner)) {
                await dialog.showMessageBox({ type: 'info', title: 'AP Rechnungstool', message: 'In diesem Ordner liegen keine Daten des AP Rechnungstools.', buttons: ['OK'] });
                continue;
            }
            datenablage.ordnerFestlegen(ordner);
        }
    }
}

// Store-Fassung, erster Start: Daten der Direktdownload-Version als Kopie übernehmen?
async function uebernahmeAnbieten() {
    if (!datenablage.istStoreVersion() || datenablage.dbVorhanden(datenablage.datenOrdner())) return null;
    const quelle = datenablage.direktVersionQuelle();
    if (!quelle) return null;
    for (;;) {
        const { response } = await dialog.showMessageBox({
            type: 'question',
            title: 'AP Rechnungstool',
            message: 'Auf diesem Computer wurden Daten der Direktdownload-Version gefunden.',
            detail: `Ordner: ${quelle.ordner}\nStand: ${datumText(quelle.geaendert)} · Größe: ${groesseText(quelle.groesse)}\n\n`
                + `„Daten übernehmen“ legt eine Kopie im Datenordner dieser Version an (${datenablage.datenOrdner()}). `
                + 'Die Originaldaten bleiben unverändert erhalten. Bitte schließen Sie vorher die Direktdownload-Version, falls sie geöffnet ist.\n\n'
                + 'Solange Sie noch keine eigenen Daten erfasst haben, können Sie die Übernahme auch später unter '
                + '„Einstellungen → Datenspeicherort“ starten.',
            buttons: ['Daten übernehmen (Kopie)', 'Jetzt nicht'],
            defaultId: 0,
            cancelId: 1,
            noLink: true
        });
        if (response === 1) return null;
        try {
            const ergebnis = datenablage.geschlosseneDatenKopieren(quelle.ordner, datenablage.datenOrdner());
            await dialog.showMessageBox({
                type: 'info',
                title: 'AP Rechnungstool',
                message: 'Die Daten wurden übernommen.',
                detail: `${zeilenText(ergebnis.zeilen)}. Die Kopie wurde geprüft; die Originaldaten in ${quelle.ordner} sind unverändert.`,
                buttons: ['OK']
            });
            return ergebnis;
        } catch (err) {
            const { response: weiter } = await dialog.showMessageBox({
                type: 'error',
                title: 'AP Rechnungstool',
                message: 'Die Übernahme hat nicht geklappt.',
                detail: `${err.message}\n\nEs wurde nichts verändert.`,
                buttons: ['Erneut versuchen', 'Ohne Übernahme fortfahren'],
                defaultId: 0,
                cancelId: 1,
                noLink: true
            });
            if (weiter === 1) return null;
        }
    }
}

// Öffnet die Datenbank; zeigt bei belegter Datenbank einen Hinweis. Liefert false = beenden.
async function datenbankOeffnenMitRueckfrage() {
    for (;;) {
        try {
            initDatabase(datenablage.datenOrdner());
            return true;
        } catch (err) {
            if (err.code !== 'DATENBANK_IN_BENUTZUNG') throw err;
            const { response } = await dialog.showMessageBox({
                type: 'warning',
                title: 'AP Rechnungstool',
                message: 'Die Daten sind gerade geöffnet.',
                detail: `${err.message}\n\nDatenordner: ${datenablage.datenOrdner()}`,
                buttons: ['Erneut versuchen', 'Beenden'],
                defaultId: 0,
                cancelId: 1,
                noLink: true
            });
            if (response === 1) return false;
        }
    }
}

// Ablauf beim Start. Liefert { ok, uebernahme } - ok=false: Programm beenden.
async function datenStarten() {
    if (!(await ordnerErreichbarMachen())) return { ok: false };
    const uebernahme = await uebernahmeAnbieten();
    if (!(await datenbankOeffnenMitRueckfrage())) return { ok: false };
    return { ok: true, uebernahme };
}

module.exports = { datenStarten, zeilenText };
