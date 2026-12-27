// Einführung und „Neu in dieser Version“ (ab 0.7.0, Grundregel siehe CLAUDE.md):
//   - Neuinstallation: Willkommen + komplette Einführung (überspringbar)
//   - erster Start nach einem Update: „Update erfolgreich installiert“ mit den
//     Neuerungen aller übersprungenen Versionen; größere Funktionen bringen
//     eine kurze Einweisung (Mini-Tour) nur für diese Funktion mit.
// Bei jeder neuen Version oben in NEUIGKEITEN einen Eintrag ergänzen.

const NEUIGKEITEN = [
    {
        version: '0.10.0',
        tour: 'datenspeicherort',
        punkte: [
            'Neu: Sie bestimmen, wo Ihre Daten liegen – unter Einstellungen → Datenspeicherort. Beim Wechsel werden die Daten kopiert und geprüft; der bisherige Stand bleibt als Sicherheit unverändert liegen.',
            'Nach dem Ende der Testphase bleiben Ihre Daten zugänglich: Ansehen, Drucken, Exportieren und Datensicherung sind weiter möglich. Die Testphase kündigt das rechtzeitig an.',
            'Neu: „Lizenz kaufen“ öffnet direkt die Kaufseite – der Schlüssel kommt nach der Zahlung sofort per E-Mail.',
            'Online-Adressbuch: Unzutreffende Einträge können Sie jetzt melden oder für sich ausblenden. Die Nutzungsregeln finden Sie im Online-Adressbuch, im Chat und in den Einstellungen.',
            'Mehr Sicherheit: Das Programm öffnet Ihre Daten immer nur in einem Fenster gleichzeitig, und die technische Grundlage wurde umfassend erneuert.'
        ]
    },
    {
        version: '0.9.2',
        punkte: [
            'Im Artikelstamm stehen jetzt alle MwSt-Sätze zur Auswahl, die Sie in Ihren Absenderprofilen angelegt haben – zum Beispiel auch 0 % oder 7,8 %.',
            'Behoben: Ein Artikel mit 0 % MwSt wurde bisher mit 19 % gespeichert.'
        ]
    },
    {
        version: '0.9.1',
        punkte: [
            'Neu: Jede per E-Mail versendete Rechnung kann automatisch in Kopie an eine feste Adresse gehen – zum Beispiel an Ihre Buchhaltung oder Ihr Buchführungsprogramm. Einmal einrichten unter Einstellungen → E-Mail-Versand.',
            'Wählbar als sichtbare Kopie (CC) oder als Blindkopie (BCC), die Ihr Kunde nicht sieht.'
        ]
    },
    {
        version: '0.9.0',
        tour: 'chat',
        punkte: [
            'Neu: Chat – schreiben Sie dem Support direkt aus der App. Die Antwort kommt hier im Chat an.',
            'In der Vollversion: Chat mit anderen Nutzern des AP Rechnungstools. Rechnungen schicken Sie dort direkt als E-Rechnung – Ende-zu-Ende verschlüsselt. Einschalten unter Einstellungen → Chat.',
            'Neu: ein kurzer, verständlicher Datenschutzhinweis. Er erscheint einmal und lässt sich unter Einstellungen → Datenschutz jederzeit wieder ansehen.',
            'Die E-Rechnung ist jetzt Teil der Vollversion. Im Testzeitraum können Sie weiterhin alles andere ausprobieren.'
        ]
    },
    {
        version: '0.8.2',
        punkte: [
            'Die Testmail enthält jetzt eine Muster-Rechnung mit genau den Anhängen, die Sie unter „E-Mail-Versand“ ausgewählt haben – so sehen Sie vorab, was Ihre Kunden bekommen.',
            'Der Hinweis am Ende der E-Mails ist jetzt dezenter: klein und mit „AP Rechnungstool“ als Link.',
            'Meldungsfenster tragen jetzt den Titel „AP Rechnungstool“.',
            'Behoben: „Als bezahlt markieren“ und „Passwortschutz entfernen“ funktionieren wieder. Der volle Betrag ist vorausgefüllt – bei Teilzahlung einfach ändern (z. B. 119,50).'
        ]
    },
    {
        version: '0.8.1',
        punkte: [
            'Neu: In den Einstellungen unter „E-Mail-Versand“ legen Sie fest, welche Rechnungsarten an die E-Mail angehängt werden – normale PDF, E-Rechnung (ZUGFeRD-PDF) und/oder XRechnung.',
            'Am Ende jeder E-Mail steht jetzt ein kurzer Hinweis mit Link zum AP Rechnungstool.'
        ]
    },
    {
        version: '0.8.0',
        punkte: [
            'Neu: E-Rechnung – Rechnungen als ZUGFeRD-PDF (für Geschäftskunden) oder als XRechnung (für Behörden) speichern.',
            'Auch ältere Rechnungen lassen sich nachträglich als E-Rechnung ausgeben – einzeln oder alle eines Zeitraums auf einmal. Ihre Rechnungen bleiben dabei unverändert.',
            'Im Absenderprofil einschalten, dann werden PDF-Export und E-Mail-Versand automatisch zur E-Rechnung.',
            'Empfangene E-Rechnungen (XML oder PDF) lassen sich jetzt im Programm lesbar anzeigen.',
            'Neu: Mengeneinheit je Position (z. B. kg, Stunde, Liter, Pauschale) – auch im Artikel hinterlegbar. Ältere Rechnungen bleiben unverändert.',
            'Neu in den Einstellungen: „Entwickler kontaktieren“ – per E-Mail, Telefon oder WhatsApp.'
        ],
        tour: 'e-rechnung'
    },
    {
        version: '0.7.1',
        punkte: [
            'Automatische Updates unter Windows funktionieren wieder. Künftige Versionen werden beim Start heruntergeladen und nach einem Neustart installiert.',
            'Kann ein Update einmal nicht installiert werden, erscheint jetzt ein Hinweis mit dem Link zur Download-Seite.'
        ]
    },
    {
        version: '0.7.0',
        punkte: [
            'Neu: Online-Adressbuch – Adressen anderer Nutzer suchen und mit einem Klick ins eigene Adressbuch übernehmen.',
            'Eigene Adresse freiwillig veröffentlichen (nur mit Einwilligung und Bestätigung per E-Mail, jederzeit löschbar).',
            'Beim Kunden einer Rechnung oder eines Belegs einfach den Namen eintippen: Vorschläge aus dem eigenen und dem Online-Adressbuch.',
            'Neue Einführung für die wichtigsten Funktionen (Einstellungen → Einführung).'
        ],
        tour: 'online-adressbuch'
    }
];

// Schritt: { titel, text, route?: Hash ohne '#/', ziel?: CSS-Selektor zum Hervorheben }
const TOUREN = {
    einfuehrung: [
        { titel: 'Willkommen im AP Rechnungstool', text: 'In etwa einer Minute zeigen wir Ihnen die wichtigsten Funktionen. Sie können die Einführung jederzeit überspringen und später unter „Einstellungen“ erneut starten.' },
        { titel: 'Absenderprofile', ziel: '.nav-link[data-route="profiles"]', route: 'profiles', text: 'Zuerst legen Sie Ihre Firma an: Name, Anschrift, Bankverbindung, Steuernummer und Logo. Für mehrere Betriebe einfach mehrere Profile – jedes hat seine eigenen Rechnungsnummern.' },
        { titel: 'Adressbuch', ziel: '.nav-link[data-route="customers"]', route: 'customers', text: 'Hier stehen Ihre Kunden. Neue Kunden legen Sie hier an oder importieren eine Liste als CSV-Datei.' },
        { titel: 'Artikel', ziel: '.nav-link[data-route="artikel"]', route: 'artikel', text: 'Wiederkehrende Produkte und Leistungen speichern Sie als Artikel. In der Rechnung genügt dann die Artikelnummer.' },
        { titel: 'Rechnung schreiben', ziel: '.kunden-auswahl', route: 'invoices?neu=1', text: 'Beim Kunden einfach den Namen eintippen. Oben erscheinen Ihre eigenen Kunden, darunter Treffer aus dem Online-Adressbuch.' },
        { titel: 'Positionen', ziel: '#positionen-tabelle', route: 'invoices?neu=1', text: 'Positionen mit Menge, Preis und MwSt eintragen – die Summen rechnet das Programm automatisch. Gespeichert wird erst mit „Rechnung erstellen“.' },
        { titel: 'E-Rechnung', ziel: '#btn-e-sammel', route: 'invoices', text: 'Rechnungen lassen sich als E-Rechnung (ZUGFeRD-PDF oder XRechnung) speichern – einzeln über „E-Rechnung“ bei der Rechnung oder mehrere auf einmal. Empfangene E-Rechnungen können Sie hier auch öffnen.' },
        { titel: 'Online-Adressbuch', ziel: '.nav-link[data-route="online-adressbuch"]', route: 'online-adressbuch', text: 'Hier suchen Sie Adressen anderer Nutzer. Ihre eigene Adresse können Sie freiwillig freigeben, damit andere Sie leichter finden.' },
        { titel: 'Chat', ziel: '.nav-link[data-route="chat"]', route: 'chat', text: 'Fragen? Schreiben Sie dem Support direkt hier im Chat. In der Vollversion chatten Sie außerdem mit anderen Nutzern und schicken ihnen Rechnungen.' },
        { titel: 'Angebote, Lieferscheine, Mahnungen', ziel: '.nav-link[data-route="belege"]', text: 'Weitere Belegarten und Mahnungen zu offenen Rechnungen finden Sie in der Seitenleiste.' },
        { titel: 'Suche', ziel: '#globale-suche-formular', text: 'Die Suche findet Kunden, Rechnungen und Belege in einem Schritt.' },
        { titel: 'Datensicherung', ziel: '#btn-backup', route: 'einstellungen', text: 'Unter „Einstellungen“ sichern Sie alle Daten in eine Datei, richten automatische Backups, den E-Mail-Versand und einen Passwortschutz ein.' },
        { titel: 'Fertig!', route: 'dashboard', text: 'Viel Erfolg mit dem AP Rechnungstool. Die Einführung finden Sie jederzeit unter „Einstellungen“ → „Einführung erneut ansehen“. Bei Fragen hilft der Support im „Chat“.' }
    ],
    'e-rechnung': [
        { titel: 'Neu: E-Rechnung', ziel: '.e-rechnung-knopf', route: 'invoices', text: 'Bei jeder Rechnung finden Sie jetzt „E-Rechnung“. Dort sehen Sie, ob alle Angaben vollständig sind, und speichern die Rechnung als ZUGFeRD-PDF oder XRechnung – auch ältere Rechnungen. Der Inhalt bleibt dabei unverändert.' },
        { titel: 'Viele Rechnungen auf einmal', ziel: '#btn-e-sammel', route: 'invoices', text: 'Hier erstellen Sie für alle Rechnungen eines Zeitraums auf einmal E-Rechnungen in einem Ordner.' },
        { titel: 'Empfangene E-Rechnungen', ziel: '#btn-e-empfangen', route: 'invoices', text: 'Hat Ihnen jemand eine E-Rechnung geschickt (XML oder PDF)? Hier öffnen Sie sie und sehen sie wie eine normale Rechnung.' },
        { titel: 'Mengeneinheit', ziel: '#positionen-tabelle', route: 'invoices?neu=1', text: 'Bei jeder Position wählen Sie jetzt die Einheit – Stück, kg, Stunde, Liter, Pauschale und mehr. Sie erscheint auf der Rechnung und in der E-Rechnung. Im Artikel hinterlegt, wird sie automatisch übernommen.' },
        { titel: 'Automatisch als E-Rechnung', ziel: '.nav-link[data-route="profiles"]', route: 'profiles', text: 'Im Absenderprofil unter „E-Rechnung“ einschalten: Dann ist jede exportierte oder per E-Mail versendete Rechnung automatisch eine E-Rechnung. Dort stellen Sie auch das Zahlungsziel ein.' }
    ],
    chat: [
        { titel: 'Neu: Chat', ziel: '.nav-link[data-route="chat"]', route: 'chat', text: 'Im neuen Bereich „Chat“ erreichen Sie den Support von AP Services direkt aus der App – die Antwort kommt hier an.' },
        { titel: 'Support', ziel: '#chat-eintrag-support', route: 'chat', text: 'Vor der ersten Nachricht bestätigen Sie einmal, dass die Nachrichten über Telegram an AP Services weitergeleitet werden. Bitte keine Passwörter oder Bankdaten schicken.' },
        { titel: 'Chat mit anderen Nutzern', ziel: '#btn-chat-neu', route: 'chat', text: 'In der Vollversion finden Sie hier andere Nutzer und schicken ihnen Nachrichten oder Rechnungen als E-Rechnung – Ende-zu-Ende verschlüsselt.' },
        { titel: 'Einschalten', ziel: '#einstellungen-chat', route: 'einstellungen?bereich=chat', text: 'Unter „Einstellungen → Chat“ schalten Sie den Chat mit anderen Nutzern ein und legen fest, unter welchem Namen Sie sichtbar sind. Ausschalten jederzeit – Ihr Eintrag wird dann sofort gelöscht.' }
    ],
    datenspeicherort: [
        { titel: 'Neu: Datenspeicherort', ziel: '#einstellungen-datenablage', route: 'einstellungen?bereich=datenablage', text: 'Hier sehen Sie, in welchem Ordner Ihre Daten liegen. Mit „Ordner öffnen“ zeigt der Explorer ihn an.' },
        { titel: 'Anderen Ordner wählen', ziel: '#btn-datenablage-wechseln', route: 'einstellungen?bereich=datenablage', text: 'Ein Klick kopiert alle Daten in einen Ordner Ihrer Wahl und prüft die Kopie. Ihre bisherigen Daten bleiben unverändert am alten Ort liegen.' }
    ],
    'online-adressbuch': [
        { titel: 'Neu: Online-Adressbuch', ziel: '.nav-link[data-route="online-adressbuch"]', route: 'online-adressbuch', text: 'Im neuen Bereich „Online-Adressbuch“ finden Sie Adressen anderer Nutzer des AP Rechnungstools.' },
        { titel: 'Adressen suchen', ziel: '#online-suche-formular', route: 'online-adressbuch', text: 'Namen, Firma oder Ort eingeben. Mit „Zu meinem Adressbuch hinzufügen“ speichern Sie die Adresse als normalen Kunden in Ihrem Adressbuch.' },
        { titel: 'Eigene Adresse freigeben', ziel: '#online-eigener-eintrag', route: 'online-adressbuch', text: 'Freiwillig: Geben Sie hier Ihre eigene Adresse frei. Sie wird erst sichtbar, nachdem Sie den Link in der Bestätigungs-E-Mail geöffnet haben, und lässt sich jederzeit löschen.' },
        { titel: 'Direkt in der Rechnung', ziel: '.kunden-auswahl', route: 'invoices?neu=1', text: 'Beim Schreiben einer Rechnung tippen Sie den Namen einfach ins Kundenfeld – Treffer aus dem Online-Adressbuch stehen abgetrennt unter Ihren eigenen Kunden.' }
    ]
};

function versionVergleichen(a, b) {
    const pa = String(a || '0').split('.').map(Number);
    const pb = String(b || '0').split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] || 0) - (pb[i] || 0);
        if (d) return d;
    }
    return 0;
}

// Beim Programmstart nach Lizenz- und Passwortprüfung (siehe app.js).
async function pruefeNeuigkeiten() {
    let status;
    try {
        status = await window.api.neuigkeiten.status();
    } catch {
        return;
    }
    if (status.zuletztGesehen && versionVergleichen(status.zuletztGesehen, status.version) >= 0) return;
    // Erst wenn der Hinweis zum Testzeitraum (lizenz-gate.js) weggeklickt ist
    await new Promise((resolve) => {
        (function pruefen() {
            if (!document.getElementById('testzeitraum-overlay')) return resolve();
            setTimeout(pruefen, 200);
        })();
    });
    await window.api.neuigkeiten.gesehen();
    if (status.neuinstallation) {
        zeigeWillkommenDialog();
    } else {
        // Vor 0.7.0 wurde nichts gemerkt -> alle Neuerungen bis zur aktuellen Version zeigen
        zeigeNeuigkeitenDialog(status.zuletztGesehen || '0.6.99', true, status.version);
    }
}

function dialogOeffnen(html) {
    const hintergrund = el(`<div class="dialog-hintergrund"><div class="dialog" role="dialog" aria-modal="true">${html}</div></div>`);
    document.body.appendChild(hintergrund);
    return hintergrund;
}

function zeigeWillkommenDialog() {
    const d = dialogOeffnen(`
        <h2>Willkommen im AP Rechnungstool</h2>
        <p>Möchten Sie eine kurze Einführung? Sie dauert etwa eine Minute und lässt sich jederzeit abbrechen.</p>
        <div class="dialog-aktionen">
            <button class="btn" data-aktion="spaeter">Überspringen</button>
            <button class="btn btn-primary" data-aktion="start">Einführung starten</button>
        </div>`);
    d.querySelector('[data-aktion="spaeter"]').addEventListener('click', () => d.remove());
    d.querySelector('[data-aktion="start"]').addEventListener('click', () => { d.remove(); starteTour('einfuehrung'); });
}

// seitVersion: nur Neuerungen danach zeigen (null = alle); nachUpdate: Überschrift „Update installiert“.
function zeigeNeuigkeitenDialog(seitVersion, nachUpdate, aktuelleVersion) {
    const liste = NEUIGKEITEN.filter((n) => !seitVersion || versionVergleichen(n.version, seitVersion) > 0)
        .filter((n) => !aktuelleVersion || versionVergleichen(n.version, aktuelleVersion) <= 0);
    if (!liste.length) return;
    const neueste = liste[0].version;
    const d = dialogOeffnen(`
        <h2>${nachUpdate ? `Update erfolgreich installiert – Version ${escapeHtml(aktuelleVersion || neueste)}` : 'Neuigkeiten'}</h2>
        ${liste.map((n) => `
            <h3>Version ${escapeHtml(n.version)}</h3>
            <ul class="neuigkeiten-liste">${n.punkte.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
            ${n.tour ? `<button class="btn btn-klein btn-primary" data-tour="${escapeHtml(n.tour)}">Kurz zeigen, wie es geht</button>` : ''}
        `).join('')}
        <div class="dialog-aktionen"><button class="btn" data-aktion="schliessen">Schließen</button></div>`);
    d.querySelector('[data-aktion="schliessen"]').addEventListener('click', () => d.remove());
    d.querySelectorAll('[data-tour]').forEach((b) => b.addEventListener('click', () => { d.remove(); starteTour(b.dataset.tour); }));
}

// --- Tour: hebt nacheinander Bereiche hervor und erklärt sie ---------------

let laufendeTour = null;

function warteAufElement(selektor, ms = 2500) {
    return new Promise((resolve) => {
        const start = Date.now();
        (function pruefen() {
            const ziel = document.querySelector(selektor);
            if (ziel && ziel.getBoundingClientRect().width > 0) return resolve(ziel);
            if (Date.now() - start > ms) return resolve(null);
            setTimeout(pruefen, 80);
        })();
    });
}

function starteTour(name) {
    const schritte = TOUREN[name];
    if (!schritte || laufendeTour) return;
    const ebene = el(`
        <div class="tour-ebene">
            <div class="tour-spot"></div>
            <div class="tour-blase" role="dialog" aria-live="polite">
                <div class="tour-fortschritt"></div>
                <h3 class="tour-titel"></h3>
                <p class="tour-text"></p>
                <div class="tour-aktionen">
                    <button class="btn btn-klein tour-ueberspringen">Überspringen</button>
                    <span class="tour-abstand"></span>
                    <button class="btn btn-klein tour-zurueck">Zurück</button>
                    <button class="btn btn-klein btn-primary tour-weiter">Weiter</button>
                </div>
            </div>
        </div>`);
    document.body.appendChild(ebene);
    const spot = ebene.querySelector('.tour-spot');
    const blase = ebene.querySelector('.tour-blase');
    let index = 0;
    let aktuellesZiel = null;

    function platzieren() {
        if (!aktuellesZiel) {
            spot.hidden = true;
            blase.classList.add('mittig');
            blase.style.left = blase.style.top = '';
            return;
        }
        const r = aktuellesZiel.getBoundingClientRect();
        const rand = 6;
        spot.hidden = false;
        Object.assign(spot.style, { left: `${r.left - rand}px`, top: `${r.top - rand}px`, width: `${r.width + 2 * rand}px`, height: `${r.height + 2 * rand}px` });
        blase.classList.remove('mittig');
        const b = blase.getBoundingClientRect();
        // rechts neben dem Ziel, sonst darunter, sonst darüber
        let left = r.right + 16;
        let top = r.top;
        if (left + b.width > window.innerWidth - 12) {
            left = Math.max(12, Math.min(r.left, window.innerWidth - b.width - 12));
            top = r.bottom + 16;
            if (top + b.height > window.innerHeight - 12) top = r.top - b.height - 16;
        }
        top = Math.max(12, Math.min(top, window.innerHeight - b.height - 12));
        blase.style.left = `${left}px`;
        blase.style.top = `${top}px`;
    }

    async function zeigen() {
        const s = schritte[index];
        if (s.route && window.location.hash !== `#/${s.route}`) window.location.hash = `#/${s.route}`;
        aktuellesZiel = s.ziel ? await warteAufElement(s.ziel) : null;
        if (aktuellesZiel) aktuellesZiel.scrollIntoView({ block: 'center', behavior: 'instant' });
        ebene.querySelector('.tour-fortschritt').textContent = `Schritt ${index + 1} von ${schritte.length}`;
        ebene.querySelector('.tour-titel').textContent = s.titel;
        ebene.querySelector('.tour-text').textContent = s.text;
        ebene.querySelector('.tour-zurueck').hidden = index === 0;
        ebene.querySelector('.tour-weiter').textContent = index === schritte.length - 1 ? 'Fertig' : 'Weiter';
        ebene.querySelector('.tour-ueberspringen').hidden = index === schritte.length - 1;
        platzieren();
        ebene.querySelector('.tour-weiter').focus();
    }

    function beenden() {
        window.removeEventListener('resize', platzieren);
        document.removeEventListener('keydown', tasten, true);
        ebene.remove();
        laufendeTour = null;
    }

    function tasten(e) {
        if (e.key === 'Escape') { e.preventDefault(); beenden(); }
        if (e.key === 'ArrowRight') { e.preventDefault(); ebene.querySelector('.tour-weiter').click(); }
        if (e.key === 'ArrowLeft' && index > 0) { e.preventDefault(); ebene.querySelector('.tour-zurueck').click(); }
    }

    ebene.querySelector('.tour-weiter').addEventListener('click', () => {
        if (index === schritte.length - 1) return beenden();
        index++;
        zeigen();
    });
    ebene.querySelector('.tour-zurueck').addEventListener('click', () => { index--; zeigen(); });
    ebene.querySelector('.tour-ueberspringen').addEventListener('click', beenden);
    window.addEventListener('resize', platzieren);
    document.addEventListener('keydown', tasten, true);
    laufendeTour = { beenden };
    zeigen();
}
