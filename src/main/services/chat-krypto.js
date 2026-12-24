// Ende-zu-Ende-Verschlüsselung für den Chat unter Nutzern (ab 0.9.0).
//
// Jede Installation hat ein eigenes X25519-Schlüsselpaar. Der öffentliche Schlüssel liegt beim
// Chat-Server, der private verlässt die App nie. Für jede Nachricht:
//   gemeinsames Geheimnis = X25519(eigener privater Schlüssel, öffentlicher Schlüssel des anderen)
//   Schlüssel = HKDF-SHA256(Geheimnis, zufälliges Salz, "ap-chat-v1")
//   Inhalt   = AES-256-GCM, Zusatzdaten = beide öffentlichen Schlüssel in Senderichtung
// Nur Absender und Empfänger können den Inhalt lesen; eine erfolgreiche Entschlüsselung
// beweist zugleich, dass die Nachricht vom Inhaber des Absenderschlüssels stammt.
//
// Format (nur Zeichen A-Z a-z 0-9 _ . -): "v1.<salz>.<iv>.<chiffre+tag>" (je base64url)
// Klartext: 4 Byte Länge des Kopfes (JSON) + Kopf + optional Dateiinhalt (binär).
const crypto = require('crypto');

const KONTEXT = Buffer.from('ap-chat-v1');

function schluesselpaarErzeugen() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
    return {
        publicKey: publicKey.export({ format: 'jwk' }).x, // 32 Byte, base64url
        privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    };
}

function privat(base64) {
    return crypto.createPrivateKey({ key: Buffer.from(base64, 'base64'), format: 'der', type: 'pkcs8' });
}

function oeffentlich(rohBase64url) {
    if (typeof rohBase64url !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(rohBase64url)) {
        throw new Error('Ungültiger öffentlicher Schlüssel.');
    }
    return crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: rohBase64url }, format: 'jwk' });
}

function oeffentlichAusPrivat(privatBase64) {
    return crypto.createPublicKey(privat(privatBase64)).export({ format: 'jwk' }).x;
}

function schluesselAbleiten(privatBase64, fremdPublic, salz) {
    const geheimnis = crypto.diffieHellman({ privateKey: privat(privatBase64), publicKey: oeffentlich(fremdPublic) });
    return Buffer.from(crypto.hkdfSync('sha256', geheimnis, salz, KONTEXT, 32));
}

function verpacken(kopf, datei) {
    const kopfBytes = Buffer.from(JSON.stringify(kopf), 'utf8');
    const laenge = Buffer.alloc(4);
    laenge.writeUInt32BE(kopfBytes.length);
    return Buffer.concat([laenge, kopfBytes, datei || Buffer.alloc(0)]);
}

function auspacken(klartext) {
    const laenge = klartext.readUInt32BE(0);
    if (laenge > klartext.length - 4) throw new Error('Beschädigte Nachricht.');
    const kopf = JSON.parse(klartext.subarray(4, 4 + laenge).toString('utf8'));
    const datei = klartext.length > 4 + laenge ? klartext.subarray(4 + laenge) : null;
    return { kopf, datei };
}

// kopf: {art:'text'|'rechnung', text, …}, datei: Buffer oder null
function verschluesseln({ kopf, datei }, meinPrivat, meinPublic, ihrPublic) {
    const salz = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', schluesselAbleiten(meinPrivat, ihrPublic, salz), iv);
    cipher.setAAD(Buffer.from(`${meinPublic}>${ihrPublic}`));
    const chiffre = Buffer.concat([cipher.update(verpacken(kopf, datei)), cipher.final(), cipher.getAuthTag()]);
    return ['v1', salz, iv, chiffre].map((t) => (typeof t === 'string' ? t : t.toString('base64url'))).join('.');
}

// Wirft, wenn die Nachricht verändert wurde oder nicht vom angegebenen Absender stammt.
function entschluesseln(text, meinPrivat, meinPublic, absenderPublic) {
    const teile = String(text).split('.');
    if (teile.length !== 4 || teile[0] !== 'v1') throw new Error('Unbekanntes Nachrichtenformat.');
    const [salz, iv, roh] = teile.slice(1).map((t) => Buffer.from(t, 'base64url'));
    if (salz.length !== 16 || iv.length !== 12 || roh.length < 16) throw new Error('Beschädigte Nachricht.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', schluesselAbleiten(meinPrivat, absenderPublic, salz), iv);
    decipher.setAAD(Buffer.from(`${absenderPublic}>${meinPublic}`));
    decipher.setAuthTag(roh.subarray(roh.length - 16));
    const klartext = Buffer.concat([decipher.update(roh.subarray(0, roh.length - 16)), decipher.final()]);
    return auspacken(klartext);
}

module.exports = { schluesselpaarErzeugen, oeffentlichAusPrivat, verschluesseln, entschluesseln };
