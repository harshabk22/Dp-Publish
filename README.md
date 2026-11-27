# MessMate — Dietary Intelligence & Tableware-Calibrated Meal Tracker

MessMate is a full-stack Node.js and TypeScript dietary intelligence application that combines photo and text meal logging, A4 checkerboard tableware calibration, ICMR-NIN IFCT 2017 / INDB / USDA FNDDS nutritional grounding, Bayesian tableware priors, split-conformal calorie intervals, and a BMR-safe nutrition co-pilot.

## Folder Structure

```text
.
├── server.ts                  # Express server entrypoint (port 3000)
├── src/
│   ├── types.ts               # Core TypeScript domain and database interfaces
│   ├── config/
│   │   └── env.ts             # Local .env loader for Node 22+
│   ├── domain/                # Pure mathematical & clinical domain engines
│   │   ├── allocator.ts       # Thali-robust Value-of-Information (VoI) question allocator
│   │   ├── bmr.ts             # Mifflin-St Jeor BMR floor & clinical safety guardrails
│   │   ├── media.ts           # Image magic-byte & MIME validation
│   │   ├── nutrition.ts       # Food catalog resolver, Monte Carlo totals & conformal bounds
│   │   ├── priors.ts          # Conjugate Normal-Normal Bayesian tableware prior updater
│   │   ├── vessel.ts          # 3D vessel geometry & A4 calibration target PDF generator
│   │   └── domain.test.ts     # Fast unit test suite (node:test)
│   ├── routes/
│   │   ├── api.ts             # REST API endpoints (/api/v1/*)
│   │   ├── api.realdata.test.ts    # Live API & data integrity tests
│   │   └── audit.regressions.test.ts # Security & main-flow regression tests
│   ├── services/
│   │   ├── geminiClient.ts    # Server-side @google/genai client configuration
│   │   ├── usdaClient.ts      # Optional USDA FDC fallback lookup & cache
│   │   ├── vision.ts          # Multimodal meal perception & optical vessel calibration
│   │   └── copilot.ts         # Grounded, non-shaming nutrition co-pilot
│   └── store/
│       └── sqliteStore.ts     # SQLite persistence (node:sqlite) & disk media storage
├── android/                   # Kotlin WebView wrapper app & native camera/sensor bridge
├── scripts/                   # Catalog import & USB Android dev helper scripts
├── public/                    # Single-page web client (served at / and /static)
│   ├── index.html             # App layout, screens, and modals
│   ├── app.js                 # Frontend state, API transport, and view controllers
│   └── style.css              # Design tokens and responsive rules
├── prompts/
│   └── extract_v1.txt         # Frozen VLM dish perception prompt
├── data/
│   ├── foods.json             # 1,297 IFCT 2017, INDB 2024 & USDA FNDDS foods
│   ├── messmate.db            # Runtime SQLite database (auto-created, gitignored)
│   └── uploads/               # Runtime meal photo uploads (auto-created, gitignored)
└── docs/
    ├── MESSMATE_SPEC.md       # System specification & mathematical invariants
    └── report/                # Final project report (.pdf, .docx, .md)
```

## Quick Start

1. **Install Dependencies**
   ```bash
   npm install
   ```

2. **Configure Environment (Optional)**
   ```bash
   cp .env.example .env
   # Set GEMINI_API_KEY in .env to enable live Gemini Vision & Co-Pilot replies
   # Set ENABLE_DEMO_MODE=1 in .env only if you want to enable the "Try Demo Account" button
   ```

3. **Run Development Server (Node.js 22+)**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`, register or sign in (or click **Try Demo Account** when `ENABLE_DEMO_MODE=1` is set in `.env`).

4. **Verify Tests, Types & Build**
   ```bash
   npm test
   npm run lint
   npm run build
   ```
