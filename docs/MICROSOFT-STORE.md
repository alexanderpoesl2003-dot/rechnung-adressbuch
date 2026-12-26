# Microsoft-Store-Fassung (MSIX)

Es gibt drei Fassungen derselben Version, gebaut aus demselben Code:

| Fassung | Gebaut von | Updates |
|---|---|---|
| Windows – Website (`AP-Rechnungstool-Setup-<v>.exe`) | `release.yml` | eigene Update-Funktion (GitHub-Release) |
| macOS – Website | `release.yml` | eigene Update-Funktion (GitHub-Release) |
| Windows – Microsoft Store (`AP-Rechnungstool-Store-<v>.msix`) | `msix.yml` | ausschließlich über den Microsoft Store |

Eine Versionsmarke `v<version>` startet beide Workflows. Das Website-Release wird wie bisher als
Entwurf angelegt und von Hand freigegeben; das Store-Paket liegt als Artefakt am Workflow-Lauf und
wird von Hand im Partner Center eingereicht (Prüfung durch Microsoft: bis zu drei Werktage). Die
Store-Fassung erscheint deshalb meist ein paar Tage nach der Website-Fassung.

## Was in der Store-Fassung anders ist

- **Updates:** `process.windowsStore` ist wahr → keine eigene Update-Prüfung; „Jetzt nach Updates
  suchen“ öffnet „Downloads und Updates“ im Store (`src/main/updater.js`).
- **Datenspeicherort:** derselbe wie bei der Website-Fassung (`%APPDATA%\rechnung-adressbuch`). Das
  Manifest schaltet dafür die Dateisystem-Virtualisierung ab (`desktop6:FileSystemWriteVirtualization`
  + Fähigkeit `unvirtualizedResources`). Sonst würde Windows neu angelegte Dateien in einen privaten
  Paketordner umleiten und bei der Deinstallation löschen. Folgen: Daten überstehen eine
  Deinstallation, und ein Wechsel zwischen Website- und Store-Fassung behält alle Daten.
  `unvirtualizedResources` ist eine eingeschränkte Fähigkeit – bei der Einreichung begründen
  (Text unten). Der Workflow prüft bei jedem Bau, dass die Datenbank im echten AppData landet und
  eine Deinstallation sie stehen lässt.
- **Lizenz und Kauf:** unverändert (Testzeitraum, Kauf über die Website, Freischaltung per
  Lizenzschlüssel). Im Store wird die App als kostenlos eingestellt.

## Einmalig einrichten

1. **Partner Center:** https://partner.microsoft.com/dashboard → als Einzelperson (oder Unternehmen)
   registrieren, Identitätsprüfung abschließen. Registrierung kostenlos.
2. **Apps und Spiele → Neues Produkt → MSIX- oder PWA-App** → Namen reservieren (z. B.
   „AP Rechnungstool“).
3. **Produktverwaltung → Produktidentität:** die drei Werte als Repository-Variablen bei GitHub
   eintragen (Settings → Secrets and variables → Actions → Variables):
   - `MSSTORE_IDENTITY_NAME` = „Package/Identity/Name“
   - `MSSTORE_PUBLISHER` = „Package/Identity/Publisher“ (beginnt mit `CN=`)
   - `MSSTORE_PUBLISHER_NAME` = „Package/Properties/PublisherDisplayName“
   - optional `MSSTORE_DISPLAY_NAME` = reservierter App-Name, falls nicht „AP Rechnungstool“
   Ohne diese Variablen entsteht nur ein Probepaket mit `-PLATZHALTER` im Namen – nicht hochladen.
4. Workflow „Microsoft Store bauen“ neu laufen lassen.

## Einreichen (je Version)

1. Artefakt `msix-<version>` des Workflow-Laufs herunterladen, entpacken.
2. Partner Center → App → **Neue Einreichung**:
   - **Pakete:** `AP-Rechnungstool-Store-<version>.msix` hochladen.
   - **Preise und Verfügbarkeit:** kostenlos; Märkte z. B. nur Deutschland (Verkauf nur an
     Unternehmer mit Sitz in Deutschland).
   - **Eigenschaften:** Kategorie „Business“ bzw. „Geschäft“, Datenschutzrichtlinie
     `https://ap-services-online.de/datenschutz`.
   - **Altersfreigabe:** Fragebogen ausfüllen (keine bedenklichen Inhalte).
   - **Store-Eintrag (Deutsch):** Beschreibung, mind. ein Screenshot (1366×768 oder größer).
   - **Einreichungsoptionen → Hinweise für die Zertifizierung**, Begründung für
     `unvirtualizedResources`:
     > The app stores the user's business data (invoices, customers) in a local SQLite database in
     > %APPDATA%\rechnung-adressbuch, shared with the directly distributed version of the same app.
     > File system write virtualization is disabled so that this data is not deleted when the app is
     > uninstalled and remains available when users switch between the Store and the direct-download
     > version. Invoices are records with statutory retention periods (10 years in Germany), so losing
     > them on uninstall must be prevented. The app does not write outside its own data folder except
     > for files the user explicitly saves (PDF export, backups).

     Und für Prüfer: Die App startet mit einem 30-Tage-Testzeitraum, alle Funktionen sind ohne
     Lizenz prüfbar.
3. Einreichen. Nach der Freigabe verteilt der Store das Update automatisch an alle Store-Nutzer.

## Testpaket ohne Store ausprobieren

1. `AP-Rechnungstool-Testzertifikat.cer` doppelklicken → Zertifikat installieren → **Lokaler
   Computer** → Speicher „**Vertrauenswürdige Personen**“.
2. `AP-Rechnungstool-Store-<version>-Test.msix` doppelklicken → Installieren.
3. Das Testpaket hat eine eigene Identität („AP-Handel (Testpaket)“) und nutzt dieselben Daten wie die
   Website-Fassung. Danach über Einstellungen → Apps wieder entfernen; das Zertifikat unter
   `certlm.msc` → Vertrauenswürdige Personen löschen.
