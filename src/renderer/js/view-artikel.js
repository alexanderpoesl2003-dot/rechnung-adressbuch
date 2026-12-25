async function renderArtikel(container, params) {
    if (params && params.neu) {
        return renderArtikelFormularSeite(container, null);
    }
    if (params && params.bearbeiten) {
        const artikel = await window.api.artikel.get(Number(params.bearbeiten));
        return renderArtikelFormularSeite(container, artikel);
    }

    const artikelListe = await window.api.artikel.list();

    container.innerHTML = '';
    container.appendChild(el(`
        <div>
            <div class="view-kopf">
                <h1>Artikel-Stammdaten</h1>
                <button class="btn btn-primary" id="btn-neuer-artikel">+ Neuer Artikel</button>
            </div>
            <table class="tabelle">
                <thead>
                    <tr>
                        <th>Artikel-Nr.</th><th>Bezeichnung</th><th>VK netto</th>
                        <th>MwSt</th><th>Bestand</th><th>Mindestmenge</th><th></th>
                    </tr>
                </thead>
                <tbody id="artikel-tabelle-body"></tbody>
            </table>
        </div>
    `));

    const tbody = container.querySelector('#artikel-tabelle-body');
    for (const a of artikelListe) {
        const unterBestand = a.warenbestand != null && a.mindestmenge != null && a.warenbestand <= a.mindestmenge;
        tbody.appendChild(el(`
            <tr>
                <td>${escapeHtml(a.artikel_nr)}</td>
                <td>${escapeHtml(a.bezeichnung)}</td>
                <td>${formatEur(a.verkaufspreis_netto)}</td>
                <td>${formatSatzDe(a.mwst_satz)}%</td>
                <td>${a.warenbestand != null ? a.warenbestand : '-'} ${unterBestand ? '<span class="status status-entwurf">niedrig</span>' : ''}</td>
                <td>${a.mindestmenge != null ? a.mindestmenge : '-'}</td>
                <td>
                    <button class="btn btn-klein" data-edit="${a.id}">Bearbeiten</button>
                    <button class="btn btn-klein btn-gefahr" data-delete="${a.id}">Löschen</button>
                </td>
            </tr>
        `));
    }

    tbody.querySelectorAll('[data-edit]').forEach((btn) => {
        btn.addEventListener('click', () => { window.location.hash = `#/artikel?bearbeiten=${btn.dataset.edit}`; });
    });
    tbody.querySelectorAll('[data-delete]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            if (!confirm('Diesen Artikel wirklich löschen?')) return;
            try {
                await window.api.artikel.remove(Number(btn.dataset.delete));
                renderArtikel(container);
            } catch (err) {
                showFehler(err.message);
            }
        });
    });

    container.querySelector('#btn-neuer-artikel').addEventListener('click', () => { window.location.hash = '#/artikel?neu=1'; });
}

async function renderArtikelFormularSeite(container, artikel) {
    const einheitenListe = await window.api.einheiten.list();
    // Artikel gehören zu keinem Profil: angeboten werden die MwSt-Sätze aller Absenderprofile
    let mwstListe = await window.api.mwstSaetze.alle();
    if (!mwstListe.length) mwstListe = [{ satz: 19, bezeichnung: 'Standard' }, { satz: 7, bezeichnung: 'ermäßigt' }];
    const standardSatz = mwstListe.some((s) => Number(s.satz) === 19) ? 19 : mwstListe[0].satz;
    const a = artikel || {
        artikel_nr: '', bezeichnung: '', verkaufspreis_netto: 0, einkaufspreis_netto: '',
        mwst_satz: standardSatz, warenbestand: '', mindestmenge: ''
    };

    container.innerHTML = '';
    container.appendChild(el(`
        <div>
            <div class="view-kopf">
                <h1>${artikel ? 'Artikel bearbeiten' : 'Neuer Artikel'}</h1>
                <a href="#/artikel" class="btn btn-klein">← Zurück zu den Artikeln</a>
            </div>
            <form class="formular" id="artikel-formular">
                <div class="formular-raster">
                    <label>Artikel-Nr. <input name="artikel_nr" value="${escapeHtml(a.artikel_nr)}" required /></label>
                    <label>Bezeichnung <input name="bezeichnung" value="${escapeHtml(a.bezeichnung)}" required /></label>
                    <label>Verkaufspreis netto <input name="verkaufspreis_netto" type="number" step="0.01" value="${a.verkaufspreis_netto}" required /></label>
                    <label>Einkaufspreis netto <input name="einkaufspreis_netto" type="number" step="0.01" value="${a.einkaufspreis_netto ?? ''}" /></label>
                    <label>MwSt-Satz
                        <select name="mwst_satz" id="artikel-mwst">${baueMwstOptionsHtml(mwstListe, a.mwst_satz)}</select>
                        <small style="font-size:12px;color:#98a2b3;font-weight:normal;">Sätze aus Ihren Absenderprofilen – neue Sätze legen Sie dort an.</small>
                    </label>
                    <label>Mengeneinheit
                        <select name="einheit">${baueEinheitenOptionsHtml(einheitenListe, a.einheit)}</select>
                    </label>
                    <label>Warenbestand <input name="warenbestand" type="number" step="1" value="${a.warenbestand ?? ''}" /></label>
                    <label>Mindestmenge <input name="mindestmenge" type="number" step="1" value="${a.mindestmenge ?? ''}" /></label>
                </div>
                <div class="formular-aktionen">
                    <button type="submit" class="btn btn-primary">Speichern</button>
                    <a href="#/artikel" class="btn">Abbrechen</a>
                </div>
            </form>
        </div>
    `));

    container.querySelector('#artikel-formular').addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(event.target).entries());
        try {
            if (artikel) {
                await window.api.artikel.update(artikel.id, data);
            } else {
                await window.api.artikel.create(data);
            }
            window.location.hash = '#/artikel';
        } catch (err) {
            showFehler(err.message);
        }
    });
}
