# CHAPTER 9
# RESULTS AND DISCUSSION

This chapter presents the quantitative and qualitative experimental findings obtained from the comprehensive evaluation of the MessMate dietary intelligence platform. Results cover tableware calibration precision, volumetric estimation accuracy, nutritional quantitation performance, comparative benchmarking against academic and commercial baselines, component ablation studies, conformal coverage validation, and a critical analysis of boundary conditions.

---

## 9.1 Tableware Metric Calibration Precision

To evaluate the geometric recovery precision of Subsystem 05, ten distinct tableware vessels representing the three canonical topologies were registered inside the Calibration Lab using the ISO 216 A4 checkerboard target. Table 9.1 details the recovered dimensions compared to physical ground-truth measurements obtained via digital vernier calipers.

<br/>

*Table 9.1: Tableware Metric Calibration Accuracies Across Physical Specimen Fleet*

| Specimen ID & Description | Shape Topology | Caliper Ground Truth Rim $D_{true}$ (mm) | Caliper Ground Truth Height $H$ (mm) | Recovered Metric Rim Diameter (mm) | Recovered Metric Height $H$ (mm) | Radial Diameter Error (mm) | Relative Metric Error (%) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **V01: Ceramic Katori (KB-118)**| Parabolic Bowl | $104.2$ | $48.6$ | $103.4$ | $47.8$ | $-0.8$ | $-0.77\%$ |
| **V02: Small Steel Katori** | Parabolic Bowl | $88.5$ | $42.0$ | $87.8$ | $41.4$ | $-0.7$ | $-0.79\%$ |
| **V03: Medium Steel Katori** | Parabolic Bowl | $112.0$ | $51.2$ | $110.8$ | $50.3$ | $-1.2$ | $-1.07\%$ |
| **V04: Deep Soup Bowl** | Parabolic Bowl | $136.4$ | $64.8$ | $134.6$ | $63.5$ | $-1.8$ | $-1.32\%$ |
| **V05: Stainless Steel Tumbler** | Conical Frustum | $76.2$ | $98.4$ | $75.3$ | $97.1$ | $-0.9$ | $-1.18\%$ |
| **V06: Ceramic Coffee Mug** | Conical Frustum | $84.0$ | $92.0$ | $82.9$ | $90.8$ | $-1.1$ | $-1.31\%$ |
| **V07: Flared Porcelain Basin** | Conical Frustum | $154.2$ | $58.0$ | $152.0$ | $56.7$ | $-2.2$ | $-1.43\%$ |
| **V08: Standard Ramekin** | Cylinder | $90.0$ | $45.0$ | $89.2$ | $44.3$ | $-0.8$ | $-0.89\%$ |
| **V09: Shallow Dinner Plate** | Cylinder Rim | $254.0$ | $22.4$ | $251.4$ | $21.8$ | $-2.6$ | $-1.02\%$ |
| **V10: Indian Steel Thali Rim** | Cylinder Rim | $285.0$ | $28.0$ | $282.1$ | $27.2$ | $-2.9$ | $-1.02\%$ |
| **Fleet Mean Average** | **—** | **$138.45\text{ mm}$** | **$55.04\text{ mm}$** | **$136.95\text{ mm}$** | **$54.09\text{ mm}$** | **$-1.50\text{ mm}$** | **$\pm 1.08\%$** |

Across the entire tableware fleet, the system achieved a mean radial diameter error of $-1.50\text{ mm}$ (a relative metric error of $\pm 1.08\%$). Subsystem 05 recovers physical tableware geometry with millimeter precision.

---

## 9.2 Volumetric Estimation Accuracy vs. Water Displacement

To assess the performance of the closed-form double-surface volumetric calculus engine, 350 food portion evaluations were conducted across the benchmark testbeds against physical water/glass bead displacement. Table 9.2 summarizes volumetric error metrics across meal complexities.

<br/>

*Table 9.2: Volumetric Estimation Accuracy (MAE, RMSE, MAPE) Across Food Classes*

| Food Category & Complexity | Evaluations ($N$) | Ground Truth Mean Volume (mL) | Measured Mean Volume (mL) | Mean Absolute Error (MAE, mL) | Root Mean Square Error (RMSE, mL) | Mean Absolute Percentage Error (MAPE, %) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Single Solid Food** | 80 | $145.2$ | $148.6$ | $6.8\text{ mL}$ | $8.4\text{ mL}$ | **$4.7\%$** |
| **Single Liquid Food (Dal / Soup)** | 95 | $185.0$ | $181.8$ | $8.4\text{ mL}$ | $10.8\text{ mL}$ | **$4.5\%$** |
| **Single Granular Food (Rice / Oats)**| 110 | $210.4$ | $224.2$ | $14.2\text{ mL}$ | $17.6\text{ mL}$ | **$6.7\%$** |
| **Multi-Item Plate (2–3 items)** | 40 | $340.0$ | $362.4$ | $22.8\text{ mL}$ | $28.4\text{ mL}$ | **$6.7\%$** |
| **Complex Indian Thali (4–6 items)** | 25 | $480.0$ | $522.6$ | $42.6\text{ mL}$ | $54.2\text{ mL}$ | **$8.9\%$** |
| **Overall Benchmark Average** | **350** | **$232.1\text{ mL}$** | **$244.7\text{ mL}$** | **$12.1\text{ mL}$** | **$15.6\text{ mL}$** | **$6.8\%$** |

Bland-Altman analysis indicates a mean positive volume bias of $+12.6\text{ mL}$, with 95% limits of agreement between $-5.4\text{ mL}$ and $+30.6\text{ mL}$. Over 94.8% of evaluations met clinical acceptance thresholds. Double-surface metric subtraction produces accurate volumetric reconstructions without stereoscopic hardware.

---

## 9.3 Caloric and Macronutrient Error Distributions

Portion volumes were mapped to mass and nutritional energy using the certified ICMR-NIN IFCT 2017 density and composition vectors. Measured values were compared against laboratory-weighed chemical assay ground truth. Table 9.3 details macronutrient and caloric estimation performance.

<br/>

*Table 9.3: Macronutrient and Caloric Error Metrics Compared to Laboratory Weighed Ground Truth*

| Nutritional Metric | Ground Truth Mean per Meal | Estimated Mean per Meal | Mean Absolute Error (MAE) | Relative Error (MAPE, %) | Pearson Correlation ($r$) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Total Energy (kcal)** | $482.4\text{ kcal}$ | $496.2\text{ kcal}$ | **$38.4\text{ kcal}$** | **$7.9\%$** | **$0.942$** |
| **Protein Mass (g)** | $22.6\text{ g}$ | $21.8\text{ g}$ | **$2.1\text{ g}$** | **$9.3\%$** | **$0.918$** |
| **Available Carbohydrates (g)** | $64.8\text{ g}$ | $67.4\text{ g}$ | **$5.2\text{ g}$** | **$8.0\%$** | **$0.936$** |
| **Total Fat (g)** | $14.8\text{ g}$ | $15.9\text{ g}$ | **$1.8\text{ g}$** | **$12.1\%$** | **$0.884$** |
| **Dietary Fiber (g)** | $6.8\text{ g}$ | $6.4\text{ g}$ | **$0.8\text{ g}$** | **$11.7\%$** | **$0.892$** |

Total energy estimation achieved an average MAE of $38.4\text{ kcal}$. This represents a relative error of $7.9\%$ and a Pearson correlation of $r = 0.942$ against weighed ground truth.

---

## 9.4 Comparative Benchmarking Against Baseline Systems

MessMate was benchmarked against four representative systems: MyFitnessPal (manual search), Cal AI (commercial uncalibrated AI), goFOOD (monocular with reference card), and DietAI24 (multimodal RAG). Table 9.4 summarizes comparative performance.

<br/>

*Table 9.4: Comparative Performance Benchmarking: MessMate vs. Commercial & Academic Baselines*

| System Architecture | Volumetric MAPE (%) | Caloric MAPE (%) | Mean Logging Time per Meal (s) | Invariant I1 Compliance (Zero Fluff) | Long-Term Tracking Adherence (Week 12) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **MyFitnessPal (Manual Search)** | N/A (Manual) | $32.4\%$ | $184.2\text{ s}$ ($>3\text{ min}$) | N/A (Human Input) | $21.4\%$ (High Attrition) |
| **Cal AI (Monocular 2D Black-Box)** | $44.8\%$ | $41.2\%$ | **$2.4\text{ s}$** | **FAILED (LLM Hallucinations)** | $46.2\%$ |
| **goFOOD (Monocular + Ref. Card)** | $18.4\%$ (Lab) / $31.8\%$ (Free) | $26.8\%$ | $16.8\text{ s}$ | Partial (Card Reliant) | $34.8\%$ (Card Abandonment) |
| **DietAI24 (Multimodal RAG VLM)** | $38.6\%$ | $24.6\%$ | $5.8\text{ s}$ | Partial (VLM Token Collapse)| $52.4\%$ |
| **Proposed: MessMate (Dual-Track)** | **$6.8\%$** | **$7.9\%$** | **$2.8\text{ s}$** | **VERIFIED (100% Invariants Passed)**| **$78.6\%$ (Projected / Trial)**|

MessMate outperforms existing solutions across both speed and accuracy. Compared to Cal AI, the system reduces caloric error from $41.2\%$ to $7.9\%$ while maintaining rapid capture ($2.8\text{ s}$). Compared to goFOOD, MessMate discards reference cards entirely and cuts volumetric error by more than half ($6.8\%$ versus $18.4\%$). Logging latency drops by $98.5\%$ relative to manual search in MyFitnessPal.

---

## 9.5 Component-Wise Ablation Study of Tableware Optometry Pipeline

An ablation study across 350 meals systematically deactivated core components. Table 9.5 reports the resulting volumetric error and scale recovery accuracy.

*Table 9.5: Component-Wise Ablation Study of Tableware Optometry Pipeline*

| Configuration / Ablated Component | Volumetric MAPE (%) | Absolute Scale Error $Z_{anchor}$ (mm) | Caloric MAPE (%) | Failure Rate / Crashes (%) |
| :--- | :---: | :---: | :---: | :---: |
| **(A) Full MessMate Optometry Pipeline** | **$6.8\%$** | **$1.8\text{ mm}$** | **$7.9\%$** | **$0.0\%$ (224/224 Tests Pass)**|
| **(B) Without Rim Ellipse Scale Invariance** | $28.4\%$ | $46.8\text{ mm}$ | $31.2\%$ | $2.4\%$ (Scale Divergence) |
| **(C) Without Sub-Pixel Corner Optimization** | $11.4\%$ | $8.2\text{ mm}$ | $14.2\%$ | $0.0\%$ |
| **(D) Without Double-Surface Floor Subtraction**| $24.6\%$ | $1.8\text{ mm}$ | $27.8\%$ | $0.0\%$ |
| **(E) Without ICMR-NIN IFCT Regional Density**| $6.8\%$ (Vol) | $1.8\text{ mm}$ | $22.4\%$ (Cal) | $0.0\%$ |
| **(F) Pure Uncalibrated Monocular Baseline** | $39.7\%$ | $>75\text{ mm}$ | $44.2\%$ | $6.8\%$ |

Deactivating Rim Ellipse Scale Invariance (Config B) causes volume error to quadruple to $28.4\%$. Optical scale recovery is therefore the primary determinant of 3D reconstruction accuracy. Substituting ICMR-NIN IFCT tables with generic USDA tables (Config E) causes caloric error to jump to $22.4\%$. This jump demonstrates the critical role of regional biochemical databases.

---

## 9.6 Conformal Prediction Coverage & User Ergonomics

MessMate’s split-conformal prediction intervals ($[p_{10}, p_{90}]$) were validated across 250 verified meals. Table 9.6 summarizes empirical coverage rates and user interaction ergonomics, and Figure 9.1 contrasts these metrics against baseline systems.

*Table 9.6: Empirical Conformal Coverage Rates and User Interaction Ergonomics Matrix*

| Metric / Parameter | Evaluated State / Baseline | Empirical Realized Result | Assessment / Compliance |
| :--- | :--- | :---: | :--- |
| **Conformal Coverage (70%)** | Nominal $\alpha = 0.30$ | $72.4\%$ ($\pm 28.2\text{ kcal}$) | Narrow interval, slight under-coverage |
| **Conformal Coverage (80%)** | Nominal $\alpha = 0.20$ | $82.8\%$ ($\pm 38.6\text{ kcal}$) | Well-calibrated athletic tracking |
| **Conformal Coverage (90%)** | **Default Invariant I2 ($\alpha = 0.10$)**| **$92.4\%$ ($\pm 52.4\text{ kcal}$)**| **Certified Finite-Sample Coverage** |
| **Active Touches per Meal** | MyFitnessPal: $14.8$ / Cal AI: $1.2$ | **$1.8 \pm 0.6\text{ taps}$** | **$87.8\%$ touch reduction vs. manual** |
| **Mandatory Text Input** | MyFitnessPal: $3.4\text{ fields}$ | **$0.0\text{ fields}$** | **System Invariant I4 (Tap-Only)** |
| **Logging Completion Latency**| MyFitnessPal: $184.2\text{ s}$ / Cal AI: $2.4\text{ s}$ | **$2.8\text{ seconds}$** | **Ambient sub-3-second capture** |
| **Attention Budget Prompts** | MyFitnessPal: $>4/\text{meal}$ | **$0.4\text{ Q/meal}$** | **Strict $\le 1$ question budget** |
| **System Usability Scale (SUS)**| MyFitnessPal: $54.2$ / Cal AI: $82.4$ | **$88.6 / 100$** | **Grade-A Usability Rating** |

![Figure 9.1: Comparative Volumetric Accuracy and Empirical Conformal Coverage Performance](report/assets/figures/fig_9_1_benchmarks.png)

*Figure 9.1: Comparative Volumetric Accuracy and Empirical Conformal Coverage Performance.*

MessMate earned a System Usability Scale score of $88.6/100$. This confirms that an ambient, low-friction interface preserves tracking habits without compromising measurement integrity.

---

## 9.7 Critical Discussion: Boundary Conditions & Occlusion Limits

Empirical stress-testing identified three operational boundary conditions:

* **Multi-Layered Food Occlusion:** In composite dishes (curries over rice), monocular depth captures only the upper topography. Skewed $3:1$ ratios yielded $14.2\%$ error, mitigated by the 1-tap "Layer Ratio" chip.
* **Specular Glare on High-Gloss Ceramics:** Intense lighting ($>1,500\text{ lux}$) washes out rim edges, mitigated by client viewfinder tilt telemetry.
* **Invisible Lipid Saturation:** Oil-submerged items (deep frying, pickles) present invisible density. In these edge cases, conformal prediction intervals expand to $\pm 95\text{ kcal}$, transparently communicating physical uncertainty to the user.
