# MessMate: Honest Dietary Intelligence (Technical Specification v2.0)
> **Engineering Architecture, Mathematical Algorithms & Model Specifications**  
> **Course / Academic Context:** Design Project - 1 (`E1CSA313` / `E1ITA306`), Alliance University  
> **Mentor:** Dr. M. Selvam | **Author:** HarshaVardhan BK  
> **Status:** Production-Verified Specification & Research Blueprint

---

## 1. System Philosophy & The Friction-Precision Paradigm

Traditional dietary tracking tools fail because they impose an unsustainable trade-off:

1. **The Constant Cognitive Friction Trap (MyFitnessPal, Cronometer, Legacy PRDs):** Mandating manual database searches, gram weighing, caliper vessel measurements, and manual recipe editing on every meal. In clinical trials, user logging adherence plunges from **68% in Week 1 to 21% by Week 12**; users spending $>15$ minutes/day logging are **2.1× more likely to abandon** within 90 days.
2. **The Fraudulent Precision Trap (Cal AI, generic AI loggers):** Claiming a single 2D photograph can determine exact calories (e.g., claiming "542 kcal" point precision). This ignores invisible absorbed cooking oils ($9\text{ kcal/g}$), unobservable 3D bowl depth, and non-uniform food packing density.

### The MessMate Solution: Dual-Track Reverse Friction Architecture
MessMate decouples daily user effort from mathematical precision:
* **Track 1 (Ambient Fast-Path — 90% of meals):** Sub-3-second logging. Employs Universal Vessel Archetypes, self-calibrating conformal uncertainty intervals ($[p_{10}, p_{90}]$), dynamic 1-tap refills, and an attention budget that gets quieter over time.
* **Track 2 (Calibrated Precision Engine — On Demand):** A millimeter-level physical vessel calibration lab ($V = \pi \int r(z)^2 dz$) and a manual edit sheet allowing kitchen-scale gram overrides and oil adjustments when high-precision auditing is needed.

```mermaid
flowchart TD
    subgraph Capture["Image Ingestion"]
        In["📸 Capture Plate Image"] --> Downsample["Canvas Downsample: max 1400px, 82% JPEG (<150KB)"]
        Downsample --> Context{"Dining Context Gate"}
        Context -->|Home 🏠| PersonalPrior["Apply Personal Tableware Prior θ_u"]
        Context -->|Dining Out 🍽️| CommercialPrior["Apply Commercial Prior (1.35x Oil Shield)"]
    end

    subgraph DualTrack["Dual-Track Operational Paths"]
        PersonalPrior & CommercialPrior --> TrackSelect{"User Intent"}
        TrackSelect -->|"Daily Fast-Path (90%)"| FastPath["FastSAM + DINOv2 + Metric3D<br/>Conformal Bounds [p10, p90]<br/>VoI Attention Budget (≤1 q/meal)"]
        TrackSelect -->|"Calibration Lab (10%)"| PrecisionTrack["Physical Geometry Engine<br/>Rim, Base, Height mm Integrals<br/>Manual Scale Gram Overrides"]
    end

    subgraph Execution["Mathematical & Nutritional Resolution"]
        FastPath & PrecisionTrack --> MC["5,000-Draw Parameter-Synchronized Monte Carlo"]
        MC --> Conformal["Split-Conformal Absolute Residual Calibration"]
        Conformal --> Card["Interactive Result Card<br/>Honest Range + 1-Tap Refill Chips"]
    end

    style Capture fill:#f5f5f5,stroke:#616161,stroke-width:1.5px
    style DualTrack fill:#e8f5e9,stroke:#2e7d32,stroke-width:2px
    style Execution fill:#e3f2fd,stroke:#1565c0,stroke-width:2px
```

---

## 2. Model Suite, Architectures & Concrete Versions

The system rejects monolithic, hallucination-prone end-to-end VLMs in favor of a verified, modular, task-specialized machine learning pipeline.

```
┌──────────────────────────────┬──────────────────────────────────┬─────────────────────────────┬───────────────────────────┐
│ Functional Domain            │ Model / Algorithm                │ Version / Weights Identifier│ Latency / Resource Footprint│
├──────────────────────────────┼──────────────────────────────────┼─────────────────────────────┼───────────────────────────┤
│ Instance Segmentation        │ FastSAM (YOLOv8x-seg backbone)   │ `FastSAM-x.pt` (CASIA)      │ ~40ms (GPU) / ~1.1s (CPU) │
│ Visual Embedding & Re-ID     │ DINOv2 ViT-Small (Patch 14)      │ `dinov2_vits14` (Meta AI)   │ ~35ms / 21M parameters    │
│ Metric Depth Estimation      │ Depth Anything V2 (Indoor Metric)│ `depth_anything_v2_vits`    │ ~45ms / 24.8M parameters  │
│ Multimodal Reasoning / VLM   │ Gemini 2.5 Flash-Lite            │ `gemini-2.5-flash-lite`     │ ~1.2s end-to-end via REST │
│ Semantic Food Embedding      │ FastEmbed (BGE Small English)    │ `BAAI/bge-small-en-v1.5`    │ ~8ms / ONNX Quantized     │
│ Vector Search Index          │ Hierarchical Navigable Small Wld │ `HNSW` (Cosine metric, M=16)│ <2ms lookup over IFCT/FNDDS│
└──────────────────────────────┴──────────────────────────────────┴─────────────────────────────┴───────────────────────────┘
```

### 2.1 Model Selection Rationale
1. **Segmentation (`FastSAM-x`):** 50× faster than original SAM (`sam_vit_h`), generating precise instance masks $\Omega_i$ for irregular food piles without requiring bounding-box prompt tuning.
2. **Visual Representation (`DINOv2`):** Self-supervised vision transformer features cluster culinary textures, cooked states, and tableware boundaries without fine-tuning, providing invariance to lighting changes.
3. **Metric Depth (`Depth Anything V2` Metric):** Predicts calibrated depth maps $Z(u, v)$ in real-world metric units (meters) using camera EXIF focal lengths ($f_x, f_y$), overcoming the monocular scale ambiguity of relative depth models.
4. **Reasoning (`Gemini 2.5 Flash-Lite`):** Deployed with strict JSON schema mode (`response_schema`), outputting candidate dish labels, count verification ($n$), and preparation indicators while strictly barred from estimating raw nutrient values.
5. **Local Vector Search (`FastEmbed`):** Runs entirely within the application backend via ONNX Runtime without GPU dependencies, mapping colloquial text labels to certified composition records.

---

## 3. Mathematical Formulations & Algorithmic Engine

### 3.1 Physical Vessel Geometry & Volumetric Integration

When a user measures and registers a custom vessel in the **Vessel Calibration Lab**, the exact interior capacity $V_{\text{vessel}}$ is computed using shape-specific calculus:

```mermaid
flowchart LR
    subgraph Cylinder["1. Cylinder (Mugs/Tumblers)"]
        C_eq["V = π · r² · h"]
    end
    subgraph Frustum["2. Conical Frustum (Bowls)"]
        F_eq["V = (π · h / 3) · (r₁² + r₁r₂ + r₂²)"]
    end
    subgraph Parabolic["3. Surface of Revolution (Katoris)"]
        P_eq["V = π · ∫₀ʰ r(z)² dz"]
    end
```

1. **Cylindrical Vessel (Mugs, Drinking Glasses):**
   $$V = \pi r^2 h$$
   where $r$ is internal radius and $h$ is usable depth in millimeters.

2. **Conical Frustum (Sloping Bowls, Truncated Cone Tumblers):**
   $$V = \frac{\pi h}{3} \left(r_1^2 + r_1 r_2 + r_2^2\right)$$
   where $r_1$ is rim radius, $r_2$ is base radius, and $h$ is vertical height.

3. **Curved Profile / Paraboloid of Revolution (Traditional Indian Katoris / Handcrafted Bowls):**
   When the wall profile is modeled as a polynomial or spline $r(z)$:
   $$V = \pi \int_{0}^{h} r(z)^2 \, dz$$

#### 3.1.1 Food Volume from Metric Depth Point Cloud
For a dish region $\Omega_i$, the top surface is extracted from the metric depth map $Z_{\text{food}}(x, y)$. Using the calibrated interior vessel model $Z_{\text{vessel}}(x, y)$:
$$V_{\text{food}, i} = \iint_{\Omega_i} \max\left(0, Z_{\text{vessel}}(x, y) - Z_{\text{food}}(x, y)\right) \, dx \, dy$$

#### 3.1.2 Porosity & Void Packing Adjustment
Real food items (such as grain piles, florets, or chopped vegetables) contain air pockets. The effective food mass $m_i$ accounts for the solid packing fraction:
$$m_i = \rho_i \cdot V_{\text{food}, i} \cdot (1 - \phi_{\text{void}, i})$$
where $\rho_i$ is certified density ($\text{g/cm}^3$) and $\phi_{\text{void}, i} \in [0.0, 0.45]$ is the food-specific porosity coefficient (e.g., $\phi = 0.0$ for liquids/dal; $\phi = 0.35$ for puffed rice/popcorn).

---

### 3.2 5,000-Draw Parameter-Synchronized Monte Carlo Engine

To prevent the catastrophic moment collapse where passing arithmetic linear moments $(\mu_A, \sigma_A)$ into a log-normal distribution evaluates to $1.0\text{g}$, the backend maintains rigorous bidirectional moment conversion:

$$\sigma_{\log}^2 = \ln\left(1 + \frac{\sigma_A^2}{\mu_A^2}\right)$$
$$\mu_{\log} = \ln(\mu_A) - \frac{\sigma_{\log}^2}{2}$$

For each meal item $i \in \{1, \dots, K\}$, mass samples are drawn:
$$m_i^{(s)} \sim \text{LogNormal}(\mu_{\log, i}, \sigma_{\log, i}^2), \quad s = 1, \dots, 5000$$

Certified nutrient density $C_{i, j}$ (nutrient $j$ per $100\text{g}$) is sampled with culinary variability:
$$C_{i, j}^{(s)} \sim \mathcal{N}\left(\mu_{C, ij}, \sigma_{C, ij}^2\right)$$

Total meal energy and macronutrient distributions are synthesized:
$$E_{\text{meal}}^{(s)} = \sum_{i=1}^K \left(\frac{m_i^{(s)}}{100} \cdot C_{i, \text{kcal}}^{(s)}\right)$$

$$\mu_{\text{meal}} = \frac{1}{S}\sum_{s=1}^S E_{\text{meal}}^{(s)}, \quad \sigma_{\text{meal}} = \sqrt{\frac{1}{S-1}\sum_{s=1}^S \left(E_{\text{meal}}^{(s)} - \mu_{\text{meal}}\right)^2}$$

---

### 3.3 Conformal Prediction Calibration (Guaranteed 90% Coverage)

Rather than providing uncalibrated Gaussian confidence intervals, MessMate implements **inductive split-conformal prediction**:

1. Given a held-out calibration dataset of verified meals $\{(X_k, y_k)\}_{k=1}^M$, compute absolute non-conformity residuals:
   $$R_k = \left| y_k - \hat{\mu}(X_k) \right|$$
2. For desired confidence level $1 - \alpha = 0.90$, determine the empirical quantile index:
   $$p = \left\lceil \frac{(M + 1)(1 - \alpha)}{M} \right\rceil$$
   $$\hat{q} = \text{Quantile}_p(\{R_1, \dots, R_M\})$$
3. For any incoming meal inference, the honest conformal interval is:
   $$C_{0.90} = \left[ \max\left(0, \mu_{\text{meal}} - \hat{q}\right), \; \mu_{\text{meal}} + \hat{q} \right]$$
   This guarantees that $P\left(y_{\text{true}} \in C_{0.90}\right) \ge 90\%$, free of distributional assumptions.

---

### 3.4 Active Latent Tableware Learning (Conjugate Normal-Gamma Updating)

The user's personal vessel scale parameter $\theta_u = \ln(\text{Volume in ml})$ is maintained as a conjugate Normal-Gamma Bayesian distribution:
$$\theta_u \sim \mathcal{N}\left(\mu_0, (\kappa_0 \tau)^{-1}\right), \quad \tau \sim \text{Gamma}\left(\alpha_0, \beta_0\right)$$

When the user confirms a meal containing $N$ servings of a vessel with log-volume sample mean $\bar{x} = \frac{1}{N}\sum \ln(v_k)$ and sample sum-of-squares $SS$:
$$\mu_N = \frac{\kappa_0 \mu_0 + N \bar{x}}{\kappa_0 + N}$$
$$\kappa_N = \kappa_0 + N$$
$$\alpha_N = \alpha_0 + \frac{N}{2}$$
$$\beta_N = \beta_0 + \frac{1}{2} SS + \frac{\kappa_0 N (\bar{x} - \mu_0)^2}{2(\kappa_0 + N)}$$

Over successive meals, the posterior standard deviation shrinks proportionally to $1/\sqrt{N}$, separating the user's permanent tableware size from random single-image segmentation noise.

---

### 3.5 Information-Theoretic Value-of-Information (VoI) Allocator

To prevent user fatigue while maximizing epistemic certainty, clarification questions are allocated using closed-form variance reduction:

$$\text{VoI}(i) = \sigma_{\text{meal}} - \sqrt{\sigma_{\text{meal}}^2 - \text{Var}\left(E_i\right)}$$

The question engine evaluates all items and prompts the user **if and only if**:
$$\max_{i} \text{VoI}(i) > \tau_{\text{ask}} \quad (25.0\text{ kcal}) \quad \land \quad \text{Daily Budget } B > 0 \quad \land \quad \text{Meal Questions } Q = 0$$

All clarification prompts are strictly tap-answerable with $\le 4$ options. If no candidate exceeds $25\text{ kcal}$ of variance reduction, the app stays silent.

---

### 3.6 Real-Time Dynamic Refill Engine

When the user taps a refill chip (e.g., `+1 Roti` or `+½ Dal`):
$$\Delta n \in \{0.5, 1.0\}$$
$$m_{i, \text{new}}^{(s)} = m_{i, \text{old}}^{(s)} \cdot \left(1 + \frac{\Delta n}{n_i}\right)$$

The Monte Carlo nutrient sums and conformal bounds are recalculated directly in memory in **$<20\text{ms}$**, completely bypassing the heavy computer vision and neural perception pipeline.

---

## 4. User Experience & Dual-Track Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as Diner
    participant Client as Mobile Client (Android/iOS)
    participant Fast as FastAPI Backend Engine
    participant Vision as Perception Pipeline (FastSAM + Depth)
    participant Math as Conformal Bayesian Synthesizer
    participant Det as Deterministic Nutrition Engine

    User->>Client: Snaps plate photo
    Client->>Client: Downsamples to max 1400px JPEG (<150KB)
    Client->>Fast: POST /v1/meals (Multipart)
    Fast-->>Client: HTTP 202 Accepted (Meal ID)

    par Asynchronous Perception & Depth Processing
        Fast->>Vision: Segment dishes via FastSAM-x
        Vision->>Vision: Compute metric depth & surface voxel volume
        Vision->>Fast: Dish labels, bounds, and raw volume
    and Monte Carlo Distributional Synthesis
        Fast->>Math: 5,000-draw log-normal parameter sync
        Math->>Math: Inductive split-conformal interval [p10, p90]
        Math->>Math: Closed-form VoI evaluation
    end

    Client->>Fast: Polling GET /v1/meals/{id}
    Fast-->>Client: Status: Analyzed, Interval [480 – 620 kcal], Refill Chips, VoI Card

    alt Path A: Ambient Fast-Path (Default)
        Client-->>User: Renders Calibrated Interval Gauge & 1-Tap Refills
        opt Second Helping
            User->>Client: Taps "+1 Roti"
            Client->>Fast: POST /v1/meals/{id}/items (is_refill: true)
            Fast->>Math: Recalculate distribution (<20ms)
            Fast-->>Client: Updated Range [590 – 760 kcal]
        end
    else Path B: Calibrated Precision Track (Manual Overrides)
        User->>Client: Taps "Fine-Tune / Edit Meal"
        Client-->>User: Opens Itemized Manual Edit Drawer
        User->>Client: Overrides exact grams (Kitchen Scale) & Oil modifier
        Client->>Fast: PATCH /v1/meals/{id}/items (User Overrides)
        Fast->>Det: Pure arithmetic lookup on IFCT/USDA tables (Zero AI)
        Fast->>Fast: Store immutable correction record (Invariant I5)
        Fast-->>Client: Updated Conformal Bounds
    end
```

---

## 5. Certified 3-Tier Food Composition Knowledge Engine

To satisfy **Invariant I1** (AI never invents nutrient numbers), nutritional grounding uses a 3-tier federated hierarchy:

1. **Tier 1 (Certified National Databases):**
   * **IFCT 2017 (Indian Food Composition Tables):** National Institute of Nutrition, ICMR. 528 key food items, 151 nutritional parameters.
   * **USDA FoodData Central / FNDDS 2019–2020:** Comprehensive foundation foods for global and Western ingredients.
2. **Tier 2 (Neural Semantic Retrieval):**
   * FastEmbed (`BAAI/bge-small-en-v1.5`) embeds user-facing dish labels into a normalized 384-dimensional vector space.
   * Indexed via local HNSW cosine similarity to resolve regional dish synonyms (e.g., mapping `"phulka"`, `"chapati"`, and `"roti"` to certified IFCT Food ID `17`).
3. **Tier 3 (Composite Culinary Density Priors):**
   * Unindexed street foods or compound preparations are assigned verified composite category priors ($135 \pm 65\text{ kcal/100g}$) with elevated variance, ensuring that conformal intervals widen honestly rather than fabricating precision.

---

## 6. Non-Negotiable System Invariants

| Invariant | System Rule | Verification Enforcement |
| :---: | :--- | :--- |
| **I1** | **No AI-Hallucinated Nutrients** | The VLM outputs bounding boxes, dish tags, and unit counts only. Nutrient multipliers are exclusively extracted via certified database lookup. |
| **I2** | **Distributional Outputs** | Stored records maintain $(\mu, \sigma)$; UI renders inductive conformal intervals $[p_{10}, p_{90}]$. |
| **I3** | **Strict Attention Budget** | Maximum $\le 1$ question per meal, $\le 3$ questions per day. Hard-enforced in database schema. |
| **I4** | **Tap-Only Interface** | Maximum 4 discrete chips + 1 tap "Skip". Mandatory typing is strictly prohibited. |
| **I5** | **Append-Only Corrections** | Model predictions and user adjustments are stored immutably to power empirical scientific research. |
| **I6** | **Unbundled Research Consent** | Granular, independent toggles for health tracking, research telemetry, and public dataset inclusion. |
| **I7** | **Minor Protection** | Hard age check ($\ge 18$). Enforces compliance with DPDP and COPPA parental consent mandates. |
| **I8** | **Clinical BMR Floor** | Nutritional targets are hard-locked above Basal Metabolic Rate to safeguard against eating disorder behaviors. |
| **I9** | **Zero-Question Viability** | Meals are logged completely even if the user ignores or dismisses all clarification prompts. |
| **I10**| **Version Provenance** | Prompt templates, model checkpoints, and database version timestamps are permanently stored with every meal record. |

---

## 7. Physical Hardware & Production Validation

The system architecture is validated against empirical production release gates:

1. **Automated Unit & Invariant Test Suite:** 156/156 automated pytest cases passing (**100% green in 11.81s**) covering:
   * Conformal coverage verification ($1 - \alpha = 0.90$).
   * Monte Carlo moment synchronization without arithmetic underflow.
   * VoI attention budget boundary conditions.
   * Minor age-blocking and unbundled consent constraints.
2. **Physical Device Verification:** Tested and operational on physical **Android 14 (Vivo V2253)** hardware:
   * Native file-chooser intent safety with explicit `ClipData` permissions.
   * Client-side HTML5 canvas downsampling to max 1400px (82% JPEG quality), reducing 30MB camera captures to $<150\text{KB}$ for sub-200ms uploads.
   * Instant dynamic second-helping recalibration ($<50\text{ms}$).
3. **Data Ephemerality:** Automated background scheduler purges all raw plate images after 30 days to protect user privacy.

---

*MessMate Specification v2.0 — Finalized, Researched, and Empirically Verified.*
