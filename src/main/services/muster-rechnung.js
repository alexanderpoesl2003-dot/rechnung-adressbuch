// Muster-Rechnung für die Testmail: Sie besteht nur im Speicher, wird nie in
// die Datenbank geschrieben und verbraucht keine Rechnungsnummer. So sieht man
// in der Testmail genau die Anhänge, die auch echte Rechnungs-E-Mails haben.
const { calculateTotals } = require('../models/invoices');

function heute() {
    return new Date().toISOString().slice(0, 10);
}

function musterRechnung() {
    const positionen = [
        { position: 1, artikel_nr: 'M-1', bezeichnung: 'Beispielartikel', menge: 2, einheit: 'C62', einzelpreis_netto: 8.4, mwst_satz: 19 }
    ];
    const invoice = {
        rechnungsnummer: 'MUSTER-VORSCHAU',
        rechnungsdatum: heute(),
        leistungsdatum: heute(),
        profil_name: 'Beispiel-Firma',
        kunde_name: 'Max Mustermann',
        positionen,
        summen: calculateTotals(positionen),
        extra_text: 'Dies ist eine Muster-Rechnung aus der Testmail – keine echte Rechnung, es wurde keine Rechnungsnummer verbraucht.',
        textBausteine: [],
        freier_text: ''
    };
    const profil = {
        name: 'Beispiel-Firma', briefkopf_name: 'Beispiel-Firma', strasse: 'Musterstraße 1', plz: '12345', ort: 'Musterstadt',
        telefon: '0123 456789', email: 'info@example.com', iban: 'DE02120300000000202051', bic: 'BYLADEM1001',
        bank_name: 'Beispielbank', steuernummer: '123/456/78901', ust_id: 'DE123456789', logo_pfad: null
    };
    const kunde = {
        kundennummer: 'K-MUSTER', anrede: '', vorname_ansprechpartner: 'Max', nachname_firma: 'Max Mustermann',
        strasse: 'Beispielweg 2', plz: '12345', ort: 'Musterstadt', kontakt: 'max@example.com'
    };
    return {
        invoice, profil, kunde,
        eProfil: { aktiv: true, zahlungsziel_tage: 14, befreiungsgrund: '' },
        eKunde: { leitweg_id: '', email: 'max@example.com' }
    };
}

module.exports = { musterRechnung };
