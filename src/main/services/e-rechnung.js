// E-Rechnung (ab 0.8.0): erzeugt aus einer vorhandenen Rechnung die
// strukturierten Rechnungsdaten nach EN 16931 in der Syntax UN/CEFACT CII.
//   - 'zugferd':   Profil EN 16931 (ZUGFeRD 2 / Factur-X) - wird als
//                  factur-x.xml in das Rechnungs-PDF eingebettet (invoice-pdf.js)
//   - 'xrechnung': XRechnung 3.0 (CII) - reine XML-Datei, v.a. für Behörden
//
// Die Rechnung selbst wird dabei NUR GELESEN: es wird nichts an Rechnung,
// Positionen oder Historie geschrieben. Dadurch lassen sich auch ältere,
// bereits abgeschlossene Rechnungen nachträglich als E-Rechnung ausgeben -
// mit genau dem Inhalt, den sie schon haben.
//
// Wie beim PDF werden Absender- und Kundendaten in ihrem aktuellen Stand
// verwendet. Mengeneinheiten gibt es ab 0.8.0 (models/einheiten.js); ältere
// Rechnungen ohne gespeicherte Einheit werden mit "C62" (Stück) übertragen.
const profiles = require('../models/profiles');
const customers = require('../models/customers');
const invoices = require('../models/invoices');
const eDaten = require('../models/e-rechnung-daten');
const { extractEmail } = require('./email');

const FORMATE = {
    zugferd: {
        name: 'ZUGFeRD (EN 16931)',
        guideline: 'urn:cen.eu:en16931:2017'
    },
    xrechnung: {
        name: 'XRechnung 3.0',
        guideline: 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0'
    }
};
const PEPPOL_PROZESS = 'urn:fdc:peppol.eu:2017:poacc:billing:01.0';

const runden = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const betrag = (n) => runden(n).toFixed(2);

// Zahl ohne Exponentialschreibweise und ohne unnötige Nachkommastellen
function zahl(n, maxStellen = 4) {
    const text = Number(n).toFixed(maxStellen).replace(/0+$/, '').replace(/\.$/, '');
    return text === '-0' ? '0' : text;
}

function xml(text) {
    return String(text == null ? '' : text)
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

const datum102 = (iso) => iso.replace(/-/g, '');

function datumPlusTage(iso, tage) {
    const [j, m, t] = iso.split('-').map(Number);
    const d = new Date(Date.UTC(j, m - 1, t + tage));
    return d.toISOString().slice(0, 10);
}

function formatDatumDe(iso) {
    const [j, m, t] = iso.split('-');
    return `${t}.${m}.${j}`;
}

const leer = (v) => v == null || String(v).trim() === '';
const iban = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();

// Sammelt alle Angaben einer Rechnung, die für die E-Rechnung gebraucht werden.
function sammeln(invoiceId) {
    const invoice = invoices.get(invoiceId);
    if (!invoice) throw new Error('Rechnung nicht gefunden.');
    const profil = profiles.get(invoice.sender_profile_id);
    const kunde = customers.get(invoice.customer_id);
    return aufbereiten({ invoice, profil, kunde, eProfil: eDaten.profil(profil.id), eKunde: eDaten.kunde(kunde.id) });
}

// Wie sammeln(), aber aus bereits vorliegenden Angaben (z. B. der
// Muster-Rechnung für die Testmail, die nie in der Datenbank steht).
function aufbereiten({ invoice, profil, kunde, eProfil, eKunde }) {

    const positionen = invoice.positionen.map((p) => {
        const satz = Number(p.mwst_satz) || 0;
        return {
            nr: p.position,
            artikelNr: p.artikel_nr || '',
            einheit: p.einheit || 'C62',
            ohneEinheit: !p.einheit,
            bezeichnung: p.bezeichnung,
            menge: Number(p.menge) || 0,
            preis: Number(p.einzelpreis_netto) || 0,
            netto: runden((Number(p.menge) || 0) * (Number(p.einzelpreis_netto) || 0)),
            satz,
            kategorie: satz > 0 ? 'S' : 'E'
        };
    });

    const gruppen = new Map();
    for (const p of positionen) {
        const schluessel = `${p.kategorie}|${p.satz}`;
        const g = gruppen.get(schluessel) || { kategorie: p.kategorie, satz: p.satz, basis: 0 };
        g.basis = runden(g.basis + p.netto);
        gruppen.set(schluessel, g);
    }
    const steuern = Array.from(gruppen.values())
        .sort((a, b) => a.satz - b.satz)
        .map((g) => ({ ...g, steuer: runden(g.basis * g.satz / 100) }));

    const netto = runden(positionen.reduce((s, p) => s + p.netto, 0));
    const steuerGesamt = runden(steuern.reduce((s, g) => s + g.steuer, 0));
    const brutto = runden(netto + steuerGesamt);

    const notizen = [
        invoice.extra_text,
        ...(invoice.textBausteine || []).map((t) => `${t.titel}: ${t.inhalt}`),
        invoice.freier_text
    ].filter((t) => !leer(t));

    return {
        invoice,
        profil,
        kunde,
        eProfil,
        eKunde,
        kundenEmail: eKunde.email || extractEmail(kunde.kontakt),
        positionen,
        steuern,
        summen: { netto, steuerGesamt, brutto },
        notizen,
        leistungsdatum: invoice.leistungsdatum || invoice.rechnungsdatum,
        faelligAm: datumPlusTage(invoice.rechnungsdatum, eProfil.zahlungsziel_tage)
    };
}

// Prüft, ob alle Pflichtangaben vorhanden sind. Liefert verständliche
// Meldungen mit dem Ort, an dem man sie ergänzt.
function pruefenDaten(d, format) {
    const fehler = [];
    const hinweise = [];
    const imProfil = (text) => fehler.push({ text, ort: 'Absenderprofil', profilId: d.profil.id });
    const beimKunden = (text) => fehler.push({ text, ort: 'Kunde', kundeId: d.kunde.id });

    if (leer(d.profil.briefkopf_name)) imProfil('Name im Briefkopf fehlt.');
    if (leer(d.profil.strasse) || leer(d.profil.plz) || leer(d.profil.ort)) imProfil('Anschrift (Straße, PLZ, Ort) ist unvollständig.');
    if (leer(d.profil.ust_id) && leer(d.profil.steuernummer)) imProfil('Steuernummer oder USt-IdNr. fehlt.');
    if (leer(d.kunde.nachname_firma)) beimKunden('Name/Firma fehlt.');
    if (leer(d.kunde.strasse) || leer(d.kunde.plz) || leer(d.kunde.ort)) beimKunden('Anschrift (Straße, PLZ, Ort) ist unvollständig.');
    if (d.positionen.some((p) => p.kategorie === 'E') && leer(d.eProfil.befreiungsgrund)) {
        imProfil('Die Rechnung enthält Positionen mit 0 % MwSt. Bitte unter „E-Rechnung“ den Grund angeben (z. B. „Kleinunternehmer gemäß § 19 UStG“).');
    }
    if (d.positionen.some((p) => leer(p.bezeichnung))) {
        fehler.push({ text: 'Mindestens eine Position hat keine Bezeichnung.', ort: 'Rechnung' });
    }

    // Die E-Rechnung rechnet - wie vorgeschrieben - mit auf Cent gerundeten
    // Zeilenbeträgen. Hat eine Position Bruchteile von Cent, könnte sich der
    // Gesamtbetrag vom PDF um einen Cent unterscheiden; dann lieber gar keine
    // E-Rechnung als eine mit abweichendem Betrag.
    const app = d.invoice.summen;
    if (runden(app.netto) !== d.summen.netto || runden(app.brutto) !== d.summen.brutto) {
        fehler.push({
            ort: 'Rechnung',
            text: `Rundungsdifferenz: Die Rechnung weist ${betrag(app.brutto)} € aus, nach Cent-genauer Rundung der Positionen ` +
                `ergäben sich ${betrag(d.summen.brutto)} €. Für diese Rechnung kann keine E-Rechnung erzeugt werden.`
        });
    }

    if (format === 'xrechnung') {
        if (leer(d.profil.email)) imProfil('E-Mail-Adresse fehlt (für XRechnung Pflicht).');
        if (leer(d.profil.telefon)) imProfil('Telefonnummer fehlt (für XRechnung Pflicht).');
        if (leer(d.profil.iban)) imProfil('IBAN fehlt (für XRechnung Pflicht).');
        if (leer(d.kundenEmail)) beimKunden('E-Mail-Adresse fehlt (für XRechnung Pflicht). Bitte beim Kunden unter „E-Rechnung“ oder im Kontaktfeld eintragen.');
        if (leer(d.eKunde.leitweg_id)) {
            hinweise.push('Keine Leitweg-ID beim Kunden: Als Käuferreferenz wird die Kundennummer eingetragen. Behörden verlangen eine Leitweg-ID.');
        }
    } else if (leer(d.profil.iban)) {
        hinweise.push('Im Absenderprofil ist keine IBAN hinterlegt – die E-Rechnung enthält dann keine Bankverbindung.');
    }
    if (d.positionen.some((p) => p.ohneEinheit)) {
        hinweise.push('Diese Rechnung stammt aus einer älteren Version ohne Mengeneinheiten – die Positionen werden mit der Einheit „Stück“ übertragen.');
    }
    return { ok: fehler.length === 0, fehler, hinweise };
}

function pruefen(invoiceId, format = 'zugferd') {
    if (!FORMATE[format]) throw new Error('Unbekanntes E-Rechnungsformat.');
    return pruefenDaten(sammeln(invoiceId), format);
}

function adresseXml(strasse, plz, ort) {
    return '<ram:PostalTradeAddress>' +
        (leer(plz) ? '' : `<ram:PostcodeCode>${xml(plz)}</ram:PostcodeCode>`) +
        (leer(strasse) ? '' : `<ram:LineOne>${xml(strasse)}</ram:LineOne>`) +
        (leer(ort) ? '' : `<ram:CityName>${xml(ort)}</ram:CityName>`) +
        '<ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>';
}

const datumXml = (iso) => `<udt:DateTimeString format="102">${datum102(iso)}</udt:DateTimeString>`;

// Erzeugt das CII-XML. Wirft einen Fehler mit allen fehlenden Angaben, wenn
// die Prüfung nicht bestanden ist.
function erzeugeXml(invoiceId, format = 'zugferd') {
    if (!FORMATE[format]) throw new Error('Unbekanntes E-Rechnungsformat.');
    return xmlAusDaten(sammeln(invoiceId), format);
}

// Für Rechnungen, die nicht in der Datenbank stehen (Muster für die Testmail)
function erzeugeXmlAus(angaben, format = 'zugferd') {
    if (!FORMATE[format]) throw new Error('Unbekanntes E-Rechnungsformat.');
    return xmlAusDaten(aufbereiten(angaben), format);
}

function xmlAusDaten(d, format) {
    const pruefung = pruefenDaten(d, format);
    if (!pruefung.ok) {
        const fehler = new Error('Die E-Rechnung kann nicht erstellt werden:\n' +
            pruefung.fehler.map((f) => `• ${f.ort}: ${f.text}`).join('\n'));
        fehler.pruefung = pruefung;
        throw fehler;
    }
    const { invoice, profil, kunde, eProfil, eKunde } = d;
    const xr = format === 'xrechnung';

    const zeilen = d.positionen.map((p) =>
        '<ram:IncludedSupplyChainTradeLineItem>' +
        `<ram:AssociatedDocumentLineDocument><ram:LineID>${p.nr}</ram:LineID></ram:AssociatedDocumentLineDocument>` +
        '<ram:SpecifiedTradeProduct>' +
        (p.artikelNr ? `<ram:SellerAssignedID>${xml(p.artikelNr)}</ram:SellerAssignedID>` : '') +
        `<ram:Name>${xml(p.bezeichnung)}</ram:Name></ram:SpecifiedTradeProduct>` +
        '<ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice>' +
        `<ram:ChargeAmount>${zahl(p.preis)}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>` +
        `<ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="${xml(p.einheit)}">${zahl(p.menge)}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>` +
        '<ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode>' +
        `<ram:CategoryCode>${p.kategorie}</ram:CategoryCode><ram:RateApplicablePercent>${zahl(p.satz, 2)}</ram:RateApplicablePercent></ram:ApplicableTradeTax>` +
        `<ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${betrag(p.netto)}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation>` +
        '</ram:SpecifiedLineTradeSettlement></ram:IncludedSupplyChainTradeLineItem>').join('');

    const kontaktVerkaeufer = (xr || !leer(profil.telefon) || !leer(profil.email))
        ? '<ram:DefinedTradeContact>' +
          `<ram:PersonName>${xml(profil.briefkopf_name)}</ram:PersonName>` +
          (leer(profil.telefon) ? '' : `<ram:TelephoneUniversalCommunication><ram:CompleteNumber>${xml(profil.telefon)}</ram:CompleteNumber></ram:TelephoneUniversalCommunication>`) +
          (leer(profil.email) ? '' : `<ram:EmailURIUniversalCommunication><ram:URIID>${xml(profil.email)}</ram:URIID></ram:EmailURIUniversalCommunication>`) +
          '</ram:DefinedTradeContact>'
        : '';

    const verkaeufer = '<ram:SellerTradeParty>' +
        `<ram:Name>${xml(profil.briefkopf_name)}</ram:Name>` +
        kontaktVerkaeufer +
        adresseXml(profil.strasse, profil.plz, profil.ort) +
        (leer(profil.email) ? '' : `<ram:URIUniversalCommunication><ram:URIID schemeID="EM">${xml(profil.email)}</ram:URIID></ram:URIUniversalCommunication>`) +
        (leer(profil.ust_id) ? '' : `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${xml(profil.ust_id.replace(/\s+/g, ''))}</ram:ID></ram:SpecifiedTaxRegistration>`) +
        (leer(profil.steuernummer) ? '' : `<ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">${xml(profil.steuernummer)}</ram:ID></ram:SpecifiedTaxRegistration>`) +
        '</ram:SellerTradeParty>';

    const kaeufer = '<ram:BuyerTradeParty>' +
        `<ram:ID>${xml(kunde.kundennummer)}</ram:ID>` +
        `<ram:Name>${xml(kunde.nachname_firma)}</ram:Name>` +
        (leer(kunde.vorname_ansprechpartner) ? '' : `<ram:DefinedTradeContact><ram:PersonName>${xml(kunde.vorname_ansprechpartner)}</ram:PersonName></ram:DefinedTradeContact>`) +
        adresseXml(kunde.strasse, kunde.plz, kunde.ort) +
        (leer(d.kundenEmail) ? '' : `<ram:URIUniversalCommunication><ram:URIID schemeID="EM">${xml(d.kundenEmail)}</ram:URIID></ram:URIUniversalCommunication>`) +
        '</ram:BuyerTradeParty>';

    const kaeuferReferenz = eKunde.leitweg_id || (xr ? kunde.kundennummer : '');

    const zahlung = leer(profil.iban) ? '' :
        '<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode>' +
        `<ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${xml(iban(profil.iban))}</ram:IBANID>` +
        `<ram:AccountName>${xml(profil.briefkopf_name)}</ram:AccountName></ram:PayeePartyCreditorFinancialAccount>` +
        (leer(profil.bic) ? '' : `<ram:PayeeSpecifiedCreditorFinancialInstitution><ram:BICID>${xml(profil.bic.replace(/\s+/g, '').toUpperCase())}</ram:BICID></ram:PayeeSpecifiedCreditorFinancialInstitution>`) +
        '</ram:SpecifiedTradeSettlementPaymentMeans>';

    const steuern = d.steuern.map((g) =>
        '<ram:ApplicableTradeTax>' +
        `<ram:CalculatedAmount>${betrag(g.steuer)}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode>` +
        (g.kategorie === 'E' ? `<ram:ExemptionReason>${xml(eProfil.befreiungsgrund)}</ram:ExemptionReason>` : '') +
        `<ram:BasisAmount>${betrag(g.basis)}</ram:BasisAmount><ram:CategoryCode>${g.kategorie}</ram:CategoryCode>` +
        `<ram:RateApplicablePercent>${zahl(g.satz, 2)}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`).join('');

    const zahlungsbedingung = eProfil.zahlungsziel_tage > 0
        ? `Zahlbar innerhalb von ${eProfil.zahlungsziel_tage} Tagen bis ${formatDatumDe(d.faelligAm)} ohne Abzug.`
        : 'Zahlbar sofort ohne Abzug.';

    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"' +
        ' xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"' +
        ' xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100"' +
        ' xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">' +
        '<rsm:ExchangedDocumentContext>' +
        `<ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>${PEPPOL_PROZESS}</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>` +
        `<ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${FORMATE[format].guideline}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>` +
        '</rsm:ExchangedDocumentContext>' +
        '<rsm:ExchangedDocument>' +
        `<ram:ID>${xml(invoice.rechnungsnummer)}</ram:ID><ram:TypeCode>380</ram:TypeCode>` +
        `<ram:IssueDateTime>${datumXml(invoice.rechnungsdatum)}</ram:IssueDateTime>` +
        d.notizen.map((n) => `<ram:IncludedNote><ram:Content>${xml(n)}</ram:Content></ram:IncludedNote>`).join('') +
        '</rsm:ExchangedDocument>' +
        '<rsm:SupplyChainTradeTransaction>' +
        zeilen +
        '<ram:ApplicableHeaderTradeAgreement>' +
        (kaeuferReferenz ? `<ram:BuyerReference>${xml(kaeuferReferenz)}</ram:BuyerReference>` : '') +
        verkaeufer + kaeufer +
        '</ram:ApplicableHeaderTradeAgreement>' +
        '<ram:ApplicableHeaderTradeDelivery><ram:ActualDeliverySupplyChainEvent>' +
        `<ram:OccurrenceDateTime>${datumXml(d.leistungsdatum)}</ram:OccurrenceDateTime>` +
        '</ram:ActualDeliverySupplyChainEvent></ram:ApplicableHeaderTradeDelivery>' +
        '<ram:ApplicableHeaderTradeSettlement>' +
        `<ram:PaymentReference>${xml(invoice.rechnungsnummer)}</ram:PaymentReference>` +
        '<ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>' +
        zahlung + steuern +
        `<ram:SpecifiedTradePaymentTerms><ram:Description>${xml(zahlungsbedingung)}</ram:Description>` +
        `<ram:DueDateDateTime>${datumXml(d.faelligAm)}</ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>` +
        '<ram:SpecifiedTradeSettlementHeaderMonetarySummation>' +
        `<ram:LineTotalAmount>${betrag(d.summen.netto)}</ram:LineTotalAmount>` +
        `<ram:TaxBasisTotalAmount>${betrag(d.summen.netto)}</ram:TaxBasisTotalAmount>` +
        `<ram:TaxTotalAmount currencyID="EUR">${betrag(d.summen.steuerGesamt)}</ram:TaxTotalAmount>` +
        `<ram:GrandTotalAmount>${betrag(d.summen.brutto)}</ram:GrandTotalAmount>` +
        `<ram:DuePayableAmount>${betrag(d.summen.brutto)}</ram:DuePayableAmount>` +
        '</ram:SpecifiedTradeSettlementHeaderMonetarySummation>' +
        '</ram:ApplicableHeaderTradeSettlement>' +
        '</rsm:SupplyChainTradeTransaction>' +
        '</rsm:CrossIndustryInvoice>\n';
}

module.exports = { FORMATE, pruefen, erzeugeXml, erzeugeXmlAus };
