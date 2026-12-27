# AP Rechnungstool – Arbeitsanleitung für Claude

Diese Datei liest Claude automatisch, sobald in diesem Ordner gearbeitet wird.
Die Grundregeln unten gelten für **jede** Änderung, auch wenn sie im Auftrag nicht
ausdrücklich erwähnt werden.

## Projekt in Kürze

- Electron-Desktop-App (Windows/macOS): Hauptprozess `src/main` (Node.js, SQLite über
  better-sqlite3), Oberfläche `src/renderer` (reines HTML/CSS/JS ohne Framework),
  Brücke `src/preload/preload.js` (`window.api.*` → IPC-Handler in `src/main/ipc/register.js`).
- Serverdienste auf dem AP-Server: Lizenz-Aktivierung (`lizenz.ap-services-online.de`),
  Online-Adressbuch (`adressbuch.ap-services-online.de`, Projekt `ap-adressbuch`) und Chat
  (`chat.ap-services-online.de`, Projekt `ap-chat`; Support über Telegram, Chat unter Nutzern
  Ende-zu-Ende verschlüsselt).
- Oberflächentexte auf Deutsch, Anrede „Sie“.

## Grundregeln

### 1. „Update erfolgreich installiert“ nach jedem Update
Jede neue Version bekommt beim ersten Start nach dem Update einen Hinweis mit den Neuerungen.
- `version` in `package.json` erhöhen.
- In `src/renderer/js/neuigkeiten.js` **oben** in `NEUIGKEITEN` einen Eintrag ergänzen:
  `{ version, punkte: [...] }`. Kurze, verständliche Sätze aus Sicht des Nutzers – keine
  Technikbegriffe.
- Wer mehrere Versionen übersprungen hat, sieht automatisch die Neuerungen aller dazwischen.
- Ohne Eintrag erscheint kein Hinweis – also nie vergessen.

### 2. Kurze Einweisung bei größeren neuen Funktionen
Größere Funktion (neuer Bereich, neuer Arbeitsablauf, geänderte Bedienung) → bestehende Nutzer
bekommen eine Mini-Tour **nur für diese Funktion**:
- In `TOUREN` eine neue Tour anlegen (2–5 Schritte: `titel`, `text`, optional `route` und
  `ziel` = CSS-Selektor des hervorgehobenen Elements).
- Im `NEUIGKEITEN`-Eintrag mit `tour: '<name>'` verknüpfen → Knopf „Kurz zeigen, wie es geht“.
- Hervorgehobene Elemente brauchen eine stabile `id` oder Klasse; nach Umbauten prüfen, ob
  die Selektoren noch stimmen.

### 3. Einführung für neue Nutzer aktuell halten
Neue Hauptbereiche auch in `TOUREN.einfuehrung` ergänzen (Neuinstallation sieht nur diese).
Die Einführung ist immer überspringbar und unter „Einstellungen → Einführung“ erneut startbar.

### 4. Nutzerdaten sind heilig
- Nie Daten löschen oder überschreiben, ohne dass der Nutzer es ausdrücklich auslöst.
- Datenbank-Änderungen nur additiv (`addSpalteFallsFehlt` in `src/main/db.js`), gefahrlos
  wiederholbar.
- Bei Sperren (Lizenz, Passwort) nur die Oberfläche sperren, nie Daten verändern.
- **Bestehende Rechnungen sind unantastbar** (ausdrücklicher Wunsch des Betreibers): Daten von
  Rechnungen, die schon im Programm sind, werden nie gelöscht, geändert oder erweitert – auch
  nicht durch neue Funktionen wie die E-Rechnung. Neue Angaben gehören in eigene Tabellen;
  Funktionen für alte Rechnungen lesen nur. Ein Test prüft das (`test/e-rechnung.test.js`).

### 5. Datenschutz und Serververbindungen
- Verbindungen zu Servern nur über HTTPS (Ausnahme: Testserver auf 127.0.0.1).
- Personenbezogene Daten nur mit ausdrücklicher, nicht vorangekreuzter Einwilligung an den
  Server; ohne Nutzung einer Online-Funktion keine Verbindung aufbauen.
- Keine Zugangsdaten oder privaten Schlüssel im Code (öffentliche Schlüssel sind in Ordnung).
- Einwilligungstexte versionieren (`EINWILLIGUNG_VERSION` in App **und** Server erhöhen; Chat:
  `EINWILLIGUNG_CHAT_VERSION`/`EINWILLIGUNG_SUPPORT_VERSION` in `chat.js` und `ap-chat/server.js`).
- Neue Verbindungen oder Datenarten → Datenschutzhinweis in `src/main/services/datenschutz.js` anpassen und
  `VERSION` erhöhen (erscheint dann nach dem Update erneut).
- Chat-Inhalte unter Nutzern nur Ende-zu-Ende verschlüsselt übertragen; der Server darf sie nie lesen können.

### 6. Prüfen vor dem Abschluss
- Tests: `npm test` mit Node 22 (`scripts/tests.js`; Dienste als Nachbarordner oder über
  `AP_AKTIVIERUNG_PROJEKT`, `AP_ADRESSBUCH_PROJEKT`, `AP_CHAT_PROJEKT`; E-Rechnung mit Mustang über
  `npm test -- --werkzeuge-laden`). Ziel: keine fehlgeschlagenen Tests; nichts abschwächen.
- Neue Funktionen mit Tests abdecken, soweit sie ohne Electron laufen; Oberfläche zusätzlich mit
  `npm run test:oberflaeche` (Playwright, echte App).
- Windows: Workflow „Windows: bauen und prüfen“ (msix.yml) – Selbsttest im Store-Paket, Installation,
  Deinstallation, WACK. Ergebnisse im Artefakt `windows-pruefung-<version>`.
- Oberfläche ansehen: Browser-Vorschau `scripts/web-vorschau/server.js` (Anleitung im
  Dateikopf) – hat Schalter „Als Neuinstallation“ / „Als Update“ für Einführung und Neuigkeiten.
- Was nicht getestet wurde (z. B. macOS, echter Mailversand), ausdrücklich so benennen.

### 7. Dokumentation
- Funktionsliste in `README.md` ergänzen.
- Veröffentlichte Funktionsliste auf der AP-Services-Website (`software_daten.py`) nur mit
  tatsächlich vorhandenen Funktionen pflegen.

### 8. Drei Fassungen: Windows-Website, macOS-Website, Microsoft Store
- Alle drei entstehen aus demselben Code und derselben Version; die Marke `v<version>` startet
  `release.yml` (Website, Entwurf) und `msix.yml` (Store-Paket als Artefakt, Windows-Prüfung).
- Store-Fassung erkennen: `datenablage.istStoreVersion()` (process.windowsStore oder WindowsApps-Pfad) –
  dort keine eigene Update-Funktion, kein `app.relaunch`, keine Hinweise auf Installer-Downloads.
- Datenordner nur über `getUserDataDir()` aus `src/main/db.js` (bzw. `datenablage.js`); nie in den
  Paket- oder Programmordner schreiben, in der Store-Fassung nie in AppData (dort würden Daten bei der
  Deinstallation gelöscht). Kopien von Daten immer prüfen und nie etwas überschreiben.
- Keine eingeschränkten MSIX-Fähigkeiten außer runFullTrust.
- Einreichung im Partner Center erfolgt von Hand: `docs/MICROSOFT-STORE.md`.

### 9. Lizenz und Nur-Lese-Modus
- Schreibende IPC-Kanäle mit `handleGeschuetzt` (Lizenzprüfung), lesende, exportierende und
  sichernde Kanäle nie – nach Ablauf der Testphase muss der Zugriff auf vorhandene Daten bleiben
  (geprüft in `test/lizenz-ablauf.test.js`).
- Öffentliche Schlüssel in `lizenz.js` nicht ändern (sonst gelten verkaufte Lizenzen nicht mehr).
