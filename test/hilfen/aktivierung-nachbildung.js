// Nachbildung des Aktivierungsdienstes (lizenz.ap-services-online.de, Projekt ap-aktivierung) für
// Tests ohne den echten Dienst: gleiche Schnittstelle (POST /api/aktivieren, POST /api/pruefen),
// gleiche Antworten und Statuscodes, eigene Test-Schlüssel. Wird von test/lizenz-ablauf.test.js und
// vom Windows-Selbsttest (scripts/selbsttest/) benutzt; der echte Dienst wird zusätzlich in
// test/lizenz-aktivierung.test.js geprüft, sobald er verfügbar ist.
const http = require('http');
const crypto = require('crypto');
const path = require('path');

function formate(wurzel) {
    return {
        lizenz: require(path.join(wurzel, 'src/main/services/lizenz-format')),
        aktivierung: require(path.join(wurzel, 'src/main/services/aktivierung-format'))
    };
}

// Erzeugt Test-Schlüsselpaare und Lizenzen im echten Format (AP1.…), signiert mit dem Test-Schlüssel.
function testSchluessel(wurzel) {
    const { lizenz } = formate(wurzel);
    const lizenzPaar = crypto.generateKeyPairSync('ed25519');
    const aktivierungPaar = crypto.generateKeyPairSync('ed25519');
    let naechste = 1000;
    return {
        lizenzPaar,
        aktivierungPaar,
        lizenzPublicPem: lizenzPaar.publicKey.export({ type: 'spki', format: 'pem' }),
        aktivierungPublicPem: aktivierungPaar.publicKey.export({ type: 'spki', format: 'pem' }),
        neueLizenz() {
            const payload = lizenz.payloadErstellen({ serial: naechste++, ref: 'Test' });
            const schluessel = lizenz.envelopeBauen(payload, crypto.sign(null, lizenz.payloadZuBytes(payload), lizenzPaar.privateKey));
            return { schluessel, serial: payload.serial };
        }
    };
}

// Startet den Dienst auf 127.0.0.1 (freier Port). maxGeraete wie im echten Dienst: 1.
function starten(wurzel, schluessel, { maxGeraete = 1 } = {}) {
    const { lizenz, aktivierung } = formate(wurzel);
    const eintraege = new Map(); // serial -> { geraete: [{geraet, aktiviertAm}], gesperrt }
    const protokoll = [];

    function serialAus(text) {
        const zerlegt = lizenz.envelopeZerlegen(text);
        if (!zerlegt) return null;
        const { payload, payloadBytes, signatur } = zerlegt;
        if (payload.v !== lizenz.FORMAT_VERSION || payload.productId !== lizenz.PRODUCT_ID) return null;
        try {
            return crypto.verify(null, payloadBytes, schluessel.lizenzPaar.publicKey, signatur) ? payload.serial : null;
        } catch {
            return null;
        }
    }

    function eintrag(serial) {
        if (!eintraege.has(serial)) eintraege.set(serial, { geraete: [], gesperrt: false });
        return eintraege.get(serial);
    }

    function aktivieren({ lizenz: text, geraet }) {
        const serial = serialAus(text);
        if (!serial || typeof geraet !== 'string' || !/^[0-9a-f]{32}$/.test(geraet)) return [400, { fehler: 'ungueltig' }];
        const e = eintrag(serial);
        if (e.gesperrt) return [403, { fehler: 'gesperrt' }];
        let g = e.geraete.find((x) => x.geraet === geraet);
        if (!g) {
            if (e.geraete.length >= maxGeraete) return [409, { fehler: 'bereits_aktiviert' }];
            g = { geraet, aktiviertAm: new Date().toISOString() };
            e.geraete.push(g);
        }
        const payload = aktivierung.tokenPayloadErstellen({ serial, geraet, aktiviertAm: g.aktiviertAm });
        return [200, { token: aktivierung.tokenSignieren(payload, schluessel.aktivierungPaar.privateKey) }];
    }

    function pruefen({ lizenz: text, geraet }) {
        const serial = serialAus(text);
        if (!serial || typeof geraet !== 'string') return [400, { fehler: 'ungueltig' }];
        const e = eintraege.get(serial);
        if (e && e.gesperrt) return [200, { gueltig: false, gesperrt: true, grund: 'gesperrt' }];
        if (!e || e.geraete.length === 0) return [200, { gueltig: false, grund: 'nicht_aktiviert' }];
        if (e.geraete.some((g) => g.geraet === geraet)) return [200, { gueltig: true }];
        return [200, { gueltig: false, grund: 'anderes_geraet' }];
    }

    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (teil) => { body += teil; if (body.length > 4096) req.destroy(); });
        req.on('end', () => {
            let daten = {};
            try { daten = JSON.parse(body || '{}'); } catch { daten = {}; }
            const route = `${req.method} ${req.url}`;
            const [status, antwort] = route === 'POST /api/aktivieren' ? aktivieren(daten)
                : route === 'POST /api/pruefen' ? pruefen(daten)
                    : [404, { fehler: 'nicht_gefunden' }];
            protokoll.push({ route, status, geraet: daten.geraet || null });
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(antwort));
        });
    });

    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            resolve({
                url: `http://127.0.0.1:${server.address().port}`,
                protokoll,
                sperren: (serial) => { eintrag(serial).gesperrt = true; },
                entsperren: (serial) => { eintrag(serial).gesperrt = false; },
                zuruecksetzen: (serial) => { eintrag(serial).geraete = []; },
                schliessen: () => new Promise((fertig) => server.close(fertig))
            });
        });
    });
}

module.exports = { testSchluessel, starten };
