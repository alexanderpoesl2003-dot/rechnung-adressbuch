// Empfangene E-Rechnungen lesbar machen (ab 0.8.0): XRechnung/ZUGFeRD als
// XML-Datei (Syntax CII oder UBL) oder als PDF mit eingebetteter XML-Datei.
// Liefert ein einheitliches, einfaches Objekt für die Anzeige. Es wird nichts
// gespeichert - die Datei wird nur gelesen.
const { DOMParser } = require('@xmldom/xmldom');

const MAX_GROESSE = 20 * 1024 * 1024;

const EINHEITEN = {
    C62: 'Stück', H87: 'Stück', XPP: 'Stück', EA: 'Stück', HUR: 'Std.', MIN: 'Min.', DAY: 'Tag(e)', WEE: 'Woche(n)',
    MON: 'Monat(e)', KGM: 'kg', GRM: 'g', TNE: 't', LTR: 'l', MTR: 'm', MTK: 'm²', MTQ: 'm³', KMT: 'km',
    LS: 'Pauschale', SET: 'Satz', P1: '%', KWH: 'kWh'
};

const DOKUMENTARTEN = {
    380: 'Rechnung', 381: 'Gutschrift', 384: 'Korrigierte Rechnung', 389: 'Selbst ausgestellte Rechnung',
    326: 'Teilrechnung', 875: 'Teilschlussrechnung', 876: 'Teilrechnung', 877: 'Schlussrechnung', 751: 'Rechnungsinformation'
};

// --- kleine, namensraum-unabhängige DOM-Helfer ------------------------------
function kinder(knoten, name) {
    const ergebnis = [];
    if (!knoten) return ergebnis;
    for (let k = knoten.firstChild; k; k = k.nextSibling) {
        if (k.nodeType === 1 && k.localName === name) ergebnis.push(k);
    }
    return ergebnis;
}

function pfad(knoten, ...namen) {
    let aktuell = knoten;
    for (const name of namen) {
        aktuell = kinder(aktuell, name)[0];
        if (!aktuell) return null;
    }
    return aktuell;
}

function text(knoten, ...namen) {
    const k = namen.length ? pfad(knoten, ...namen) : knoten;
    return k && k.textContent ? k.textContent.trim() : '';
}

function zahl(t) {
    if (t === '' || t == null) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
}

function datum(t) {
    if (!t) return '';
    if (/^\d{8}$/.test(t)) return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`;
    return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : t;
}

const einheit = (code) => EINHEITEN[code] || code || '';

// --- CII (ZUGFeRD, Factur-X, XRechnung in CII-Syntax) -----------------------
function parteiCii(p) {
    if (!p) return null;
    const steuer = kinder(p, 'SpecifiedTaxRegistration').map((r) => pfad(r, 'ID')).filter(Boolean);
    const nachSchema = (schema) => {
        const k = steuer.find((id) => id.getAttribute('schemeID') === schema);
        return k ? k.textContent.trim() : '';
    };
    const adresse = pfad(p, 'PostalTradeAddress');
    const kontakt = pfad(p, 'DefinedTradeContact');
    return {
        name: text(p, 'Name'),
        ansprechpartner: text(kontakt, 'PersonName'),
        strasse: [text(adresse, 'LineOne'), text(adresse, 'LineTwo')].filter(Boolean).join(', '),
        plz: text(adresse, 'PostcodeCode'),
        ort: text(adresse, 'CityName'),
        land: text(adresse, 'CountryID'),
        ustId: nachSchema('VA'),
        steuernummer: nachSchema('FC'),
        telefon: text(kontakt, 'TelephoneUniversalCommunication', 'CompleteNumber'),
        email: text(kontakt, 'EmailURIUniversalCommunication', 'URIID') || text(p, 'URIUniversalCommunication', 'URIID')
    };
}

function lesenCii(wurzel) {
    const dokument = pfad(wurzel, 'ExchangedDocument');
    const transaktion = pfad(wurzel, 'SupplyChainTradeTransaction');
    const vereinbarung = pfad(transaktion, 'ApplicableHeaderTradeAgreement');
    const abrechnung = pfad(transaktion, 'ApplicableHeaderTradeSettlement');
    const summen = pfad(abrechnung, 'SpecifiedTradeSettlementHeaderMonetarySummation');
    const waehrung = text(abrechnung, 'InvoiceCurrencyCode') || 'EUR';
    const zahlungsart = pfad(abrechnung, 'SpecifiedTradeSettlementPaymentMeans');
    const bedingungen = pfad(abrechnung, 'SpecifiedTradePaymentTerms');
    const steuerSumme = kinder(summen, 'TaxTotalAmount');
    const steuerInWaehrung = steuerSumme.find((s) => !s.getAttribute('currencyID') || s.getAttribute('currencyID') === waehrung) || steuerSumme[0];

    return {
        syntax: 'CII',
        profil: text(wurzel, 'ExchangedDocumentContext', 'GuidelineSpecifiedDocumentContextParameter', 'ID'),
        nummer: text(dokument, 'ID'),
        art: DOKUMENTARTEN[text(dokument, 'TypeCode')] || `Dokumentart ${text(dokument, 'TypeCode')}`,
        datum: datum(text(dokument, 'IssueDateTime', 'DateTimeString')),
        leistungsdatum: datum(text(transaktion, 'ApplicableHeaderTradeDelivery', 'ActualDeliverySupplyChainEvent', 'OccurrenceDateTime', 'DateTimeString')),
        faelligAm: datum(text(bedingungen, 'DueDateDateTime', 'DateTimeString')),
        waehrung,
        referenz: text(vereinbarung, 'BuyerReference'),
        bestellnummer: text(vereinbarung, 'BuyerOrderReferencedDocument', 'IssuerAssignedID'),
        notizen: kinder(dokument, 'IncludedNote').map((n) => text(n, 'Content')).filter(Boolean),
        verkaeufer: parteiCii(pfad(vereinbarung, 'SellerTradeParty')),
        kaeufer: parteiCii(pfad(vereinbarung, 'BuyerTradeParty')),
        positionen: kinder(transaktion, 'IncludedSupplyChainTradeLineItem').map((z) => {
            const menge = pfad(z, 'SpecifiedLineTradeDelivery', 'BilledQuantity');
            return {
                nr: text(z, 'AssociatedDocumentLineDocument', 'LineID'),
                artikelNr: text(z, 'SpecifiedTradeProduct', 'SellerAssignedID'),
                bezeichnung: text(z, 'SpecifiedTradeProduct', 'Name'),
                beschreibung: text(z, 'SpecifiedTradeProduct', 'Description'),
                menge: zahl(text(menge)),
                einheit: einheit(menge && menge.getAttribute('unitCode')),
                preis: zahl(text(z, 'SpecifiedLineTradeAgreement', 'NetPriceProductTradePrice', 'ChargeAmount')),
                satz: zahl(text(z, 'SpecifiedLineTradeSettlement', 'ApplicableTradeTax', 'RateApplicablePercent')),
                netto: zahl(text(z, 'SpecifiedLineTradeSettlement', 'SpecifiedTradeSettlementLineMonetarySummation', 'LineTotalAmount'))
            };
        }),
        steuern: kinder(abrechnung, 'ApplicableTradeTax').map((s) => ({
            kategorie: text(s, 'CategoryCode'),
            satz: zahl(text(s, 'RateApplicablePercent')),
            basis: zahl(text(s, 'BasisAmount')),
            betrag: zahl(text(s, 'CalculatedAmount')),
            grund: text(s, 'ExemptionReason')
        })),
        summen: {
            netto: zahl(text(summen, 'TaxBasisTotalAmount')) ?? zahl(text(summen, 'LineTotalAmount')),
            steuer: zahl(text(steuerInWaehrung)),
            brutto: zahl(text(summen, 'GrandTotalAmount')),
            vorausbezahlt: zahl(text(summen, 'TotalPrepaidAmount')),
            faellig: zahl(text(summen, 'DuePayableAmount'))
        },
        zahlung: {
            iban: text(zahlungsart, 'PayeePartyCreditorFinancialAccount', 'IBANID'),
            kontoinhaber: text(zahlungsart, 'PayeePartyCreditorFinancialAccount', 'AccountName'),
            bic: text(zahlungsart, 'PayeeSpecifiedCreditorFinancialInstitution', 'BICID'),
            verwendungszweck: text(abrechnung, 'PaymentReference'),
            bedingungen: text(bedingungen, 'Description')
        }
    };
}

// --- UBL (XRechnung in UBL-Syntax) ------------------------------------------
function parteiUbl(p) {
    if (!p) return null;
    const adresse = pfad(p, 'PostalAddress');
    const steuer = kinder(p, 'PartyTaxScheme');
    const ust = steuer.find((s) => text(s, 'TaxScheme', 'ID') === 'VAT');
    const andere = steuer.find((s) => s !== ust);
    return {
        name: text(p, 'PartyName', 'Name') || text(p, 'PartyLegalEntity', 'RegistrationName'),
        ansprechpartner: text(p, 'Contact', 'Name'),
        strasse: [text(adresse, 'StreetName'), text(adresse, 'AdditionalStreetName')].filter(Boolean).join(', '),
        plz: text(adresse, 'PostalZone'),
        ort: text(adresse, 'CityName'),
        land: text(adresse, 'Country', 'IdentificationCode'),
        ustId: text(ust, 'CompanyID'),
        steuernummer: text(andere, 'CompanyID'),
        telefon: text(p, 'Contact', 'Telephone'),
        email: text(p, 'Contact', 'ElectronicMail') || text(p, 'EndpointID')
    };
}

function lesenUbl(wurzel) {
    const gutschrift = wurzel.localName === 'CreditNote';
    const zeilenName = gutschrift ? 'CreditNoteLine' : 'InvoiceLine';
    const mengenName = gutschrift ? 'CreditedQuantity' : 'InvoicedQuantity';
    const summen = pfad(wurzel, 'LegalMonetaryTotal');
    const zahlungsart = pfad(wurzel, 'PaymentMeans');
    const waehrung = text(wurzel, 'DocumentCurrencyCode') || 'EUR';
    const steuerGesamt = kinder(wurzel, 'TaxTotal');
    const steuerInWaehrung = steuerGesamt.find((t) => {
        const b = pfad(t, 'TaxAmount');
        return b && (!b.getAttribute('currencyID') || b.getAttribute('currencyID') === waehrung);
    }) || steuerGesamt[0];
    const typ = text(wurzel, gutschrift ? 'CreditNoteTypeCode' : 'InvoiceTypeCode');

    return {
        syntax: 'UBL',
        profil: text(wurzel, 'CustomizationID'),
        nummer: text(wurzel, 'ID'),
        art: DOKUMENTARTEN[typ] || (gutschrift ? 'Gutschrift' : 'Rechnung'),
        datum: datum(text(wurzel, 'IssueDate')),
        leistungsdatum: datum(text(wurzel, 'Delivery', 'ActualDeliveryDate')),
        faelligAm: datum(text(wurzel, 'DueDate') || text(wurzel, 'PaymentMeans', 'PaymentDueDate')),
        waehrung,
        referenz: text(wurzel, 'BuyerReference'),
        bestellnummer: text(wurzel, 'OrderReference', 'ID'),
        notizen: kinder(wurzel, 'Note').map((n) => text(n)).filter(Boolean),
        verkaeufer: parteiUbl(pfad(wurzel, 'AccountingSupplierParty', 'Party')),
        kaeufer: parteiUbl(pfad(wurzel, 'AccountingCustomerParty', 'Party')),
        positionen: kinder(wurzel, zeilenName).map((z) => {
            const menge = pfad(z, mengenName);
            return {
                nr: text(z, 'ID'),
                artikelNr: text(z, 'Item', 'SellersItemIdentification', 'ID'),
                bezeichnung: text(z, 'Item', 'Name'),
                beschreibung: text(z, 'Item', 'Description'),
                menge: zahl(text(menge)),
                einheit: einheit(menge && menge.getAttribute('unitCode')),
                preis: zahl(text(z, 'Price', 'PriceAmount')),
                satz: zahl(text(z, 'Item', 'ClassifiedTaxCategory', 'Percent')),
                netto: zahl(text(z, 'LineExtensionAmount'))
            };
        }),
        steuern: kinder(steuerInWaehrung, 'TaxSubtotal').map((s) => ({
            kategorie: text(s, 'TaxCategory', 'ID'),
            satz: zahl(text(s, 'TaxCategory', 'Percent')),
            basis: zahl(text(s, 'TaxableAmount')),
            betrag: zahl(text(s, 'TaxAmount')),
            grund: text(s, 'TaxCategory', 'TaxExemptionReason')
        })),
        summen: {
            netto: zahl(text(summen, 'TaxExclusiveAmount')) ?? zahl(text(summen, 'LineExtensionAmount')),
            steuer: zahl(text(steuerInWaehrung, 'TaxAmount')),
            brutto: zahl(text(summen, 'TaxInclusiveAmount')),
            vorausbezahlt: zahl(text(summen, 'PrepaidAmount')),
            faellig: zahl(text(summen, 'PayableAmount'))
        },
        zahlung: {
            iban: text(zahlungsart, 'PayeeFinancialAccount', 'ID'),
            kontoinhaber: text(zahlungsart, 'PayeeFinancialAccount', 'Name'),
            bic: text(zahlungsart, 'PayeeFinancialAccount', 'FinancialInstitutionBranch', 'ID'),
            verwendungszweck: text(zahlungsart, 'PaymentID'),
            bedingungen: kinder(wurzel, 'PaymentTerms').map((t) => text(t, 'Note')).filter(Boolean).join(' ')
        }
    };
}

function lesenXml(inhalt) {
    const textInhalt = Buffer.isBuffer(inhalt) ? inhalt.toString('utf8') : String(inhalt);
    // Keine DTDs/Entitäten aus fremden Dateien verarbeiten
    if (/<!DOCTYPE/i.test(textInhalt)) throw new Error('Die Datei enthält eine DOCTYPE-Angabe und wird aus Sicherheitsgründen nicht geöffnet.');
    let dokument;
    try {
        dokument = new DOMParser({ onError: () => {} }).parseFromString(textInhalt.replace(/^﻿/, ''), 'text/xml');
    } catch {
        dokument = null;
    }
    const wurzel = dokument && dokument.documentElement;
    if (!wurzel) throw new Error('Die Datei ist keine lesbare XML-Datei.');
    if (wurzel.localName === 'CrossIndustryInvoice') return lesenCii(wurzel);
    if (wurzel.localName === 'Invoice' || wurzel.localName === 'CreditNote') return lesenUbl(wurzel);
    throw new Error('Die Datei ist keine E-Rechnung (weder XRechnung noch ZUGFeRD).');
}

// Sucht in einer PDF nach der eingebetteten Rechnungs-XML (ZUGFeRD/Factur-X).
async function xmlAusPdf(inhalt) {
    const { PDFDocument, PDFName, PDFDict, PDFArray, PDFString, PDFHexString, PDFRawStream, decodePDFRawStream } = require('pdf-lib');
    let pdf;
    try {
        pdf = await PDFDocument.load(inhalt, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
    } catch {
        pdf = null;
    }
    if (!pdf || !pdf.catalog) throw new Error('Die PDF-Datei konnte nicht gelesen werden.');
    const dateien = [];
    const nameVon = (wert) => (wert instanceof PDFString || wert instanceof PDFHexString ? wert.decodeText() : '');
    const dateispezifikation = (spec) => {
        if (!(spec instanceof PDFDict)) return;
        const ef = spec.lookupMaybe(PDFName.of('EF'), PDFDict);
        const stream = ef && (ef.lookup(PDFName.of('UF')) || ef.lookup(PDFName.of('F')));
        if (!(stream instanceof PDFRawStream)) return;
        const name = nameVon(spec.lookup(PDFName.of('UF'))) || nameVon(spec.lookup(PDFName.of('F')));
        dateien.push({ name, stream });
    };
    const besucht = new Set();
    const namensbaum = (knoten, tiefe = 0) => {
        if (!(knoten instanceof PDFDict) || tiefe > 20 || besucht.has(knoten)) return;
        besucht.add(knoten);
        const namen = knoten.lookupMaybe(PDFName.of('Names'), PDFArray);
        if (namen) for (let i = 1; i < namen.size(); i += 2) dateispezifikation(namen.lookup(i));
        const unter = knoten.lookupMaybe(PDFName.of('Kids'), PDFArray);
        if (unter) for (let i = 0; i < unter.size(); i++) namensbaum(unter.lookup(i), tiefe + 1);
    };
    try {
        const katalogNamen = pdf.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
        if (katalogNamen) namensbaum(katalogNamen.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict));
        const af = pdf.catalog.lookupMaybe(PDFName.of('AF'), PDFArray);
        if (af) for (let i = 0; i < af.size(); i++) dateispezifikation(af.lookup(i));
    } catch {
        // beschädigte Verzeichnisstruktur - wie „keine eingebettete Datei“ behandeln
    }

    const bekannt = ['factur-x.xml', 'zugferd-invoice.xml', 'xrechnung.xml', 'order-x.xml'];
    const treffer = dateien.find((d) => bekannt.includes(d.name.toLowerCase())) ||
        dateien.find((d) => d.name.toLowerCase().endsWith('.xml'));
    if (!treffer) throw new Error('Diese PDF enthält keine E-Rechnung (keine eingebettete XML-Datei). Es ist eine normale PDF-Rechnung.');
    try {
        return Buffer.from(decodePDFRawStream(treffer.stream).decode());
    } catch {
        throw new Error('Die eingebettete Rechnungsdatei in dieser PDF ist beschädigt.');
    }
}

// inhalt: Buffer der Datei; name: Dateiname (nur zur Erkennung PDF/XML)
async function lesen(inhalt, name = '') {
    if (!Buffer.isBuffer(inhalt)) throw new Error('Keine Datei übergeben.');
    if (inhalt.length > MAX_GROESSE) throw new Error('Die Datei ist zu groß (höchstens 20 MB).');
    const istPdf = inhalt.subarray(0, 5).toString('latin1') === '%PDF-' || /\.pdf$/i.test(name);
    const rechnung = lesenXml(istPdf ? await xmlAusPdf(inhalt) : inhalt);
    rechnung.quelle = istPdf ? 'PDF mit eingebetteten Rechnungsdaten (ZUGFeRD/Factur-X)' : 'XML-Datei';
    return rechnung;
}

module.exports = { lesen, lesenXml };
