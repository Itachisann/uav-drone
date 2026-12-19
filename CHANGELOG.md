# Changelog

Tutte le modifiche rilevanti di **UAV Drone**. Il testo della sezione della versione corrente viene pubblicato automaticamente come note della **GitHub Release** (vedi `.github/workflows/build-ipa.yml`).

> **Regola di rilascio:** a ogni nuova versione aggiornare `version` in `package.json` e aggiungere qui una sezione `## x.y.z` _prima_ del push su `main`.

## 1.0.0

### Prima build nativa iOS (Shell)
- **Architettura Expo SDK 58 + CNG**: progetto TypeScript configurato con `expo-dev-client` e prebuild nativo senza certificati Apple a pagamento.
- **UI nativa iOS**: tab bar nativa Callstack (`react-native-bottom-tabs`) con SF Symbols, `LiquidGlassView` su iOS 26 (con fallback `BlurView`), `headerLargeTitle`, selettore quota nativo con feedback aptico e Apple MapKit integrato.
- **Distribuzione SideStore**: workflow separati per Release (`main` -> `apps.json`) e Dev Client (`dev` -> `apps-dev.json` con bundle ID `it.vitor.uavdrone.dev`).
