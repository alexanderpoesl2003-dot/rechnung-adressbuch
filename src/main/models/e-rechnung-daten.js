// Zusatzangaben für die E-Rechnung je Absenderprofil und Kunde (ab 0.8.0).
// Liegen in eigenen Tabellen (siehe schema.sql), damit bestehende Datensätze
// unverändert bleiben. Fehlt ein Eintrag, gelten die Standardwerte.
const { getDb } = require('../db');

const PROFIL_STANDARD = { aktiv: false, zahlungsziel_tage: 14, befreiungsgrund: '' };

function profil(profileId) {
    const row = getDb().prepare('SELECT * FROM e_rechnung_profile WHERE sender_profile_id = ?').get(profileId);
    if (!row) return { ...PROFIL_STANDARD };
    return { aktiv: row.aktiv === 1, zahlungsziel_tage: row.zahlungsziel_tage, befreiungsgrund: row.befreiungsgrund || '' };
}

function profilSpeichern(profileId, daten) {
    const tage = Math.trunc(Number(daten.zahlungsziel_tage));
    if (!Number.isFinite(tage) || tage < 0 || tage > 365) {
        throw new Error('Das Zahlungsziel muss zwischen 0 und 365 Tagen liegen.');
    }
    getDb().prepare(`
        INSERT INTO e_rechnung_profile (sender_profile_id, aktiv, zahlungsziel_tage, befreiungsgrund)
        VALUES (@id, @aktiv, @tage, @grund)
        ON CONFLICT(sender_profile_id) DO UPDATE SET
            aktiv = excluded.aktiv, zahlungsziel_tage = excluded.zahlungsziel_tage, befreiungsgrund = excluded.befreiungsgrund
    `).run({ id: profileId, aktiv: daten.aktiv ? 1 : 0, tage, grund: String(daten.befreiungsgrund || '').trim() || null });
    return profil(profileId);
}

function kunde(customerId) {
    const row = getDb().prepare('SELECT * FROM e_rechnung_kunden WHERE customer_id = ?').get(customerId);
    return { leitweg_id: (row && row.leitweg_id) || '', email: (row && row.email) || '' };
}

function kundeSpeichern(customerId, daten) {
    const leitwegId = String(daten.leitweg_id || '').trim();
    const email = String(daten.email || '').trim();
    if (leitwegId && !/^[0-9A-Za-z]+(-[0-9A-Za-z]+){1,2}$/.test(leitwegId)) {
        throw new Error('Die Leitweg-ID hat ein ungültiges Format (Beispiel: 991-12345-67).');
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error('Die E-Mail-Adresse für E-Rechnungen ist ungültig.');
    }
    if (!leitwegId && !email) {
        getDb().prepare('DELETE FROM e_rechnung_kunden WHERE customer_id = ?').run(customerId);
    } else {
        getDb().prepare(`
            INSERT INTO e_rechnung_kunden (customer_id, leitweg_id, email) VALUES (?, ?, ?)
            ON CONFLICT(customer_id) DO UPDATE SET leitweg_id = excluded.leitweg_id, email = excluded.email
        `).run(customerId, leitwegId || null, email || null);
    }
    return kunde(customerId);
}

module.exports = { profil, profilSpeichern, kunde, kundeSpeichern };
