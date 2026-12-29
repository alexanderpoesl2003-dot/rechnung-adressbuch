# Baut aus dist/win-unpacked (electron-builder --win dir) ein MSIX-Paket für den Microsoft Store.
#
#   powershell -File scripts/msix-bauen.ps1 -Art store   -> unsigniertes Paket zum Hochladen ins Partner Center
#                                               (der Store signiert es selbst). Identität aus
#                                               build/appx/store-identitaet.json (Partner Center);
#                                               Umgebungsvariablen MSSTORE_* überschreiben sie.
#   powershell -File scripts/msix-bauen.ps1 -Art wack    -> dasselbe Store-Paket (gleiche Identität, gleicher
#                                               Inhalt), nur mit einem Wegwerf-Zertifikat auf den
#                                               Store-Publisher signiert, damit es sich für das Windows
#                                               App Certification Kit installieren lässt. NICHT hochladen.
#   powershell -File scripts/msix-bauen.ps1 -Art test    -> mit selbst erzeugtem Zertifikat signiertes Paket
#                                               zum Ausprobieren ohne Store (Zertifikat liegt bei);
#                                               enthält zusätzlich den Selbsttest (scripts/selbsttest).
param(
    [ValidateSet('store', 'wack', 'test')] [string] $Art = 'test'
)
$ErrorActionPreference = 'Stop'
$wurzel = Split-Path -Parent $PSScriptRoot
$paket = Get-Content (Join-Path $wurzel 'package.json') -Raw | ConvertFrom-Json
$version = "$($paket.version).0"          # Store verlangt vier Stellen, die letzte = 0
$quelle = Join-Path $wurzel 'dist/win-unpacked'
$exe = "$($paket.build.productName).exe"
if (-not (Test-Path (Join-Path $quelle $exe))) { throw "$exe fehlt in $quelle - vorher 'electron-builder --win dir' ausführen." }

$store = Get-Content (Join-Path $wurzel 'build/appx/store-identitaet.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($Art -eq 'test') {
    $identitaet = 'APHandel.APRechnungstool.Test'
    $publisher = 'CN=AP Rechnungstool Test'
    $publisherName = 'AP-Handel (Testpaket)'
    $anzeige = 'AP Rechnungstool Pro (Testpaket)'
    $endung = '-Test'
} else {
    $identitaet = if ($env:MSSTORE_IDENTITY_NAME) { $env:MSSTORE_IDENTITY_NAME } else { $store.identityName }
    $publisher = if ($env:MSSTORE_PUBLISHER) { $env:MSSTORE_PUBLISHER } else { $store.publisher }
    $publisherName = if ($env:MSSTORE_PUBLISHER_NAME) { $env:MSSTORE_PUBLISHER_NAME } else { $store.publisherDisplayName }
    $anzeige = if ($env:MSSTORE_DISPLAY_NAME) { $env:MSSTORE_DISPLAY_NAME } else { $store.produktname }
    $endung = if ($Art -eq 'wack') { '-WACK-nicht-hochladen' } else { '' }
    if ($publisher -notmatch '^CN=[0-9A-F-]{36}$') { throw "Publisher sieht nicht nach Partner-Center-Identität aus: $publisher" }
}
Write-Host "Identität: $identitaet | $publisher | $publisherName | Anzeigename: $anzeige"

$ausgabe = Join-Path $wurzel 'dist/msix'
$layout = Join-Path $ausgabe "layout-$Art"
if (Test-Path $layout) { Remove-Item $layout -Recurse -Force }
New-Item -ItemType Directory -Force -Path $layout | Out-Null
Copy-Item -Path (Join-Path $quelle '*') -Destination $layout -Recurse
Copy-Item -Path (Join-Path $wurzel 'build/appx/Assets') -Destination $layout -Recurse
# Hilfsprogramm des Website-Installers (NSIS, Rechteerhöhung) - im MSIX-Paket nutzlos
Remove-Item (Join-Path $layout 'resources/elevate.exe') -ErrorAction SilentlyContinue

$erweiterungen = ''
if ($Art -eq 'test') {
    # Nur Testpaket: Selbsttest (scripts/selbsttest) und ein Befehlsaufruf mit Paketidentität
    # (aprt-selbsttest.exe), damit der Workflow den Selbsttest im Paket starten kann.
    $selbsttest = Join-Path $layout 'resources/app/selbsttest'
    New-Item -ItemType Directory -Force -Path $selbsttest | Out-Null
    Copy-Item -Path (Join-Path $wurzel 'scripts/selbsttest/selbsttest.js') -Destination $selbsttest
    Copy-Item -Path (Join-Path $wurzel 'test/hilfen/aktivierung-nachbildung.js') -Destination $selbsttest
    Copy-Item -Path (Join-Path $wurzel 'test/hilfen/beispieldaten.js') -Destination $selbsttest
    $erweiterungen = @"

      <Extensions>
        <uap5:Extension Category="windows.appExecutionAlias" Executable="$exe" EntryPoint="Windows.FullTrustApplication">
          <uap5:AppExecutionAlias>
            <uap5:ExecutionAlias Alias="aprt-selbsttest.exe" />
          </uap5:AppExecutionAlias>
        </uap5:Extension>
      </Extensions>
"@
}

$esc = { param($s) [System.Security.SecurityElement]::Escape($s) }
$manifest = (Get-Content (Join-Path $wurzel 'build/appx/AppxManifest.vorlage.xml') -Raw) `
    -replace '\{\{IDENTITY_NAME\}\}', (& $esc $identitaet) `
    -replace '\{\{PUBLISHER\}\}', (& $esc $publisher) `
    -replace '\{\{PUBLISHER_NAME\}\}', (& $esc $publisherName) `
    -replace '\{\{DISPLAY_NAME\}\}', (& $esc $anzeige) `
    -replace '\{\{EXECUTABLE\}\}', (& $esc $exe) `
    -replace '\{\{VERSION\}\}', $version `
    -replace '\{\{ERWEITERUNGEN\}\}', $erweiterungen
Set-Content -Path (Join-Path $layout 'AppxManifest.xml') -Value $manifest -Encoding UTF8

$kits = 'C:\Program Files (x86)\Windows Kits\10\bin'
$makeappx = Get-ChildItem -Path $kits -Recurse -Filter makeappx.exe | Where-Object { $_.FullName -match '\\x64\\' } |
    Sort-Object FullName | Select-Object -Last 1
if (-not $makeappx) { throw 'makeappx.exe (Windows SDK) nicht gefunden.' }
$ziel = Join-Path $ausgabe "AP-Rechnungstool-Pro-Store-$($paket.version)$endung.msix"
& $makeappx.FullName pack /d $layout /p $ziel /o /h SHA256
if ($LASTEXITCODE -ne 0) { throw "makeappx fehlgeschlagen ($LASTEXITCODE)" }

if ($Art -ne 'store') {
    # Wegwerf-Zertifikat nur für Test-/WACK-Paket (Name muss dem Publisher im Manifest entsprechen)
    $kennwort = [guid]::NewGuid().ToString()
    $zert = New-SelfSignedCertificate -Type Custom -Subject $publisher -KeyUsage DigitalSignature `
        -FriendlyName 'AP Rechnungstool Testpaket' -CertStoreLocation 'Cert:\CurrentUser\My' `
        -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
    $pfx = Join-Path ([System.IO.Path]::GetTempPath()) 'msix-test.pfx'
    Export-PfxCertificate -Cert $zert -FilePath $pfx -Password (ConvertTo-SecureString $kennwort -AsPlainText -Force) | Out-Null
    $cerName = if ($Art -eq 'wack') { 'WACK-Zertifikat.cer' } else { 'AP-Rechnungstool-Testzertifikat.cer' }
    Export-Certificate -Cert $zert -FilePath (Join-Path $ausgabe $cerName) | Out-Null
    $signtool = Get-ChildItem -Path $kits -Recurse -Filter signtool.exe | Where-Object { $_.FullName -match '\\x64\\' } |
        Sort-Object FullName | Select-Object -Last 1
    & $signtool.FullName sign /fd SHA256 /f $pfx /p $kennwort $ziel
    if ($LASTEXITCODE -ne 0) { throw "signtool fehlgeschlagen ($LASTEXITCODE)" }
    Remove-Item $pfx -Force
}
Write-Host "Fertig: $ziel"
