// Kundenfeld mit Vorschlägen (ab 0.7.0): ersetzt optisch das bisherige
// <select name="customer_id">. Beim Tippen erscheinen zuerst passende Kunden
// aus dem eigenen Adressbuch, darunter abgetrennt Treffer aus dem
// Online-Adressbuch. Ein Online-Treffer wird beim Auswählen automatisch ins
// eigene Adressbuch übernommen. Das <select> bleibt (versteckt) die einzige
// Quelle für den gewählten Kunden, damit das Speichern unverändert bleibt.
function aktiviereKundenAuswahl(select, kunden) {
    const kundenListe = kunden.slice();
    const anzeige = (k) => `${k.kundennummer} – ${k.nachname_firma}`;
    const huelle = el(`
        <div class="kunden-auswahl">
            <input type="text" class="kunden-auswahl-eingabe" autocomplete="off"
                placeholder="Namen eintippen – eigenes Adressbuch und Online-Adressbuch" />
            <div class="kunden-auswahl-liste" hidden></div>
        </div>
    `);
    const eingabe = huelle.querySelector('input');
    const liste = huelle.querySelector('.kunden-auswahl-liste');
    select.hidden = true;
    select.required = false;
    select.after(huelle);

    const gewaehlt = kundenListe.find((k) => String(k.id) === select.value);
    if (gewaehlt) eingabe.value = anzeige(gewaehlt);

    let markiert = -1;
    let eintraege = [];
    let suchNummer = 0;
    let onlineTimer = null;

    function waehleLokal(k) {
        if (!select.querySelector(`option[value="${k.id}"]`)) {
            select.appendChild(el(`<option value="${k.id}">${escapeHtml(anzeige(k))}</option>`));
        }
        select.value = String(k.id);
        eingabe.value = anzeige(k);
        eingabe.setCustomValidity('');
        schliessen();
        select.dispatchEvent(new Event('change'));
    }

    async function waehleOnline(t) {
        try {
            const { kunde, neu } = await window.api.onlineAdressbuch.uebernehmen(t);
            if (!kundenListe.some((k) => k.id === kunde.id)) kundenListe.push(kunde);
            waehleLokal(kunde);
            if (neu) zeigeKurzHinweis(`${kunde.nachname_firma} wurde als ${kunde.kundennummer} in Ihr Adressbuch übernommen.`);
        } catch (err) {
            showFehler(err.message);
        }
    }

    function schliessen() {
        liste.hidden = true;
        markiert = -1;
    }

    function zeichnen(lokal, online, onlineZustand) {
        liste.innerHTML = '';
        eintraege = [];
        const kopf = (text) => liste.appendChild(el(`<div class="kunden-auswahl-kopf">${text}</div>`));
        kopf('Mein Adressbuch');
        if (!lokal.length) liste.appendChild(el('<div class="kunden-auswahl-leer">Keine Treffer</div>'));
        for (const k of lokal) {
            const zeile = el(`<div class="kunden-auswahl-zeile"><b>${escapeHtml(anzeige(k))}</b>
                <span>${escapeHtml([k.plz, k.ort].filter(Boolean).join(' '))}</span></div>`);
            zeile.addEventListener('mousedown', (e) => { e.preventDefault(); waehleLokal(k); });
            liste.appendChild(zeile);
            eintraege.push(zeile);
        }
        kopf('Online-Adressbuch');
        if (onlineZustand) liste.appendChild(el(`<div class="kunden-auswahl-leer">${escapeHtml(onlineZustand)}</div>`));
        for (const t of online) {
            const z = onlineTrefferZeile(t);
            const zeile = el(`<div class="kunden-auswahl-zeile online"><b>${escapeHtml(z.name)}</b>
                <span>${escapeHtml([z.ansprechpartner, z.adresse].filter(Boolean).join(' · '))}</span><em>übernehmen</em></div>`);
            zeile.addEventListener('mousedown', (e) => { e.preventDefault(); waehleOnline(t); });
            liste.appendChild(zeile);
            eintraege.push(zeile);
        }
        markiert = -1;
        liste.hidden = false;
    }

    function aktualisieren() {
        const q = eingabe.value.trim().toLowerCase();
        const lokal = kundenListe.filter((k) => !q || `${anzeige(k)} ${k.vorname_ansprechpartner || ''} ${k.ort || ''}`.toLowerCase().includes(q)).slice(0, 8);
        const nummer = ++suchNummer;
        clearTimeout(onlineTimer);
        if (q.length < 3) {
            zeichnen(lokal, [], 'ab 3 Zeichen');
            return;
        }
        zeichnen(lokal, [], 'Suche…');
        onlineTimer = setTimeout(async () => {
            try {
                const { treffer } = await window.api.onlineAdressbuch.suche(q);
                if (nummer !== suchNummer) return; // inzwischen weitergetippt
                // Adressen, die schon im eigenen Adressbuch stehen, nicht doppelt zeigen
                const neu = treffer.filter((t) => !kundenListe.some((k) => k.nachname_firma === t.name && (k.plz || '') === (t.plz || '')));
                zeichnen(lokal, neu, neu.length ? '' : 'Keine weiteren Treffer');
            } catch (err) {
                if (nummer === suchNummer) zeichnen(lokal, [], 'nicht erreichbar');
            }
        }, 300);
    }

    eingabe.addEventListener('input', () => {
        select.value = '';
        aktualisieren();
    });
    eingabe.addEventListener('focus', aktualisieren);
    eingabe.addEventListener('blur', () => {
        schliessen();
        // Kein Kunde gewählt -> Formular darf nicht abgeschickt werden
        eingabe.setCustomValidity(select.value ? '' : 'Bitte einen Kunden aus der Liste auswählen.');
    });
    eingabe.addEventListener('keydown', (e) => {
        if (liste.hidden || !eintraege.length) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            markiert = (markiert + (e.key === 'ArrowDown' ? 1 : -1) + eintraege.length) % eintraege.length;
            eintraege.forEach((z, i) => z.classList.toggle('markiert', i === markiert));
            eintraege[markiert].scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter' && markiert >= 0) {
            e.preventDefault();
            eintraege[markiert].dispatchEvent(new MouseEvent('mousedown'));
        } else if (e.key === 'Escape') {
            schliessen();
        }
    });
    eingabe.setCustomValidity(select.value ? '' : 'Bitte einen Kunden aus der Liste auswählen.');
}

function zeigeKurzHinweis(text) {
    const banner = el(`<div class="fehler-banner erfolg-banner">${escapeHtml(text)}</div>`);
    document.body.appendChild(banner);
    setTimeout(() => banner.remove(), 4000);
}
