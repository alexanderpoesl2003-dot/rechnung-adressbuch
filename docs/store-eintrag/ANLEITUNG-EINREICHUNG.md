# Einreichung „AP Rechnungstool Pro“ im Microsoft Partner Center – Schritt für Schritt

Stand 29.12.2026, Version 0.10.0. Alle Texte stehen in `STORE-EINTRAG.md`, gemeint ist immer die Datei im Einreichungsordner.

## Vorher erledigen (ohne diese Punkte nicht einreichen)

1. **Drei Testlizenzen für die Microsoft-Prüfer erzeugen.**
   - Öffne die Lizenzverwaltung wie gewohnt (über WireGuard, 10.10.10.1:8081).
   - Lege drei neue Lizenzen an, zum Beispiel mit dem Vermerk „Microsoft Store Zertifizierung 1“ bis „3“.
   - Trage die drei Schlüssel in den Zertifizierungshinweisen bei `<TESTSCHLUESSEL 1>` bis `<TESTSCHLUESSEL 3>` ein.
   - Drei Schlüssel sind nötig, weil jede Lizenz nur auf einem Gerät aktiviert werden kann. Die Prüfer testen oft auf mehreren Rechnern.
   - Nach der Zertifizierung kannst du die Schlüssel sperren oder für die nächste Prüfung zurücksetzen.
2. **Nutzungsregeln auf der Website veröffentlichen** (Richtlinie 11.12: „accessible from within the product and on your website“).
   - Die Seite ist auf dem Website-Branch `nutzungsregeln` fertig, alle Tests sind grün.
   - **Nach deiner Freigabe** mergt Claude den Branch. Danach braucht es `sudo systemctl restart ap-services-website`. Die Seite ist dann als Entwurf im CMS unter „Seiten“ und wird erst mit „Veröffentlichen“ öffentlich.
   - Bisher stand in `docs/entwuerfe/README.md`, die Website erst nach der Store-Freigabe anzupassen. Für diese eine Seite empfehle ich, das vorzuziehen.
3. **Kontotyp im Partner Center prüfen** (Richtlinie 10.14): Wer gewerblich verkauft, braucht ein **Firmenkonto** mit abgeschlossener Unternehmensprüfung. Du findest das unter Einstellungen (Zahnrad) › Kontoeinstellungen.

## Einreichen

Partner Center: https://partner.microsoft.com/dashboard/apps-and-games/overview › **AP Rechnungstool Pro** › **Einreichung starten**.

### Schritt 1 – Preise und Verfügbarkeit

- **Märkte:** nur **Deutschland**.
- **Sichtbarkeit:** öffentlich (oder zuerst „Privat“ für einen Probelauf).
- **Preis:** kostenlos. Keine kostenlose Testversion im Store einstellen.
- **Veröffentlichung:** „Manuell veröffentlichen, nachdem die Zertifizierung abgeschlossen ist“. So entscheidest du selbst, wann die App erscheint.

### Schritt 2 – Eigenschaften

- **Kategorie:** Geschäft (Business).
- **Datenschutzrichtlinie:** `https://ap-services-online.de/datenschutz`.
- **Website:** `https://ap-services-online.de/software/rechnungssoftware`.
- **Support-Kontakt:** `https://ap-services-online.de/kontakt`.
- **Produkterklärungen:**
  - „Dieses Produkt greift auf personenbezogene Daten zu, sammelt oder überträgt sie“: **Ja**.
  - Wenn das Partner Center nach In-App-Käufen bzw. Drittanbieter-Käufen fragt: angeben, dass Lizenzen **über einen Drittanbieter (Stripe) außerhalb der App** gekauft werden.
- **Systemanforderungen:** Windows 10 Version 1809 oder neuer, x64, Internetverbindung für die Lizenzaktivierung.

### Schritt 3 – Altersfreigaben

- IARC-Fragebogen ausfüllen, siehe Abschnitt „Altersfreigabe“ in `STORE-EINTRAG.md`.
- Wichtig ist die Antwort „Nutzer können miteinander kommunizieren“: **Ja** (optionaler Chat).

### Schritt 4 – Pakete

- `01-Paket/AP-Rechnungstool-Pro-Store-0.10.0.msix` hochziehen. Das Paket ist unsigniert, der Store signiert es selbst.
- Das Partner Center prüft beim Hochladen Name, Herausgeber und Version. Wenn es eine Abweichung meldet, nicht weitermachen und Claude den Text der Meldung schicken.
- **Gerätefamilie:** nur **Desktop** (Windows 10/11).

### Schritt 5 – Store-Einträge › Deutsch

Alle Texte kommen aus `STORE-EINTRAG.md`:

| Feld | Inhalt |
|---|---|
| Produktname | „AP Rechnungstool Pro“ (Auswahl) |
| Beschreibung | Abschnitt „Beschreibung“ (enthält keine URLs, das verlangt Microsoft) |
| Kurzbeschreibung | Abschnitt „Kurzbeschreibung“ |
| Neuerungen | leer lassen (erste Einreichung) |
| Produktfunktionen | die 13 Zeilen, je eine pro Feld, ohne Nummer |
| Screenshots (Desktop) | die 6 Bilder aus `02-Screenshots`, in der Reihenfolge der Tabelle, jeweils mit Bildunterschrift |
| Store-Logos › 1:1-App-Kachel (300×300) | `03-Logos/kachel-300x300.png` |
| Suchbegriffe | die 7 Begriffe, einzeln |
| Copyright | „© 2026 AP-Handel, Alexander Pösl“ |
| Zusätzliche Lizenzbedingungen | Text aus `04-Texte/lizenzbedingungen-software.md` (ohne die Überschriftenzeile) |

### Schritt 6 – Optionen für die Einreichung

- **Hinweise für die Zertifizierung:** den englischen Text aus `STORE-EINTRAG.md` mit den drei Testschlüsseln.
- **Eingeschränkte Fähigkeiten:** Es wird nur `runFullTrust` verwendet. Das ist für Desktop-Apps Standard und wird meist ohne Begründung akzeptiert. Fragt das Partner Center trotzdem nach: „Desktop application (Electron) packaged as MSIX; runFullTrust is required to run the Win32 executable.“

### Schritt 7 – An den Store übermitteln

- Klicke auf **An den Store übermitteln**. Die Prüfung dauert laut Microsoft bis zu drei Werktage.
- Den Status siehst du im Partner Center. Bei einer Ablehnung schickt Microsoft einen Bericht. Den bitte an Claude weitergeben, die Korrektur folgt dann.
- **Erst wenn das Partner Center „Zertifizierung bestanden“ anzeigt, ist die App zertifiziert.** Bis dahin gilt nichts als bestanden.

## Nach der Freigabe

1. Bei „Manuell veröffentlichen“ selbst auf **Jetzt veröffentlichen** klicken.
2. Store-Link: `https://apps.microsoft.com/detail/9N1WH0TW5W74`. Bis die Seite erscheint, kann es einige Stunden dauern.
3. Danach, jeweils nur mit deiner Freigabe:
   - Website: Datenschutzerklärung (Abschnitte 7–9), AGB-Ergänzungen und Lizenzbedingungen veröffentlichen (Entwürfe in `docs/entwuerfe/`).
   - Optional auf der Produktseite einen Hinweis „Auch im Microsoft Store“ ergänzen.
   - Die Code-Änderungen gehen mit der nächsten regulären Version in den Hauptbranch.
4. Testlizenzen sperren oder zurücksetzen.

## Spätere Updates

- Version erhöhen und die Marke `v<version>` setzen. Der Workflow baut dann Website- und Store-Fassung.
- Das Store-Paket liegt danach als Artefakt `msix-<version>` am Workflow-Lauf.
- Im Partner Center eine neue Einreichung anlegen, nur das Paket austauschen und übermitteln.
