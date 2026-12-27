const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// electron-builder ermittelt "production dependencies" für node_modules über
// einen eigenen Abhängigkeits-Scanner statt einfach die files-Konfiguration
// zu befolgen. Bei bestimmten mehrfach verschachtelten/deduplizierten
// Paketstrukturen (z.B. node_modules/call-bind/node_modules/call-bind-apply-helpers
// UND node_modules/call-bind-apply-helpers gleichzeitig) übersieht dieser
// Scanner nachweislich die oberste, per Node-Modulauflösung eigentlich
// benötigte Kopie eines *echten* production dependency - selbst wenn das
// Paket gar nirgends sonst im Build vorhanden ist.
//
// Dieser Hook ermittelt deshalb über "npm ls --omit=dev" die verbindliche
// Liste aller production dependencies (inkl. verschachtelter Kopien) und
// kopiert genau diese nach, falls sie im Build fehlen - inklusive fehlender
// Top-Level-Pakete. Alles andere (insbesondere devDependencies wie
// "electron"/"electron-builder" mit ihren eigenen Build-Werkzeugen) wird
// bewusst NICHT nachkopiert, um die App nicht unnötig aufzublähen.
module.exports = async function afterPack(context) {
    const projectRoot = path.join(__dirname, '..');
    const quelle = path.join(projectRoot, 'node_modules');
    const ziel = ermittleAppNodeModulesVerzeichnis(context);

    if (!fs.existsSync(quelle) || !fs.existsSync(ziel)) return;

    const whitelist = ermittleProductionPfade(projectRoot);

    let kopiert = 0;
    for (const relPfad of whitelist) {
        const quellPfad = path.join(quelle, relPfad);
        const zielPfad = path.join(ziel, relPfad);
        if (fs.existsSync(quellPfad) && !fs.existsSync(zielPfad)) {
            fs.mkdirSync(path.dirname(zielPfad), { recursive: true });
            fs.cpSync(quellPfad, zielPfad, { recursive: true });
            kopiert++;
        }
    }

    // Zusätzlich innerhalb bereits vorhandener Pakete verbliebene Einzeldateien
    // auffüllen (z.B. einzelne .js-Dateien, die der Scanner innerhalb eines
    // ansonsten korrekt erkannten Pakets ausgelassen hat).
    for (const relPfad of whitelist) {
        const quellPfad = path.join(quelle, relPfad);
        const zielPfad = path.join(ziel, relPfad);
        if (fs.existsSync(quellPfad) && fs.existsSync(zielPfad) && fs.statSync(quellPfad).isDirectory()) {
            kopiert += ergaenzeFehlendeDateien(quellPfad, zielPfad);
        }
    }

    console.log(`afterPack: ${kopiert} fehlende production-dependency-Pfad(e) nachkopiert (Whitelist-Größe: ${whitelist.length}).`);

    betterSqliteVerschlanken(ziel, context);
};

// better-sqlite3 (ab 13) bringt seine fertigen Binärdateien für alle Plattformen als Node-API-Module
// mit (prebuilds/<plattform>-<arch>.node, laufen unter Node und Electron) - ein eigenes Windows-Binary
// ist nicht mehr nötig. Im fertigen Programm wird nur die Datei der Zielplattform gebraucht; die
// übrigen Binärdateien und die C-Quellen (deps/, src/, ca. 25 MB) werden aus dem Build entfernt.
function betterSqliteVerschlanken(nodeModules, context) {
    const { Arch } = require('builder-util');
    const modul = path.join(nodeModules, 'better-sqlite3');
    const zielDatei = `${context.electronPlatformName}-${Arch[context.arch]}.node`;
    const prebuilds = path.join(modul, 'prebuilds');
    if (!fs.existsSync(path.join(prebuilds, zielDatei))) {
        throw new Error(`better-sqlite3: Binärdatei ${zielDatei} fehlt in ${prebuilds}.`);
    }
    for (const datei of fs.readdirSync(prebuilds)) {
        if (datei !== zielDatei) fs.rmSync(path.join(prebuilds, datei), { force: true });
    }
    for (const ordner of ['deps', 'src']) fs.rmSync(path.join(modul, ordner), { recursive: true, force: true });
    console.log(`afterPack: better-sqlite3 auf ${zielDatei} beschränkt.`);
}

// Auf macOS liegt das node_modules-Verzeichnis der App verschachtelt im
// .app-Bundle ("<Produktname>.app/Contents/Resources/app/node_modules"),
// nicht flach wie bei Windows/Linux ("resources/app/node_modules"). Ohne
// diese Fallunterscheidung fand der obige Nachkopier-Fix auf dem Mac schlicht
// kein Zielverzeichnis und griff dadurch gar nicht - Folge: fehlende
// production dependencies (z.B. "call-bind-apply-helpers") führten beim
// Start der gepackten Mac-App zu "Cannot find module ...".
function ermittleAppNodeModulesVerzeichnis(context) {
    if (context.electronPlatformName === 'darwin') {
        const productFilename = context.packager.appInfo.productFilename;
        return path.join(context.appOutDir, `${productFilename}.app`, 'Contents', 'Resources', 'app', 'node_modules');
    }
    return path.join(context.appOutDir, 'resources', 'app', 'node_modules');
}

// Liefert alle production-dependency-Verzeichnisse relativ zu node_modules/,
// inklusive verschachtelter Kopien (z.B. "call-bind/node_modules/call-bind-apply-helpers").
function ermittleProductionPfade(projectRoot) {
    // npm über node selbst starten (npm_execpath ist beim Aufruf über
    // „npm run …“ gesetzt) - unter Windows gibt es „npm“ nur als npm.cmd.
    const argumente = ['ls', '--omit=dev', '--all', '--parseable'];
    const optionen = { cwd: projectRoot, encoding: 'utf8', maxBuffer: 1024 * 1024 * 20 };
    const ausgabe = process.env.npm_execpath
        ? execFileSync(process.execPath, [process.env.npm_execpath, ...argumente], optionen)
        : execFileSync('npm', argumente, { ...optionen, shell: process.platform === 'win32' });
    const nodeModulesPrefix = path.join(projectRoot, 'node_modules') + path.sep;
    return ausgabe
        .split('\n')
        .map((zeile) => zeile.trim())
        .filter((zeile) => zeile.startsWith(nodeModulesPrefix))
        .map((zeile) => zeile.slice(nodeModulesPrefix.length));
}

function ergaenzeFehlendeDateien(quellVerzeichnis, zielVerzeichnis) {
    let anzahl = 0;
    for (const eintrag of fs.readdirSync(quellVerzeichnis, { withFileTypes: true })) {
        const quellPfad = path.join(quellVerzeichnis, eintrag.name);
        const zielPfad = path.join(zielVerzeichnis, eintrag.name);

        if (eintrag.isDirectory()) {
            // Verschachtelte node_modules-Unterordner werden bereits über die
            // Whitelist selbst behandelt - hier nur "normale" Paket-Unterordner
            // (z.B. lib/, dist/) rekursiv ergänzen, keine node_modules erzeugen.
            if (eintrag.name === 'node_modules') continue;
            if (!fs.existsSync(zielPfad)) {
                fs.cpSync(quellPfad, zielPfad, { recursive: true });
                anzahl++;
            } else {
                anzahl += ergaenzeFehlendeDateien(quellPfad, zielPfad);
            }
        } else if (!fs.existsSync(zielPfad)) {
            fs.cpSync(quellPfad, zielPfad);
            anzahl++;
        }
    }
    return anzahl;
}
