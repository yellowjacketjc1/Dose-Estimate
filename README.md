# Dose Estimate

RPP-742 task-based dose assessment and containment analysis.

This repository is a Tauri v2 + React + TypeScript + Vite application. The same frontend runs as a desktop app and as a standalone web app, including Safari on iPad.

## Run the web app

```bash
npm install
npm run dev
```

Open the local Vite URL. Use `?tab=containment` to open the containment tab, or `?loadQa=test1_basic_respiratory.json` to load a QA scenario from `public/qa/`.

## Run the desktop app

```bash
npm install
npm run tauri:dev
```

## Verify

```bash
npm test
npm run build
cd src-tauri && cargo check
```

## Regulatory basis

Dose, DAC, ALI, air-immersion, contamination, and bioassay calculations follow 10 CFR 835 Appendices A, C, and D, plus the RPP-742 / HPP 9.1 worksheet methods. Calculation code lives in `src/calc/` and is covered by Vitest.
