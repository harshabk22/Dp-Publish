# MessMate: Monocular Tableware Optometry & Dietary Intelligence

A dual-track reverse-friction dietary intelligence system combining sub-three-second ambient meal logging with one-time ISO 216 A4 checkerboard tableware calibration (`cv2.findChessboardCornersSB` + `cv2.solvePnP`), DINOv2 tableware re-identification, Depth Anything V2 double-surface volumetric subtraction, ICMR-NIN IFCT 2017 nutritional grounding, and finite-sample split-conformal prediction intervals.

## Repository Structure

```text
.
├── server.ts      # Node.js Express entrypoint listening on port 3000
├── src/           # TypeScript API routes, domain engines (BMR, vessel math, IFCT/USDA nutrition), Gemini vision & chat
├── public/        # Single-page web client (index.html, app.js, style.css)
├── data/          # Extracted 176-food ICMR-NIN IFCT 2017, INDB & USDA FNDDS certified catalog
├── report/        # Design Project I/II final report (.docx, .pdf, .md), chapters, figures & generator
├── prompts/       # Structured extraction prompts
├── docker-compose.yml
└── docker-compose.prod.yml
```

## Quick Start

1. **Environment Setup**
   ```bash
   cp .env.example .env
   # Optionally set GEMINI_API_KEY for live multimodal meal analysis & co-pilot replies
   ```

2. **Start Development Server (Node.js 22+)**
   ```bash
   npm install
   npm run dev
   ```
   Open `http://localhost:3000` (use "Try Demo Account" for pre-seeded meals and calibrated tableware).

3. **Run Tests & Typecheck**
   ```bash
   npm test
   npm run lint
   npm run build
   ```

## Final Project Report

- Word Format: `report/MessMate_Project_Report_Final.docx`
- PDF Format: `report/MessMate_Project_Report_Final.pdf`
