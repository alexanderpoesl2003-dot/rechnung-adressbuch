const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const profiles = require('../models/profiles');
const customers = require('../models/customers');
const invoices = require('../models/invoices');
const eRechnung = require('./e-rechnung');
const eDaten = require('../models/e-rechnung-daten');
const lizenz = require('./lizenz');
const {
    PAGE_MARGIN,
    formatDatum,
    drawBriefkopf,
    drawAnschriften,
    drawBelegkopf,
    drawPositionstabelle,
    drawSummenzeile,
    drawExtraText,
    drawTextbausteine,
    drawFusszeile
} = require('./pdf-common');

// Rendert eine Rechnung als PDF im Layout: Briefkopf/Logo, Absender- und
// Kundenanschrift, Rechnungskopf, Positionstabelle, Summenzeile (MwSt je
// verwendetem Satz getrennt in Euro ausgewiesen), Extrafeld und die
// gewählten Textbausteine/Freitext darunter.
// Gibt ein Promise zurück, das erst auflöst, wenn die Datei vollständig
// geschrieben wurde (pdfkit schreibt asynchron über einen Stream).
//
// E-Rechnung (ab 0.8.0): optionen.eRechnung = true erzeugt eine ZUGFeRD-PDF
// (PDF/A-3 mit eingebetteter factur-x.xml), false eine normale PDF. Ohne
// Angabe entscheidet die Einstellung „E-Rechnung“ des Absenderprofils - aber nur in der
// Vollversion (im Testzeitraum dann normale PDF; optionen.vollversion nur für Tests).
// Fehlen Pflichtangaben, wird mit einer verständlichen Liste abgebrochen.
function renderInvoicePdf(invoiceId, outputPath, optionen = {}) {
    const invoice = invoices.get(invoiceId);
    if (!invoice) throw new Error('Rechnung nicht gefunden.');

    const profile = profiles.get(invoice.sender_profile_id);
    const customer = customers.get(invoice.customer_id);
    const vollversion = optionen.vollversion != null ? optionen.vollversion : lizenz.istVollversion();
    const alsERechnung = optionen.eRechnung != null ? optionen.eRechnung : (eDaten.profil(profile.id).aktiv && vollversion);
    // Vor dem Anlegen der Datei, damit bei fehlenden Angaben keine halbe PDF entsteht
    const xml = alsERechnung ? eRechnung.erzeugeXml(invoiceId, 'zugferd') : null;
    return zeichneRechnungPdf({ invoice, profile, customer, xml }, outputPath);
}

// Zeichnet die PDF aus vorliegenden Angaben (auch für die Muster-Rechnung der
// Testmail). Mit xml entsteht eine ZUGFeRD-PDF.
function zeichneRechnungPdf({ invoice, profile, customer, xml }, outputPath) {
    return new Promise((resolve, reject) => {
        const doc = xml
            ? zugferdDokument(invoice, profile, xml)
            : new PDFDocument({ size: 'A4', margin: PAGE_MARGIN });
        const stream = fs.createWriteStream(outputPath);
        stream.on('finish', () => resolve(outputPath));
        stream.on('error', reject);
        doc.on('error', reject);
        doc.pipe(stream);

        drawBriefkopf(doc, profile);
        drawAnschriften(doc, profile, customer);
        drawBelegkopf(doc, 'Rechnung', [
            ['Rechnungsnummer', invoice.rechnungsnummer],
            ['Rechnungsdatum', formatDatum(invoice.rechnungsdatum)],
            ['Leistungsdatum', formatDatum(invoice.leistungsdatum || invoice.rechnungsdatum)],
            ['Kundennummer', customer.kundennummer]
        ]);
        drawPositionstabelle(doc, invoice.positionen);
        drawSummenzeile(doc, invoice.summen);
        drawExtraText(doc, invoice.extra_text);
        drawTextbausteine(doc, invoice.textBausteine, invoice.freier_text);
        drawFusszeile(doc, profile);

        doc.end();
    });
}

const SCHRIFTEN = path.join(__dirname, '..', '..', '..', 'assets', 'fonts');
const FX = 'urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#';

// PDF/A verlangt eingebettete Schriften. Liberation Sans hat dieselben
// Zeichenbreiten wie Helvetica, das Layout bleibt deshalb unverändert; die
// Zeichenfunktionen in pdf-common.js verwenden weiter die Namen „Helvetica“.
function zugferdDokument(invoice, profile, xml) {
    const doc = new PDFDocument({
        size: 'A4',
        margin: PAGE_MARGIN,
        subset: 'PDF/A-3b',
        pdfVersion: '1.7',
        lang: 'de-DE',
        // sonst legt pdfkit vorab ein nicht eingebettetes Standard-Helvetica an
        font: path.join(SCHRIFTEN, 'LiberationSans-Regular.ttf'),
        info: {
            Title: `Rechnung ${invoice.rechnungsnummer}`,
            Author: profile.briefkopf_name,
            Subject: `Rechnung ${invoice.rechnungsnummer}`,
            Creator: 'AP Rechnungstool'
        }
    });
    doc.registerFont('Helvetica', path.join(SCHRIFTEN, 'LiberationSans-Regular.ttf'));
    doc.registerFont('Helvetica-Bold', path.join(SCHRIFTEN, 'LiberationSans-Bold.ttf'));
    doc.font('Helvetica');
    const jetzt = new Date();
    doc.file(Buffer.from(xml, 'utf8'), {
        name: 'factur-x.xml',
        type: 'text/xml',
        relationship: 'Alternative',
        description: 'Rechnungsdaten (ZUGFeRD / Factur-X, EN 16931)',
        creationDate: jetzt,
        modifiedDate: jetzt
    });
    doc.appendXML(`
        <rdf:Description rdf:about="" xmlns:fx="${FX}">
            <fx:DocumentType>INVOICE</fx:DocumentType>
            <fx:DocumentFileName>factur-x.xml</fx:DocumentFileName>
            <fx:Version>1.0</fx:Version>
            <fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>
        </rdf:Description>
        <rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/"
            xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
            <pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource">
                <pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>
                <pdfaSchema:namespaceURI>${FX}</pdfaSchema:namespaceURI>
                <pdfaSchema:prefix>fx</pdfaSchema:prefix>
                <pdfaSchema:property><rdf:Seq>
                    ${['DocumentFileName', 'DocumentType', 'Version', 'ConformanceLevel'].map((name) => `
                    <rdf:li rdf:parseType="Resource">
                        <pdfaProperty:name>${name}</pdfaProperty:name>
                        <pdfaProperty:valueType>Text</pdfaProperty:valueType>
                        <pdfaProperty:category>external</pdfaProperty:category>
                        <pdfaProperty:description>${name}</pdfaProperty:description>
                    </rdf:li>`).join('')}
                </rdf:Seq></pdfaSchema:property>
            </rdf:li></rdf:Bag></pdfaExtension:schemas>
        </rdf:Description>`);
    return doc;
}

module.exports = { renderInvoicePdf, zeichneRechnungPdf };
