// Kontakt zum Entwickler (Einstellungen → „Entwickler kontaktieren“, ab 0.8.0).
// Telefon im internationalen Format ohne Leerzeichen, z. B. '+491701234567';
// leer = Telefon und WhatsApp werden nicht angezeigt.
const KONTAKT = {
    name: 'Alexander Pösl',
    firma: 'AP-Handel · AP Services',
    email: 'ap-handel@gmx.de',
    telefon: '+491627948332',
    whatsapp: true
};

// '+491627948332' -> '0162 7948332'
function anzeigeTelefon(nummer) {
    return nummer.replace(/^\+49/, '0').replace(/^(01\d{2})(\d+)$/, '$1 $2');
}

function kontakt() {
    const { name, firma, email, telefon, whatsapp } = KONTAKT;
    return {
        name,
        firma,
        email,
        telefon: telefon ? anzeigeTelefon(telefon) : '',
        whatsapp: Boolean(telefon && whatsapp)
    };
}

// Nur diese festen Ziele dürfen nach außen geöffnet werden.
function ziel(art, version) {
    const nummer = KONTAKT.telefon.replace(/[^\d+]/g, '');
    if (art === 'email') {
        const betreff = encodeURIComponent(`AP Rechnungstool ${version || ''}`.trim());
        return `mailto:${KONTAKT.email}?subject=${betreff}`;
    }
    if (art === 'telefon' && nummer) return `tel:${nummer}`;
    if (art === 'whatsapp' && nummer && KONTAKT.whatsapp) {
        const text = encodeURIComponent(`Hallo, ich habe eine Frage zum AP Rechnungstool ${version || ''}`.trim());
        return `https://wa.me/${nummer.replace(/^\+/, '')}?text=${text}`;
    }
    throw new Error('Diese Kontaktmöglichkeit ist nicht verfügbar.');
}

module.exports = { kontakt, ziel };
