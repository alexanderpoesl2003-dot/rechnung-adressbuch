# Baut aus dist/win-unpacked (electron-builder --win dir) ein MSIX-Paket für den Microsoft Store.
#
#   powershell -File scripts/msix-bauen.ps1 -Art store   -> unsigniertes Paket zum Hochladen ins Partner Center
#                                               (der Store signiert es selbst). Identität aus den
#                                               Umgebungsvariablen MSSTORE_IDENTITY_NAME,
#                                               MSSTORE_PUBLISHER, MSSTORE_PUBLISHER_NAME.
#   powershell -File scripts/msix-bauen.ps1 -Art test    -> mit selbst erzeugtem Zertifikat signiertes Paket
#                                               zum Ausprobieren ohne Store (Zertifikat liegt bei);
#                                               enthält zusätzlich den Selbsttest (scripts/selbsttest).
param(
    [ValidateSet('store', 'test')] [string] $Art = 'test'
)
$ErrorActionPreference = 'Stop'
$wurzel = Split-Path -Parent $PSScriptRoot
$paket = Get-Content (Join-Path $wurzel 'package.json') -Raw | ConvertFrom-Json
$version = "$($paket.version).0"          # Store verlangt vier Stellen, die letzte = 0
$quelle = Join-Path $wurzel 'dist/win-unpacked'
$exe = "$($paket.build.productName).exe"
if (-not (Test-Path (Join-Path $quelle $exe))) { throw "$exe fehlt in $quelle - vorher 'electron-builder --win dir' ausführen." }

if ($Art -eq 'store') {
    $identitaet = $env:MSSTORE_IDENTITY_NAME
    $publisher = $env:MSSTORE_PUBLISHER
    $publisherName = $env:MSSTORE_PUBLISHER_NAME
    $endung = ''
    if (-not $identitaet -or -not $publisher -or -not $publisherName) {
        # Noch keine Produktidentität aus dem Partner Center: Platzhalter, deutlich im Dateinamen markiert
        $identitaet = 'APHandel.APRechnungstool'; $publisher = 'CN=PLATZHALTER'; $publisherName = 'AP-Handel'
        $endung = '-PLATZHALTER'
        Write-Warning 'Keine Store-Identität gesetzt - Paket nur als Probe, NICHT hochladen.'
    }
} else {
    $identitaet = 'APHandel.APRechnungstool.Test'
    $publisher = 'CN=AP Rechnungstool Test'
    $publisherName = 'AP-Handel (Testpaket)'
    $endung = '-Test'
}
$anzeige = if ($env:MSSTORE_DISPLAY_NAME) { $env:MSSTORE_DISPLAY_NAME } else { $paket.build.productName }

$ausgabe = Join-Path $wurzel 'dist/msix'
$layout = Join-Path $ausgabe "layout-$Art"
if (Test-Path $layout) { Remove-Item $layout -Recurse -Force }
New-Item -ItemType Directory -Force -Path $layout | Out-Null
Copy-Item -Path (Join-Path $quelle '*') -Destination $layout -Recurse
Copy-Item -Path (Join-Path $wurzel 'build/appx/Assets') -Destination $layout -Recurse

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
$ziel = Join-Path $ausgabe "AP-Rechnungstool-Store-$($paket.version)$endung.msix"
& $makeappx.FullName pack /d $layout /p $ziel /o /h SHA256
if ($LASTEXITCODE -ne 0) { throw "makeappx fehlgeschlagen ($LASTEXITCODE)" }

if ($Art -eq 'test') {
    # Wegwerf-Zertifikat nur für dieses Testpaket (Name muss dem Publisher im Manifest entsprechen)
    $kennwort = [guid]::NewGuid().ToString()
    $zert = New-SelfSignedCertificate -Type Custom -Subject $publisher -KeyUsage DigitalSignature `
        -FriendlyName 'AP Rechnungstool Testpaket' -CertStoreLocation 'Cert:\CurrentUser\My' `
        -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
    $pfx = Join-Path ([System.IO.Path]::GetTempPath()) 'msix-test.pfx'
    Export-PfxCertificate -Cert $zert -FilePath $pfx -Password (ConvertTo-SecureString $kennwort -AsPlainText -Force) | Out-Null
    Export-Certificate -Cert $zert -FilePath (Join-Path $ausgabe 'AP-Rechnungstool-Testzertifikat.cer') | Out-Null
    $signtool = Get-ChildItem -Path $kits -Recurse -Filter signtool.exe | Where-Object { $_.FullName -match '\\x64\\' } |
        Sort-Object FullName | Select-Object -Last 1
    & $signtool.FullName sign /fd SHA256 /f $pfx /p $kennwort $ziel
    if ($LASTEXITCODE -ne 0) { throw "signtool fehlgeschlagen ($LASTEXITCODE)" }
    Remove-Item $pfx -Force
}
Write-Host "Fertig: $ziel"
