// Einführung (erster Start) und „Neu in dieser Version“ (erster Start nach
// einem Update) - siehe Grundregel in CLAUDE.md. Die Texte und Touren selbst
// stehen in der Oberfläche (renderer/js/neuigkeiten.js); hier wird nur
// gemerkt, welche Programmversion der Nutzer zuletzt gesehen hat.
const { app } = require('electron');
const { getDb } = require('../db');
const settings = require('../models/settings');

const ZULETZT_GESEHEN = 'zuletzt_gesehene_version';

function status() {
    const zuletztGesehen = settings.getWert(ZULETZT_GESEHEN);
    let neuinstallation = false;
    if (!zuletztGesehen) {
        // Ohne gemerkte Version: Gibt es schon Daten, lief vorher eine ältere
        // Version (vor 0.7.0 gab es diesen Eintrag noch nicht) -> Update.
        const db = getDb();
        const daten = db.prepare('SELECT (SELECT COUNT(*) FROM customers) + (SELECT COUNT(*) FROM invoices) + (SELECT COUNT(*) FROM belege) AS n').get().n;
        neuinstallation = daten === 0;
    }
    return { version: app.getVersion(), zuletztGesehen, neuinstallation };
}

function gesehen() {
    settings.setWert(ZULETZT_GESEHEN, app.getVersion());
    return true;
}

module.exports = { status, gesehen };
