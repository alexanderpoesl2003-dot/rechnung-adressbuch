// Datenordner wechseln und Daten der Direktdownload-Version übernehmen (Einstellungen →
// Datenspeicherort). Die Regeln der Ablage stehen in ../datenablage.js; hier wird zusätzlich die
// laufende Datenbank geschlossen und am neuen Ort wieder geöffnet - ohne Programmneustart, weil ein
// Neustart in der Store-Fassung die Paketidentität verlieren könnte.
//
// Grundsätze: Bisherige Daten bleiben immer unverändert liegen (Kopie statt Verschieben), im Ziel
// wird nie eine vorhandene Datenbank überschrieben, und bei jedem Fehler wird der bisherige Ordner
// weiterverwendet.
const fs = require('fs');
const path = require('path');
const datenablage = require('../datenablage');
const { getDb, initDatabase, closeDatabase, getUserDataDir } = require('../db');
const settings = require('../models/settings');

function zurueckZum(ordner) {
    datenablage.ordnerFestlegen(ordner);
    initDatabase(ordner);
}

// modus 'kopieren': aktuelle Daten in den (leeren) Zielordner kopieren und dort weiterarbeiten.
// modus 'verwenden': im Zielordner liegen bereits Daten (z. B. von einem anderen Computer oder
// einer Sicherung) - künftig diese verwenden.
function wechseln(zielEingabe, modus) {
    if (!zielEingabe || typeof zielEingabe !== 'string') throw new Error('Kein Ordner angegeben.');
    const ziel = path.resolve(zielEingabe);
    const bisher = getUserDataDir();
    if (datenablage.gleicherPfad(ziel, bisher)) throw new Error('Das ist bereits der aktuelle Datenordner.');
    if (datenablage.ordnerPruefen(ziel).includes('appdata')) throw new Error(datenablage.HINWEISTEXTE.appdata);

    let kopie = null;
    if (modus === 'kopieren') {
        kopie = datenablage.offeneDatenKopieren(getDb(), bisher, ziel);
    } else if (modus === 'verwenden') {
        if (!datenablage.dbVorhanden(ziel)) throw new Error('In diesem Ordner liegen keine Daten des AP Rechnungstools.');
    } else {
        throw new Error('Unbekannte Auswahl.');
    }

    closeDatabase();
    try {
        datenablage.ordnerFestlegen(ziel);
        initDatabase(ziel);
    } catch (err) {
        zurueckZum(bisher);
        throw new Error(`Der Wechsel hat nicht geklappt (${err.message}). Es wird weiter der bisherige Ordner verwendet.`);
    }
    return { ordner: ziel, bisher, zeilen: kopie ? kopie.zeilen : null, logos: kopie ? kopie.logos : 0 };
}

// Store-Fassung: Daten der Direktdownload-Version nachträglich übernehmen - nur solange hier noch
// keine eigenen Geschäftsdaten erfasst wurden. Die (leere) Datenbank dieser Version wird dazu nur
// umbenannt, nicht gelöscht.
function direktUebernehmen() {
    if (!datenablage.istStoreVersion()) throw new Error('Nur in der Microsoft-Store-Version verfügbar.');
    const quelle = datenablage.direktVersionQuelle();
    if (!quelle) throw new Error('Es wurden keine Daten der Direktdownload-Version gefunden.');
    if (datenablage.enthaeltGeschaeftsdaten(getDb())) {
        throw new Error('In dieser Version wurden bereits eigene Daten erfasst - sie werden nicht ersetzt. Übertragen Sie '
            + 'die Daten stattdessen mit „Backup jetzt erstellen“ in der Direktdownload-Version und „Backup wiederherstellen“ hier.');
    }

    const ordner = getUserDataDir();
    const stempel = new Date().toISOString().replace(/[:.]/g, '-');
    const db = datenablage.DB_DATEI;
    closeDatabase();
    const beiseite = [];
    for (const endung of ['', '-wal', '-shm']) {
        const datei = path.join(ordner, db + endung);
        if (!fs.existsSync(datei)) continue;
        const neu = path.join(ordner, `rechnung-adressbuch.leer-${stempel}.sqlite${endung}`);
        fs.renameSync(datei, neu);
        beiseite.push([datei, neu]);
    }

    try {
        const ergebnis = datenablage.geschlosseneDatenKopieren(quelle.ordner, ordner);
        initDatabase(ordner);
        settings.setWert('datenuebernahme', JSON.stringify({ von: quelle.ordner, am: new Date().toISOString(), zeilen: ergebnis.zeilen }));
        return { quelle: quelle.ordner, zeilen: ergebnis.zeilen, logos: ergebnis.logos };
    } catch (err) {
        closeDatabase();
        // Eine eventuell schon angelegte Kopie beiseitelegen, dann den vorherigen Zustand herstellen
        for (const endung of ['', '-wal', '-shm']) {
            const datei = path.join(ordner, db + endung);
            if (fs.existsSync(datei)) fs.renameSync(datei, path.join(ordner, `rechnung-adressbuch.fehlgeschlagen-${stempel}.sqlite${endung}`));
        }
        for (const [original, neu] of beiseite) fs.renameSync(neu, original);
        initDatabase(ordner);
        throw new Error(`Die Übernahme hat nicht geklappt (${err.message}). Es wurde nichts verändert.`);
    }
}

module.exports = { wechseln, direktUebernehmen };
