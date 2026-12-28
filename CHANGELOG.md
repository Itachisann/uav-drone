# Changelog

Tutte le modifiche rilevanti di **UAV Drone**. Il testo della sezione della versione corrente viene pubblicato automaticamente come note della **GitHub Release** (vedi `.github/workflows/build-ipa.yml`).

> **Regola di rilascio:** a ogni nuova versione aggiornare `version` in `package.json` e aggiungere qui una sezione `## x.y.z` _prima_ del push su `main`.

## 1.4.0

### Meteo Nativo Metal 3D (Pioggia, Neve & Luna), Visibilità UK Met Office & Metriche in Quota
- **Motore Meteo Nativo Metal & Core Animation**: nuova fisica realistica della pioggia sui bordi delle card con coalescenza, gocce appese e scorrimento a cascata tra le card, ottimizzata con culling off-screen e supporto Low Power Mode.
- **Luna 3D Fotorealistica & Neve Granulare**: luna notturna renderizzata con fase lunare astronomica reale e accumulo neve granulare non uniforme sui bordi superiori delle card con folata di vento che sfoltisce i cumuli maturi.
- **Visibilità UK Met Office & Base Nubi migliorata**: integrazione di `ukmo_seamless` per visibilità fisica reale al posto del limite fisso GFS, visualizzazione in km precisi e calcolo base nubi con dati METAR locali e copertura per strati.
- **Metriche coerenti alla quota di volo & UI più pulita**: temperatura, umidità, punto di rugiada e spread `Δ` calcolati alla quota AGL selezionata, rimossi i riferimenti ridondanti di quota dai titoli delle card e badge temperatura da *Autonomia reale*.
- **Slider Previsioni continuo & Home stabile**: trascinamento fluido e continuo sulla timeline 24h senza blocchi e sfondo meteo bloccato sull'ora corrente durante lo scorrimento delle previsioni odierne in Home.

## 1.3.0

### Aggiornamento obbligatorio · Rotta A → B, Vento 360° & Slider Previsioni Live
- **Aggiornamento obbligatorio (bloccante)** con supporto nativo ProMotion 120Hz (`CADisableMinimumFrameDurationOnPhone`) e nuova mappa vento avanzata.
- **Pianificazione Rotta A → B**: imposta o cerca un punto di destinazione B sulla mappa per calcolare distanza in linea d'aria, vento contrario/in coda/traverso lungo il percorso, autonomia e batteria residua A+R, con animazione fluida di rimozione.
- **Campo Vento Spaziale 360° & Slider Previsioni (+1h)**: griglia vento a 9 settori attorno al punto di volo con scie animate curve colorate in base ai limiti del drone selezionato, mini-pin di settore e slider previsioni `Ora → +60m` sempre visibile sopra la card.
- **Mappa & Card Telemetria rinnovate**: cerchio RTH basato su andata e ritorno sicuri, stato pioggia live semplificato, etichette telemetria più pulite (`VELOCITÀ VENTO`, `SEGNALE RADIO`, `RTH SICURO`, `PIOGGIA`) e notifiche toast migliorate.

## 1.2.0

### Aggiornamento obbligatorio · Supporto completo iPad, Rotazione & Bussola compensata
- **Aggiornamento obbligatorio (bloccante)** per includere il supporto nativo iPad, la rotazione libera e il modulo nativo di orientamento schermo per la bussola.
- **Supporto iPad & schermi larghi**: abilitati `supportsTablet: true` e rotazione libera (`orientation: 'default'`), griglia metriche 4×2 su iPad, card affiancate (*Autonomia* + *Ghiaccio/Condensa*, *Stazione locale* + *METAR*, *Migliori finestre* + *Luce fotografica*) e sfondi meteo dinamici reattivi alla rotazione.
- **Mappa ottimizzata per Landscape & iPad**: gestione completa della Dynamic Island e safe area su bussola e pulsanti, card telemetria centrata sopra la tab bar senza sovrapposizioni.
- **Bussola compensata per orientamento schermo**: integrazione nativa `expo-screen-orientation` per allineare correttamente la bussola vento (±90° / 180°) quando il dispositivo è ruotato su iPhone e iPad.

## 1.1.1

### Fix navigazione iOS, GPS al primo avvio & Home più pulita
- **Fix barra `(tabs)` dopo la scelta del drone**: rimossa la barra di ricerca nativa nel header di *Scegli drone* (sostituita con barra scura inline) ed eliminato il glitch grafico della barra superiore al ritorno sulla Home.
- **GPS attivo al primo avvio**: la posizione GPS automatica è ora attiva di default al primo avvio dell'app, con fallback su **Roma (RM)** se il permesso non viene concesso o il segnale non è disponibile.
- **Avvio pulito senza rotella di caricamento**: l'indicatore pull-to-refresh ora compare solo quando trascini giù manualmente e non più durante il refresh in background all'avvio.
- **Home più essenziale**: rimosso il titolo superiore nella schermata principale e rinominata la prima tab da *Cruscotto* a **Home**.

## 1.1.0

### Mappa iOS 26 Liquid Glass, Radio 3D Fresnel, Ghiaccio & Finestre di Volo
- **Nuova interfaccia Mappa Apple Maps iOS 26**: pulsanti Liquid Glass Callstack unificati, pannelli flottanti *Visualizzazione* e *Quota di volo* con chiusura swipe-down nativa, card telemetria espandibile a 120fps, bussola vento dinamica e persistenza automatica di tutti i layer attivi (incluso radar pioggia).
- **Portata Radio 3D (Fresnel 2.4 GHz) & Scie Vento**: calcolo istantaneo del terreno 3D con zona di Fresnel al 60%, curvatura terrestre e cache DEM locale; scie del vento e pin colorati in base all'intensità reale del vento e raggi azimutali solari a lunghezza fissa.
- **Autonomia Reale & Rischio Ghiaccio/Condensa**: stima minuti reali di volo in base a temperatura in quota, vento e riserva RTH; nuova card *Ghiaccio eliche & Condensa lente* calcolata alla quota AGL selezionata.
- **Migliori Finestre di Volo & Previsioni**: punteggio multi-variabile (0–100), quota massima consigliata (`Max 120m/80m/10m`), barre giornaliere 24h con gradiente fluido, slider a trascinamento sul cursore, verdetto `CONSIGLIATO` e volo notturno come avvertenza informativa.
- **Impostazioni & Navigazione**: tab Droni unificata in Impostazioni con sezioni iOS 26, sfondi scuri coerenti e pulsante back minimale.

## 1.0.0

### Prima release completa iOS (Ottimizzata per l'Italia)
- **Meteo ad alta risoluzione Italia**: Open-Meteo con merge a cascata variabile-per-variabile su `italia_meteo_arpae_icon_2i` (2 km), `icon_d2` (2.2 km), `icon_eu` (7 km) ed `ecmwf_ifs025`, senza limiti orari (7 giorni completi).
- **Raffiche in quota e Motore Semaforico**: attenuazione logaritmica della turbolenza `A(z)` + esponente di Hellmann (effettivo o Counihan da `z0`) per 10/80/120/180 m AGL; verdetto dinamico `VOLO OK / ATTENZIONE / SCONSIGLIATO` su 16 controlli (vento, raffiche, temporali, pioggia, Kp NOAA, visibilità VLOS, base nubi, spread T−Td, ghiaccio eliche, temperatura LiPo, GNSS, volo notturno Reg. UE 2019/947, limite 120 m, tangenza MSL, margine RTH).
- **Catalogo ufficiale DJI & Soglie personalizzate**: 13 modelli (Mini 4 Pro, Mini 3/3 Pro/4K, Lito 1, Neo, Flip, Air 3/3S, Mavic 3 Pro/Classic, Avata 2, Matrice 350 RTK) con derivazione automatica limiti, note normative UE, editor soglie e workflow settimanale di sincronizzazione.
- **Previsioni, Profilo Vento SVG & Luce fotografica**: timeline 7 giorni, finestre volabili, grafico SVG verticale del vento, tabella densa, Golden Hour / Blue Hour / Crepuscolo civile ENAC.
- **Mappa Apple MapKit, Spot & D-Flight**: pin trascinabile, raggio 500 m VLOS, spot salvati in locale, METAR stazioni ICAO italiane e apertura rapida D-Flight con copia automatica delle coordinate.
- **UI nativa iOS & Offline**: tab bar nativa Callstack (`react-native-bottom-tabs`), `LiquidGlassView` su iOS 26 (fallback `BlurView`), feedback aptico, cache offline persistita 7 giorni (TanStack Query + AsyncStorage).
