// Echter SMTP-E-Mail-Versand für Rechnungen (Server, Zugangsdaten einmal
// zentral in den Einstellungen hinterlegen, dann per Knopfdruck Rechnung +
// vorformulierter Text direkt raus - im Gegensatz zum bisherigen mailto:-Weg
// in services/email.js, der nur das Standard-Mailprogramm mit Text vorbefüllt
// und die PDF lediglich im Explorer zum manuellen Anhängen anzeigt).
//
// Baut 1:1 auf demselben Muster wie der E-Mail-Versand in der Versand-
// Software (AP-Versand, app/services/rechnung_versand.py) auf: SMTP-
// Zugangsdaten global über die App hinweg (nicht je Absenderprofil - siehe
// Auftrag "E-Mail-Versand im Rechnungstool"), frei editierbarer Text mit
// Platzhaltern, eigene Testmail-Funktion ohne echte Rechnungsnummer/-daten
// zu verbrauchen.
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');

const settings = require('../models/settings');
const invoices = require('../models/invoices');
const customers = require('../models/customers');
const profiles = require('../models/profiles');
const secretStorage = require('./secret-storage');
const { extractEmail } = require('./email');
const { formatDatum } = require('./pdf-common');
const eRechnung = require('./e-rechnung');
const eDaten = require('../models/e-rechnung-daten');
const { musterRechnung } = require('./muster-rechnung');
const { zeichneRechnungPdf } = require('./invoice-pdf');

const SMTP_SCHLUESSEL = {
    host: 'smtp_host',
    port: 'smtp_port',
    benutzer: 'smtp_benutzer',
    // Alte, unverschlüsselte Speicherung (siehe Auftrag "SMTP-Sicherheit,
    // Secret-Handling und IPC-Härtung") - wird nur noch für die einmalige
    // Migration gelesen, nie mehr neu beschrieben.
    passwortKlartextAlt: 'smtp_passwort',
    // Neue, mit Electrons safeStorage verschlüsselte Speicherung (Base64-Text
    // in derselben bestehenden Schlüssel/Wert-Tabelle "einstellungen" - keine
    // neue Datenbank nur für Secrets, siehe Auftrag Punkt 16).
    passwortVerschluesselt: 'smtp_passwort_verschluesselt',
    absenderEmail: 'smtp_absender_email',
    verschluesselung: 'smtp_verschluesselung' // 'tls' | 'ssl' | 'keine'
};

const EMAIL_TEXT_SCHLUESSEL = 'email_text_rechnung';

// Welche Rechnungsarten an die E-Mail angehängt werden (ab 0.8.1).
// pdf: 'profil' = wie bisher (ZUGFeRD-PDF, wenn im Absenderprofil die
// E-Rechnung eingeschaltet ist, sonst normale PDF), 'normal', 'zugferd' oder
// 'keine'; xrechnung: zusätzlich die XRechnung als XML-Datei.
const ANHAENGE_SCHLUESSEL = 'email_anhaenge';
const PDF_ARTEN = ['profil', 'normal', 'zugferd', 'keine'];
const STANDARD_ANHAENGE = { pdf: 'profil', xrechnung: false };

// Feste Kopie jeder versendeten Rechnung (ab 0.9.1), z. B. an die Buchhaltung
// oder das Buchführungsprogramm. adressen: eine oder mehrere Adressen (durch
// Komma getrennt), art: 'cc' (für den Kunden sichtbar) oder 'bcc' (Blindkopie).
const KOPIE_SCHLUESSEL = 'email_kopie';
const KOPIE_ARTEN = ['cc', 'bcc'];
const STANDARD_KOPIE = { adressen: '', art: 'cc' };
const EMAIL_MUSTER = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

const STANDARD_EMAIL_TEXT =
    'Guten Tag,\n\n' +
    'anbei erhalten Sie die Rechnung {rechnungsnummer} von {firmenname} über {betrag}.\n\n' +
    'Bei Fragen antworten Sie gerne auf diese E-Mail.\n\n' +
    'Mit freundlichen Grüßen\n' +
    '{firmenname}';

// Fester Hinweis am Ende jeder E-Mail. Steht bewusst nicht im frei
// editierbaren Text und ist nicht änderbar. In der HTML-Fassung ist
// „AP Rechnungstool“ ein Link, in der reinen Textfassung steht die Adresse aus.
const SOFTWARE_NAME = 'AP Rechnungstool';
const SOFTWARE_LINK = 'https://ap-services-online.de/software/rechnungssoftware';
const SOFTWARE_ZEILE = `Erstellt mit dem ${SOFTWARE_NAME}: ${SOFTWARE_LINK}`;

function mitSoftwareZeile(text) {
    return `${String(text).replace(/\s+$/, '')}\n\n${SOFTWARE_ZEILE}`;
}

function htmlEscape(text) {
    return String(text).replace(/[&<>"']/g, (z) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[z]);
}

// HTML-Fassung: der Text des Nutzers unverändert (nur Zeilenumbrüche), darunter
// klein und grau der Hinweis mit Link.
function alsHtmlMitSoftwareZeile(text) {
    const inhalt = htmlEscape(String(text).replace(/\s+$/, '')).replace(/\r?\n/g, '<br>\n');
    return '<!doctype html><html><body>' +
        `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;">${inhalt}</div>` +
        '<p style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#8a8f98;margin-top:28px;">' +
        `Erstellt mit dem <a href="${SOFTWARE_LINK}" style="color:#3b6fd8;text-decoration:none;">${SOFTWARE_NAME}</a></p>` +
        '</body></html>';
}

// Platzhalter, die im frei editierbaren E-Mail-Text verwendet werden dürfen
// (siehe view-einstellungen.js, wird dort als Hinweistext angezeigt).
const VERFUEGBARE_PLATZHALTER = ['firmenname', 'kundenname', 'rechnungsnummer', 'rechnungsdatum', 'betrag'];

// Einmalige, verlustfreie Migration eines noch vorhandenen Klartext-
// Passworts (siehe Auftrag Punkt 3). Idempotent und gefahrlos wiederholbar:
// läuft ins Leere, sobald entweder kein Klartext mehr vorhanden ist oder
// bereits ein verschlüsselter Wert existiert. Der Klartext wird ERST
// geleert, nachdem die verschlüsselte Speicherung nachweislich geklappt hat -
// bei jedem Fehler bleibt der alte Wert unangetastet, es geht also nie
// Konfiguration verloren.
function migriereSmtpPasswortFallsNoetig() {
    const klartext = settings.getWert(SMTP_SCHLUESSEL.passwortKlartextAlt);
    const bereitsVerschluesselt = settings.getWert(SMTP_SCHLUESSEL.passwortVerschluesselt);
    if (!klartext || bereitsVerschluesselt) return;

    if (!secretStorage.verschluesselungVerfuegbar()) {
        // Bewusst NICHT den Klartext löschen und NICHT weiter versuchen - der
        // nächste Programmstart probiert es automatisch erneut, sobald die
        // sichere Speicherung (wieder) verfügbar ist. Kein stiller
        // Datenverlust, kein stiller Klartext-Fallback.
        console.error('SMTP-Passwort-Migration übersprungen: sichere Speicherung auf diesem System nicht verfügbar.');
        return;
    }

    try {
        const verschluesselt = secretStorage.verschluesseln(klartext);
        settings.setWert(SMTP_SCHLUESSEL.passwortVerschluesselt, verschluesselt);
        settings.setWert(SMTP_SCHLUESSEL.passwortKlartextAlt, '');
    } catch (err) {
        console.error('SMTP-Passwort-Migration fehlgeschlagen:', err.message);
    }
}

// Interne, NICHT exportierte Funktion mit dem entschlüsselten Passwort im
// Klartext - ausschließlich für den tatsächlichen Versand (siehe
// _transporter()) innerhalb dieser Datei verwendet. Verlässt den
// Main-Prozess nie (siehe getSmtpEinstellungen() weiter unten für die
// Renderer-taugliche, secret-freie Variante).
function _getSmtpKonfigurationRoh() {
    migriereSmtpPasswortFallsNoetig();
    const verschluesselt = settings.getWert(SMTP_SCHLUESSEL.passwortVerschluesselt);
    return {
        host: settings.getWert(SMTP_SCHLUESSEL.host) || '',
        port: settings.getWert(SMTP_SCHLUESSEL.port) || '587',
        benutzer: settings.getWert(SMTP_SCHLUESSEL.benutzer) || '',
        passwort: verschluesselt ? secretStorage.entschluesseln(verschluesselt) : '',
        absenderEmail: settings.getWert(SMTP_SCHLUESSEL.absenderEmail) || '',
        verschluesselung: settings.getWert(SMTP_SCHLUESSEL.verschluesselung) || 'tls'
    };
}

// Renderer-taugliche SMTP-Konfiguration OHNE jeden Passwortwert (weder
// Klartext noch verschlüsselt/Base64) - siehe Auftrag Punkt 4. Der Renderer
// erfährt nur, OB ein Passwort hinterlegt ist.
function getSmtpEinstellungen() {
    migriereSmtpPasswortFallsNoetig();
    return {
        host: settings.getWert(SMTP_SCHLUESSEL.host) || '',
        port: settings.getWert(SMTP_SCHLUESSEL.port) || '587',
        benutzer: settings.getWert(SMTP_SCHLUESSEL.benutzer) || '',
        passwortGespeichert: Boolean(settings.getWert(SMTP_SCHLUESSEL.passwortVerschluesselt)),
        absenderEmail: settings.getWert(SMTP_SCHLUESSEL.absenderEmail) || '',
        verschluesselung: settings.getWert(SMTP_SCHLUESSEL.verschluesselung) || 'tls'
    };
}

// Speichert die SMTP-Einstellungen. Für das Passwort gelten drei klar
// unterschiedene Fälle (siehe Auftrag Punkt 5):
//   A) daten.passwort leer/fehlt UND kein Lösch-Wunsch -> bestehendes Secret bleibt unangetastet
//   B) daten.passwort gesetzt                          -> altes Secret wird ersetzt, neu verschlüsselt
//   C) daten.passwortLoeschen === true (und kein neues Passwort eingegeben) -> Secret wird entfernt
function saveSmtpEinstellungen(daten) {
    settings.setWert(SMTP_SCHLUESSEL.host, daten.host || '');
    settings.setWert(SMTP_SCHLUESSEL.port, daten.port || '587');
    settings.setWert(SMTP_SCHLUESSEL.benutzer, daten.benutzer || '');

    if (daten.passwort) {
        // Fall B: neues Passwort ersetzt ein eventuell vorhandenes altes.
        settings.setWert(SMTP_SCHLUESSEL.passwortVerschluesselt, secretStorage.verschluesseln(daten.passwort));
    } else if (daten.passwortLoeschen) {
        // Fall C: explizite, eindeutige Aktion zum Entfernen des Passworts.
        settings.setWert(SMTP_SCHLUESSEL.passwortVerschluesselt, '');
    }
    // Fall A (Feld leer, kein Lösch-Wunsch): bewusst nichts tun - das
    // bestehende, bereits verschlüsselte Passwort bleibt unverändert.

    settings.setWert(SMTP_SCHLUESSEL.absenderEmail, daten.absenderEmail || '');
    settings.setWert(SMTP_SCHLUESSEL.verschluesselung, daten.verschluesselung || 'tls');
}

function getEmailText() {
    return settings.getWert(EMAIL_TEXT_SCHLUESSEL) || STANDARD_EMAIL_TEXT;
}

function saveEmailText(text) {
    settings.setWert(EMAIL_TEXT_SCHLUESSEL, text || STANDARD_EMAIL_TEXT);
}

function getAnhaenge() {
    try {
        const gespeichert = JSON.parse(settings.getWert(ANHAENGE_SCHLUESSEL) || 'null');
        if (gespeichert && PDF_ARTEN.includes(gespeichert.pdf)) {
            return { pdf: gespeichert.pdf, xrechnung: gespeichert.xrechnung === true };
        }
    } catch (err) { /* unlesbarer Wert -> Standard */ }
    return { ...STANDARD_ANHAENGE };
}

function anhaengePruefen(anhaenge) {
    const pdf = anhaenge && anhaenge.pdf;
    if (!PDF_ARTEN.includes(pdf)) throw new Error('Unbekannte Auswahl für den PDF-Anhang.');
    const xrechnung = Boolean(anhaenge.xrechnung);
    if (pdf === 'keine' && !xrechnung) {
        throw new Error('Bitte mindestens eine Rechnungsart für den E-Mail-Anhang auswählen.');
    }
    return { pdf, xrechnung };
}

function saveAnhaenge(anhaenge) {
    settings.setWert(ANHAENGE_SCHLUESSEL, JSON.stringify(anhaengePruefen(anhaenge)));
}

// Zerlegt die Eingabe in einzelne Adressen (Komma, Semikolon oder
// Zeilenumbruch) und wirft bei einer ungültigen Adresse mit verständlichem Text.
function kopieAdressenListe(eingabe) {
    const liste = String(eingabe || '').split(/[,;\n]/).map((a) => a.trim()).filter(Boolean);
    for (const adresse of liste) {
        if (!EMAIL_MUSTER.test(adresse)) {
            throw new Error(`„${adresse}“ ist keine gültige E-Mail-Adresse für die Kopie.`);
        }
    }
    return [...new Set(liste)];
}

function kopiePruefen(kopie) {
    const art = kopie && kopie.art;
    if (!KOPIE_ARTEN.includes(art)) throw new Error('Unbekannte Art der Kopie.');
    return { adressen: kopieAdressenListe(kopie.adressen).join(', '), art };
}

function getKopie() {
    try {
        const gespeichert = JSON.parse(settings.getWert(KOPIE_SCHLUESSEL) || 'null');
        if (gespeichert && KOPIE_ARTEN.includes(gespeichert.art)) {
            return { adressen: String(gespeichert.adressen || ''), art: gespeichert.art };
        }
    } catch (err) { /* unlesbarer Wert -> keine Kopie */ }
    return { ...STANDARD_KOPIE };
}

function saveKopie(kopie) {
    settings.setWert(KOPIE_SCHLUESSEL, JSON.stringify(kopiePruefen(kopie)));
}

function getEmailEinstellungen() {
    return {
        smtp: getSmtpEinstellungen(), emailText: getEmailText(), platzhalter: VERFUEGBARE_PLATZHALTER,
        anhaenge: getAnhaenge(), kopie: getKopie(), softwareName: SOFTWARE_NAME, softwareLink: SOFTWARE_LINK
    };
}

function saveEmailEinstellungen({ smtp, emailText, anhaenge, kopie }) {
    // Zuerst prüfen, damit eine ungültige Auswahl nichts halb speichert
    if (anhaenge !== undefined) anhaengePruefen(anhaenge);
    if (kopie !== undefined) kopiePruefen(kopie);
    if (anhaenge !== undefined) saveAnhaenge(anhaenge);
    if (kopie !== undefined) saveKopie(kopie);
    if (smtp) saveSmtpEinstellungen(smtp);
    if (emailText !== undefined) saveEmailText(emailText);
    return getEmailEinstellungen();
}

function istSmtpKonfiguriert() {
    const smtp = getSmtpEinstellungen();
    return Boolean(smtp.host && smtp.absenderEmail);
}

// Ordnet einen Versandfehler einer der in Auftrag Punkt 6/15 geforderten,
// für Endnutzer verständlichen Kategorien zu - gibt NIE err.message direkt
// aus, da SMTP-Server-Antworten in Ausnahmefällen Teile der Kommunikation
// (z.B. den Benutzernamen) enthalten könnten. Der technische Fehler wird
// stattdessen separat (siehe Aufrufer) nur mit err.code intern geloggt.
function _klassifiziereSmtpFehler(err) {
    switch (err.code) {
        case 'EAUTH':
            return 'Die Anmeldung beim E-Mail-Server ist fehlgeschlagen. Bitte prüfen Sie Benutzername, Passwort und die SMTP-Einstellungen.';
        case 'ECONNECTION':
        case 'ETIMEDOUT':
        case 'ENOTFOUND':
        case 'EDNS':
            return 'Der E-Mail-Server konnte nicht erreicht werden. Bitte prüfen Sie die Internetverbindung sowie SMTP-Server und Port.';
        case 'ESOCKET':
            return 'Die verschlüsselte Verbindung zum E-Mail-Server ist fehlgeschlagen. Bitte prüfen Sie Verschlüsselung (TLS/SSL) und Port.';
        case 'EENVELOPE':
            return 'Die E-Mail-Adresse des Empfängers oder Absenders wurde vom E-Mail-Server abgelehnt. Bitte prüfen Sie die Adresse.';
        case 'EMESSAGE':
            return 'Die E-Mail wurde vom E-Mail-Server nicht angenommen.';
        default:
            return 'Der E-Mail-Versand ist fehlgeschlagen. Bitte prüfen Sie die E-Mail-Einstellungen.';
    }
}

function _transporter(smtp) {
    const port = Number(smtp.port) || 587;
    return nodemailer.createTransport({
        host: smtp.host,
        port,
        secure: smtp.verschluesselung === 'ssl', // true = implizites TLS (meist Port 465)
        requireTLS: smtp.verschluesselung === 'tls', // erzwingt STARTTLS (meist Port 587)
        auth: smtp.benutzer ? { user: smtp.benutzer, pass: smtp.passwort } : undefined,
        connectionTimeout: 15000
    });
}

// Lässt unbekannte {platzhalter} unverändert stehen statt einen Fehler zu
// werfen - ein Tippfehler im Platzhalternamen im frei editierten Text darf
// den Versand nicht verhindern (siehe AP-Versand: _PlatzhalterSicher).
function _textRendern(vorlage, werte) {
    return String(vorlage).replace(/\{(\w+)\}/g, (treffer, name) => (
        Object.prototype.hasOwnProperty.call(werte, name) ? werte[name] : treffer
    ));
}

function _platzhalterWerte(invoice) {
    return {
        firmenname: invoice.profil_name || '',
        kundenname: invoice.kunde_name || '',
        rechnungsnummer: invoice.rechnungsnummer || '',
        rechnungsdatum: formatDatum(invoice.rechnungsdatum),
        betrag: `${(invoice.summen.brutto).toFixed(2).replace('.', ',')} €`
    };
}

async function _emailSenden(smtp, { empfaenger, absender, betreff, text, anhaenge, kopie }) {
    const transporter = _transporter(smtp);
    try {
        await transporter.sendMail({
            from: absender,
            to: empfaenger,
            ...(kopie && kopie.adressen.length ? { [kopie.art]: kopie.adressen } : {}),
            subject: betreff,
            text: mitSoftwareZeile(text),
            html: alsHtmlMitSoftwareZeile(text),
            attachments: anhaenge || []
        });
    } finally {
        transporter.close();
    }
}

// Zentrale Funktion für den "Per E-Mail senden"-Knopf bei Rechnungen (siehe
// register.js: invoices:sendEmail). Rendert die Rechnung als PDF an einen
// temporären Ort (Aufrufer übergibt renderInvoicePdf, um einen Zirkelbezug
// zu vermeiden - invoice-pdf.js benötigt selbst keine Kenntnis vom
// E-Mail-Versand) und verschickt sie über den zentral konfigurierten SMTP-
// Zugang. Wirft NIE - jeder Fehlerfall (keine E-Mail-Adresse, SMTP nicht
// eingerichtet, Verbindungsproblem) landet im Ergebnis-Objekt, damit die
// Renderer-Seite dem Nutzer eine verständliche Meldung zeigen kann, statt
// eine rote Konsolen-Fehlermeldung.
async function rechnungPerEmailSenden(invoiceId, renderInvoicePdfFn) {
    const invoice = invoices.get(invoiceId);
    if (!invoice) return { versendet: false, empfaenger: null, fehler: 'Rechnung nicht gefunden.' };

    // Backend-seitige Absicherung (nicht nur UI, siehe Auftrag Block 1,
    // Punkt 11/12): eine noch nicht finalisierte Rechnung wird NICHT still
    // automatisch finalisiert und verschickt. Der Renderer führt den Nutzer
    // stattdessen durch einen bewussten "Erst abschließen, dann versenden"-
    // Ablauf (siehe view-invoices.js); dieser Check schützt zusätzlich auch
    // vor einem direkten IPC-Aufruf, der diesen Ablauf umgeht.
    if (invoice.status !== 'finalisiert') {
        return {
            versendet: false, empfaenger: null,
            fehler: 'Diese Rechnung ist noch ein Entwurf. Bitte zuerst über "Rechnung abschließen" finalisieren, bevor sie per E-Mail versendet wird.'
        };
    }

    const customer = customers.get(invoice.customer_id);
    const empfaenger = extractEmail(customer.kontakt);
    if (!empfaenger) {
        return {
            versendet: false, empfaenger: null,
            fehler: 'Für diesen Kunden ist keine E-Mail-Adresse im Kontaktfeld hinterlegt.'
        };
    }

    if (!istSmtpKonfiguriert()) {
        return {
            versendet: false, empfaenger,
            fehler: 'E-Mail-Versand ist noch nicht eingerichtet (Einstellungen -> E-Mail-Versand).'
        };
    }

    // Die SMTP-Konfiguration inkl. entschlüsseltem Passwort wird ausschließlich
    // hier im Main-Prozess gelesen und verlässt diese Funktion nie - weder an
    // preload/renderer noch in Logs/Fehlermeldungen (siehe Auftrag Punkt 7).
    let smtp;
    try {
        smtp = _getSmtpKonfigurationRoh();
    } catch (err) {
        return { versendet: false, empfaenger, fehler: err.message };
    }
    if (smtp.benutzer && !smtp.passwort) {
        return {
            versendet: false, empfaenger,
            fehler: 'Für den E-Mail-Versand ist kein Passwort hinterlegt. Bitte in den E-Mail-Einstellungen ein Passwort eingeben.'
        };
    }

    const profile = profiles.get(invoice.sender_profile_id);
    const absender = (profile && profile.email) || smtp.absenderEmail;

    // Anhänge nach der Auswahl in den Einstellungen. Fehlen für eine
    // E-Rechnung Pflichtangaben, wird vor dem Versand mit der Liste abgebrochen.
    const auswahl = getAnhaenge();
    if ((auswahl.pdf === 'zugferd' || auswahl.xrechnung) && !require('./lizenz').istVollversion()) {
        return {
            versendet: false, empfaenger,
            fehler: 'Nur in der Vollversion: E-Rechnungen (ZUGFeRD/XRechnung) als Anhang sind in der Vollversion enthalten. ' +
                'Bitte unter Einstellungen → E-Mail-Versand „Normale PDF“ wählen oder einen Produktschlüssel eingeben.'
        };
    }
    let anhaenge;
    try {
        anhaenge = await _anhaengeErzeugen(auswahl, {
            dateiname: `Rechnung_${invoice.rechnungsnummer}`,
            pdf: (pfad, optionen) => renderInvoicePdfFn(invoiceId, pfad, optionen),
            xrechnung: () => eRechnung.erzeugeXml(invoiceId, 'xrechnung')
        });
    } catch (err) {
        if (err.pruefung) return { versendet: false, empfaenger, fehler: err.message };
        throw err;
    }

    // Feste Kopie aus den Einstellungen; die Empfängeradresse selbst nicht doppelt
    const kopieEinstellung = getKopie();
    const kopie = {
        art: kopieEinstellung.art,
        adressen: kopieAdressenListe(kopieEinstellung.adressen)
            .filter((a) => a.toLowerCase() !== empfaenger.toLowerCase())
    };

    try {
        await _emailSenden(smtp, {
            empfaenger,
            absender,
            betreff: `Rechnung ${invoice.rechnungsnummer} von ${invoice.profil_name}`,
            text: _textRendern(getEmailText(), _platzhalterWerte(invoice)),
            anhaenge,
            kopie
        });
        return { versendet: true, empfaenger, kopie: kopie.adressen, fehler: null };
    } catch (err) {
        console.error('Rechnungsversand fehlgeschlagen (Code:', err.code, ')');
        return { versendet: false, empfaenger, fehler: _klassifiziereSmtpFehler(err) };
    } finally {
        _tempAufraeumen(anhaenge);
    }
}

// Baut die Anhänge nach der Auswahl. quelle.pdf(pfad, optionen) schreibt die
// PDF ({} = wie im Absenderprofil, { eRechnung: true/false }), quelle.xrechnung()
// liefert das XML. Bei einem Fehler werden angelegte Dateien wieder entfernt.
async function _anhaengeErzeugen(auswahl, quelle) {
    const anhaenge = [];
    try {
        if (auswahl.pdf !== 'keine') {
            const sicher = quelle.dateiname.replace(/[^\w-]/g, '_');
            const pfad = path.join(require('electron').app.getPath('temp'), `${sicher}-${Date.now()}.pdf`);
            anhaenge.push({ filename: `${quelle.dateiname}.pdf`, path: pfad });
            const optionen = auswahl.pdf === 'profil' ? {} : { eRechnung: auswahl.pdf === 'zugferd' };
            await quelle.pdf(pfad, optionen);
        }
        if (auswahl.xrechnung) {
            anhaenge.push({
                filename: `${quelle.dateiname}-xrechnung.xml`,
                content: quelle.xrechnung(),
                contentType: 'application/xml'
            });
        }
    } catch (err) {
        _tempAufraeumen(anhaenge);
        throw err;
    }
    return anhaenge;
}

// Anhänge mit Pfad sind immer temporäre PDFs aus _anhaengeErzeugen()
function _tempAufraeumen(anhaenge) {
    for (const a of anhaenge || []) {
        if (a.path) fs.unlink(a.path, () => {});
    }
}

// Testmail: dieselben Anhänge wie bei einer echten Rechnung, aber aus einer
// Muster-Rechnung, die nur im Speicher besteht (siehe muster-rechnung.js) -
// es wird nichts in die Datenbank geschrieben und keine Rechnungsnummer
// verbraucht. anhaenge = aktuelle (auch noch nicht gespeicherte) Auswahl aus
// den Einstellungen. Die feste Kopie bekommt die Testmail bewusst nicht, damit
// keine Muster-Rechnung in der Buchhaltung landet.
async function testmailSenden(empfaenger, emailText, anhaenge) {
    if (!istSmtpKonfiguriert()) {
        return { ok: false, fehler: 'E-Mail-Versand ist noch nicht eingerichtet.' };
    }
    if (!empfaenger) {
        return { ok: false, fehler: 'Bitte eine Test-Empfängeradresse angeben.' };
    }
    let auswahl;
    try {
        auswahl = anhaenge ? anhaengePruefen(anhaenge) : getAnhaenge();
    } catch (err) {
        return { ok: false, fehler: err.message };
    }

    let smtp;
    try {
        smtp = _getSmtpKonfigurationRoh();
    } catch (err) {
        return { ok: false, fehler: err.message };
    }
    if (smtp.benutzer && !smtp.passwort) {
        return {
            ok: false,
            fehler: 'Für den E-Mail-Versand ist kein Passwort hinterlegt. Bitte in den E-Mail-Einstellungen ein Passwort eingeben.'
        };
    }

    const muster = musterRechnung();
    const musterWerte = {
        firmenname: muster.invoice.profil_name,
        kundenname: muster.invoice.kunde_name,
        rechnungsnummer: muster.invoice.rechnungsnummer,
        rechnungsdatum: formatDatum(muster.invoice.rechnungsdatum),
        betrag: `${muster.invoice.summen.brutto.toFixed(2).replace('.', ',')} €`
    };
    // „Wie im Absenderprofil“: E-Rechnung, sobald sie in einem Profil eingeschaltet ist
    const zugferdImProfil = profiles.list().some((p) => eDaten.profil(p.id).aktiv);

    let anhaengeListe = [];
    try {
        anhaengeListe = await _anhaengeErzeugen(auswahl, {
            dateiname: 'Beispiel-Rechnung',
            pdf: (pfad, optionen) => {
                const alsERechnung = optionen.eRechnung != null ? optionen.eRechnung : zugferdImProfil;
                const xml = alsERechnung ? eRechnung.erzeugeXmlAus(muster, 'zugferd') : null;
                return zeichneRechnungPdf({ invoice: muster.invoice, profile: muster.profil, customer: muster.kunde, xml }, pfad);
            },
            xrechnung: () => eRechnung.erzeugeXmlAus(muster, 'xrechnung')
        });
        await _emailSenden(smtp, {
            empfaenger,
            absender: smtp.absenderEmail,
            betreff: 'Testmail: Rechnungsversand',
            text: _textRendern(emailText || getEmailText(), musterWerte),
            anhaenge: anhaengeListe
        });
        return { ok: true, fehler: null, anhaenge: anhaengeListe.map((a) => a.filename) };
    } catch (err) {
        console.error('Testmail fehlgeschlagen (Code:', err.code, ')');
        return { ok: false, fehler: err.pruefung ? err.message : _klassifiziereSmtpFehler(err) };
    } finally {
        _tempAufraeumen(anhaengeListe);
    }
}

module.exports = {
    getEmailEinstellungen,
    saveEmailEinstellungen,
    istSmtpKonfiguriert,
    rechnungPerEmailSenden,
    testmailSenden,
    migriereSmtpPasswortFallsNoetig,
    getAnhaenge,
    getKopie,
    mitSoftwareZeile,
    VERFUEGBARE_PLATZHALTER
};
