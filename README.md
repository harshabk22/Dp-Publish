# MessMate — Dietary Intelligence & Tableware-Calibrated Meal Tracker

MessMate is a full-stack Node.js and TypeScript dietary intelligence application that combines photo and text meal logging, A4 checkerboard tableware calibration, ICMR-NIN IFCT 2017 / INDB / USDA FNDDS nutritional grounding, Bayesian tableware priors, split-conformal calorie intervals, and a BMR-safe nutrition co-pilot.

## Folder Structure

```text
.
├── server.ts                  # Express server entrypoint (port 3000)
├── src/
│   ├── types.ts               # Core TypeScript domain and database interfaces
│   ├── domain/                # Pure mathematical & clinical domain engines
│   │   ├── allocator.ts       # Thali-robust Value-of-Information (VoI) question allocator
│   │   ├── bmr.ts             # Mifflin-St Jeor BMR floor & clinical safety guardrails
│   │   ├── nutrition.ts       # Food catalog resolver, Monte Carlo totals & conformal bounds
│   │   ├── priors.ts          # Conjugate Normal-Normal Bayesian tableware prior updater
│   │   ├── vessel.ts          # 3D vessel geometry & A4 calibration target PDF generator
│   │   └── domain.test.ts     # Fast unit test suite (node:test)
│   ├── routes/
│   │   └── api.ts             # REST API endpoints (/api/v1/*)
│   ├── services/
│   │   ├── geminiClient.ts    # Server-side @google/genai client configuration
│   │   ├── vision.ts          # Multimodal meal perception & optical vessel calibration
│   │   └── copilot.ts         # Grounded, non-shaming nutrition co-pilot
│   └── store/
│       └── sqliteStore.ts     # SQLite persistence (node:sqlite) & disk media storage
├── public/                    # Single-page web client (served at / and /static)
│   ├── index.html             # App layout, screens, and modals
│   ├── app.js                 # Frontend state, API transport, and view controllers
│   ├── style.css              # Design tokens and responsive rules
│   └── sample_thali.jpg       # Built-in sample meal image
├── prompts/
│   └── extract_v1.txt         # Frozen VLM dish perception prompt
├── data/
│   ├── foods.json             # 176 certified IFCT 2017, INDB & USDA FNDDS foods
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
   ```

3. **Run Development Server (Node.js 22+)**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` and click **Try Demo Account** to explore pre-seeded meals and calibrated tableware.

4. **Verify Tests, Types & Build**
   ```bash
   npm test
   npm run lint
   npm run build
   ```
