# Hilfsfunktionen für die Windows-Prüfung in .github/workflows/msix.yml (Windows PowerShell 5.1).
#   . scripts/selbsttest/windows-hilfen.ps1
$ErrorActionPreference = 'Stop'
$script:Ausgabe = 'C:\selbsttest'
New-Item -ItemType Directory -Force -Path $script:Ausgabe | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $script:Ausgabe 'bilder') | Out-Null

# Bildschirmfoto des ganzen Bildschirms als PNG (Nachweis, was die App tatsächlich zeigt)
function Foto([string] $name) {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $bereich = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bild = New-Object System.Drawing.Bitmap $bereich.Width, $bereich.Height
    $grafik = [System.Drawing.Graphics]::FromImage($bild)
    $grafik.CopyFromScreen($bereich.Location, [System.Drawing.Point]::Empty, $bereich.Size)
    $datei = Join-Path $script:Ausgabe "bilder\$name.png"
    $bild.Save($datei, [System.Drawing.Imaging.ImageFormat]::Png)
    $grafik.Dispose(); $bild.Dispose()
    Write-Host "Bildschirmfoto: $datei"
}

# Liest ein Selbsttest-Ergebnis, gibt jede Prüfung aus und bricht bei Fehlern ab
function Selbsttest-Auswerten([string] $datei) {
    if (-not (Test-Path $datei)) { throw "Kein Ergebnis: $datei" }
    $e = Get-Content $datei -Raw -Encoding UTF8 | ConvertFrom-Json
    Write-Host "Selbsttest $($e.phase) (Version $($e.version)): $(if ($e.ok) { 'BESTANDEN' } else { 'FEHLGESCHLAGEN' })"
    foreach ($p in $e.pruefungen) {
        Write-Host ("  [{0}] {1}" -f $(if ($p.ok) { 'ok' } else { 'FEHLER' }), $p.name)
        if (-not $p.ok) { Write-Host "        $($p.detail)" }
    }
    if (-not $e.ok) { throw "Selbsttest $($e.phase) fehlgeschlagen" }
}

# Startet eine Programmdatei mit Selbsttest-Argumenten und wartet auf das Ende
function Selbsttest-Starten([string] $exe, [string] $phase) {
    $ergebnis = Join-Path $script:Ausgabe "$phase-ergebnis.json"
    Remove-Item $ergebnis -ErrorAction SilentlyContinue
    $p = Start-Process -FilePath $exe -ArgumentList @("--ap-selbsttest=$phase", "--ap-ergebnis=$ergebnis", "--ap-arbeit=$($script:Ausgabe)") -PassThru -Wait
    Write-Host "Prozess beendet mit Code $($p.ExitCode)"
    Selbsttest-Auswerten $ergebnis
}

# Wartet, bis ein Programmfenster mit Titel erscheint; liefert die Prozesse
function Fenster-Abwarten([string] $prozessname, [int] $sekunden = 60) {
    $ende = (Get-Date).AddSeconds($sekunden)
    while ((Get-Date) -lt $ende) {
        $mit = Get-Process -Name $prozessname -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle }
        if ($mit) { return $mit }
        Start-Sleep -Seconds 2
    }
    throw "Kein Fenster von '$prozessname' nach $sekunden Sekunden."
}

function Programm-Beenden([string] $prozessname) {
    Get-Process -Name $prozessname -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Seconds 3
}

function Datei-Hash([string] $datei) {
    if (-not (Test-Path $datei)) { return $null }
    (Get-FileHash -Algorithm SHA256 -Path $datei).Hash
}
