# UAV Drone — Context Handoff

> Read this file before making changes. It summarizes architecture, user preferences, solved pitfalls, and remaining release steps from the previous session (latest code commit on `dev`: `a61ff45`).

## 1. Project & Distribution Model
- **App**: **UAV Drone** — iOS-first React Native + Expo SDK 58 (`expo-dev-client`, CNG/Prebuild, TypeScript) weather and UAS flight-planning app optimized for Italy.
- **GitHub Repo**: `https://github.com/Itachisann/uav-drone` (public, account `Itachisann`).
- **Branching & SideStore (mirrors `Itachisann/StudICI`)**:
  - `dev` → Dev Client `.ipa` (`UAV-Drone-DevClient.ipa`, bundle ID `it.vitor.uavdrone.dev`, `APP_VARIANT=dev`, `apps-dev.json`, workflow `.github/workflows/build-dev-client.yml`).
  - `main` → Production Release `.ipa` (`UAV-Drone.ipa`, bundle ID `it.vitor.uavdrone`, `apps.json`, `CHANGELOG.md`, workflow `.github/workflows/build-ipa.yml`).
  - **SideStore constraint**: unsigned `.ipa` installed via SideStore (no paid Apple Developer account, no paid entitlements, no Widgets/App Extensions).
- **CI/CD Pitfall (SOLVED)**: Always build on **`macos-latest` default Xcode (`Xcode 26.6`)** — do NOT pin Xcode 26.3 via `maxim-lobanov/setup-xcode` (Swift 6.3 fails compiling `ExpoModulesJSI` with `sending 'slot' risks causing data races`).
- **Local verification**: Always run `npm run typecheck`, `npm run lint`, and `npm test` (currently **11 suites / 45 tests passing**, 0 errors, 0 warnings) before pushing. Use `npx expo install <pkg>` for any Expo/RN package. Never hand-edit `ios/` or `android/`.

## 2. Data Architecture (100% Free & Italy-Optimized)
- **Forecast (`src/api/openMeteo.ts`)**: Cascade merge `italia_meteo_arpae_icon_2i` (2 km) → `icon_d2` (North Italy) → `icon_eu` (72/72 for 10/80/120/180 m across all Italy) → `ecmwf_ifs025` → `meteofrance_seamless` → `gfs_seamless` (72/72 visibility & BLH), plus `minutely_15` high-res nowcast and multi-model confidence spread.
- **Minute-by-Minute Interpolation (`src/domain/interpolate.ts`)**: Fuses `minutely_15` + hourly models continuously; shared by Cruscotto (`useFlightDashboard`), 24h Scrubber, and Wind Profile so all screens match 100%.
- **Wind & Gust Physics (`src/domain/gust.ts`)**:
  - Log-law turbulence attenuation `A(z)`, Counihan/effective Hellmann shear, **atmospheric stability modulation** (`isDay`, `capeJkg`, `boundaryLayerHeightM`), and **live-station vertical calibration** (`calibrateWindWithLiveStation`, safety-first).
  - Extended vertical ladder (`buildWindProfileExtended`): 24 bands (`10`, `20..180` step 20 m, `200..1000` step 100 m, `1500, 2000, 3000, 4000, 5000 m`) with tropospheric lapse-rate temperature (`-6.5 °C/km`, `-5.5 °C/km` if RH ≥ 85%).
  - **Auto terrain `z₀` (`src/hooks/useAutoTerrain.ts` + `detectTerrainForPoint`)**: Enabled by default (`autoTerrain: true`), infers EN 1991-1-4 terrain class (`water`/`open`/`rural`/`suburban`/`urban`) from OpenStreetMap reverse geocoding.
- **Verdict Engine (`src/domain/verdict.ts`)**: 19 checks incl. wind, gust, storm, precip, NOAA Kp (`src/api/noaa.ts`), visibility, **cloud base with 170 m safety margin** (`10m→180m`, `80m→250m`, `120m→290m`, `180m→350m`, integer rounded), dew spread, icing, battery temp, GNSS (`satellite.js` SGP4 + CelesTrak TLEs), night flight Reg. UE 2019/947, 120 m legal, ceiling, RTH margin, CAPE, multi-model divergence, and live station safety override.
- **Live Stations (`src/api/localStations.ts`)**: Italia Meteo Network (CC BY 4.0, free) + optional Synoptic Data API token stored in Keychain (`uav-drone.synoptic-token` — no colons in SecureStore keys!). Nearby Italian METAR (`src/data/it-metar-stations.json`, 40 stations, ≤ 20 km).
  - **DO NOT re-add MeteoNetwork v3**: free `STANDARD` accounts return `HTTP 405` on bulk/radius endpoints. Permanently removed.
- **Dynamic DJI Catalog (`src/api/droneCatalog.ts`, `catalog/dji-drones.json`, `.github/workflows/catalog-sync.yml`)**: Fetches live DJI catalog from GitHub raw URL (synced from `dji.com`) with bundled fallback (`src/data/dji-catalog.json`).
- **Geocoding (`src/api/geocoding.ts`)**: OpenStreetMap Nominatim (supports exact Italian streets + house numbers, e.g. `Via Roma 12, Amelia`) with Open-Meteo Geocoding fallback.
- **Map 3D RF & RTH (`src/domain/rfRange.ts`, `src/api/elevation.ts`, `src/hooks/useTerrainRfRange.ts`)**:
  - 97-point Copernicus DEM 90 m radial elevation grid (24 rays × 4 rings) → 3D Line-of-Sight + Fresnel radio coverage `<Polygon>`.
  - Asymmetrical RTH battery/headwind `<Polygon>` (`computeRthPolygon`).
  - RainViewer live precipitation radar `<UrlTile maximumNativeZ={7} maximumZ={18} />`.

## 3. Navigation, UI & Solved Quirks
- **Language**: Always communicate with the user in **Italian**, concise and practical.
- **Native Tabs (`src/components/navigation/NativeTabs.tsx`, `src/app/(tabs)/_layout.tsx`)**:
  - Callstack `react-native-bottom-tabs` wrapped in `NavigationIndependentTree` + `NavigationContainer` (mirrors `StudICI`).
  - 5 flat tabs (`home`, `forecast`, `map`, `drones`, `settings`) with `screenOptions={{ lazy: false }}` (eliminates first-visit black flash).
  - Modals/details live on root `<Stack>` in `src/app/_layout.tsx`: `location-search`, `drone-picker`, `drone/[specId]`.
- **CRITICAL Expo SDK 58 Dark Mode Quirk (SOLVED)**:
  - Always import `DarkTheme, ThemeProvider` from **`expo-router`** (NOT `@react-navigation/native`, which is a separate v7 context!) so `formSheet` modals, native `UISearchBar`, and iOS keyboard render dark.
  - `app.config.ts` has `userInterfaceStyle: 'dark'`; `_layout.tsx` calls `Appearance.setColorScheme('dark')` and `SystemUI.setBackgroundColorAsync('#0A0F1A')`.
  - Mount `useAutoGpsLocation()` and `useAutoTerrain()` inside `<AppBootstrap />` **inside** `<PersistQueryClientProvider>`.
- **Key Screens & User-Approved UI**:
  - **Cruscotto (`home.tsx`)**: `WeatherSkyBackground`, `StatusHero` (no `ICON-2I` badge; taps open `location-search` / `drone-picker`), native `UISegmentedControl` altitude selector, unified `WindCompassCard` (Vento + Raffiche + live CoreLocation magnetometer rotating compass), 8-tile `MetricGrid` (Apple Weather–uniform Sunrise/Sunset tile, plain-Italian Cloud Cover, integer AGL cloud base, clear GNSS & Dew Point labels), 120fps `DayTimelineScrubber` (auto-advances live every minute on "Adesso").
  - **Previsioni (`forecast.tsx`)**: Native altitude `UISegmentedControl`, compact frosted `GlassCard` 7-day slider (`DailyForecastCard`, status dots only), 120fps UI-thread `DayTimelineScrubber` (updates `WindProfileChart`, `WindCompassCard`, and gradual dawn/day/sunset/night `WeatherSkyBackground` live while dragging), aviation-clean `WindProfileChart` (dual yellow/red vertical guide lines, frosted pill legend, `QUOTA · V / R · DIR · °C` with freezing highlight, smooth non-bouncing expansion up to 5 km), `FlyableWindowsBar`, `PhotoLightCard`.
  - **Mappa (`map.tsx`)**: Long-press-only pin placement, Apple Weather circular wind callout pin lifted above GPS dot (`centerOffset={{ x: 0, y: -38 }}`), smoothly animated spot-anchored `WindMapOverlay` (no full-screen color wash, zero particle reset on zoom), 3D RF `<Polygon>`, RTH `<Polygon>`, live anemometer pin, RainViewer radar, native altitude selector, and Callstack `LiquidGlassContainerView` + `@expo/ui` native iOS `UIMenu` (`NativeDropdownMenu`) for Layers.
  - **Modals**: `location-search` & `drone-picker` use `sheetAllowedDetents: [1.0]`, uniform `#121826` background, stacked native iOS Search Bar, continuous Auto-GPS toggle, Apple Weather `+` save locations, and `StudICI`-style `SwipeToDeleteCard` on saved locations.

## 4. Current Status & Next Steps
1. **Verify latest Dev Client `.ipa` build on GitHub Actions** (`build-dev-client.yml` triggered by commit `a61ff45` adding `@expo/ui` + `userInterfaceStyle: 'dark'`). Once installed via SideStore, test native `@expo/ui` `UIMenu` on Map Layers and dark modal keyboard/search bar.
2. **Release `1.0.0` (when user gives the go-ahead)**:
   - Update `CHANGELOG.md` under `## 1.0.0` with all final features.
   - Remove `HANDOFF.md` before or after release if desired.
   - Merge `dev → main` and push `main` to trigger `.github/workflows/build-ipa.yml` (`UAV-Drone.ipa`, `apps.json`, GitHub Release `latest` for SideStore).
