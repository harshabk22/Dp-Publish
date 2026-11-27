# CHAPTER 5
# PROBLEM DEFINITION & PROPOSED RESEARCH METHODOLOGY

## 5.1 Problem Statement

To design and implement an end-to-end, privacy-preserving dietary intelligence platform that eliminates monocular projective scale ambiguity and mitigates long-term tracking attrition by coupling sub-three-second ambient meal logging with one-time tableware optometric calibration, closed-form double-surface volumetric calculus, and deterministic nutritional composition grounding.

---

## 5.2 Proposed Research Framework

The proposed research establishes **MessMate**, a full-stack dietary assessment system engineered to resolve the trade-off between user cognitive friction and nutritional quantitation precision. The methodology is structured across four interconnected research pillars:

1. **Photogrammetric Scale Anchoring via Subsystem 05 Tableware Optometry:** Rather than requiring users to place external calibration tokens adjacent to meal plates during everyday dining, the research anchors perspective scale to the user's permanent tableware fleet. During a one-time onboarding calibration phase, tableware is placed upon a standardized ISO 216 A4 checkerboard target ($7 \times 9$ grid, 20.0 mm square pitch). A computer vision pipeline applies sub-pixel corner extraction (`cv2.findChessboardCornersSB`), Perspective-n-Point pose recovery (`cv2.solvePnP`), and ellipse fitting (`cv2.fitEllipse`) to derive the vessel’s metric rim diameter ($D_{true}$ in mm), interior floor profile ($r(z)$), and analytical volume capacity ($V_{cap}$ in mL). During subsequent meal captures, the projective invariance of the circular rim ellipse under tilt allows the system to recover camera-to-plate distance in closed form:
   
   $$Z_{anchor} = \frac{f \cdot D_{true}}{d_{major}}$$
   
   where $f$ is the calibrated camera focal length and $d_{major}$ is the major axis of the observed rim ellipse in pixel space.

2. **Decoupled Perception and Closed-Form Volumetric Integration:** The vision perception layer decouples object segmentation from numerical computation. FastSAM (YOLOv8x-seg backbone) segments individual food instances in $\sim 40\text{ ms}$, while a Vision Transformer (DINOv2 ViT-Small/14) extracts 384-dimensional self-supervised feature embeddings to re-identify the tableware container against the user’s registered profile. Depth Anything V2 generates a dense metric depth map of the scene. Rather than relying on neural volume heuristics, the engine executes a double-surface numerical integral:
   
   $$V = \iint_{\Omega} \left[ Z_{bottom}(x, y) - Z_{food}(x, y) \right] dx \, dy$$
   
   where $Z_{food}(x,y)$ represents the exposed food surface topography and $Z_{bottom}(x,y)$ represents the known mathematical floor profile of the calibrated container.

3. **Deterministic Nutritional Mapping and Conformal Uncertainty Bounds:** The system maps segmented food instances to certified proximate composition vectors and physical bulk packing densities ($\rho$) derived from the Indian Council of Medical Research – National Institute of Nutrition (ICMR-NIN IFCT 2017) and USDA FoodData Central databases. To account for invisible absorbed fats, the system applies a 1.35x commercial oil multiplier when dining out. Caloric and macronutrient outputs are computed via a 5,000-draw parameter-synchronized Monte Carlo simulation yielding non-parametric, finite-sample split-conformal prediction intervals ($[p_{10}, p_{90}]$) with a guaranteed 90% marginal coverage rate.

4. **Human-Centered Dual-Track Mobile Client Architecture:** The mobile client (built in Flutter v3) implements a Dual-Track operational model. Track 1 (Ambient Fast-Path) enables sub-three-second meal logging with real-time accelerometer tilt guidance ($35^\circ \le \theta \le 60^\circ$) and enforces an attention budget capped at $\le 1$ clarifying question per meal. Track 2 (Calibrated Precision Engine) provides the multi-angle onboarding calibration lab and a digital kitchen-scale override sheet for high-precision clinical auditing.

![Figure 5.1: Methodological Pipeline for Monocular Tableware Optometry and Scale Recovery](report/assets/figures/fig_5_1_methodology.png)

*Figure 5.1: Methodological Pipeline for Monocular Tableware Optometry and Scale Recovery.*

---

## 5.3 Hardware Requirements & Testbed Specifications

The MessMate system was evaluated across a distributed testbed comprising a high-performance deep learning server node and physical mobile edge hardware. Table 5.1 specifies the cloud/server hardware configuration, and Table 5.2 outlines the edge mobile client testbed.

*Table 5.1: High-Performance Server Node Hardware Specifications*

| Hardware Subsystem | Specification Details | Operational Role in Pipeline |
| :--- | :--- | :--- |
| **Primary Processor (CPU)** | Intel Core i9-13900K (24 cores / 32 threads, up to 5.8 GHz) | Asynchronous DAG task orchestration, numerical integration |
| **System Memory (RAM)** | 64 GB DDR5-5600 MHz Dual-Channel | Large image tensor staging, SQLite WAL buffer pooling |
| **Graphics Accelerator (GPU)** | NVIDIA GeForce RTX 4090 (24 GB GDDR6X, 16,384 CUDA cores) | FastSAM segmentation, DINOv2 feature extraction, Depth V2 |
| **Storage Architecture** | 2 TB Samsung 990 Pro PCIe 4.0 NVMe SSD (7,450 MB/s read) | Low-latency SQLite database reads, image cache storage |
| **Target Cloud Node (OCI)** | Oracle Cloud Ampere A1 (4 OCPU ARM Neoverse-N1, 24 GB RAM) | Always-Free production deployment, Docker container host |

*Table 5.2: Edge Mobile Test Device Specifications (Vivo V2253 / Android 14)*

| Mobile Parameter | Hardware / Sensor Specification | Testing Significance |
| :--- | :--- | :--- |
| **Device Model & Manufacturer** | Vivo V2253 (Vivo Mobile Communication Co., Ltd.) | Target consumer testbed for Android mobile application |
| **Operating System** | Android 14 (Funtouch OS 14, API Level 34 / Target SDK 36) | Real-world validation of permissions and CameraX HAL |
| **System-on-Chip (SoC)** | MediaTek Dimensity 6020 (8-core, 2x Cortex-A76 @ 2.2 GHz) | Mid-range compute constraint validation |
| **Main Camera Sensor** | 50 MP, f/1.8 aperture, 26mm equivalent focal length | High-resolution image capture for checkerboard calibration |
| **Optical Configuration** | CIPA DC-008 standard ($f_{35\text{mm}} = 26.0\text{ mm}$, $W=6.4\text{ mm}$) | Parameter grounding for intrinsic matrix $\mathbf{K}$ |
| **Inertial Sensors** | 3-Axis MEMS Accelerometer + Gyroscope (100 Hz sampling) | Real-time viewport pitch angle calculation ($[35^\circ, 60^\circ]$) |

---

## 5.4 Software Architecture & Technology Stack

Table 5.3 summarizes the complete software technology stack deployed across the MessMate ecosystem.

*Table 5.3: Software Technology Stack, Libraries, and Runtimes*

| Domain Layer | Technology / Library | Version | Technical Function in MessMate |
| :--- | :--- | :--- | :--- |
| **Backend Framework** | FastAPI (ASGI / Starlette) | 0.110.0+ | High-throughput asynchronous REST API, OpenAPI 3.1 docs |
| **Server Runtime** | Python (CPython) | 3.11.8 | Core algorithmic execution, concurrency with asyncio |
| **ORM & Database** | SQLAlchemy / SQLite WAL | 2.0.28 | Dialect-agnostic relational models, append-only triggers |
| **Instance Segmentation** | FastSAM (CASIA / Ultralytics) | YOLOv8x-seg | Real-time zero-shot instance mask generation ($\sim 40\text{ ms}$) |
| **Visual Feature Re-ID** | Meta DINOv2 (Vision Transformer) | ViT-Small/14 | 384-dimensional self-supervised tableware Re-ID |
| **Monocular Depth** | Depth Anything V2 (Indoor Metric) | Metric-S | Dense metric depth gradient estimation ($Z_{food}$) |
| **Computer Vision Core** | OpenCV (Open Source Computer Vision) | 4.9.0.80 | Sub-pixel corner detection, solvePnP, ellipse fitting |
| **Numerical Computing** | NumPy / SciPy | 1.26.4 / 1.13.0 | Double-surface numerical integration, Monte Carlo simulation |
| **Mobile Client UI** | Flutter SDK (Google) | 3.24.0+ | Cross-platform reactive client, Material 3 design system |
| **Reverse Proxy & TLS** | Caddy Server | 2.8-alpine | Automatic Let's Encrypt TLS renewal, HTTP/2 & HTTP/3 ingress |
| **Container Platform** | Docker & Docker Compose | 26.0.0+ | Multi-stage ARM/x86 containerized microservice deployment |
| **Testing Harness** | Pytest / Pytest-Asyncio | 8.1.1 | 224-test automated unit and integration regression suite |
| **Nutrition Databases** | ICMR-NIN IFCT / USDA FDC | 2017 / 2024 | Certified chemical composition tables and bulk densities |
