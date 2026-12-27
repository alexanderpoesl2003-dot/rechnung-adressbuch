// Online-Adressbuch (ab 0.7.0, siehe src/main/services/online-adressbuch.js):
// Adressen anderer Nutzer suchen und übernehmen sowie den eigenen Eintrag
// verwalten. Veröffentlicht wird nur mit angehakter Einwilligung und erst nach
// Bestätigung per E-Mail sichtbar.
const ONLINE_MODERATION_TEXT = {
    pruefung: 'Ihr Eintrag wurde mehrfach gemeldet und ist bis zur Prüfung durch AP Services ausgeblendet.',
    gesperrt: 'Ihr Eintrag wurde von AP Services gesperrt und ist nicht mehr auffindbar. Bei Fragen: ap-handel@gmx.de'
};

const ONLINE_STATUS_TEXT = {
    sichtbar: ['Sichtbar', 'status-finalisiert', 'Ihr Eintrag kann von anderen Nutzern gefunden werden.'],
    unbestaetigt: ['Wartet auf Bestätigung', 'status-entwurf', 'Wir haben Ihnen eine E-Mail geschickt. Erst nach dem Klick auf den Link darin wird Ihr Eintrag sichtbar.']
};

function onlineTrefferZeile(t) {
    const adresse = [t.strasse, [t.plz, t.ort].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    return { name: t.name, ansprechpartner: t.vorname || '', adresse, kontakt: [t.email, t.telefon].filter(Boolean).join(' · ') };
}

// Gleiche Regel wie uebernehmen() im Hauptprozess: gleiche E-Mail oder gleicher Name + PLZ.
function kundeZuTreffer(kunden, t) {
    const email = String(t.email || '').toLowerCase();
    return kunden.find((k) => (email && String(k.kontakt || '').toLowerCase().includes(email))
        || (k.nachname_firma === t.name && (k.plz || '') === (t.plz || ''))) || null;
}

function imAdressbuchHtml(kunde, text) {
    return `<span class="im-adressbuch">✓ ${text} als <a href="#/customers?id=${kunde.id}">${escapeHtml(kunde.kundennummer)}</a></span>`;
}

async function renderOnlineAdressbuch(container) {
    container.innerHTML = '';
    container.appendChild(el(`
        <div>
            <div class="view-kopf"><h1>Online-Adressbuch</h1></div>
            <p class="hinweis-text">
                Im Online-Adressbuch finden Sie Adressen anderer Nutzer des AP Rechnungstools, die ihre Kontaktdaten
                ausdrücklich freigegeben haben. Mit „Zu meinem Adressbuch hinzufügen“ speichern Sie eine gefundene Adresse als Kunde in Ihrem eigenen Adressbuch.
                Die Verbindung zum Server ist verschlüsselt (HTTPS).
                Es gelten die <a href="#" id="online-nutzungsregeln">Nutzungsregeln</a>; unzutreffende Einträge können Sie melden.
            </p>

            <h2>Adresse suchen</h2>
            <form class="formular online-suche" id="online-suche-formular">
                <div class="online-suche-zeile">
                    <input type="search" name="q" placeholder="Name, Firma oder Ort (mindestens 3 Zeichen)" autocomplete="off" />
                    <button type="submit" class="btn btn-primary">Suchen</button>
                </div>
                <div class="hinweis-text klein">Treffer aus Ihrer Nähe (ähnliche Postleitzahl wie Ihr Absenderprofil) stehen oben.</div>
            </form>
            <div id="online-treffer" class="karten-liste"></div>

            <h2>Mein Eintrag</h2>
            <div id="online-eigener-eintrag"><div class="hinweis-text">Wird geladen…</div></div>
        </div>
    `));

    container.querySelector('#online-nutzungsregeln').addEventListener('click', (e) => { e.preventDefault(); zeigeNutzungsregeln(); });
    const suchFormular = container.querySelector('#online-suche-formular');
    const trefferBox = container.querySelector('#online-treffer');
    suchFormular.addEventListener('submit', async (event) => {
        event.preventDefault();
        const q = suchFormular.q.value.trim();
        if (q.length < 3) {
            trefferBox.innerHTML = '<div class="hinweis-text">Bitte mindestens 3 Zeichen eingeben.</div>';
            return;
        }
        trefferBox.innerHTML = '<div class="hinweis-text">Suche läuft…</div>';
        try {
            const [{ treffer, ausgeblendet }, eigeneKunden] = await Promise.all([
                window.api.onlineAdressbuch.suche(q),
                window.api.customers.list()
            ]);
            trefferBox.innerHTML = '';
            if (ausgeblendet) {
                const hinweis = el(`<div class="hinweis-text klein">${ausgeblendet} von Ihnen ausgeblendete${ausgeblendet === 1 ? 'r Eintrag wird' : ' Einträge werden'} nicht angezeigt.
                    <a href="#" id="online-einblenden">Alle wieder einblenden</a></div>`);
                hinweis.querySelector('#online-einblenden').addEventListener('click', async (e) => {
                    e.preventDefault();
                    await window.api.onlineAdressbuch.ausblenden(null, false);
                    suchFormular.requestSubmit();
                });
                trefferBox.appendChild(hinweis);
            }
            if (!treffer.length) {
                trefferBox.appendChild(el('<div class="hinweis-text">Keine Einträge gefunden.</div>'));
                return;
            }
            for (const t of treffer) {
                const z = onlineTrefferZeile(t);
                const vorhanden = kundeZuTreffer(eigeneKunden, t);
                const karte = el(`
                    <div class="karte">
                        <h3>${escapeHtml(z.name)}</h3>
                        ${z.ansprechpartner ? `<div class="karte-zeile">${escapeHtml(z.ansprechpartner)}</div>` : ''}
                        <div class="karte-zeile">${escapeHtml(z.adresse)}</div>
                        <div class="karte-zeile">${escapeHtml(z.kontakt)}</div>
                        <div class="karte-aktionen">${vorhanden
                            ? imAdressbuchHtml(vorhanden, 'Bereits in Ihrem Adressbuch')
                            : '<button class="btn btn-klein btn-primary" data-aktion="hinzufuegen">+ Zu meinem Adressbuch hinzufügen</button>'}</div>
                        <div class="karte-aktionen klein">
                            <button class="btn btn-klein btn-link" data-aktion="melden">Melden</button>
                            <button class="btn btn-klein btn-link" data-aktion="ausblenden">Ausblenden</button>
                        </div>
                    </div>
                `);
                karte.querySelector('[data-aktion="melden"]').addEventListener('click', async () => {
                    const eingabe = await meldeDialog(`${z.name} melden`);
                    if (!eingabe) return;
                    try {
                        const erg = await window.api.onlineAdressbuch.melden(t, eingabe.grund, eingabe.text);
                        alert(erg.weg === 'email'
                            ? 'Ihr E-Mail-Programm wurde mit einer vorbereiteten Meldung an AP Services geöffnet. Bitte senden Sie die E-Mail ab.'
                            : (erg.bereits ? 'Sie haben diesen Eintrag bereits gemeldet - AP Services prüft ihn.'
                                : 'Danke - die Meldung wurde an AP Services geschickt und wird geprüft. Sie können den Eintrag zusätzlich für sich ausblenden.'));
                    } catch (err) {
                        showFehler(err.message);
                    }
                });
                karte.querySelector('[data-aktion="ausblenden"]').addEventListener('click', async () => {
                    try {
                        await window.api.onlineAdressbuch.ausblenden(t.id, true);
                        karte.remove();
                    } catch (err) {
                        showFehler(err.message);
                    }
                });
                const knopf = karte.querySelector('[data-aktion="hinzufuegen"]');
                if (knopf) knopf.addEventListener('click', async () => {
                    try {
                        const { kunde, neu } = await window.api.onlineAdressbuch.uebernehmen(t);
                        knopf.replaceWith(el(imAdressbuchHtml(kunde, neu ? 'Hinzugefügt' : 'Bereits in Ihrem Adressbuch')));
                    } catch (err) {
                        showFehler(err.message);
                    }
                });
                trefferBox.appendChild(karte);
            }
        } catch (err) {
            trefferBox.innerHTML = '';
            showFehler(err.message);
        }
    });

    await renderEigenerOnlineEintrag(container.querySelector('#online-eigener-eintrag'));
}

async function renderEigenerOnlineEintrag(box) {
    let status;
    try {
        status = await window.api.onlineAdressbuch.status();
    } catch (err) {
        box.innerHTML = `<div class="hinweis-text">${escapeHtml(err.message)}</div>`;
        return;
    }
    const eintrag = status.eintrag;
    const d = (eintrag && eintrag.daten) || status.vorschlag || {};
    const statusInfo = eintrag ? ONLINE_STATUS_TEXT[eintrag.status] : null;

    box.innerHTML = '';
    box.appendChild(el(`
        <form class="formular" id="online-eintrag-formular">
            ${eintrag && eintrag.moderation && ONLINE_MODERATION_TEXT[eintrag.moderation] ? `<p class="hinweis-box">${escapeHtml(ONLINE_MODERATION_TEXT[eintrag.moderation])}</p>` : ''}
            <div class="online-status">
                ${statusInfo
                    ? `<span class="status ${statusInfo[1]}">${statusInfo[0]}</span> <span class="hinweis-text">${statusInfo[2]}</span>`
                    : '<span class="status">Nicht eingetragen</span> <span class="hinweis-text">Ihre Adresse ist nicht im Online-Adressbuch. Das ist freiwillig.</span>'}
            </div>
            <div class="formular-raster">
                <label>Name bzw. Firma * <input name="name" required maxlength="100" value="${escapeHtml(d.name)}" /></label>
                <label>Vorname / Ansprechpartner <input name="vorname" maxlength="100" value="${escapeHtml(d.vorname)}" /></label>
                <label>Straße und Hausnummer * <input name="strasse" required maxlength="120" value="${escapeHtml(d.strasse)}" /></label>
                <label>PLZ * <input name="plz" required maxlength="10" value="${escapeHtml(d.plz)}" /></label>
                <label>Ort * <input name="ort" required maxlength="80" value="${escapeHtml(d.ort)}" /></label>
                <label>E-Mail * (hierhin geht die Bestätigung) <input name="email" type="email" required maxlength="200" value="${escapeHtml(d.email)}" /></label>
                <label>Telefon (freiwillig) <input name="telefon" maxlength="40" value="${escapeHtml(d.telefon)}" /></label>
            </div>
            <label class="einwilligung">
                <input type="checkbox" name="einwilligung" required />
                <span>${escapeHtml(status.einwilligung.text)}</span>
            </label>
            ${eintrag ? `<div class="hinweis-text klein">Einwilligung erteilt am ${new Date(eintrag.einwilligungAm).toLocaleString('de-DE')}. Für jede Änderung bitte erneut zustimmen.</div>` : ''}
            <div class="formular-aktionen">
                <button type="submit" class="btn btn-primary">${eintrag ? 'Änderungen speichern' : 'Eintrag veröffentlichen'}</button>
                ${eintrag ? '<button type="button" class="btn btn-gefahr" id="online-eintrag-loeschen">Eintrag löschen (Einwilligung widerrufen)</button>' : ''}
            </div>
        </form>
    `));

    const form = box.querySelector('#online-eintrag-formular');
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!form.einwilligung.checked) {
            showFehler('Bitte zuerst die Einwilligung anhaken.');
            return;
        }
        const daten = {};
        for (const feld of ['name', 'vorname', 'strasse', 'plz', 'ort', 'email', 'telefon']) daten[feld] = form[feld].value;
        try {
            const ergebnis = await window.api.onlineAdressbuch.speichern(daten, true);
            if (ergebnis.bestaetigungsmail) {
                alert(`Fast geschafft! Wir haben eine E-Mail an ${daten.email} geschickt.\n\n`
                    + 'Bitte öffnen Sie den Link darin, um Ihren Eintrag freizugeben. Vorher ist er für niemanden sichtbar.');
            }
            renderEigenerOnlineEintrag(box);
        } catch (err) {
            showFehler(err.message);
        }
    });

    const loeschenKnopf = box.querySelector('#online-eintrag-loeschen');
    if (loeschenKnopf) {
        loeschenKnopf.addEventListener('click', async () => {
            if (!confirm('Ihren Eintrag aus dem Online-Adressbuch löschen?\n\nEr ist danach sofort nicht mehr auffindbar. '
                + 'Adressen, die andere bereits in ihr eigenes Adressbuch übernommen haben, bleiben dort erhalten.')) return;
            try {
                await window.api.onlineAdressbuch.loeschen();
                renderEigenerOnlineEintrag(box);
            } catch (err) {
                showFehler(err.message);
            }
        });
    }
}
