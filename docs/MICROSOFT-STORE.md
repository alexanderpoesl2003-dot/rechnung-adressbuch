# Microsoft-Store-Fassung (MSIX)

Es gibt drei Fassungen derselben Version, gebaut aus demselben Code, mit denselben Funktionen und
demselben Lizenzsystem:

| Fassung | Gebaut von | Updates | Datenordner (Standard) |
|---|---|---|---|
| Windows – Website (`AP-Rechnungstool-Setup-<v>.exe`) | `release.yml` | eigene Update-Funktion (GitHub-Release) | `%APPDATA%\rechnung-adressbuch` |
| macOS – Website | `release.yml` | eigene Update-Funktion (GitHub-Release) | `~/Library/Application Support/rechnung-adressbuch` |
| Windows – Microsoft Store „AP Rechnungstool Pro“ (`AP-Rechnungstool-Pro-Store-<v>.msix`) | `msix.yml` | ausschließlich über den Microsoft Store | `%USERPROFILE%\AP Rechnungstool` |

In allen Fassungen lässt sich der Datenordner unter **Einstellungen → Datenspeicherort** ändern.

Eine Versionsmarke `v<version>` startet beide Workflows. Das Website-Release wird wie bisher als
Entwurf angelegt und von Hand freigegeben; das Store-Paket liegt als Artefakt am Workflow-Lauf und
wird von Hand im Partner Center eingereicht (Prüfung durch Microsoft: bis zu drei Werktage).

## Was in der Store-Fassung anders ist

- **Name:** „AP Rechnungstool Pro“ (reservierter Name im Partner Center) – im Startmenü, im
  Fenstertitel und in der Seitenleiste (`datenablage.appName()`). Die Website-Fassungen heißen
  weiter „AP Rechnungstool“.
- **Produktidentität:** `build/appx/store-identitaet.json` (Partner Center → Produktidentität,
  übernommen am 29.12.2026). Der Workflow prüft, dass das Manifest genau diese Werte enthält und
  Windows daraus den Paketfamiliennamen `AlexanderPsl.APRechnungstoolPro_26dm7cqmp5v4m` bildet.

- **Erkennung:** `process.windowsStore` oder Installationsort im `WindowsApps`-Ordner
  (`src/main/datenablage.js: istStoreVersion`).
- **Updates:** keine eigene Update-Prüfung; „Jetzt nach Updates suchen“ öffnet „Downloads und
  Updates“ im Store (`src/main/updater.js`). Kein Prozessneustart über `app.relaunch` (Fenster
  werden neu geladen), damit die Paketidentität erhalten bleibt.
- **Datenordner außerhalb von AppData:** Windows leitet in MSIX-Paketen neu angelegte Dateien unter
  `AppData` in einen privaten Paketordner um und **löscht** sie bei der Deinstallation. Die
  Store-Fassung speichert deshalb in `%USERPROFILE%\AP Rechnungstool` (oder einem gewählten Ordner).
  Dafür ist **keine eingeschränkte Fähigkeit** nötig – das Manifest enthält nur `internetClient` und
  `runFullTrust`. Ordner in AppData lassen sich in der Store-Fassung weder als Datenordner noch für
  automatische Backups wählen.
- **Übernahme aus der Direktdownload-Version:** Beim ersten Start bietet die Store-Fassung an, die
  Daten der Direktdownload-Version **als Kopie** zu übernehmen (Original bleibt unverändert; Kopie
  wird geprüft). Später: Einstellungen → Datenspeicherort, solange noch keine eigenen Daten erfasst
  sind. Eine bereits aktivierte Lizenz gilt weiter (gleiche Gerätekennung).
- **Gleichzeitige Nutzung ausgeschlossen:** Die Datenbank wird exklusiv geöffnet. Store- und
  Direktdownload-Version können nie gleichzeitig mit denselben Daten arbeiten (Hinweis „Die Daten
  sind gerade geöffnet“).
- **Lizenz und Kauf:** unverändert (Testzeitraum 30 Tage, danach Nur-Lese-Modus; Kauf über die
  Website mit Stripe; Freischaltung per Lizenzschlüssel). Im Store ist die App kostenlos.

## Prüfung auf Windows (GitHub)

Workflow **„Windows: bauen und prüfen“** (`.github/workflows/msix.yml`) läuft bei jedem Push auf den
Branch `microsoft-store`, bei Versionsmarken und von Hand. Er prüft auf einem echten Windows-Rechner:
Testsuite (inkl. Mustang), Oberflächentest (Playwright), Selbsttest im Store-Paket mit
Paketidentität (Datenordner, Übernahme, Lizenz, Gerätekennung, Rechnung, E-Rechnung, Sicherung,
Nur-Lese-Modus, Sperre), Deinstallation/Neuinstallation ohne Datenverlust, stille Installation und
Deinstallation des Website-Installers sowie das **Windows App Certification Kit**. Ergebnisse und
Bildschirmfotos: Artefakt `windows-pruefung-<version>`; Pakete: Artefakt `msix-<version>`.

## Einmalig einrichten

1. **Partner Center, Firmenkonto:** AP-Handel handelt gewerblich – laut Store-Richtlinie 10.14 ist
   ein **Unternehmenskonto** nötig. Registrierung über https://storedeveloper.microsoft.com
   (laut Microsoft seit Mai 2026 kostenlos; beim Anlegen prüfen). Unternehmensprüfung abschließen;
   die Support-Kontaktdaten erscheinen im Store-Eintrag.
2. **Apps und Spiele → Neues Produkt → MSIX- oder PWA-App** → Namen reservieren
   („AP Rechnungstool“).
3. **Produktverwaltung → Produktidentität:** erledigt – die Werte stehen in
   `build/appx/store-identitaet.json`. Die Repository-Variablen `MSSTORE_IDENTITY_NAME`,
   `MSSTORE_PUBLISHER`, `MSSTORE_PUBLISHER_NAME`, `MSSTORE_DISPLAY_NAME` würden sie nur überschreiben
   (nicht nötig).
4. **Adressbuch-Dienst mit Meldefunktion einspielen** (Branch `meldungen` in `~/ap-adressbuch`,
   siehe Abschnitt unten) – Voraussetzung für Richtlinie 11.12 (Meldefunktion). Bis dahin öffnet
   „Melden“ eine vorbereitete E-Mail an AP Services.
5. **Website:** Nutzungsregeln und ergänzte Datenschutzerklärung veröffentlichen (Entwürfe in
   `docs/entwuerfe/`, nach Freigabe).

## Einreichen (je Version)

1. Artefakt `msix-<version>` des Workflow-Laufs herunterladen, entpacken. Hochgeladen wird nur
   `AP-Rechnungstool-Pro-Store-<version>.msix` (unsigniert – der Store signiert). Das Paket
   `…-WACK-nicht-hochladen.msix` (nur für die Prüfung selbst signiert) ist nicht im Artefakt.
2. Partner Center → App → **Neue Einreichung** (Texte: `docs/store-eintrag/STORE-EINTRAG.md`):
   - **Pakete:** `AP-Rechnungstool-Pro-Store-<version>.msix`.
   - **Preise und Verfügbarkeit:** kostenlos; Märkte: nur Deutschland (Verkauf der Lizenzen nur an
     Unternehmer mit Sitz in Deutschland).
   - **Eigenschaften:** Kategorie „Business“ / „Geschäft“; Datenschutzrichtlinie
     `https://ap-services-online.de/datenschutz`; Website, Support-Kontakt.
   - **In-App-Käufe:** angeben, dass Käufe über einen Drittanbieter laufen (genaue Bezeichnung des
     Felds im Partner Center ungeprüft; Richtlinie 10.8.2:
     Nutzung einer sicheren Drittanbieter-Kaufschnittstelle im Partner Center vermerken). Der Kauf
     findet nach der Installation im Browser auf ap-services-online.de statt (Stripe).
   - **Altersfreigabe (IARC):** Fragebogen; die App enthält einen Chat unter Nutzern (Nutzerinhalte,
     Melden/Blockieren vorhanden).
   - **Store-Eintrag (Deutsch):** Beschreibung, Funktionen, Screenshots aus
     `docs/store-eintrag/bilder/` (erzeugt mit `node scripts/store-bilder.js`), Kachel 300×300.
   - **Hinweise für die Zertifizierung:** Text aus `docs/store-eintrag/STORE-EINTRAG.md` (Testphase,
     Testschlüssel für die Vollversion, Kaufweg). Keine eingeschränkten Fähigkeiten zu begründen.
3. Einreichen. Nach der Freigabe verteilt der Store Updates automatisch an alle Store-Nutzer.

## Adressbuch-Dienst mit Meldefunktion einspielen (nur nach Freigabe)

Der laufende Dienst `ap-adressbuch.service` startet direkt `~/ap-adressbuch/server.js` (Branch
`master`). Die Meldefunktion liegt auf dem Branch `meldungen` (Arbeitsverzeichnis
`~/ap-adressbuch-meldungen`). Einspielen:

```
cp -a ~/ap-adressbuch-daten ~/ap-adressbuch-daten.bak-$(date +%F)   # Sicherung der Daten
cd ~/ap-adressbuch && git merge --ff-only meldungen
sudo systemctl restart ap-adressbuch
```

Moderation danach auf dem Server (mit dem DATA_DIR des Dienstes):
`DATA_DIR=~/ap-adressbuch-daten node ~/ap-adressbuch/server.js --meldungen` bzw. `--sperren <id>` /
`--freigeben <id>`. Neue Meldungen kommen per E-Mail an `BETREIBER_EMAIL` (Standard ap-handel@gmx.de).

## Testpaket ohne Store ausprobieren

1. `AP-Rechnungstool-Testzertifikat.cer` doppelklicken → Zertifikat installieren → **Lokaler
   Computer** → Speicher „**Vertrauenswürdige Personen**“.
2. `AP-Rechnungstool-Pro-Store-<version>-Test.msix` doppelklicken → Installieren.
3. Das Testpaket hat eine eigene Identität („AP-Handel (Testpaket)“) und verhält sich sonst wie die
   Store-Fassung (Datenordner `%USERPROFILE%\AP Rechnungstool`). Danach über Einstellungen → Apps
   wieder entfernen – die Daten bleiben stehen; das Zertifikat unter `certlm.msc` →
   Vertrauenswürdige Personen löschen.
