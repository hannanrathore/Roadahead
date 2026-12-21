# RoadAhead Controlled Beta Testing Checklist

Use this checklist on physical **Android (Chrome)** and **iOS (Safari)** devices before expanding beta access.  
**Safety rule:** Conduct all driving/movement checks as a passenger or in stationary/simulated test environments. Never interact with the screen while operating a vehicle.

---

## 1. Beta Device Matrix & Preconditions
- [ ] **HTTPS Deployment Verified:** App is served over HTTPS (or `localhost` in dev) so Service Worker, Geolocation API, Screen Wake Lock, and PWA install prompts are enabled.
- [ ] **Android Target:** Android 11+ with latest Chrome, GPS enabled, system media volume up.
- [ ] **iOS Target:** iOS 16.4+ with Safari (note: Chrome/Firefox on iOS use WebKit and cannot install PWAs to the Home Screen; testers must use Safari).
- [ ] **Baseline Clean State:** Confirm fresh browser profile/storage before first run where indicated.

---

## 2. PWA Installation, Icons & App Updates
- [ ] **Android Install Prompt:** Open RoadAhead in Android Chrome. Confirm either the in-app **Install App** button (`Map` header or `Settings -> Home Screen Installation`) or Chrome's install banner appears. Install to Home Screen.
- [ ] **Android Icon Check:** Verify the home screen icon renders cleanly (maskable safe zone not clipped into circles/squircles) and splash screen displays `RoadAhead` with `#0f172a` background and `#065f46` theme bar.
- [ ] **iOS Safari Install:** Open RoadAhead in iOS Safari. Verify **Install on iOS** in Settings displays `Share -> Add to Home Screen`. Install and confirm `apple-touch-icon.png` renders crisp edges without black transparency artifacts.
- [ ] **Standalone Mode Launch:** Open RoadAhead from the Home Screen icon on both Android and iOS. Confirm browser address bar is hidden (`standalone` mode) and the **Install App** button automatically hides itself.
- [ ] **App Shell Update Behavior:** When a new build is deployed, reopen the standalone PWA twice and verify the updated build loads without breaking IndexedDB regional packs or saved routes/stops.

---

## 3. Permissions & Hardware Access
- [ ] **Location Allow:** Tap **Allow** on the location banner (or `Settings -> Allow Location`). Grant **While Using the App** + **Precise Location**. Confirm map centers on current Canadian corridor (or shows the polite `Outside Canada` notice if testing outside Canada).
- [ ] **Location Deny Recovery:** Test denying location permission, then starting a Live Journey. Confirm `ActiveJourneyBar` clearly displays the GPS permission error banner instead of failing silently at `0%`.
- [ ] **Audio / Voice Synthesis Pre-check:** Ensure device ringer/media volume is audible (on iOS, turn off the physical Silent switch or test Bluetooth/car audio).

---

## 4. Regional Offline Datasets (All 13 Regions)
- [ ] **Manifest Load:** Open `Settings -> Regional Datasets`. Confirm all **13 Canadian provinces & territories** list `Available` status with real sizes, versions, and snapshot dates (`103,536` combined OSM records across Canada).
- [ ] **Download Small Pack (`PE`):** Tap **Download** on Prince Edward Island (`~50.0 KB`). Verify streaming progress -> SHA-256 verification -> decompression -> IndexedDB installation completes cleanly (`580 stops, 4 exits`).
- [ ] **Download Mid/Large Pack (`AB` or `ON`):** Download a larger region (`AB` ~1.2 MB or `ON` ~3.7 MB) over Wi-Fi and cellular. Verify progress bar updates and browser storage usage updates.
- [ ] **Download Cancellation Safety:** Start downloading a large pack (`QC` or `ON`) and tap **Cancel** mid-download. Confirm cancellation displays cleanly and does not corrupt previously installed packs.
- [ ] **Delete & Re-verify:** Delete a test pack and confirm its regional snapshot status clears cleanly without affecting other installed packs.

---

## 5. Route Planning & Route Intelligence
- [ ] **Single-Province Route:** Plan a route inside an installed province (e.g., `Calgary, AB -> Banff, AB` or `Charlottetown, PE -> Summerside, PE`). Confirm OSRM polyline renders, corridor width pills (`5 km / 15 km / 30 km`) filter stops accurately, and services load from the installed regional pack (zero Overpass dependency).
- [ ] **Multi-Province Route:** Plan a cross-border corridor (e.g., `Ottawa, ON -> Montreal, QC` or `Moncton, NB -> Charlottetown, PE`) with both packs installed. Confirm cross-province stops appear in order (`Upcoming` vs `Top Ranked`).
- [ ] **Exit Honesty Check:** Inspect stop detail cards and confirm only OSM-verified / highway-corroborated stops display exit numbers (`Exit X`), while unverified nearby junctions explicitly state verification needed.
- [ ] **Save Route:** Tap **Save Route** and confirm it appears under the `Saved` tab and persists across app restarts.

---

## 6. Live Journey Tracking & Voice Alerts (Passenger / Stationary Test)
- [ ] **Mobile Start Journey Button:** On mobile portrait (`< 1024px`), plan a route and tap the **Start** button in the top route bar. Confirm `ActiveJourneyBar` appears cleanly with **zero overlap** against category pills or bottom navigation.
- [ ] **Pause / Resume / End:** Tap **Pause**, confirm tracking pauses and wake lock releases; tap **Resume**, confirm tracking resumes; tap **End** (square icon) and confirm journey closes cleanly.
- [ ] **Settings Sync:** In `Settings -> Live Journey & Voice Guidance`, toggle Spoken Stop Guidance, switch lead distance (`5 / 10 / 15 / 20 km`), and toggle `km`/`mi` units. Confirm spoken phrasing and displayed distances match the active unit.
- [ ] **Upcoming Stop Visual & Voice Alert:** Approach (or simulate) a stop within lead distance. Confirm:
  - [ ] Spoken announcement triggers once (no repeated looping every GPS tick).
  - [ ] Dismissible visual alert banner renders even when audio is muted.
  - [ ] Passing a stop advances `Next Stop` to the following stop ahead (no negative distances).
- [ ] **Off-Route & Recovery:** Deviate `> 2.5 km` off the corridor for `> 20 seconds` (or test via GPS replay), confirm **Off Route** banner triggers, then return onto the corridor and verify automatic recovery back to **Live Journey**.

---

## 7. Offline Usage & Interruption Recovery
- [ ] **Pre-Trip Prep (Online):** Install PWA + install `AB` (or local province) dataset + calculate & save a test route (`Calgary -> Banff`).
- [ ] **Cold Offline Restart:** Enable **Airplane Mode** (Wi-Fi + Cellular off). Force-close the PWA and reopen it from the Home Screen.
  - [ ] Confirm app shell boots offline (`Offline Mode` banner shown cleanly).
  - [ ] Select the installed province -> confirm map list shows offline snapshot services & exits with zero network errors.
  - [ ] Open `Saved` -> tap the saved/cached route -> confirm route loads from `localStorage` route cache and displays stops from IndexedDB completely offline.
- [ ] **Uncached Route Offline Error:** While offline, request a brand-new uncached origin/destination route. Confirm a clear offline error message renders without crashing.
- [ ] **Screen Lock / App Switch Recovery:** During an active journey, switch to another app or lock the phone for 60 seconds, then return to RoadAhead. Confirm:
  - [ ] Journey UI stays intact without crashing or resetting state.
  - [ ] GPS watch resumes updating on foreground return and Wake Lock re-acquires (Android Chrome).
  - [ ] Confirm tester notes expected OS behavior (web apps do not track GPS while screen is locked or backgrounded).

---

## 8. Beta Exit Sign-Off Criteria
Do **not** promote from Controlled Beta to Public Release until:
1. **0 open P0 (Blocker)** bugs across Android Chrome & iOS Safari.
2. **0 open P1 (Major)** regressions in offline app-shell startup, IndexedDB pack integrity, or live journey state transitions.
3. At least **3 passenger road-test trips** (covering urban highway, rural intercity corridor, and dead-zone offline transition) pass on physical iOS and Android devices.
