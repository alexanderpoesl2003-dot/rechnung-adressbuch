// Chat (ab 0.9.0): Support-Chat mit AP Services (für alle) und Chat unter Nutzern
// (Vollversion, Ende-zu-Ende verschlüsselt). Logik und Server-Verbindung: src/main/services/chat.js.

function chatZeit(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const heuteStr = new Date().toDateString();
    const uhr = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === heuteStr ? uhr : `${d.toLocaleDateString('de-DE')} ${uhr}`;
}

// Zähler ungelesener Nachrichten in der Seitenleiste
function chatZaehlerSetzen(anzahl) {
    const z = document.getElementById('chat-zaehler');
    if (!z) return;
    z.textContent = anzahl > 99 ? '99+' : String(anzahl || '');
    z.hidden = !anzahl;
}

async function chatZaehlerAktualisieren() {
    try {
        chatZaehlerSetzen(await window.api.chat.ungelesen());
    } catch {
        // ohne Datenbank (z.B. Sperrbildschirm) einfach nichts anzeigen
    }
}

// Einmal beim Start: neue Nachrichten vom Hauptprozess, Klick auf Desktop-Hinweis
function chatEreignisseEinrichten() {
    if (!window.api.chat.beiNeuem) return;
    window.api.chat.beiNeuem((daten) => {
        chatZaehlerSetzen(daten.ungelesen);
        if (aktuelleRouteUndParams().route === 'chat') router();
    });
    window.api.chat.beiOeffnen(() => { window.location.hash = '#/chat'; });
    chatZaehlerAktualisieren();
}

function nachrichtHtml(n) {
    const eigene = n.richtung === 'aus' || n.von === 'nutzer';
    const rechnung = n.art === 'rechnung' ? `
        <div class="chat-rechnung">
            <div class="chat-rechnung-titel">📄 Rechnung ${escapeHtml(n.rechnungsnummer || '')}</div>
            <div class="chat-rechnung-datei">${escapeHtml(n.datei_name || '')} · E-Rechnung (ZUGFeRD)</div>
            ${n.hat_datei ? `<div class="chat-rechnung-aktionen">
                <button class="btn btn-klein" data-datei-anzeigen="${n.id}">Anzeigen</button>
                <button class="btn btn-klein" data-datei-speichern="${n.id}">Speichern</button>
            </div>` : ''}
        </div>` : '';
    return `
        <div class="chat-nachricht ${eigene ? 'eigene' : 'fremde'}">
            <div class="chat-blase">
                ${rechnung}
                ${n.text ? `<div class="chat-text">${escapeHtml(n.text)}</div>` : ''}
                <div class="chat-zeit">${n.von === 'admin' ? 'AP Services · ' : ''}${escapeHtml(chatZeit(n.zeit))}</div>
            </div>
        </div>`;
}

function chatListeHtml(uebersicht, aktiv) {
    const s = uebersicht.support;
    return `
        <button class="chat-eintrag ${aktiv === 'support' ? 'aktiv' : ''}" data-chat="support" id="chat-eintrag-support">
            <span class="chat-eintrag-name">AP Services · Support</span>
            ${s.ungelesen && aktiv !== 'support' ? `<span class="chat-zaehler">${s.ungelesen}</span>` : ''}
            <span class="chat-eintrag-letzte">${escapeHtml(s.letzte || 'Fragen, Probleme, Wünsche – schreiben Sie uns')}</span>
        </button>
        ${uebersicht.kontakte.map((k) => ({ ...k, ungelesen: aktiv === k.id ? 0 : k.ungelesen })).map((k) => `
            <button class="chat-eintrag ${aktiv === k.id ? 'aktiv' : ''}" data-chat="${escapeHtml(k.id)}">
                <span class="chat-eintrag-name">${escapeHtml(k.name)}${k.blockiert ? ' <small>(blockiert)</small>' : ''}</span>
                ${k.ungelesen ? `<span class="chat-zaehler">${k.ungelesen}</span>` : ''}
                <span class="chat-eintrag-letzte">${escapeHtml(k.letzte || k.ort || '')}</span>
            </button>`).join('')}`;
}

async function renderChat(container, params = {}) {
    const [einst, uebersicht] = await Promise.all([window.api.chat.einstellungen(), window.api.chat.unterhaltungen()]);
    const aktiv = params.mit || 'support';
    container.innerHTML = '';
    container.appendChild(el(`
        <div class="chat">
            <aside class="chat-liste">
                <div class="chat-liste-kopf">
                    <h1>Chat</h1>
                    <button class="btn btn-primary" id="btn-chat-neu">Neuer Chat</button>
                </div>
                <div class="chat-eintraege">${chatListeHtml(uebersicht, aktiv)}</div>
                ${einst.teilnahme.aktiv ? '' : `<p class="chat-hinweis">${einst.vollversion
                    ? 'Mit anderen Nutzern chatten und Rechnungen direkt schicken: unter <a href="#/einstellungen?bereich=chat">Einstellungen → Chat</a> einschalten.'
                    : 'Chat mit anderen Nutzern: in der Vollversion enthalten.'}</p>`}
                <p class="chat-hinweis"><a href="#" id="chat-nutzungsregeln">Nutzungsregeln</a> · Verstöße bitte über „Melden“ im jeweiligen Chat.</p>
            </aside>
            <section class="chat-fenster" id="chat-fenster"></section>
        </div>`));

    container.querySelectorAll('[data-chat]').forEach((b) => b.addEventListener('click', () => {
        window.location.hash = `#/chat?mit=${encodeURIComponent(b.dataset.chat)}`;
    }));
    container.querySelector('#btn-chat-neu').addEventListener('click', () => neuerChatDialog(einst));
    container.querySelector('#chat-nutzungsregeln').addEventListener('click', (e) => { e.preventDefault(); zeigeNutzungsregeln(); });

    const fenster = container.querySelector('#chat-fenster');
    if (aktiv === 'support') await renderSupportFenster(fenster, einst);
    else await renderKontaktFenster(fenster, aktiv);
    chatZaehlerAktualisieren();
    if (!params.frisch) chatSofortAbholen();
}

// Beim Öffnen des Chats gleich nach Neuem schauen (sonst alle 30 Sekunden im Hintergrund)
async function chatSofortAbholen() {
    try {
        const neu = await window.api.chat.abholen();
        if ((neu.chat.length || neu.support) && aktuelleRouteUndParams().route === 'chat') {
            await renderChat(document.getElementById('view'), { ...aktuelleRouteUndParams().params, frisch: true });
        }
    } catch {
        // offline - der Hintergrund versucht es erneut
    }
}

async function chatAktualisierenKnopf() {
    try {
        await window.api.chat.abholen();
        router();
    } catch (err) {
        showFehler(err.message);
    }
}

function verlaufNachUnten(fenster) {
    const v = fenster.querySelector('.chat-verlauf');
    if (v) v.scrollTop = v.scrollHeight;
}

function eingabeHtml({ platzhalter, rechnung = false, deaktiviert = false }) {
    return `
        <form class="chat-eingabe" id="chat-eingabe">
            <textarea name="text" rows="2" maxlength="4000" placeholder="${escapeHtml(platzhalter)}" ${deaktiviert ? 'disabled' : ''}></textarea>
            <div class="chat-eingabe-knoepfe">
                ${rechnung ? '<button type="button" class="btn" id="btn-chat-rechnung">Rechnung senden</button>' : ''}
                <button type="submit" class="btn btn-primary" ${deaktiviert ? 'disabled' : ''}>Senden</button>
            </div>
        </form>`;
}

// Enter sendet, Umschalt+Enter macht eine neue Zeile
function eingabeVerdrahten(fenster, senden) {
    const form = fenster.querySelector('#chat-eingabe');
    const feld = form.querySelector('textarea');
    feld.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            form.requestSubmit();
        }
    });
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = feld.value.trim();
        if (!text) return;
        const knopf = form.querySelector('[type="submit"]');
        knopf.disabled = true;
        try {
            await senden(text);
            feld.value = '';
        } catch (err) {
            zeigeFehlerOderDialog(err.message);
        } finally {
            knopf.disabled = false;
            feld.focus();
        }
    });
    feld.focus();
}

async function renderSupportFenster(fenster, einst) {
    const verlauf = await window.api.chat.support();
    fenster.innerHTML = '';
    fenster.appendChild(el(`
        <div class="chat-fenster-inhalt">
            <div class="chat-kopf">
                <div><strong>AP Services · Support</strong><div class="chat-kopf-info">Antwort meist innerhalb eines Werktags</div></div>
                <button class="btn btn-klein" id="btn-chat-aktualisieren" title="Neue Nachrichten abholen">Aktualisieren</button>
            </div>
            <div class="chat-verlauf">
                ${verlauf.length ? verlauf.map(nachrichtHtml).join('') : '<p class="chat-leer">Noch keine Nachrichten. Schreiben Sie uns einfach – wir antworten hier im Chat.</p>'}
            </div>
            ${einst.supportEinwilligung ? '' : `
            <label class="checkbox-zeile chat-einwilligung">
                <input type="checkbox" id="support-einwilligung" />
                <span>${escapeHtml(einst.texte.support)}</span>
            </label>`}
            ${eingabeHtml({ platzhalter: 'Nachricht an den Support …' })}
        </div>`));
    verlaufNachUnten(fenster);
    fenster.querySelector('#btn-chat-aktualisieren').addEventListener('click', chatAktualisierenKnopf);
    eingabeVerdrahten(fenster, async (text) => {
        const haken = fenster.querySelector('#support-einwilligung');
        if (haken && !haken.checked) throw new Error('Bitte zuerst den Hinweis zur Weiterleitung über Telegram bestätigen (Haken setzen).');
        await window.api.chat.supportSenden(text, { einwilligung: haken ? true : undefined });
        router();
    });
}

async function renderKontaktFenster(fenster, kontaktId) {
    const { kontakt, nachrichten } = await window.api.chat.verlauf(kontaktId);
    if (!kontakt) {
        fenster.innerHTML = '<p class="chat-leer">Dieser Chat existiert nicht mehr.</p>';
        return;
    }
    fenster.innerHTML = '';
    fenster.appendChild(el(`
        <div class="chat-fenster-inhalt">
            <div class="chat-kopf">
                <div><strong>${escapeHtml(kontakt.name)}</strong><div class="chat-kopf-info">${escapeHtml(kontakt.ort || '')} · 🔒 Ende-zu-Ende verschlüsselt</div></div>
                <div>
                    <button class="btn btn-klein" id="btn-chat-aktualisieren" title="Neue Nachrichten abholen">Aktualisieren</button>
                    <button class="btn btn-klein" id="btn-chat-blockieren">${kontakt.blockiert ? 'Blockierung aufheben' : 'Blockieren'}</button>
                    <button class="btn btn-klein" id="btn-chat-melden">Melden</button>
                </div>
            </div>
            <div class="chat-verlauf">
                ${nachrichten.length ? nachrichten.map(nachrichtHtml).join('') : '<p class="chat-leer">Noch keine Nachrichten.</p>'}
            </div>
            ${kontakt.blockiert ? '<p class="chat-hinweis">Dieser Kontakt ist blockiert – Sie erhalten keine Nachrichten von ihm.</p>' : ''}
            ${eingabeHtml({ platzhalter: `Nachricht an ${kontakt.name} …`, rechnung: true, deaktiviert: kontakt.blockiert })}
        </div>`));
    verlaufNachUnten(fenster);

    fenster.querySelectorAll('[data-datei-anzeigen]').forEach((b) => b.addEventListener('click', async () => {
        try {
            const n = nachrichten.find((x) => x.id === Number(b.dataset.dateiAnzeigen));
            zeigeEmpfangeneERechnung(await window.api.chat.dateiLesen(Number(b.dataset.dateiAnzeigen)), n && n.datei_name);
        } catch (err) {
            zeigeFehlerOderDialog(err.message);
        }
    }));
    fenster.querySelectorAll('[data-datei-speichern]').forEach((b) => b.addEventListener('click', async () => {
        try {
            await window.api.chat.dateiSpeichern(Number(b.dataset.dateiSpeichern));
        } catch (err) {
            showFehler(err.message);
        }
    }));
    fenster.querySelector('#btn-chat-aktualisieren').addEventListener('click', chatAktualisierenKnopf);
    fenster.querySelector('#btn-chat-blockieren').addEventListener('click', async () => {
        if (!kontakt.blockiert && !confirm(`${kontakt.name} blockieren? Sie erhalten dann keine Nachrichten mehr von diesem Kontakt.`)) return;
        try {
            await window.api.chat.blockieren(kontakt.id, !kontakt.blockiert);
            router();
        } catch (err) {
            showFehler(err.message);
        }
    });
    fenster.querySelector('#btn-chat-melden').addEventListener('click', async () => {
        const grund = await eingabeDialog({
            titel: `${kontakt.name} melden`,
            text: 'Was ist vorgefallen? (geht an AP Services)',
            okText: 'Melden'
        });
        if (grund === null) return;
        try {
            await window.api.chat.melden(kontakt.id, grund);
            alert('Danke – die Meldung wurde an AP Services geschickt. Sie können den Kontakt zusätzlich blockieren.');
        } catch (err) {
            showFehler(err.message);
        }
    });
    const rechnungKnopf = fenster.querySelector('#btn-chat-rechnung');
    if (rechnungKnopf) rechnungKnopf.addEventListener('click', () => rechnungSendenDialog(kontakt));
    if (!kontakt.blockiert) {
        eingabeVerdrahten(fenster, async (text) => {
            await window.api.chat.senden(kontakt.id, text);
            router();
        });
    }
}

async function rechnungSendenDialog(kontakt) {
    if (!(await eRechnungFreigegeben())) return;
    const rechnungen = (await window.api.invoices.list()).filter((r) => r.status === 'finalisiert');
    const d = dialogOeffnen(`
        <h2>Rechnung an ${escapeHtml(kontakt.name)} senden</h2>
        <p>Die Rechnung wird als E-Rechnung (ZUGFeRD-PDF) Ende-zu-Ende verschlüsselt geschickt. ${escapeHtml(kontakt.name)} kann sie direkt in der App ansehen und speichern.</p>
        ${rechnungen.length ? `<div class="formular">
        <label>Rechnung
            <select name="rechnung">${rechnungen.map((r) => `
                <option value="${r.id}">${escapeHtml(r.rechnungsnummer)} · ${escapeHtml(formatDatum(r.rechnungsdatum))} · ${escapeHtml(r.kunde_name)}</option>`).join('')}
            </select>
        </label>
        <label>Nachricht dazu (freiwillig)<textarea name="text" rows="2" maxlength="4000"></textarea></label></div>` : '<p>Es gibt noch keine abgeschlossenen Rechnungen.</p>'}
        <div class="dialog-aktionen">
            <button class="btn" data-aktion="abbrechen">Abbrechen</button>
            ${rechnungen.length ? '<button class="btn btn-primary" data-aktion="senden">Senden</button>' : ''}
        </div>`);
    d.querySelector('[data-aktion="abbrechen"]').addEventListener('click', () => d.remove());
    const senden = d.querySelector('[data-aktion="senden"]');
    if (!senden) return;
    senden.addEventListener('click', async () => {
        senden.disabled = true;
        senden.textContent = 'Wird gesendet …';
        try {
            await window.api.chat.rechnungSenden(kontakt.id, Number(d.querySelector('[name="rechnung"]').value), d.querySelector('[name="text"]').value);
            d.remove();
            router();
        } catch (err) {
            senden.disabled = false;
            senden.textContent = 'Senden';
            zeigeFehlerOderDialog(err.message);
        }
    });
}

function neuerChatDialog(einst) {
    if (!einst.vollversion) return zeigeVollversionHinweis(einst.texte.vollversion);
    if (!einst.teilnahme.aktiv) {
        const d = dialogOeffnen(`
            <h2>Chat mit anderen Nutzern</h2>
            <p>Um anderen Nutzern zu schreiben, schalten Sie den Chat einmal in den Einstellungen ein. Dort legen Sie auch fest, unter welchem Namen Sie für andere sichtbar sind.</p>
            <div class="dialog-aktionen">
                <button class="btn" data-aktion="abbrechen">Später</button>
                <button class="btn btn-primary" data-aktion="einstellungen">Zu den Einstellungen</button>
            </div>`);
        d.querySelector('[data-aktion="abbrechen"]').addEventListener('click', () => d.remove());
        d.querySelector('[data-aktion="einstellungen"]').addEventListener('click', () => {
            d.remove();
            window.location.hash = '#/einstellungen?bereich=chat';
        });
        return null;
    }
    const d = dialogOeffnen(`
        <h2>Neuer Chat</h2>
        <form class="formular" id="chat-suche-formular">
            <label>Nutzer suchen (Name oder Ort)<input name="q" autocomplete="off" placeholder="z. B. Biohof oder Pfarrkirchen" /></label>
        </form>
        <div class="chat-suchergebnis" id="chat-suchergebnis"><p class="chat-leer">Suche läuft …</p></div>
        <div class="dialog-aktionen"><button class="btn" data-aktion="abbrechen">Schließen</button></div>`);
    d.querySelector('[data-aktion="abbrechen"]').addEventListener('click', () => d.remove());
    const ergebnis = d.querySelector('#chat-suchergebnis');
    let zeitgeber;
    const suchen = async () => {
        try {
            const treffer = await window.api.chat.suchen(d.querySelector('[name="q"]').value);
            ergebnis.innerHTML = treffer.length ? treffer.map((t, i) => `
                <div class="chat-treffer">
                    <span><strong>${escapeHtml(t.name)}</strong> ${escapeHtml(t.ort || '')}</span>
                    <button class="btn btn-klein" data-treffer="${i}">Schreiben</button>
                </div>`).join('') : '<p class="chat-leer">Keine Nutzer gefunden. Es erscheinen nur Nutzer, die den Chat eingeschaltet haben.</p>';
            ergebnis.querySelectorAll('[data-treffer]').forEach((b) => b.addEventListener('click', async () => {
                const t = treffer[Number(b.dataset.treffer)];
                await window.api.chat.kontaktAnlegen(t);
                d.remove();
                window.location.hash = `#/chat?mit=${encodeURIComponent(t.id)}`;
            }));
        } catch (err) {
            ergebnis.innerHTML = `<p class="chat-leer">${escapeHtml(err.message)}</p>`;
        }
    };
    d.querySelector('#chat-suche-formular').addEventListener('submit', (e) => { e.preventDefault(); suchen(); });
    d.querySelector('[name="q"]').addEventListener('input', () => {
        clearTimeout(zeitgeber);
        zeitgeber = setTimeout(suchen, 300);
    });
    d.querySelector('[name="q"]').focus();
    suchen();
    return null;
}

// Einstellungen → Chat
async function renderChatEinstellungen(bereich) {
    const einst = await window.api.chat.einstellungen();
    const t = einst.teilnahme;
    bereich.innerHTML = '';
    bereich.appendChild(el(`
        <div>
            <p>Den <strong>Support</strong> erreichen Sie jederzeit über „Chat“ in der Seitenleiste. Mit dem <strong>Chat unter Nutzern</strong>
            können Sie anderen Nutzern des AP Rechnungstools schreiben und Rechnungen direkt als E-Rechnung schicken – Ende-zu-Ende verschlüsselt.</p>
            ${!einst.vollversion ? `<p class="chat-hinweis">Der Chat unter Nutzern ist in der Vollversion enthalten.</p>`
                : !einst.chatMoeglich ? `<p class="chat-hinweis">Für den Chat unter Nutzern muss Ihre Lizenz einmal online aktiviert sein (Produktschlüssel oben erneut eingeben) – bei Fragen hilft der Support.</p>` : `
            <form class="formular" id="chat-teilnahme-formular" style="max-width:560px;">
                <label class="checkbox-zeile">
                    <input type="checkbox" name="aktiv" ${t.aktiv ? 'checked' : ''} />
                    <span><strong>Chat mit anderen Nutzern einschalten</strong> – ich bin für andere Nutzer sichtbar und kann Nachrichten empfangen.</span>
                </label>
                <div id="chat-teilnahme-felder" ${t.aktiv ? '' : 'hidden'}>
                    <label>Angezeigter Name (z. B. Firma) <input name="name" maxlength="100" value="${escapeHtml(t.name)}" /></label>
                    <label>Ort <input name="ort" maxlength="80" value="${escapeHtml(t.ort)}" /></label>
                    ${t.aktiv ? '' : `<label class="checkbox-zeile chat-einwilligung">
                        <input type="checkbox" name="einwilligung" />
                        <span>${escapeHtml(einst.texte.chat)}</span>
                    </label>`}
                </div>
                <div class="formular-aktionen"><button type="submit" class="btn btn-primary">Speichern</button></div>
            </form>`}
            <p style="margin-top:16px;"><button class="btn btn-gefahr" id="btn-chat-daten-loeschen">Meine Chat-Daten auf dem Server löschen</button></p>
            <p style="font-size:12px;color:#98a2b3;">Löscht Ihren Eintrag, noch nicht zugestellte Nachrichten und den Support-Verlauf auf dem Server und widerruft Ihre Einwilligungen. Der Verlauf in dieser App bleibt erhalten.</p>
        </div>`));

    const form = bereich.querySelector('#chat-teilnahme-formular');
    if (form) {
        form.aktiv.addEventListener('change', () => { bereich.querySelector('#chat-teilnahme-felder').hidden = !form.aktiv.checked; });
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (form.aktiv.checked && !t.aktiv && !form.einwilligung.checked) {
                showFehler('Bitte die Einwilligung bestätigen (Haken setzen), um den Chat einzuschalten.');
                return;
            }
            try {
                await window.api.chat.teilnahmeSpeichern({
                    aktiv: form.aktiv.checked,
                    name: form.name.value.trim(),
                    ort: form.ort.value.trim(),
                    einwilligung: form.aktiv.checked
                });
                alert(form.aktiv.checked ? 'Der Chat ist eingeschaltet. Andere Nutzer finden Sie jetzt unter „Chat“ → „Neuer Chat“.' : 'Der Chat unter Nutzern ist ausgeschaltet. Ihr Eintrag wurde gelöscht.');
                renderChatEinstellungen(bereich);
            } catch (err) {
                zeigeFehlerOderDialog(err.message);
            }
        });
    }
    bereich.querySelector('#btn-chat-daten-loeschen').addEventListener('click', async () => {
        if (!confirm('Alle Ihre Chat-Daten auf dem Server löschen? Sie sind danach für andere nicht mehr sichtbar; der Support sieht Ihren bisherigen Verlauf nicht mehr.')) return;
        try {
            await window.api.chat.serverDatenLoeschen();
            alert('Ihre Chat-Daten auf dem Server wurden gelöscht.');
            renderChatEinstellungen(bereich);
        } catch (err) {
            showFehler(err.message);
        }
    });
}
