// Online-Adressbuch (ab Version 0.7.0): freiwilliges, zentrales Adressbuch auf
// dem AP-Server (Dienst ap-adressbuch). Nutzer können - nur mit ausdrücklicher
// Einwilligung und erst nach Bestätigung per E-Mail - ihre eigene Adresse
// veröffentlichen, damit andere Nutzer sie beim Schreiben einer Rechnung finden.
//
// Verbindung ausschließlich über HTTPS (verschlüsselt). Unverschlüsseltes HTTP
// ist nur für einen Testserver auf demselben Rechner erlaubt (127.0.0.1).
// Jede Installation bekommt beim ersten Gebrauch einen eigenen, zufälligen
// Zugangsschlüssel vom Server; er erlaubt nur, den EIGENEN Eintrag zu ändern
// oder zu löschen, und wird - wenn möglich - mit der sicheren Speicherung des
// Betriebssystems verschlüsselt abgelegt.
const settings = require('../models/settings');
const customers = require('../models/customers');
const profiles = require('../models/profiles');
const secretStorage = require('./secret-storage');

const STANDARD_URL = 'https://adressbuch.ap-services-online.de';
const SCHLUESSEL_EINSTELLUNG = 'online_adressbuch_schluessel';
const TIMEOUT_MS = 10000;

// Muss zu EINWILLIGUNG_VERSIONEN im Server (ap-adressbuch/server.js) passen.
const EINWILLIGUNG_VERSION = '2026-12-v1';
const EINWILLIGUNG_TEXT =
    'Ich willige ein, dass meine oben angegebenen Kontaktdaten (Name, Anschrift, E-Mail-Adresse und ' +
    'ggf. Telefonnummer) im AP Online-Adressbuch gespeichert und anderen Nutzern des AP Rechnungstools ' +
    'bei der Suche angezeigt werden, damit sie mich als Rechnungsempfänger übernehmen können. ' +
    'Sichtbar wird der Eintrag erst, nachdem ich den Link in der Bestätigungs-E-Mail geöffnet habe. ' +
    'Ich kann die Einwilligung jederzeit in der App oder über den Link in der E-Mail widerrufen; ' +
    'der Eintrag wird dann sofort gelöscht. Weitere Informationen: Datenschutzerklärung unter ' +
    'ap-services-online.de/datenschutz (Abschnitt 8).';

const FEHLERTEXTE = {
    einwilligung_fehlt: 'Ohne Ihre Einwilligung kann kein Eintrag veröffentlicht werden.',
    zu_viele_anfragen: 'Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.',
    mail_fehler: 'Die Bestätigungs-E-Mail konnte gerade nicht versendet werden. Bitte später erneut auf „Speichern“ klicken.',
    nicht_angemeldet: 'Die Verbindung zum Online-Adressbuch muss neu eingerichtet werden. Bitte erneut versuchen.',
    'pflichtfeld:name': 'Bitte Name bzw. Firma angeben.',
    'pflichtfeld:strasse': 'Bitte Straße und Hausnummer angeben.',
    'pflichtfeld:plz': 'Bitte die Postleitzahl angeben.',
    'pflichtfeld:ort': 'Bitte den Ort angeben.',
    'pflichtfeld:email': 'Bitte die E-Mail-Adresse angeben.',
    'ungueltig:email': 'Die E-Mail-Adresse ist ungültig.',
    'ungueltig:plz': 'Die Postleitzahl ist ungültig.',
    'ungueltig:telefon': 'Die Telefonnummer enthält ungültige Zeichen.'
};

// Nur für Tests und die Browser-Vorschau austauschbar.
const umgebung = {
    url: process.env.AP_ADRESSBUCH_URL || STANDARD_URL,
    fetch: null
};

function basisUrl() {
    const url = new URL(umgebung.url);
    const lokal = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    if (url.protocol !== 'https:' && !(lokal && url.protocol === 'http:')) {
        throw new Error('Das Online-Adressbuch darf nur über eine verschlüsselte Verbindung (HTTPS) angesprochen werden.');
    }
    return umgebung.url.replace(/\/$/, '');
}

function standardFetch(url, optionen) {
    // net.fetch nutzt die Proxy-Einstellungen des Systems (wie die Lizenz-Aktivierung).
    const electron = require('electron');
    return electron.net && electron.net.fetch ? electron.net.fetch(url, optionen) : fetch(url, optionen);
}

async function anfrage(methode, pfad, { body, schluessel } = {}) {
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (schluessel) headers.Authorization = `Bearer ${schluessel}`;
    let antwort;
    try {
        antwort = await (umgebung.fetch || standardFetch)(`${basisUrl()}${pfad}`, {
            method: methode,
            headers,
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(TIMEOUT_MS)
        });
    } catch (err) {
        if (err.message && err.message.includes('HTTPS')) throw err;
        throw new Error('Das Online-Adressbuch ist gerade nicht erreichbar. Bitte Internetverbindung prüfen.');
    }
    let daten = {};
    try {
        daten = await antwort.json();
    } catch {
        // leere oder fehlerhafte Antwort - unten über den Status behandelt
    }
    if (!antwort.ok) {
        const fehler = new Error(FEHLERTEXTE[daten.fehler] || 'Das Online-Adressbuch hat die Anfrage abgelehnt.');
        fehler.code = daten.fehler;
        throw fehler;
    }
    return daten;
}

function schluesselLesen() {
    const wert = settings.getWert(SCHLUESSEL_EINSTELLUNG);
    if (!wert) return null;
    if (wert.startsWith('klar:')) return wert.slice(5);
    try {
        return secretStorage.entschluesseln(wert.replace(/^enc:/, ''));
    } catch {
        return null; // z.B. nach Systemwechsel - dann einfach neu einrichten
    }
}

function schluesselSpeichern(schluessel) {
    // Der Schlüssel erlaubt nur das Ändern des eigenen Eintrags; ohne sichere
    // Speicherung des Betriebssystems (manche Linux-Systeme) wird er im Klartext
    // in der lokalen Datenbank abgelegt statt die Funktion zu verweigern.
    const wert = secretStorage.verschluesselungVerfuegbar()
        ? `enc:${secretStorage.verschluesseln(schluessel)}`
        : `klar:${schluessel}`;
    settings.setWert(SCHLUESSEL_EINSTELLUNG, wert);
}

async function schluesselHolen() {
    const vorhanden = schluesselLesen();
    if (vorhanden) return vorhanden;
    const { schluessel } = await anfrage('POST', '/api/v1/installation');
    schluesselSpeichern(schluessel);
    return schluessel;
}

// Führt eine Anfrage mit Zugangsschlüssel aus; ist er dem Server unbekannt
// (z.B. Server neu aufgesetzt), wird einmalig ein neuer geholt.
async function mitSchluessel(methode, pfad, body) {
    let schluessel = await schluesselHolen();
    try {
        return await anfrage(methode, pfad, { body, schluessel });
    } catch (err) {
        if (err.code !== 'nicht_angemeldet') throw err;
        settings.setWert(SCHLUESSEL_EINSTELLUNG, null);
        schluessel = await schluesselHolen();
        return anfrage(methode, pfad, { body, schluessel });
    }
}

// Vorschlag für das Formular „eigener Eintrag“ aus dem ersten Absenderprofil.
function vorschlagAusProfil() {
    const p = profiles.list()[0];
    if (!p) return {};
    return { name: p.briefkopf_name || p.name, strasse: p.strasse, plz: p.plz, ort: p.ort, email: p.email, telefon: p.telefon };
}

async function status() {
    const einwilligung = { version: EINWILLIGUNG_VERSION, text: EINWILLIGUNG_TEXT };
    if (!settings.getWert(SCHLUESSEL_EINSTELLUNG)) {
        // Noch nie benutzt: nicht ungefragt Kontakt zum Server aufnehmen.
        return { eintrag: null, vorschlag: vorschlagAusProfil(), einwilligung };
    }
    const { eintrag } = await mitSchluessel('GET', '/api/v1/eintrag');
    return { eintrag, vorschlag: vorschlagAusProfil(), einwilligung };
}

async function speichern(daten, einwilligungErteilt) {
    if (einwilligungErteilt !== true) throw new Error(FEHLERTEXTE.einwilligung_fehlt);
    return mitSchluessel('PUT', '/api/v1/eintrag', {
        daten,
        einwilligung: { erteilt: true, version: EINWILLIGUNG_VERSION }
    });
}

async function loeschen() {
    if (!settings.getWert(SCHLUESSEL_EINSTELLUNG)) return { geloescht: false };
    return mitSchluessel('DELETE', '/api/v1/eintrag');
}

async function suche(begriff) {
    const q = String(begriff || '').trim();
    if (q.length < 3) return { treffer: [] };
    const eigenesProfil = profiles.list()[0];
    const plz = eigenesProfil && eigenesProfil.plz ? eigenesProfil.plz : '';
    return mitSchluessel('GET', `/api/v1/suche?q=${encodeURIComponent(q)}&plz=${encodeURIComponent(plz)}`);
}

// Übernimmt einen Treffer ins lokale Adressbuch. Ist die Adresse dort schon
// vorhanden (gleiche E-Mail oder gleicher Name + PLZ), wird der bestehende
// Kunde zurückgegeben statt ein Duplikat anzulegen.
function uebernehmen(treffer) {
    if (!treffer || !treffer.name) throw new Error('Kein gültiger Eintrag ausgewählt.');
    const email = String(treffer.email || '').toLowerCase();
    const vorhanden = customers.list().find((k) =>
        (email && String(k.kontakt || '').toLowerCase().includes(email)) ||
        (k.nachname_firma === treffer.name && (k.plz || '') === (treffer.plz || '')));
    if (vorhanden) return { kunde: vorhanden, neu: false };
    const kunde = customers.create({
        nachname_firma: treffer.name,
        vorname_ansprechpartner: treffer.vorname || null,
        strasse: treffer.strasse,
        plz: treffer.plz,
        ort: treffer.ort,
        kontakt: [treffer.email, treffer.telefon].filter(Boolean).join(', '),
        notiz: `Aus dem Online-Adressbuch übernommen am ${new Date().toLocaleDateString('de-DE')}`
    });
    return { kunde, neu: true };
}

module.exports = { status, speichern, loeschen, suche, uebernehmen, umgebung, EINWILLIGUNG_VERSION };
