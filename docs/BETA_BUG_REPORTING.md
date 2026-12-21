# RoadAhead Beta Bug-Reporting Process

## 1. Before Submitting a Report
1. Reproduce the issue once if safe to do so (while parked / not driving).
2. Open **Settings -> Home Screen Installation & Beta Readiness** and tap **Copy Beta Diagnostics** to copy non-personal environment details (online state, standalone PWA vs browser tab, service worker status, Speech/WakeLock/GPS capability, and installed regional dataset versions).
3. Capture a screenshot or brief screen recording if the bug involves layout overlap, map rendering, or incorrect stop badges.

---

## 2. Severity Definitions

| Severity | Meaning | Examples | Target Response |
|---|---|---|---|
| **P0 — Blocker** | App crashes, fails to boot offline after PWA install, corrupts regional IndexedDB data, or fabricates safety/exit data. | White screen on offline PWA launch; unrecoverable DB corruption; impossible negative/inverted safety alert claims. | Stop beta rollout for affected platform; fix immediately. |
| **P1 — Major** | Core flow fails with no workaround. | Cannot start/end journey on mobile; regional pack fails SHA-256 on valid download; GPS error silently ignored; route fails to load cached offline route. | Fix before advancing beta wave. |
| **P2 — Moderate** | Feature works with friction or partial degradation. | Voice alert fails to play on a specific OS browser while visual banner works; minor layout clipping on small screens; stale cache badge wording. | Schedule in current beta sprint. |
| **P3 — Minor** | Visual polish, copy clarification, or non-blocking UX nuance. | Spacing tweak, wording adjustment, icon alignment. | Backlog / polish pass. |

---

## 3. Bug Report Template

Copy and fill out the template below for each issue:

```markdown
### Summary
[Short descriptive title — e.g., "iOS Safari standalone PWA did not speak stop alert until Mute/Unmute tapped"]

### Severity
[P0 / P1 / P2 / P3]

### Environment
- Device & OS: [e.g., iPhone 15 / iOS 18.2, Pixel 8 / Android 15]
- Browser / Launch Mode: [Installed Home Screen PWA / Safari Tab / Chrome Tab]
- Network Condition: [Wi-Fi / 5G / Rural LTE / Airplane Mode (Offline)]
- Province & Active Route (if any): [e.g., AB · Calgary -> Banff]

### Steps to Reproduce
1.
2.
3.

### Expected Behavior


### Actual Behavior


### Pasted Beta Diagnostics (from Settings -> Copy Beta Diagnostics)
[Paste output here]

### Screenshots / Notes
[Attach screenshot; note if screen was locked, phone muted, or backgrounded]
```

---

## 4. Triage Rules for Browser vs. App Bugs
- **Expected Web/PWA OS Limits (Not a Bug unless UI fails to communicate or recover):**
  - GPS pausing when the screen is locked or app is sent to background.
  - Unvisited OpenStreetMap map raster tiles appearing blank while completely offline.
  - iOS Safari requiring Safari (rather than Chrome iOS) for `Add to Home Screen`, or silencing `speechSynthesis` when hardware Silent mode / media volume is off.
- **Confirmed App Bugs (Must Fix):**
  - Uncaught exceptions / blank screen on offline restart.
  - Controls overlapping on mobile (`360px–430px` portrait).
  - Visual stop alerts failing to appear when a stop enters lead distance.
  - Journey remaining stuck in `off_route` after returning to the route corridor.
