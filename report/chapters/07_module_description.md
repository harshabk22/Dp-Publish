# CHAPTER 7
# MODULE DESCRIPTION & DETAILED DESIGN

This chapter presents the software architecture and detailed design specifications of the eight modular subsystems comprising the MessMate dietary intelligence platform. Each module is documented with its operational interface, algorithmic logic, and error mitigation strategies.

---

## 7.1 Module 1: Pre-Capture Guidance & Telemetry Viewfinder

The Pre-Capture Guidance module operates directly on the mobile edge client to guarantee that photographs ingested by the backend pipeline adhere to optical and perspective requirements.

* **Functional Objective:** Enforce **System Invariant I1** by restricting camera optical pitch to the valid photogrammetric interval $[35.0^\circ, 60.0^\circ]$. This range guarantees adequate visibility of both the top food surface and the tableware rim ellipse while preventing extreme perspective foreshortening.
* **Sensor Fusion Engine:** Real-time readings from the device's three-axis MEMS accelerometer ($\mathbf{a} = [a_x, a_y, a_z]^T$) are sampled at 100 Hz. The pitch angle $\theta$ relative to the horizontal table plane is computed via:
  
  $$\theta = \arctan2\left(\sqrt{a_x^2 + a_y^2}, \; a_z\right) \times \frac{180^\circ}{\pi}$$

* **Reactive Viewfinder UI:** The camera viewfinder presents an interactive circular reticle with real-time chromatic feedback:
  * Amber Out-of-Bounds State ($\theta < 35^\circ$ or $\theta > 60^\circ$): Shutter is disabled, and an on-screen toast guides the user ("Tilt phone between 35° and 60°").
  * Emerald In-Bounds State ($35^\circ \le \theta \le 60^\circ$): Reticle pulses in Emerald Vitality (`#006948`), and the shutter button unlocks.
* **Edge Pre-Flight Canvas Normalization:** Prior to network serialization, the client downsamples raw captures on an off-screen HTML5/Skia canvas. Restricting dimensions to 1400 pixels at 82% JPEG quality produces a small payload ($<150\text{ KB}$) and prevents cellular upload bottlenecks.

---

## 7.2 Module 2: A4 Target Calibration State Machine

Module 2 handles the one-time registration of user tableware inside the Calibration Lab. It guides the user through a multi-angle state progression to capture complete container geometry.

* **Functional Objective:** Establish ground-truth physical metrics for every vessel in the user's fleet: true rim diameter $D_{true}$, base diameter $D_{base}$, height $H$, shape topology, and maximum volumetric capacity $V_{cap}$.
* **State Progression Machine:** The lifecycle of a vessel is governed by four explicit relational states enforced by database constraints (`ck_vessels_calibration_status`):
  1. `pending_angle_1`: Initial seed view. User photographs the empty vessel centered upon the A4 checkerboard card from an overhead perspective ($50^\circ - 60^\circ$). The system computes $D_{true}$ and focal length $f_{px}$.
  2. `pending_angle_2`: Tilted perspective view ($40^\circ - 45^\circ$). The system verifies rim ellipse eccentricity and fits interior wall taper ($R_{base} / R_{rim}$).
  3. `pending_angle_3`: Low-angle profile view ($15^\circ - 25^\circ$). The system extracts vertical wall height $H$ relative to the checkerboard baseline.
  4. `calibrated`: State transition completed. The system generates an analytical domain model, computes brim volume $V_{cap}$, assigns an optometric confidence score (e.g., 0.99), and extracts a 384-dimensional DINOv2 visual embedding.
* **Corrupted Image Rejection:** Unparseable or blurry images returning zero checkerboard corners fail immediately. The engine sets success=False, assigns confidence_score=0.0, and returns an explicit HTTP 400 response with corrective guidance. This strict rejection prevents invalid registrations.

<br/>

*Table 7.1: Tableware Shape Topology Constraints and Validation Rules*

| Topology Code | Mathematical Requirement | Cross-Sectional Geometry | Allowed Error Margin |
| :--- | :--- | :--- | :---: |
| `parabolic` | $R_{base} = 0$, $r(z) = R_{rim} \sqrt{z/H}$ | Parabolic dish, curved base | $\pm 3.0\text{ mm}$ |
| `conical_frustum` | $0 < R_{base} < R_{rim}$, linear taper | Truncated cone, flared sides | $\pm 2.5\text{ mm}$ |
| `cylinder` | $R_{base} = R_{rim} \pm 1.5\text{ mm}$ | Vertical sidewalls, constant radius | $\pm 2.0\text{ mm}$ |

---

## 7.3 Module 3: Fast-Path Segmentation & DINOv2 Embedding

Module 3 constitutes the primary visual perception engine executing on the backend GPU worker during daily meal logging.

* **Real-Time Instance Segmentation (FastSAM):** The ingested meal image is processed through FastSAM (YOLOv8x-seg backbone, CASIA weights). FastSAM executes high-speed instance segmentation across the entire image in $\sim 40\text{ ms}$ on an RTX 4090 GPU (compared to $\sim 900\text{ ms}$ for standard Segment Anything Model ViT-H). The model produces binary segmentation masks $\{\mathbf{M}_k\}_{k=1}^K$ isolating individual food components and the surrounding plate rim.
* **Self-Supervised Visual Feature Extraction (Meta DINOv2):** In parallel, the image is passed into DINOv2 (ViT-Small/14, 21M parameters, patch size $14 \times 14$). DINOv2 produces dense, self-supervised patch tokens that exhibit extraordinary invariance to lighting shifts, camera distance, and partial occlusions: $\mathbf{F}_{img} = \text{DINOv2}(I) \in \mathbb{R}^{B \times N_{patches} \times 384}$.
* **Tableware Region Pooling:** The plate region mask $\mathbf{M}_{rim}$ extracted by FastSAM isolates vessel pixels for spatial average pooling over DINOv2 patch tokens. This produces a normalized 384-dimensional embedding vector $\mathbf{e}_{vessel} \in \mathbb{R}^{384}$ that encodes the ceramic glaze, texture, and color of the container.

---

## 7.4 Module 4: Tableware Re-Identification Engine

Module 4 matches the visual and geometric signatures extracted from a daily meal capture against the user's registered tableware fleet.

* **Two-Stage Multi-Modal Association:**
  1. *Stage 1 (Geometric Compatibility Filter):* The system extracts the candidate rim ellipse from the image. Candidate vessels whose calibrated rim aspect ratio or diameter deviates by more than $\pm 25\%$ from the observed major axis $d_{major}$ at the measured distance are immediately pruned.
  2. *Stage 2 (Cosine Feature Similarity):* For remaining candidates, the cosine similarity between the observed embedding $\mathbf{e}_{vessel}$ and registered vessel embeddings $\{\mathbf{e}_{registered, j}\}$ is evaluated:
     
     $$\text{Sim}(\mathbf{e}_{vessel}, \mathbf{e}_{registered, j}) = \frac{\mathbf{e}_{vessel} \cdot \mathbf{e}_{registered, j}}{\|\mathbf{e}_{vessel}\| \|\mathbf{e}_{registered, j}\|}$$

* **Association Thresholding:** A candidate vessel is positively re-identified if $\text{Sim} \ge 0.85$. If similarity falls in the ambiguous range $[0.70, 0.85)$, the mobile client prompts the user via a single 1-tap chip selector ("Eating from your White Ceramic Bowl?").
* **Cardless Metric Scale Locking:** When Re-ID succeeds, the system retrieves the vessel's calibrated rim diameter $D_{true}$ and depth profile $r(z)$ from local storage. This immediately fixes the scene's metric scale anchor: $Z_{anchor} = \frac{f_{px} \cdot D_{true}}{d_{major}}$.

---

## 7.5 Module 5: Double-Surface Volumetric Calculus Engine

Module 5 executes the mathematical volume integration that transforms 2D segmentation masks into cubic centimeters.

* **Metric Depth Field Construction:** Depth Anything V2 generates an inverse relative depth field $\tilde{D}(x, y)$. The engine solves affine calibration parameters $(\alpha, \beta)$ through Huber loss regression against rim points $\Omega_{rim}$. This maps relative disparities into absolute metric coordinates: $Z_{scene}(x, y)\text{ mm}$.
* **Container Interior Surface Reconstruction:** Using the matched vessel profile $r(z)$ and the 3D pose of the container rim plane recovered from the ellipse aspect ratio, the engine reconstructs the underlying floor surface $Z_{bottom}(x, y)$ beneath the food.
* **Numerical Pixel Integration:** For each segmented food mask $\Omega_{k}$, the discrete volume summation is evaluated:
  
  $$V_k = \sum_{(u, v) \in \Omega_k} \max\left(0, \; Z_{bottom}(u, v) - Z_{food}(u, v)\right) \cdot \left( \frac{Z_{food}(u, v)}{f_{px}} \right)^2 \times 10^{-3}\text{ cm}^3$$

* **Voidage Correction:** Liquid foods (dal, soup, yogurt) exhibit an internal porosity $\phi = 0.0$. Granular foods (cooked rice, puffed grains, salad greens) exhibit packing voidage $\phi \in [0.15, 0.35]$. Net solid food volume is adjusted as $V_{solid, k} = V_k \cdot (1 - \phi_k)$.

---

## 7.6 Module 6: Deterministic Nutritional Density Vector Engine

Module 6 translates physical food volumes into deterministic macronutrient and caloric values.

* **Three-Tier Zero-Hallucination Food Matching:**
  * Tier 1: Exact string match against verified ICMR-NIN IFCT 2017 and USDA FoodData Central primary keys.
  * Tier 2: Normalized Levenshtein distance matching against standardized culinary synonyms (similarity threshold $\ge 0.88$).
  * Tier 3: Neural vector search via FastEmbed (BGE-small-en-v1.5) over pre-indexed chemical composition descriptions.
* **Mass Determination:** Net food mass is evaluated via $m_k = \rho_k \cdot V_{solid, k}$, where $\rho_k$ is the certified bulk density ($\text{g/cm}^3$) retrieved from Table 6.2.
* **Macronutrient Vector Scaling:** Proximate composition components (protein $P_k$, carbohydrate $C_k$, fat $F_k$, dietary fiber $Fib_k$) are scaled linearly per gram of mass: $\mathbf{N}_k = (\frac{m_k}{100.0}) \mathbf{N}_{table}[k]$. If dining context equals "Commercial / Dining Out", the fat component is augmented: $F_{k, final} = F_k \times 1.35$. Total caloric energy is evaluated deterministically via Atwater factors: $\text{Energy (kcal)} = 4.0 \cdot P_{total} + 4.0 \cdot C_{total} + 9.0 \cdot F_{total}$.

---

## 7.7 Module 7: Cross-Platform Mobile Client (Flutter v3)

The mobile client is engineered in Flutter v3 (Dart 3.5) using the Provider reactive state management pattern.

* **Repository Architecture:** The client delegates all network and caching operations to a centralized `ApiClient`. The client manages JWT authentication tokens, dynamic host resolution (ADB reverse tunnel `127.0.0.1:8000`, local Wi-Fi LAN, cloud domain), and offline persistence via `shared_preferences` and SQLite.
* **Four-State Asynchronous Lifecycle (`vessels_screen.dart`):** In compliance with S-tier production standards, the tableware management interface implements an explicit four-state reactive lifecycle:
  1. *Unhydrated State:* Component initialization and controller instantiation.
  2. *Hydrating / Loading State:* Non-blocking query (`GET /api/v1/vessels`) displaying animated shimmer skeleton cards without freezing the UI thread.
  3. *Hydrated Success State:* Displays registered tableware cards complete with volume capacities, optometric confidence badges (e.g., "97% precision / ±3.8% error"), and calibration states.
  4. *Error / Fallback State:* Displays an informative failure card with network diagnostic hints, offline caching warnings, and an instant retry callback.
* **One-Tap Interaction Budget:** The meal result review card strictly bounds user effort. If ambiguities exist regarding food identity or portion size, the interface renders a maximum of four tap-only chips, completely eliminating keyboard typing during daily logging.

---

## 7.8 Module 8: Asynchronous DAG Backend & Cloud Infrastructure

The server infrastructure is built on FastAPI (Python 3.11) and deployed within containerized cloud pods.

* **Asynchronous DAG Worker Execution (`meal_pipeline.py`):** The backend distributes meal analysis via `asyncio.gather`. Independent perception tasks run concurrently to meet our sub-450 ms latency threshold:
  * Branch 1: Local CV Worker (CIPA camera intrinsics recovery, rim ellipse fitting, DINOv2 Re-ID feature extraction).
  * Branch 2: Cloud Multimodal Worker (Gemini 2.5 Flash-Lite semantic candidate verification, strictly obeying Invariant I1).
  * Branch 3: Context Pre-Fetch (Redis query for user tableware priors and daily question budget).
* **Database Models & Dialect-Agnostic Types (`backend/app/models/`):** The persistence layer defines 14 relational SQLAlchemy entities (`User`, `Profile`, `Vessel`, `Meal`, `MealItem`, `ModelRun`, `DailyBudget`). Dialect shims provide cross-compatibility across SQLite (development) and PostgreSQL (production).
* **Append-Only Immutability Triggers (Invariant I5):** Database triggers (`triggers.py`) enforce statement-level security: any `UPDATE` or `DELETE` executed against user corrections or model runs is blocked and redirected to append-only audit tables.
* **Oracle Cloud Infrastructure (OCI) & Caddy Ingress:** The production environment runs on an OCI Ampere A1 Compute instance (4 OCPU ARM Neoverse-N1, 24 GB RAM) managed via `docker-compose.prod.yml`. Caddy v2.8 terminates TLS and manages reverse proxy routing for HTTP/2 and HTTP/3 QUIC traffic.

<br/>

*Table 7.2: System Invariant Enforcement Matrix (Invariants I1 through I10)*

| Invariant | System Rule | Technical Enforcement Mechanism | Pass Criterion |
| :---: | :--- | :--- | :--- |
| **I1** | Zero VLM Calorie Hallucination | Model isolation: VLM only emits semantic tags; numerical math is closed-form | Zero nutrient numbers from LLM output |
| **I2** | Conformal Uncertainty Coverage | Split-conformal calibration on held-out testbed ($[p_{10}, p_{90}]$) | Empirical coverage $\ge 90.0\%$ |
| **I3** | Attention Budget Limitation | Daily question allocator tracking counter in Redis / SQLite | $\le 1$ question/meal, $\le 3$ questions/day |
| **I4** | Tap-Only Interaction | Mobile UI widget structure renders only categorical chips | Zero mandatory text input fields |
| **I5** | Append-Only Correction Audit | Relational database `BEFORE UPDATE/DELETE` triggers | Zero destructive edits on history |
| **I6** | Unbundled Data Consent | Granular boolean flags in `Consent` entity | Independent toggles for analytics |
| **I7** | Minor Protection Guardrail | Birthdate verification gate during profile onboarding | Immediate block if age $< 18$ years |
| **I8** | Non-Shaming Metabolic Floor | Mifflin-St Jeor BMR floor enforcement in daily targets | Zero target budgets below BMR |
| **I9** | Zero-Question Usability | Default median fallbacks for all uncertain attributes | App functions with 0 user responses |
| **I10**| ModelRun Provenance Tracking | Persistent foreign-key linking of weights and git commit | Complete auditable calculation trace |
