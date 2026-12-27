// Datenschutzhinweis beim ersten Start und nach jeder datenschutzrelevanten Änderung (ab 0.9.0).
//
// Der Haken bestätigt nur „gelesen und zur Kenntnis genommen“ - er ist KEINE Einwilligung.
// Einwilligungen für Online-Funktionen (Online-Adressbuch, Chat, Support) werden getrennt und
// freiwillig an der jeweiligen Funktion abgefragt; die App selbst ist ohne sie voll nutzbar.
//
// Bei jeder Änderung an den Abschnitten unten VERSION erhöhen - dann erscheint der Hinweis
// nach dem Update erneut.
const settings = require('../models/settings');

const VERSION = '2026-12-v2';
const SCHLUESSEL = 'datenschutz_bestaetigt';

// Store-Fassung: keine eigene Update-Abfrage bei GitHub (Updates kommen über den Microsoft Store).
function abschnitte() {
    const store = require('../datenablage').istStoreVersion();
    return [
        {
            titel: 'Ihre Daten bleiben auf Ihrem Rechner',
            text: 'Kunden, Artikel, Rechnungen und alle weiteren Angaben speichert das AP Rechnungstool nur lokal auf diesem Computer - '
                + 'im Datenordner, den Sie unter „Einstellungen → Datenspeicherort“ sehen und ändern können. AP Services hat darauf keinen Zugriff.'
        },
        {
            titel: 'Wann die App eine Verbindung aufbaut',
            text: (store
                ? 'Updates: Diese Version wird über den Microsoft Store aktualisiert; die App selbst fragt nicht nach Updates.\n'
                : 'Updates: Beim Start fragt die App bei GitHub nach einer neuen Version (dabei wird Ihre IP-Adresse übertragen, keine weiteren Daten).\n') +
                'Lizenz: Beim Eingeben des Produktschlüssels und gelegentlich danach wird er zusammen mit einer anonymen Gerätekennung beim Aktivierungsdienst von AP Services geprüft.\n' +
                'Lizenz kaufen: Der Knopf öffnet die Kaufseite von AP Services in Ihrem Browser; die Zahlung läuft dort über Stripe, nicht über die App.\n' +
                'E-Mail-Versand: nur wenn Sie ihn einrichten, über Ihren eigenen E-Mail-Anbieter.'
        },
        {
            titel: 'Freiwillige Online-Funktionen',
            text: 'Online-Adressbuch, Chat mit anderen Nutzern und Support-Chat nutzen Server von AP Services. Sie werden nur aktiv, wenn Sie bei der jeweiligen Funktion ausdrücklich zustimmen, und lassen sich jederzeit wieder abschalten.\n' +
                'Chat unter Nutzern: Nachrichten und Rechnungen sind Ende-zu-Ende verschlüsselt; AP Services kann sie nicht lesen.\n' +
                'Support-Chat: Ihre Nachrichten werden über den Messenger Telegram an AP Services weitergeleitet (Anbieter außerhalb der EU, nicht Ende-zu-Ende verschlüsselt).\n' +
                'Melden: Wenn Sie einen Eintrag oder Kontakt melden, erhält AP Services den Grund, Ihren Hinweistext und eine pseudonyme Kennung Ihrer Installation (zur Missbrauchsabwehr), nicht Ihren Namen.'
        },
        {
            titel: 'Ihre Rechte',
            text: 'Sie haben das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit und Widerspruch sowie auf Beschwerde bei einer Datenschutz-Aufsichtsbehörde. Kontakt: ap-handel@gmx.de. Die vollständige Datenschutzerklärung finden Sie unter ap-services-online.de/datenschutz.'
        }
    ];
}

function status() {
    let bestaetigt = null;
    try {
        bestaetigt = JSON.parse(settings.getWert(SCHLUESSEL) || 'null');
    } catch {
        bestaetigt = null;
    }
    return {
        version: VERSION,
        abschnitte: abschnitte(),
        anzeigen: !bestaetigt || bestaetigt.version !== VERSION,
        erstmals: !bestaetigt
    };
}

function bestaetigen(version) {
    if (version !== VERSION) throw new Error('Der Datenschutzhinweis wurde inzwischen geändert. Bitte erneut lesen.');
    settings.setWert(SCHLUESSEL, JSON.stringify({ version: VERSION, am: new Date().toISOString() }));
    return status();
}

module.exports = { status, bestaetigen, VERSION };
