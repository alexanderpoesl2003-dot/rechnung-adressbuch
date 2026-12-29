const { contextBridge, ipcRenderer } = require('electron');

// Ruft einen IPC-Handler auf und wirft bei Fehlern eine normale JS-Error,
// damit die Renderer-Seite try/catch statt manuellem ok-Check verwenden kann.
async function invoke(channel, ...args) {
    const response = await ipcRenderer.invoke(channel, ...args);
    if (!response.ok) throw new Error(response.error);
    return response.data;
}

// Ereignisse vom Hauptprozess (nur diese beiden Kanäle, Rückruf bekommt nur die Daten)
function ereignis(kanal) {
    return (rueckruf) => {
        const h = (_event, daten) => rueckruf(daten);
        ipcRenderer.on(kanal, h);
        return () => ipcRenderer.removeListener(kanal, h);
    };
}

contextBridge.exposeInMainWorld('api', {
    datenschutz: {
        status: () => invoke('datenschutz:status'),
        bestaetigen: (version) => invoke('datenschutz:bestaetigen', version)
    },
    chat: {
        einstellungen: () => invoke('chat:einstellungen'),
        teilnahmeSpeichern: (daten) => invoke('chat:teilnahmeSpeichern', daten),
        suchen: (q) => invoke('chat:suchen', q),
        kontaktAnlegen: (t) => invoke('chat:kontaktAnlegen', t),
        unterhaltungen: () => invoke('chat:unterhaltungen'),
        verlauf: (kontaktId) => invoke('chat:verlauf', kontaktId),
        senden: (kontaktId, text) => invoke('chat:senden', kontaktId, text),
        rechnungSenden: (kontaktId, invoiceId, text) => invoke('chat:rechnungSenden', kontaktId, invoiceId, text),
        dateiLesen: (nachrichtId) => invoke('chat:dateiLesen', nachrichtId),
        dateiSpeichern: (nachrichtId) => invoke('chat:dateiSpeichern', nachrichtId),
        blockieren: (kontaktId, blockiert) => invoke('chat:blockieren', kontaktId, blockiert),
        melden: (kontaktId, grund) => invoke('chat:melden', kontaktId, grund),
        support: () => invoke('chat:support'),
        supportSenden: (text, optionen) => invoke('chat:supportSenden', text, optionen),
        abholen: () => invoke('chat:abholen'),
        ungelesen: () => invoke('chat:ungelesen'),
        serverDatenLoeschen: () => invoke('chat:serverDatenLoeschen'),
        beiNeuem: ereignis('chat:neu'),
        beiOeffnen: ereignis('chat:oeffnen')
    },
    // Meldungen mit „AP Rechnungstool“ als Fenstertitel (siehe helpers.js).
    // Synchron wie alert()/confirm(), damit sich am Ablauf nichts ändert.
    meldung: {
        hinweis: (text) => ipcRenderer.sendSync('meldung:hinweis', String(text)),
        bestaetigen: (text) => ipcRenderer.sendSync('meldung:bestaetigen', String(text))
    },
    app: {
        vollversion: () => invoke('app:vollversion'),
        version: () => invoke('app:version'),
        name: () => invoke('app:name'),
        checkForUpdates: () => invoke('app:checkForUpdates'),
        neustart: () => invoke('app:neustart')
    },
    profiles: {
        list: () => invoke('profiles:list'),
        get: (id) => invoke('profiles:get', id),
        create: (data) => invoke('profiles:create', data),
        update: (id, data) => invoke('profiles:update', id, data),
        remove: (id) => invoke('profiles:remove', id),
        chooseLogo: () => invoke('profiles:chooseLogo')
    },
    customers: {
        list: () => invoke('customers:list'),
        get: (id) => invoke('customers:get', id),
        create: (data) => invoke('customers:create', data),
        update: (id, data) => invoke('customers:update', id, data),
        remove: (id) => invoke('customers:remove', id),
        nextKundennummer: () => invoke('customers:nextKundennummer'),
        importCsv: () => invoke('customers:importCsv'),
        lookupOrtByPlz: (plz) => invoke('customers:lookupOrtByPlz', plz)
    },
    invoices: {
        list: () => invoke('invoices:list'),
        get: (id) => invoke('invoices:get', id),
        create: (data) => invoke('invoices:create', data),
        update: (id, data) => invoke('invoices:update', id, data),
        finalisieren: (id) => invoke('invoices:finalisieren', id),
        history: (id) => invoke('invoices:history', id),
        remove: (id) => invoke('invoices:remove', id),
        listTextBausteine: () => invoke('invoices:listTextBausteine'),
        exportPdf: (id) => invoke('invoices:exportPdf', id),
        markBezahlt: (id, data) => invoke('invoices:markBezahlt', id, data),
        offenePosten: () => invoke('invoices:offenePosten'),
        sendEmail: (id) => invoke('invoices:sendEmail', id),
        previewPdf: (id) => invoke('invoices:previewPdf', id),
        print: (id) => invoke('invoices:print', id),
        listByCustomer: (customerId) => invoke('invoices:listByCustomer', customerId),
        statistik: (params) => invoke('invoices:statistik', params),
        exportSteuerberaterCsv: (params) => invoke('invoices:exportSteuerberaterCsv', params)
    },
    search: {
        global: (query) => invoke('search:global', query)
    },
    mahnungen: {
        list: () => invoke('mahnungen:list'),
        get: (id) => invoke('mahnungen:get', id),
        create: (data) => invoke('mahnungen:create', data),
        remove: (id) => invoke('mahnungen:remove', id),
        exportPdf: (id) => invoke('mahnungen:exportPdf', id),
        sendEmail: (id) => invoke('mahnungen:sendEmail', id),
        previewPdf: (id) => invoke('mahnungen:previewPdf', id),
        print: (id) => invoke('mahnungen:print', id)
    },
    notizen: {
        list: () => invoke('notizen:list'),
        create: (data) => invoke('notizen:create', data),
        update: (id, data) => invoke('notizen:update', id, data),
        setErledigt: (id, erledigt) => invoke('notizen:setErledigt', id, erledigt),
        remove: (id) => invoke('notizen:remove', id)
    },
    backup: {
        erstellen: () => invoke('backup:erstellen'),
        auswaehlenUndValidieren: () => invoke('backup:auswaehlenUndValidieren'),
        wiederherstellen: (pfad) => invoke('backup:wiederherstellen', pfad),
        autoEinstellungenGet: () => invoke('backup:autoEinstellungenGet'),
        autoEinstellungenSave: (daten) => invoke('backup:autoEinstellungenSave', daten),
        autoVerzeichnisWaehlen: () => invoke('backup:autoVerzeichnisWaehlen')
    },
    datenablage: {
        status: () => invoke('datenablage:status'),
        ordnerWaehlen: () => invoke('datenablage:ordnerWaehlen'),
        wechseln: (ordner, modus) => invoke('datenablage:wechseln', ordner, modus),
        standard: () => invoke('datenablage:standard'),
        direktUebernehmen: () => invoke('datenablage:direktUebernehmen'),
        oeffnen: () => invoke('datenablage:oeffnen')
    },
    mwstSaetze: {
        list: (profileId) => invoke('mwstSaetze:list', profileId),
        alle: () => invoke('mwstSaetze:alle'),
        create: (profileId, data) => invoke('mwstSaetze:create', profileId, data),
        remove: (id) => invoke('mwstSaetze:remove', id)
    },
    textBausteine: {
        list: () => invoke('textBausteine:list'),
        create: (data) => invoke('textBausteine:create', data),
        update: (schluessel, data) => invoke('textBausteine:update', schluessel, data),
        remove: (schluessel) => invoke('textBausteine:remove', schluessel)
    },
    lizenz: {
        status: () => invoke('lizenz:status'),
        einloesen: (schluessel) => invoke('lizenz:einloesen', schluessel),
        aktivieren: () => invoke('lizenz:aktivieren'),
        kaufen: () => invoke('lizenz:kaufen')
    },
    onlineAdressbuch: {
        status: () => invoke('onlineAdressbuch:status'),
        speichern: (daten, einwilligung) => invoke('onlineAdressbuch:speichern', daten, einwilligung),
        loeschen: () => invoke('onlineAdressbuch:loeschen'),
        suche: (begriff) => invoke('onlineAdressbuch:suche', begriff),
        uebernehmen: (treffer) => invoke('onlineAdressbuch:uebernehmen', treffer),
        melden: (treffer, grund, text) => invoke('onlineAdressbuch:melden', treffer, grund, text),
        ausblenden: (id, aus) => invoke('onlineAdressbuch:ausblenden', id, aus)
    },
    einheiten: {
        list: () => invoke('einheiten:list')
    },
    kontakt: {
        daten: () => invoke('kontakt:daten'),
        oeffnen: (art) => invoke('kontakt:oeffnen', art)
    },
    eRechnung: {
        pruefen: (id, format) => invoke('eRechnung:pruefen', id, format),
        exportieren: (id, format) => invoke('eRechnung:exportieren', id, format),
        sammelExport: (optionen) => invoke('eRechnung:sammelExport', optionen),
        lesen: (name, base64) => invoke('eRechnung:lesen', name, base64),
        profil: (profileId) => invoke('eRechnung:profil', profileId),
        profilSpeichern: (profileId, daten) => invoke('eRechnung:profilSpeichern', profileId, daten),
        kunde: (customerId) => invoke('eRechnung:kunde', customerId),
        kundeSpeichern: (customerId, daten) => invoke('eRechnung:kundeSpeichern', customerId, daten)
    },
    neuigkeiten: {
        status: () => invoke('neuigkeiten:status'),
        gesehen: () => invoke('neuigkeiten:gesehen')
    },
    settings: {
        isPasswordSet: () => invoke('settings:isPasswordSet'),
        setPassword: (passwort) => invoke('settings:setPassword', passwort),
        verifyPassword: (passwort) => invoke('settings:verifyPassword', passwort),
        removePassword: (aktuellesPasswort) => invoke('settings:removePassword', aktuellesPasswort)
    },
    emailVersand: {
        get: () => invoke('emailVersand:get'),
        save: (daten) => invoke('emailVersand:save', daten),
        testmail: (empfaenger, emailText, anhaenge) => invoke('emailVersand:testmail', empfaenger, emailText, anhaenge)
    },
    artikel: {
        list: () => invoke('artikel:list'),
        get: (id) => invoke('artikel:get', id),
        findByNr: (nr) => invoke('artikel:findByNr', nr),
        create: (data) => invoke('artikel:create', data),
        update: (id, data) => invoke('artikel:update', id, data),
        remove: (id) => invoke('artikel:remove', id)
    },
    belege: {
        typen: () => invoke('belege:typen'),
        list: (typ) => invoke('belege:list', typ),
        get: (id) => invoke('belege:get', id),
        create: (typ, data) => invoke('belege:create', typ, data),
        remove: (id) => invoke('belege:remove', id),
        exportPdf: (id) => invoke('belege:exportPdf', id),
        sendEmail: (id) => invoke('belege:sendEmail', id),
        previewPdf: (id) => invoke('belege:previewPdf', id),
        print: (id) => invoke('belege:print', id)
    }
});
