# Changelog

Tutte le modifiche rilevanti di **UAV Drone**. Il testo della sezione della versione corrente viene pubblicato automaticamente come note della **GitHub Release** (vedi `.github/workflows/build-ipa.yml`).

> **Regola di rilascio:** a ogni nuova versione aggiornare `version` in `package.json` e aggiungere qui una sezione `## x.y.z` _prima_ del push su `main`.

## 1.0.0

### Prima release completa iOS (Ottimizzata per l'Italia)
- **Meteo ad alta risoluzione Italia**: Open-Meteo con merge a cascata variabile-per-variabile su `italia_meteo_arpae_icon_2i` (2 km), `icon_d2` (2.2 km), `icon_eu` (7 km) ed `ecmwf_ifs025`, senza limiti orari (7 giorni completi).
- **Raffiche in quota e Motore Semaforico**: attenuazione logaritmica della turbolenza `A(z)` + esponente di Hellmann (effettivo o Counihan da `z0`) per 10/80/120/180 m AGL; verdetto dinamico `VOLO OK / ATTENZIONE / SCONSIGLIATO` su 16 controlli (vento, raffiche, temporali, pioggia, Kp NOAA, visibilità VLOS, base nubi, spread T−Td, ghiaccio eliche, temperatura LiPo, GNSS, volo notturno Reg. UE 2019/947, limite 120 m, tangenza MSL, margine RTH).
- **Catalogo ufficiale DJI & Soglie personalizzate**: 13 modelli (Mini 4 Pro, Mini 3/3 Pro/4K, Lito 1, Neo, Flip, Air 3/3S, Mavic 3 Pro/Classic, Avata 2, Matrice 350 RTK) con derivazione automatica limiti, note normative UE, editor soglie e workflow settimanale di sincronizzazione.
- **Previsioni, Profilo Vento SVG & Luce fotografica**: timeline 7 giorni, finestre volabili, grafico SVG verticale del vento, tabella densa, Golden Hour / Blue Hour / Crepuscolo civile ENAC.
- **Mappa Apple MapKit, Spot & D-Flight**: pin trascinabile, raggio 500 m VLOS, spot salvati in locale, METAR stazioni ICAO italiane e apertura rapida D-Flight con copia automatica delle coordinate.
- **UI nativa iOS & Offline**: tab bar nativa Callstack (`react-native-bottom-tabs`), `LiquidGlassView` su iOS 26 (fallback `BlurView`), feedback aptico, cache offline persistita 7 giorni (TanStack Query + AsyncStorage).
