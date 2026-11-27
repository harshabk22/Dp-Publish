# CHAPTER 6
# SYSTEM ARCHITECTURE & MATHEMATICAL MODELING

## 6.1 End-to-End System Topology

The MessMate platform is architected as an asynchronous, microservice-oriented dietary intelligence system designed to decouple high-friction photogrammetric calibration from rapid, ambient daily meal logging. Figure 6.1 illustrates the system topology. It details the client edge viewport, the API transport gateway, the parallel worker execution graph, the relational persistence layer, and the external nutritional database registries.

![Figure 6.1: End-to-End System Microservice Architecture and Asynchronous DAG Topology](report/assets/figures/fig_6_1_dag_architecture.png)

*Figure 6.1: End-to-End System Microservice Architecture and Asynchronous DAG Topology.*

---

## 6.2 Dual-Track Operational Decoupling

The primary architectural mechanism resolving the Friction-Precision Dilemma is the operational decoupling of user tracking into two mutually reinforcing tracks:

* **Track 1: Ambient Fast-Path (90% of Encounters):** Engineered for minimal interaction friction ($<3\text{ seconds}$ total user engagement). The user photographs their meal plate. The client verifies that the device pitch angle satisfies the optical invariant $35^\circ \le \theta \le 60^\circ$. If the user logs a meal at home, the engine activates their personal tableware prior ($\theta_u$). If the user logs a meal dining out, the engine applies a commercial oil shield ($1.35\times$ lipid multiplier). Caloric predictions are presented as honest conformal bounds ($[p_{10}, p_{90}]$) accompanied by dynamic one-tap refill chips. The interaction enforces an attention budget of $\le 1$ question per meal and $\le 3$ questions per day.
* **Track 2: Calibrated Precision Engine (10% of Encounters, On-Demand):** Invoked when registering new tableware or when a user demands clinical-grade validation. The user performs a one-time onboarding capture of their plate or bowl placed upon the ISO 216 A4 checkerboard calibrator target. The pipeline executes full photogrammetric pose recovery to measure the vessel’s metric diameter, shape classification, depth profile, and brim volume. In everyday logging, Track 2 operates passively: when DINOv2 recognizes a registered vessel, Track 1 instantly inherits Track 2's millimeter-level precision without requiring the user to handle calibration cards or kitchen scales.

![Figure 6.2: Decision Logic and Dining Context Gate for Ambient vs. Calibrated Processing](report/assets/figures/fig_6_2_decision_gate.png)

*Figure 6.2: Decision Logic and Dining Context Gate for Ambient vs. Calibrated Processing.*

---

## 6.3 Subsystem 05: Monocular Tableware Optometry

Subsystem 05 establishes the mathematical equations that transform uncalibrated 2D pixel coordinates into certified metric measurements.

### 6.3.1 Pinhole Camera Model and Perspective Projection

A standard smartphone camera is modeled as an idealized pinhole perspective projection system. Let a 3D world coordinate point be denoted as $\mathbf{P}_w = [X_w, Y_w, Z_w]^T \in \mathbb{R}^3$, and its corresponding 2D projection on the image sensor plane as $\mathbf{p} = [u, v]^T \in \mathbb{R}^2$ in homogeneous pixel coordinates $\mathbf{\tilde{p}} = [u, v, 1]^T$. The perspective transformation is governed by:

$$s \begin{bmatrix} u \\ v \\ 1 \end{bmatrix} = \mathbf{K} \begin{bmatrix} \mathbf{R} & \mathbf{t} \end{bmatrix} \begin{bmatrix} X_w \\ Y_w \\ Z_w \\ 1 \end{bmatrix}$$

where $s$ is an arbitrary projective scale factor, $\mathbf{R} \in SO(3)$ is the $3 \times 3$ orthonormal camera rotation matrix, $\mathbf{t} \in \mathbb{R}^3$ is the translation vector relating world coordinates to the camera frame, and $\mathbf{K}$ is the intrinsic camera calibration matrix:

$$\mathbf{K} = \begin{bmatrix} f_x & 0 & c_x \\ 0 & f_y & c_y \\ 0 & 0 & 1 \end{bmatrix}$$

In consumer smartphones lacking factory camera calibration matrices, focal length and principal points are normalized using the Camera & Imaging Products Association standard (CIPA DC-008). Given sensor width $W_{px}$, sensor height $H_{px}$, and the 35mm equivalent focal length $f_{35\text{mm}}$ extracted from EXIF metadata:

$$f_{px} = f_{35\text{mm}} \cdot \frac{\sqrt{W_{px}^2 + H_{px}^2}}{43.266615}, \quad c_x = \frac{W_{px}}{2.0}, \quad c_y = \frac{H_{px}}{2.0}$$

---

### 6.3.2 Sub-Pixel Checkerboard Corner Recovery & solvePnP Pose Recovery

During the one-time calibration routine, the user captures a photograph of the tableware placed upon the precision A4 calibrator card ($210.0\text{ mm} \times 297.0\text{ mm}$, $7 \times 9$ grid, 20.0 mm square pitch, 48 inner corners). The system executes sub-pixel corner detection using the Sector-Based Checkerboard Detector (`cv2.findChessboardCornersSB`):

$$\mathbf{p}^* = \arg\min_{\mathbf{p}} \sum_{\mathbf{q} \in \mathcal{N}(\mathbf{p})} \left( \nabla I(\mathbf{q})^T (\mathbf{q} - \mathbf{p}) \right)^2$$

With 48 sub-pixel 2D image coordinates $\{\mathbf{p}_i\}_{i=1}^{48}$ and known 3D planar object coordinates $\{\mathbf{P}_i\}_{i=1}^{48}$, the camera pose is recovered by solving the Perspective-n-Point problem via Levenberg-Marquardt optimization:

$$\min_{\mathbf{R}, \mathbf{t}} \sum_{i=1}^{48} \left\| \mathbf{p}_i - \pi\left(\mathbf{K} \left( \mathbf{R} \mathbf{P}_i + \mathbf{t} \right)\right) \right\|^2$$

From the converged extrinsic parameters $\mathbf{R} \in SO(3)$ and $\mathbf{t} = [t_x, t_y, t_z]^T$:
1. **Camera Distance:** $D_{\text{plane}} = t_z\text{ mm}$.
2. **Camera Optical Pitch Angle:** $\theta = \arccos(R_{33})$.
3. **Metric Scale Factor:** $S_{px/mm} = \frac{f_{px}}{D_{\text{plane}}}$.

---

### 6.3.3 Projective Invariance of Rim Ellipses Under Tilt

The central theoretical insight enabling cardless daily meal tracking is the **Projective Invariance of Tableware Rim Ellipses**. The vast majority of dining tableware items possess a circular planar rim of true physical diameter $D_{true}$. When a horizontal circle of diameter $D_{true}$ is viewed by a camera inclined at pitch angle $\theta$ ($35^\circ \le \theta \le 60^\circ$), its perspective projection forms an ellipse with major axis $d_{major}$ and minor axis $d_{minor}$.

Under perspective transformation:
1. **Major Axis Invariance:** The major axis $d_{major}$ is parallel to the camera sensor's horizontal chord and is strictly invariant to the tilt angle $\theta$:
   $$d_{major} = \frac{f_{px} \cdot D_{true}}{Z}$$
2. **Minor Axis Foreshortening:** The minor axis lies along the tilt gradient and undergoes foreshortening proportional to the cosine of the viewing angle:
   $$d_{minor} = d_{major} \cdot \cos(\theta) \implies \theta = \arccos\left(\frac{d_{minor}}{d_{major}}\right)$$
3. **Closed-Form Metric Distance Recovery:** Rearranging the major axis invariance equation provides the fundamental closed-form equation anchoring the metric scale of every subsequent meal photograph:
   $$Z_{anchor} = \frac{f_{px} \cdot D_{true}}{d_{major}}$$

Because $f_{px}$ is recovered from EXIF metadata and $D_{true}$ is a calibrated constant retrieved via DINOv2 visual Re-ID, calculating the pixel length $d_{major}$ of the bowl rim in a daily meal photograph immediately yields the exact metric distance $Z_{anchor}$ in millimeters without requiring an external reference card.

---

## 6.4 Volumetric Optometry via Double-Surface Depth Subtraction

Once the metric distance $Z_{anchor}$ is established, the system resolves net food volume through double-surface numerical depth integration.

<br/>

*Table 6.1: Analytical Volume Formulations for Standard Tableware Geometries*

| Shape Topology | Cross-Sectional Radial Function $r(z)$ | Analytical Capacity Integral $V_{cap}$ | Representative Tableware |
| :--- | :--- | :--- | :--- |
| **Parabolic Bowl** | $r(z) = R_{rim} \sqrt{\frac{z}{H}}$ | $V = \frac{1}{2} \pi R_{rim}^2 H$ | Indian Katori, Cereal Bowl, Soup Basin |
| **Conical Frustum** | $r(z) = R_{base} + (R_{rim} - R_{base}) \cdot (z / H)$ | $V = (\pi H / 3)(R_{rim}^2 + R_{rim}R_{base} + R_{base}^2)$ | Tumbler, Drinking Glass, Flared Bowl |
| **Truncated Cylinder** | $r(z) = R_{rim}$ | $V = \pi R_{rim}^2 H$ | Ramekin, Western Dinner Plate Rim |

Depth Anything V2 generates the inverse relative depth field $\tilde{D}(x, y)$. The affine transformation parameters $(\alpha, \beta)$ are solved via Huber loss regression against the tableware rim boundary points $\Omega_{rim}$. This calculation scales the field into absolute metric coordinates: $Z_{scene}(x, y)\text{ mm}$.

For each segmented food mask $\Omega_{k}$, the metric depth of the upper exposed food surface is $Z_{food}(u, v) = Z_{scene}(u, v)$. The unobservable container interior floor $Z_{bottom}(u, v)$ is evaluated from the calibrated tableware geometry:

$$Z_{bottom}(u, v) = Z_{anchor} + \left[ H - z_{floor}\left(r_{metric}(u, v)\right) \right] \cos(\theta)$$

Net food volume $V_{food}$ is the double integral of the vertical depth difference over the food support region $\Omega_{food}$:

$$V_{food} = \sum_{(u, v) \in \Omega_{food}} \max\left(0, \, Z_{bottom}(u, v) - Z_{food}(u, v)\right) \cdot \left( \frac{Z_{food}(u, v)}{f_{px}} \right)^2 \times 10^{-3}\text{ cm}^3$$

Net solid food volume is adjusted for internal voidage $\phi$: $V_{solid, k} = V_k \cdot (1 - \phi_k)$.

---

## 6.5 Conformal Prediction & Parameter-Synchronized Monte Carlo

To prevent deceptive point precision, MessMate models measurement uncertainty using a 5,000-draw parameter-synchronized Monte Carlo simulation coupled with distribution-free split-conformal prediction:

$$\tilde{V}_k^{(j)} = V_{food, k} \cdot \left(1 + \epsilon_Z^{(j)}\right)^2, \quad \epsilon_Z \sim \mathcal{N}\left(0, \, \sigma_{Z,rel}^2\right)$$

$$\tilde{m}_k^{(j)} = \tilde{\rho}_k^{(j)} \cdot \tilde{V}_k^{(j)} \cdot \left(1 - \tilde{\phi}_k^{(j)}\right)$$

$$\tilde{C}^{(j)} = \sum_{k=1}^K \tilde{m}_k^{(j)} \left( 4.0 \cdot P_k + 4.0 \cdot C_k + 9.0 \cdot F_k \cdot \tilde{\lambda}_{oil}^{(j)} \right)$$

Let non-conformity scores on a calibration set of $N=250$ verified meals be $E_i = \max(\hat{q}_{10}(X_i) - C_{true, i}, \; C_{true, i} - \hat{q}_{90}(X_i))$. Let $\hat{Q}_{1-\alpha}(E)$ denote the empirical $(1-\alpha)$-quantile. The certified conformal prediction interval is:

$$C_{new} \in \left[ \hat{q}_{10}(X_{new}) - \hat{Q}_{1-\alpha}(E), \; \hat{q}_{90}(X_{new}) + \hat{Q}_{1-\alpha}(E) \right]$$

guaranteeing finite-sample marginal coverage: $\mathbb{P}(C_{true, new} \in [\hat{p}_{10}, \hat{p}_{90}]) \ge 0.90$.

---

## 6.6 Cultural Nutrition Mapping: ICMR-NIN IFCT 2017 & USDA FDC

Once portion mass $m_k$ is resolved, the item is matched against the certified composition tables of the Indian Council of Medical Research – National Institute of Nutrition (ICMR-NIN IFCT 2017) and USDA FoodData Central.

<br/>

*Table 6.2: Deterministic Nutritional Density ($\rho$) and Macronutrient Vectors (ICMR-NIN IFCT 2017 / USDA FDC)*

| Food Item Code & Name | Primary Botanical / Culinary Category | Bulk Density $\rho$ ($\text{g/cm}^3$) | Moisture (g) | Protein (g) | Total Fat (g) | Available Carbs (g) | Dietary Fiber (g) | Energy (kcal) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **A001: Cooked Basmati Rice** | Cereals & Millets | $0.84 \pm 0.04$ | 68.2 | 2.6 | 0.4 | 28.1 | 1.4 | 129.0 |
| **A014: Roti / Chapati (Whole Wheat)**| Cereal Preparation | $0.72 \pm 0.05$ | 34.5 | 9.2 | 3.5 | 48.6 | 11.2 | 278.0 |
| **B005: Cooked Toor Dal (Pigeon Pea)** | Grain Legumes / Pulses | $1.02 \pm 0.02$ | 78.4 | 6.8 | 1.2 | 14.2 | 4.8 | 98.0 |
| **B012: Chana Masala (Chickpeas)** | Grain Legumes / Gravy | $0.94 \pm 0.03$ | 64.1 | 8.4 | 5.8 | 21.6 | 7.4 | 178.0 |
| **C008: Paneer (Indian Cottage Cheese)**| Dairy & Milk Products | $0.96 \pm 0.03$ | 52.3 | 18.8 | 21.4 | 3.2 | 0.0 | 289.0 |
| **D003: Palak Paneer (Spinach Gravy)** | Mixed Vegetable Preparation | $0.98 \pm 0.03$ | 76.5 | 7.2 | 11.8 | 5.4 | 3.6 | 162.0 |
| **D019: Mixed Vegetable Sabzi** | Cooked Vegetables | $0.78 \pm 0.05$ | 81.2 | 2.4 | 4.8 | 9.8 | 4.2 | 96.0 |
| **E002: Curd / Dahi (Whole Milk)** | Fermented Dairy | $1.03 \pm 0.01$ | 87.5 | 3.8 | 4.2 | 4.8 | 0.0 | 73.0 |
| **F001: Mustard / Sunflower Oil** | Fats & Cooking Oils | $0.92 \pm 0.01$ | 0.0 | 0.0 | 100.0 | 0.0 | 0.0 | 900.0 |

Deterministic nutrient vectors are evaluated via $\mathbf{N}_{item} = (\frac{m_k}{100.0}) \cdot \mathbf{N}_{table}[k]$, strictly enforcing **System Invariant I1**: zero nutrient quantities are generated via generative LLM token prediction; all numbers originate from certified chemical assay tables.
