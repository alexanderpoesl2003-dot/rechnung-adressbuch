// Produktschlüssel-/Testzeitraum-Sperre (siehe Auftrag "Produktschlüssel für
// Weitergabe", src/main/services/lizenz.js). Läuft VOR dem Passwortschutz (siehe app.js).
// Bewusst nie destruktiv - siehe Moduldoc in lizenz.js.
//
// Ab 0.10.0: Nach Ablauf der Testphase (oder bei gesperrter/nicht aktivierter Lizenz) bleibt der
// Zugriff auf die eigenen Daten LESEND erhalten (Nur-Lese-Modus): ansehen, drucken, PDF/CSV-Export,
// Datensicherung. Neu anlegen und Ändern sperrt der Hauptprozess (requireLizenz in ipc/register.js).
// Vor Ablauf der Testphase weist der Testzeitraum-Hinweis darauf hin (Microsoft-Store-Richtlinie
// 10.8.4: Einschränkungen nach der Testphase vorher ankündigen).
//
// Texte der Sperrseite je nach Grund (siehe lizenzstatus() in lizenz.js).
// mitAktivieren: Knopf, der die bereits gespeicherte Lizenz erneut online aktiviert.
const LIZENZ_SPERRTEXTE = {
    abgelaufen: {
        titel: 'Testzeitraum abgelaufen',
        text: 'Der kostenlose Testzeitraum ist abgelaufen. Mit einem Produktschlüssel können Sie sofort weiterarbeiten.',
        kurz: 'Der Testzeitraum ist abgelaufen.'
    },
    aktivierung_noetig: {
        titel: 'Aktivierung erforderlich',
        text: 'Ihre Lizenz muss einmalig online aktiviert werden. Bitte stellen Sie eine Internetverbindung her '
            + 'und klicken Sie auf „Jetzt aktivieren“.',
        kurz: 'Die Lizenz muss einmalig online aktiviert werden.',
        mitAktivieren: 'Jetzt aktivieren'
    },
    gesperrt: {
        titel: 'Lizenz gesperrt',
        text: 'Dieser Lizenzschlüssel wurde gesperrt. Bitte wenden Sie sich an AP Services.',
        kurz: 'Die Lizenz ist gesperrt.',
        mitAktivieren: 'Erneut prüfen'
    },
    anderer_rechner: {
        titel: 'Lizenz auf einem anderen Computer aktiv',
        text: 'Dieser Lizenzschlüssel ist bereits auf einem anderen Computer aktiviert. Wenn Sie den Computer '
            + 'gewechselt haben, wenden Sie sich bitte an AP Services und klicken Sie danach auf „Erneut aktivieren“.',
        kurz: 'Die Lizenz ist auf einem anderen Computer aktiv.',
        mitAktivieren: 'Erneut aktivieren'
    }
};

const LIZENZ_DATENSCHUTZ_HINWEIS = 'Bei der Aktivierung werden die Seriennummer und eine anonymisierte Kennung dieses '
    + 'Computers an AP Services übertragen. Danach prüft das Programm etwa einmal pro Woche, ob die Lizenz noch gültig ist.';

const LIZENZ_NURLESEN_TEXT = 'Ihre Daten bleiben vollständig erhalten: Sie können sie weiterhin ansehen, drucken, '
    + 'als PDF oder CSV exportieren und sichern. Neu anlegen und Ändern ist erst mit gültiger Lizenz wieder möglich.';

const LIZENZ_KAUF_HINWEIS = 'Öffnet die Kaufseite von AP Services im Browser. Bezahlt wird dort über den Zahlungsdienstleister '
    + 'Stripe; der Lizenzschlüssel kommt direkt danach per E-Mail. Lizenzen werden an Unternehmen und Selbstständige verkauft.';

async function lizenzKaufseiteOeffnen() {
    try {
        await window.api.lizenz.kaufen();
    } catch (err) {
        showFehler(err.message);
    }
}

async function pruefeLizenzGate() {
    let status;
    try {
        status = await window.api.lizenz.status();
    } catch (err) {
        return true; // im Zweifel nicht aussperren, falls die Prüfung selbst fehlschlägt
    }

    if (status.freigeschaltet) {
        // Hinweise erst nach dem Datenschutzhinweis zeigen (app.js), nicht gleichzeitig
        lizenzHinweisAusstehend = status;
        return true;
    }

    await zeigeLizenzSperre(status);
    return true;
}

let lizenzHinweisAusstehend = null;

// Von app.js nach dem Datenschutzhinweis aufgerufen: Testphase bzw. ausstehende Aktivierung
function zeigeAusstehendenLizenzHinweis() {
    const status = lizenzHinweisAusstehend;
    lizenzHinweisAusstehend = null;
    if (!status) return;
    if (status.grund === 'testzeitraum') {
        zeigeTestzeitraumHinweis(status);
    } else if (status.grund === 'aktivierung_ausstehend' && status.aktivierungTageVerbleibend <= 25) {
        zeigeAktivierungHinweis(status);
    }
}

// Sperrseite als Vollbild-Ebene über dem Programm: Schlüssel eingeben, (erneut) aktivieren, Lizenz
// kaufen oder im Nur-Lese-Modus weiter. Löst auf, sobald freigeschaltet oder der Nur-Lese-Modus
// gewählt wurde.
function zeigeLizenzSperre(status) {
    const texte = LIZENZ_SPERRTEXTE[status.grund] || LIZENZ_SPERRTEXTE.abgelaufen;
    document.getElementById('lizenz-sperre')?.remove();

    return new Promise((resolve) => {
        const ebene = el('<div id="lizenz-sperre" style="position:fixed;inset:0;background:#f9fafb;z-index:1100;overflow:auto;"></div>');
        document.body.appendChild(ebene);

        function freigeben() {
            ebene.remove();
            nurLesenBeenden();
            resolve();
            // Ansicht neu aufbauen, damit alle Bereiche den freigeschalteten Zustand zeigen
            if (typeof router === 'function') router();
        }

        function nurLesen() {
            ebene.remove();
            zeigeNurLesenLeiste(status);
            resolve();
        }

        function zeigeFormular(fehler) {
            ebene.innerHTML = '';
            ebene.appendChild(el(`
                <div style="max-width:460px;margin:80px auto;text-align:center;padding:0 16px;">
                    <h1>${escapeHtml(texte.titel)}</h1>
                    <p>${escapeHtml(texte.text)}</p>
                    <p style="font-size:13px;">Fragen: <strong style="white-space:nowrap;">${escapeHtml(status.kontaktEmail)}</strong></p>
                    ${fehler ? `<p style="color:#b42318;">${escapeHtml(fehler)}</p>` : ''}
                    ${texte.mitAktivieren ? `
                        <button type="button" class="btn btn-primary" id="lizenz-aktivieren" style="width:100%;margin-bottom:24px;">
                            ${escapeHtml(texte.mitAktivieren)}
                        </button>
                        <p style="font-size:13px;">Oder einen anderen Produktschlüssel eingeben:</p>` : ''}
                    <form id="lizenz-formular">
                        <textarea name="schluessel" ${texte.mitAktivieren ? '' : 'autofocus'} rows="3" placeholder="Produktschlüssel"
                               style="width:100%;padding:8px;margin-bottom:10px;box-sizing:border-box;font-family:ui-monospace,monospace;font-size:12px;word-break:break-all;"></textarea>
                        <button type="submit" class="btn ${texte.mitAktivieren ? '' : 'btn-primary'}" style="width:100%;">Freischalten</button>
                    </form>
                    ${status.grund === 'abgelaufen' ? `
                        <button type="button" class="btn" id="lizenz-kaufen" style="width:100%;margin-top:10px;">Lizenz kaufen …</button>
                        <p style="font-size:12px;color:#667085;margin-top:6px;">${escapeHtml(LIZENZ_KAUF_HINWEIS)}</p>` : ''}
                    <div style="margin-top:28px;padding-top:18px;border-top:1px solid #eaecf0;">
                        <p style="font-size:13px;">${escapeHtml(LIZENZ_NURLESEN_TEXT)}</p>
                        <button type="button" class="btn" id="lizenz-nurlesen" style="width:100%;">Daten ansehen (Nur-Lese-Modus)</button>
                    </div>
                    <p style="font-size:12px;color:#98a2b3;margin-top:16px;">${escapeHtml(LIZENZ_DATENSCHUTZ_HINWEIS)}</p>
                </div>
            `));
            const aktivierenKnopf = ebene.querySelector('#lizenz-aktivieren');
            if (aktivierenKnopf) {
                aktivierenKnopf.addEventListener('click', async () => {
                    aktivierenKnopf.disabled = true;
                    aktivierenKnopf.textContent = 'Wird aktiviert …';
                    try {
                        await window.api.lizenz.aktivieren();
                        freigeben();
                    } catch (err) {
                        zeigeFormular(err.message);
                    }
                });
            }
            ebene.querySelector('#lizenz-kaufen')?.addEventListener('click', lizenzKaufseiteOeffnen);
            ebene.querySelector('#lizenz-nurlesen').addEventListener('click', nurLesen);
            ebene.querySelector('#lizenz-formular').addEventListener('submit', async (event) => {
                event.preventDefault();
                const knopf = event.target.querySelector('button[type="submit"]');
                knopf.disabled = true;
                knopf.textContent = 'Wird aktiviert …';
                try {
                    const ok = await window.api.lizenz.einloesen(event.target.schluessel.value);
                    if (ok) {
                        freigeben();
                    } else {
                        zeigeFormular('Dieser Schlüssel ist ungültig.');
                    }
                } catch (err) {
                    zeigeFormular(err.message);
                }
            });
        }
        zeigeFormular();
    });
}

// Dauerhafte Leiste am unteren Rand im Nur-Lese-Modus.
function zeigeNurLesenLeiste(status) {
    const texte = LIZENZ_SPERRTEXTE[status.grund] || LIZENZ_SPERRTEXTE.abgelaufen;
    nurLesenBeenden();
    document.body.classList.add('nurlesen-aktiv');
    const leiste = el(`
        <div class="nurlesen-leiste" id="nurlesen-leiste" role="status">
            <span><strong>Nur-Lese-Modus:</strong> ${escapeHtml(texte.kurz)} Ansehen, Drucken, Export und Datensicherung sind weiter möglich.</span>
            <span style="margin-left:auto;display:flex;gap:8px;">
                ${status.grund === 'abgelaufen' ? '<button type="button" class="btn btn-klein" id="nurlesen-kaufen">Lizenz kaufen …</button>' : ''}
                <button type="button" class="btn btn-klein btn-primary" id="nurlesen-freischalten">${texte.mitAktivieren ? escapeHtml(texte.mitAktivieren) : 'Produktschlüssel eingeben'}</button>
            </span>
        </div>
    `);
    document.body.appendChild(leiste);
    leiste.querySelector('#nurlesen-kaufen')?.addEventListener('click', lizenzKaufseiteOeffnen);
    leiste.querySelector('#nurlesen-freischalten').addEventListener('click', async () => {
        let aktuell = status;
        try { aktuell = await window.api.lizenz.status(); } catch { /* alter Stand genügt */ }
        if (aktuell.freigeschaltet) {
            nurLesenBeenden();
            router();
            return;
        }
        zeigeLizenzSperre(aktuell);
    });
}

function nurLesenBeenden() {
    document.getElementById('nurlesen-leiste')?.remove();
    document.body.classList.remove('nurlesen-aktiv');
}

// Hinweis für Bestandskunden, deren Hintergrund-Aktivierung seit einigen
// Tagen nicht klappt (meist: kein Internet) - nicht blockierend.
function zeigeAktivierungHinweis(status) {
    const tage = status.aktivierungTageVerbleibend;
    const overlay = el(`
        <div id="aktivierung-overlay" style="position:fixed;inset:0;background:rgba(0,0,0,0.35);
                     display:flex;align-items:center;justify-content:center;z-index:1000;">
            <div style="background:#fff;border-radius:10px;padding:28px 32px;max-width:400px;text-align:center;
                        box-shadow:0 8px 30px rgba(0,0,0,0.25);">
                <h2 style="margin-top:0;">Lizenz bitte aktivieren</h2>
                <p>Ihre Lizenz muss einmalig online aktiviert werden. Das hat bisher nicht geklappt, meist fehlt
                    die Internetverbindung. Noch ${tage} Tag${tage === 1 ? '' : 'e'} bis zur Sperre.</p>
                <p id="aktivierung-meldung" style="color:#b42318;"></p>
                <button type="button" class="btn btn-primary" id="aktivierung-jetzt">Jetzt aktivieren</button>
                <button type="button" class="btn" id="aktivierung-spaeter" style="margin-left:6px;">Später</button>
            </div>
        </div>
    `);
    document.body.appendChild(overlay);
    const knopf = overlay.querySelector('#aktivierung-jetzt');
    knopf.addEventListener('click', async () => {
        knopf.disabled = true;
        try {
            await window.api.lizenz.aktivieren();
            overlay.remove();
        } catch (err) {
            overlay.querySelector('#aktivierung-meldung').textContent = err.message;
            knopf.disabled = false;
        }
    });
    overlay.querySelector('#aktivierung-spaeter').addEventListener('click', () => overlay.remove());
}

// Nicht blockierender Hinweis bei JEDEM Programmstart während der
// Testphase (siehe Auftrag "Testzeitraum-Hinweis bei jedem Öffnen") -
// zeigt Tag X von Y, verbleibende Tage und die Kontakt-E-Mail für einen
// Schlüssel. Lässt sich schließen, ohne die Arbeit zu unterbrechen -
// anders als die eigentliche Sperre nach Ablauf des Testzeitraums.
function zeigeTestzeitraumHinweis(status) {
    const tage = status.tageVerbleibend;
    const restText = tage === 0
        ? 'Der Testzeitraum endet heute.'
        : `Noch ${tage} Tag${tage === 1 ? '' : 'e'} übrig.`;
    // In den letzten 7 Tagen deutlich warnen (zusätzlich zur Ankündigung bei jedem Start)
    const baldVorbei = tage <= 7;

    const overlay = el(`
        <div id="testzeitraum-overlay" style="position:fixed;inset:0;background:rgba(0,0,0,0.35);
                     display:flex;align-items:center;justify-content:center;z-index:1000;">
            <div style="background:#fff;border-radius:10px;padding:28px 32px;max-width:420px;text-align:center;
                        box-shadow:0 8px 30px rgba(0,0,0,0.25);">
                <h2 style="margin-top:0;">Testversion – Tag ${status.tageVergangen} von ${status.trialTage}</h2>
                <p${baldVorbei ? ' style="color:#b42318;font-weight:600;"' : ''}>${escapeHtml(restText)}</p>
                <p id="testzeitraum-ankuendigung" style="font-size:13px;${baldVorbei ? 'background:#fef3f2;border:1px solid #fecdca;' : 'background:#f9fafb;border:1px solid #eaecf0;'}border-radius:6px;padding:8px 10px;">
                    Nach dem Ende der Testphase wechselt das Programm in den Nur-Lese-Modus: ${escapeHtml(LIZENZ_NURLESEN_TEXT)}
                </p>
                <button type="button" class="btn" id="testzeitraum-kaufen">Lizenz kaufen …</button>
                <p style="font-size:12px;color:#667085;">${escapeHtml(LIZENZ_KAUF_HINWEIS)}</p>
                <p style="font-size:12px;color:#98a2b3;">Fragen? <strong style="white-space:nowrap;">${escapeHtml(status.kontaktEmail)}</strong>.
                    Den Schlüssel können Sie jederzeit unter „Einstellungen → Produktschlüssel“ eingeben, auch schon vor Ablauf der Testphase.</p>
                <button type="button" class="btn btn-primary" id="testzeitraum-schliessen" style="margin-top:8px;">
                    Weiter zur Software
                </button>
            </div>
        </div>
    `);
    document.body.appendChild(overlay);
    function schliessen() { overlay.remove(); }
    overlay.querySelector('#testzeitraum-kaufen').addEventListener('click', lizenzKaufseiteOeffnen);
    overlay.querySelector('#testzeitraum-schliessen').addEventListener('click', schliessen);
    overlay.addEventListener('click', (ereignis) => { if (ereignis.target === overlay) schliessen(); });
}
