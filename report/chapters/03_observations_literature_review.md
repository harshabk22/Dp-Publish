# CHAPTER 3
# OBSERVATIONS FROM LITERATURE REVIEW

This chapter synthesizes the core technical, mathematical, and behavioral insights extracted from the twenty peer-reviewed publications surveyed in Chapter 2. The observations are structured as detailed thematic points, accompanied by their direct contextual translation into the proposed MessMate system architecture.

---

## 3.1 Brief Description of Observations Made from the Papers

* **1. Maturity of Categorical Recognition vs. Volumetric Vulnerability:** Deep learning architectures achieve high classification accuracy ($>85\%$), but physical 3D volume reconstruction remains the primary failure mode. Over 80% of systems rely on crude bounding boxes or idealized primitives (spheres, cylinders); portion errors frequently exceed 35% (Dalakleidi et al., 2022; Wu et al., 2024).
* **2. Projective Scale Ambiguity in Monocular Imaging:** Monocular camera sensors discard metric scale during perspective projection (Shonkoff et al., 2023; Vedovelli et al., 2026). Without a physical scale constraint, an infinite family of object sizes produce identical pixel projections. This ambiguity propagates cubic errors into final volume calculations.
* **3. Token Regression Collapse and Quantitative Hallucinations in VLMs:** Frontier Vision-Language Models (GPT-4V, Gemini) fail on continuous scalar estimation (Romero-Tapiador et al., 2025; O'Hara et al., 2025). As proved by Vedovelli et al. (2026), autoregressive heads suffer from token regression collapse. They generate textual averages rather than physical volumes ($\pm 45\%$ error).
* **4. Ephemeral Reference Card Compliance Collapse:** External calibration cards (credit cards, checkerboards beside plates) fail in free-living settings (Papathanail et al., 2023). Users omit or refuse cards in social dining. In field trials, error surged from 18.4% in the lab to 31.8% in free-living environments.
* **5. Composition Database Disconnects on Regional Cuisines:** Systems rely on Western USDA tables lacking multi-ingredient composite dishes (Konstantakopoulos et al., 2023; Yan et al., 2025). Mapping regional items (dals, biryanis) to generic Western equivalents introduces $>50\%$ macronutrient error.
* **6. Invisibility of Absorbed Lipids and Cooking Oils:** Cooking oils ($9.0\text{ kcal/g}$) absorbed during sautéing are optically imperceptible to RGB sensors (Serra et al., 2026). Doubly Labeled Water trials show vision apps under-report daily intake by $>600\text{ kcal/day}$ primarily due to hidden culinary fats.
* **7. Cognitive Tracking Friction and Longitudinal Attrition:** Longitudinal trials (Moyen et al., 2022) prove adherence collapses from 68% in Week 1 to 21% by Week 12 as interaction latency increases. Systems must achieve sub-three-second daily logging to maintain habituation.
* **8. Efficacy of Double-Surface Volumetric Subtraction:** Inpatient RGB-D trials (Wang et al., 2026) confirm that subtracting exposed food surface depth from known container floor geometry achieves clinical volume accuracy (MAPE $< 5\%$). Adapting this to smartphones requires permanent tableware priors.

---

## 3.2 Contextual Use of the Observations in This Proposed Work

The eight observations establish the core engineering mechanisms of the MessMate platform:

1. **Decoupled Perception and Deterministic Calculation (Addressing Obs. 1 & 3):** MessMate enforces **System Invariant I1**: neural models are restricted to segmentation (FastSAM) and candidate extraction (DINOv2). All volumes, masses, and calories are computed deterministically via photogrammetric ray equations and certified chemical composition tables.
2. **Tableware Optometry as Permanent Scale Anchor (Addressing Obs. 2 & 4):** MessMate converts everyday tableware into a scale anchor. A one-time onboarding scan on an ISO 216 A4 target extracts metric rim diameter ($D_{true}$). During daily dining, the rim ellipse major axis anchors camera distance ($Z_{anchor} = \frac{f \cdot D_{true}}{d_{major}}$) with zero ongoing user friction.
3. **Double-Surface Metric Depth Subtraction Engine (Addressing Obs. 8):** MessMate reconstructs food surface topography via Depth Anything V2 and numerically subtracts the calibrated container floor model ($V = \iint [Z_{bottom}(x,y) - Z_{food}(x,y)] dx dy$). This calculation achieves high physical precision without active depth hardware.
4. **Integration of ICMR-NIN IFCT 2017 Tables (Addressing Obs. 5):** MessMate incorporates the official Indian Food Composition Tables. The database supplies certified chemical compositions, fiber values, and bulk packing densities for 528 traditional South Asian recipes.
5. **Commercial Oil Shielding & Conformal Bounds (Addressing Obs. 6):** When dining out, the system applies a 1.35x lipid absorption multiplier. Caloric predictions are presented as non-parametric conformal prediction intervals ($[p_{10}, p_{90}]$), transparently communicating physical uncertainty.
6. **Dual-Track Reverse Friction Architecture (Addressing Obs. 7):** Track 1 provides sub-three-second ambient logging with an attention budget capped at $\le 1$ question per meal, while Track 2 provides an on-demand calibration lab and manual override sheet for high-precision auditing.
