// Startet die komplette Testsuite reproduzierbar: `npm test` (oder `node scripts/tests.js [Dateien…]`).
//
// - Testdateien: alle test/*.test.js (die Hilfen in test/hilfen/ sind keine Tests).
// - Dienste: Pfade aus AP_AKTIVIERUNG_PROJEKT, AP_ADRESSBUCH_PROJEKT, AP_CHAT_PROJEKT; sonst die
//   Nachbarordner ../ap-aktivierung, ../ap-adressbuch, ../ap-chat. Fehlt ein Dienst (z. B. auf GitHub),
//   melden die betroffenen Tests „übersprungen“ mit Grund.
// - E-Rechnung: offizielle Prüfung mit Mustang, wenn Java und das Mustang-Programm gefunden werden
//   (JAVA/MUSTANG_JAR, sonst JAVA_HOME bzw. java im PATH und .werkzeuge/Mustang-CLI-<version>.jar).
//   `--werkzeuge-laden` lädt das Mustang-Programm (Prüfsumme wird kontrolliert).
// - AP_TESTS_STRENG=1: fehlende Mustang-Prüfung ist ein Fehler statt „übersprungen“ (für GitHub).
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const WURZEL = path.join(__dirname, '..');
const WERKZEUGE = path.join(WURZEL, '.werkzeuge');
const MUSTANG = {
    datei: 'Mustang-CLI-2.27.0.jar',
    url: 'https://github.com/ZUGFeRD/mustangproject/releases/download/core-2.27.0/Mustang-CLI-2.27.0.jar',
    sha256: '731ec37f62048202ca28b0d05c4e66ec96363acd547ae0c39fec1d979a83bb70'
};

function laden(url, ziel, umleitungen = 5) {
    return new Promise((resolve, reject) => {
        https.get(url, (antwort) => {
            if ([301, 302, 303, 307, 308].includes(antwort.statusCode) && umleitungen > 0) {
                antwort.resume();
                resolve(laden(antwort.headers.location, ziel, umleitungen - 1));
                return;
            }
            if (antwort.statusCode !== 200) {
                antwort.resume();
                reject(new Error(`Download fehlgeschlagen (${antwort.statusCode}): ${url}`));
                return;
            }
            const datei = fs.createWriteStream(ziel);
            antwort.pipe(datei);
            datei.on('finish', () => datei.close(resolve));
            datei.on('error', reject);
        }).on('error', reject);
    });
}

function sha256(datei) {
    return crypto.createHash('sha256').update(fs.readFileSync(datei)).digest('hex');
}

async function mustangLaden() {
    const ziel = path.join(WERKZEUGE, MUSTANG.datei);
    if (fs.existsSync(ziel) && sha256(ziel) === MUSTANG.sha256) return ziel;
    fs.mkdirSync(WERKZEUGE, { recursive: true });
    const teil = `${ziel}.teil`;
    console.log(`Lade ${MUSTANG.datei} …`);
    await laden(MUSTANG.url, teil);
    if (sha256(teil) !== MUSTANG.sha256) {
        fs.rmSync(teil, { force: true });
        throw new Error(`${MUSTANG.datei}: Prüfsumme stimmt nicht - Datei verworfen.`);
    }
    fs.renameSync(teil, ziel);
    return ziel;
}

function javaFinden() {
    const kandidaten = [
        process.env.JAVA,
        process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'),
        process.env.HOME && path.join(process.env.HOME, '.local', 'jre21', 'bin', 'java')
    ].filter(Boolean);
    for (const k of kandidaten) if (fs.existsSync(k)) return k;
    const pruefung = spawnSync(process.platform === 'win32' ? 'java.exe' : 'java', ['-version'], { encoding: 'utf8' });
    return pruefung.status === 0 ? (process.platform === 'win32' ? 'java.exe' : 'java') : null;
}

function dienstPfad(variable, name) {
    if (process.env[variable]) return process.env[variable];
    const nachbar = path.join(WURZEL, '..', name);
    return fs.existsSync(path.join(nachbar, 'server.js')) ? nachbar : null;
}

async function main() {
    const argumente = process.argv.slice(2);
    const werkzeugeLaden = argumente.includes('--werkzeuge-laden');
    const dateien = argumente.filter((a) => !a.startsWith('--'));
    const env = { ...process.env };

    const dienste = [
        ['AP_AKTIVIERUNG_PROJEKT', 'ap-aktivierung'],
        ['AP_ADRESSBUCH_PROJEKT', 'ap-adressbuch'],
        ['AP_CHAT_PROJEKT', 'ap-chat']
    ];
    for (const [variable, name] of dienste) {
        const pfad = dienstPfad(variable, name);
        if (pfad) env[variable] = pfad;
        console.log(`${name.padEnd(16)} ${pfad || '– nicht vorhanden, Tests dazu werden übersprungen'}`);
    }

    let jar = process.env.MUSTANG_JAR || path.join(WERKZEUGE, MUSTANG.datei);
    if (werkzeugeLaden && !process.env.MUSTANG_JAR) jar = await mustangLaden();
    const java = javaFinden();
    if (java && fs.existsSync(jar)) {
        env.JAVA = java;
        env.MUSTANG_JAR = jar;
        console.log(`${'Mustang'.padEnd(16)} ${jar} (Java: ${java})`);
    } else {
        delete env.JAVA;
        delete env.MUSTANG_JAR;
        const grund = !java ? 'Java nicht gefunden' : `${jar} fehlt (npm test -- --werkzeuge-laden)`;
        if (process.env.AP_TESTS_STRENG === '1') throw new Error(`Mustang-Prüfung nicht möglich: ${grund}`);
        console.log(`${'Mustang'.padEnd(16)} – ${grund}, Prüfung wird übersprungen`);
    }

    const testDateien = dateien.length
        ? dateien
        : fs.readdirSync(path.join(WURZEL, 'test')).filter((d) => d.endsWith('.test.js')).sort().map((d) => path.join('test', d));
    const lauf = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...testDateien], { cwd: WURZEL, env, stdio: 'inherit' });
    process.exit(lauf.status === null ? 1 : lauf.status);
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
