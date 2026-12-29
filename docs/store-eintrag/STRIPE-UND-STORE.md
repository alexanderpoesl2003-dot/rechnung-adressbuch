# Stripe-Lizenzverkauf und die Microsoft-Store-Richtlinien

Stand 29.12.2026. Geprüft gegen die Microsoft Store Policies **Version 7.20** (veröffentlicht 15.09.2026, gültig seit 22.10.2026), Abruf am 29.12.2026 von https://learn.microsoft.com/en-us/windows/apps/publish/store-policies. Keine Rechtsberatung.

## Ergebnis

**Zulässig.** Der Lizenzverkauf über die eigene Website mit Stripe darf so bleiben. Im Partner Center ist eine Angabe nötig (Punkt 4 unten), und der Store-Eintrag muss Preis und Testphase nennen. Beides ist vorbereitet.

## Prüfung im Einzelnen

| Richtlinie | Anforderung (Microsoft) | Umsetzung im AP Rechnungstool Pro | Bewertung |
|---|---|---|---|
| 10.8.1 | Nicht-Spiele auf dem PC dürfen „either use a secure third-party purchase API or the Microsoft Store in-product purchase API“ | Kauf über Stripe Checkout auf der eigenen Website | erfüllt |
| 10.8.2 | Zahlungsanbieter nennen, Nutzer authentifizieren, Kauf bestätigen lassen | Die Kaufseite nennt Stripe. Stripe Checkout übernimmt Authentifizierung und Bestätigung, inklusive 3-D Secure. Bestellt wird per Knopf „Zahlungspflichtig bestellen“. | erfüllt (Stripe) |
| 10.8.2 | PCI DSS, wenn Kartendaten verarbeitet werden | Die App und die Website sehen keine Kartendaten, das erledigt Stripe (PCI-DSS-zertifiziert). | erfüllt |
| 10.8.2 | Kauf nach der Installation darf im Browser stattfinden | „Lizenz kaufen“ öffnet die Kaufseite im Standardbrowser (`lizenz.js` KAUF_URL) | erfüllt |
| 10.8.2 | „You must note the use of a secure third-party purchase API in Partner Center“ | wird bei der Einreichung angegeben (Anleitung, Schritt 6) | **noch zu tun** |
| 10.8.4 | Art der Käufe und Preisspanne im Eintrag und in der App | Beschreibung nennt „Lizenz einmalig 99,00 €“; die App zeigt den Preis auf der Kaufseite | erfüllt |
| 10.8.4 | Bedingungen der Testphase klar; vor einer Einschränkung des Zugriffs auf eigene Inhalte vorab informieren | 30 Tage, Hinweis bei jedem Start („Nach dem Ende der Testphase wechselt das Programm in den Nur-Lese-Modus …“), deutliche Warnung 3 Tage vorher. Danach bleiben Ansehen, Drucken, Export und Sicherung möglich. Geprüft im Oberflächentest. | erfüllt |
| 10.8.4 | Deutlich machen, dass ein Kauf ausgelöst wird | Knopf heißt „Lizenz kaufen …“ und öffnet erkennbar die Website | erfüllt |
| 10.14 | Firmenkonto für gewerbliche Anbieter | Partner-Center-Registrierung ist laut Auftraggeber erfolgreich. Ob als Firmen- oder Einzelkonto, bitte selbst im Partner Center prüfen: Kontoeinstellungen › Kontotyp. | **prüfen** |

## Gebühren

- **Microsoft:** behält bei einem eigenen Zahlungssystem in Nicht-Spiel-Apps nach öffentlicher Ankündigung (2021) **0 %** ein. Version 7.20 der Richtlinien beziffert das nicht. Das Konto und das Signieren der MSIX kosten nichts.
- **Stripe:** wie bisher, bei 99 € etwa 1,74 € bei einer normalen EU-Karte.

## Was nicht geht bzw. nicht nötig ist

- **Microsofts eigenes Kaufsystem:** Ein Kauf über den Store mit `Windows.Services.Store` wäre ein großer Umbau. Nötig wären ein neuer Lizenzpfad und ein Abgleich mit dem eigenen Lizenzsystem, außerdem stellt dann Microsoft die Rechnungen aus. Das ist nicht erforderlich und nicht empfohlen.
- **Verbraucher:** Der Store erreicht auch Verbraucher, die AGB verkaufen aber nur an Unternehmer. Das ist kein Richtlinienverstoß. Die Beschreibung sagt es ausdrücklich, und die Märkte sind auf Deutschland beschränkt.

## Bestehende Lizenzen

Store- und Website-Fassung prüfen Lizenzen mit demselben Code und denselben öffentlichen Schlüsseln. Ein Test sichert, dass die Schlüssel unverändert sind (`test/lizenz-ablauf.test.js`). Bereits verkaufte Lizenzen gelten deshalb auch in der Store-Fassung.

Auf demselben PC wird die Aktivierung mit den Daten übernommen. Gibt ein Kunde den Schlüssel dort neu ein, akzeptiert der Aktivierungsdienst dasselbe Gerät erneut.
