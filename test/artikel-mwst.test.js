// Tests: MwSt-Sätze der Absenderprofile im Artikelstamm (ab 0.9.2) mit einer
// echten, frischen Datenbank.
const { test, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const umgebung = require('./hilfen/echte-datenbank').starten();
const W = umgebung.wurzel;
const profiles = require(path.join(W, 'src/main/models/profiles'));
const mwstSaetze = require(path.join(W, 'src/main/models/mwst-saetze'));
const artikel = require(path.join(W, 'src/main/models/artikel'));

after(() => umgebung.aufraeumen());

test('Sätze aller Profile, je Satz einmal, mit zusammengefassten Bezeichnungen', () => {
    const a = profiles.create({ name: 'Hof', briefkopf_name: 'Hof' });
    const b = profiles.create({ name: 'Laden', briefkopf_name: 'Laden' });
    mwstSaetze.seedFuerProfil(a.id);
    mwstSaetze.seedFuerProfil(b.id);
    mwstSaetze.create(a.id, { satz: 0, bezeichnung: 'steuerfrei' });
    mwstSaetze.create(b.id, { satz: 0, bezeichnung: 'Kleinunternehmer' });
    mwstSaetze.create(b.id, { satz: 10.7 });

    const alle = mwstSaetze.alleProfile();
    const saetze = alle.map((s) => s.satz);
    for (const s of [0, 7, 7.8, 10.7, 19]) assert.ok(saetze.includes(s), `${s} fehlt`);
    assert.strictEqual(new Set(saetze).size, saetze.length, 'kein Satz doppelt');
    assert.deepStrictEqual(saetze, [...saetze].sort((x, y) => x - y));
    assert.strictEqual(alle.find((s) => s.satz === 0).bezeichnung, 'steuerfrei / Kleinunternehmer');
    assert.strictEqual(alle.find((s) => s.satz === 10.7).bezeichnung, null);
});

test('Artikel speichert jeden Satz aus den Profilen, auch 0 % und Kommazahlen', () => {
    const basis = { bezeichnung: 'Test', verkaufspreis_netto: '1' };
    assert.strictEqual(artikel.create({ ...basis, artikel_nr: 'A0', mwst_satz: '0' }).mwst_satz, 0);
    assert.strictEqual(artikel.create({ ...basis, artikel_nr: 'A78', mwst_satz: '7.8' }).mwst_satz, 7.8);
    assert.strictEqual(artikel.create({ ...basis, artikel_nr: 'A107', mwst_satz: '10,7' }).mwst_satz, 10.7);
    assert.strictEqual(artikel.create({ ...basis, artikel_nr: 'ALEER', mwst_satz: '' }).mwst_satz, 19);
    assert.throws(() => artikel.create({ ...basis, artikel_nr: 'AX', mwst_satz: 'abc' }), /Ungültiger MwSt-Satz/);
    const geaendert = artikel.update(artikel.findByNr('A78').id, { ...basis, artikel_nr: 'A78', mwst_satz: '0' });
    assert.strictEqual((geaendert || artikel.findByNr('A78')).mwst_satz, 0);
});
