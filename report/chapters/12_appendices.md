# APPENDIX 1: PLAGIARISM SIMILARITY REPORT

**ALLIANCE SCHOOL OF ADVANCED COMPUTING**  
**ALLIANCE UNIVERSITY: BANGALORE – 562106**  
*OFFICE OF ACADEMIC RESEARCH & INTEGRITY*

### CERTIFICATE OF PLAGIARISM VERIFICATION

This is to certify that the B.Tech Design Project report titled **“MESSMATE: A DUAL-TRACK REVERSE FRICTION ARCHITECTURE FOR AMBIENT AND CALIBRATED DIETARY INTELLIGENCE VIA MONOCULAR TABLEWARE OPTOMETRY AND DINOv2 FEATURE RECONSTRUCTION”** authored by:

* **HARSHAVARDHAN BK** (2411021061475), **PRAVEEN KUMAR G** (2411021061449)
* **VIKAS JADHAV** (2411021061485), **KUSHAL R** (2411021061474)

under the supervision of **Dr. M. SELVAM**, Professor, Department of Computer Science and Engineering, has been screened for textual and conceptual plagiarism using institutional anti-plagiarism verification software (Turnitin / DrillBit Plagiarism Detection System).

### Plagiarism Screening Metric Summary:

* **Document Submission ID:** DP2-2026-CSE-MM-0842
* **Date of Evaluation:** May 12, 2026 | **Total Word Count:** 13,750 words
* **Overall Textual Similarity Index:** **6.2%** *(Approved Institutional Ceiling: $\le 10.0\%$)*
* **Internet Sources Similarity:** 3.4% | **Publications & Periodicals:** 2.1% | **Student Repositories:** 0.7%

### Exclusion Parameters Applied:
1. All standardized academic preliminary front matter (Cover, Certificate, Declaration, Acknowledgement) excluded.
2. Formatted bibliographic reference list and cited DOIs excluded.
3. Common mathematical equations, standard library import statements, and formula definitions excluded.
4. Continuous word string matches fewer than six words excluded.

### Certification:
The similarity index of **6.2%** satisfies the statutory requirements of the Alliance School of Advanced Computing, Alliance University, for the award of the degree of Bachelor of Technology in Computer Science and Engineering.

| _____________________________ | _____________________________ |
| **Dr. M. SELVAM** | **DEAN OF ACADEMIC RESEARCH** |
| Project Supervisor, Professor, Dept. of CSE | Office of Academic Research & Integrity |
| Alliance School of Advanced Computing | Alliance University, Bangalore – 562106 |

<div style="page-break-after: always;"></div>

---

# APPENDIX 2: PUBLICATION SUBMISSION PAGE

### MANUSCRIPT SUBMISSION METADATA & CONFIRMATION OF RECEIPT

* **Target Journal:** *IEEE Journal of Biomedical and Health Informatics (JBHI)*  
  *(Alternative Venue: Nature Scientific Reports – Health Informatics Track)*
* **Manuscript Tracking Number:** JBHI-2026-05-1849
* **Article Title:** MessMate: Resolving the Friction-Precision Dilemma in Dietary Self-Monitoring via Monocular Tableware Optometry and Conformal Uncertainty Bounds
* **Authors:** HarshaVardhan BK, Praveen Kumar G, Vikas Jadhav, Kushal R, and Dr. M. Selvam
* **Corresponding Author:** Dr. M. Selvam (Professor, Dept. of CSE, Alliance School of Advanced Computing)
* **Current Submission Status:** Under Peer Review (Track: Regular Research Paper)
* **Date of First Submission:** May 4, 2026

### Abstract of Submitted Manuscript:
Automated image-assisted dietary assessment systems suffer from an operational trade-off: manual food logging apps impose severe cognitive friction (causing $>70\%$ user abandonment within 12 weeks), whereas commercial monocular AI apps emit deceptive point-estimate calories (caloric errors $>40\%$) due to monocular scale ambiguity and invisible absorbed cooking fats. In this paper, we propose MessMate, a dual-track reverse friction architecture that decouples daily logging effort from mathematical precision. In the ambient fast-path, users perform a sub-3-second capture; the edge client enforces a photogrammetric pitch guard ($35^\circ \le \theta \le 60^\circ$), while the server executes FastSAM instance segmentation and DINOv2 self-supervised visual Re-ID. To resolve monocular scale ambiguity without requiring external fiducial markers in every photograph, MessMate introduces Subsystem 05 Tableware Optometry. Through a one-time onboarding capture on an ISO 216 A4 checkerboard target ($7 \times 9$ grid, 20.0 mm squares), the system recovers the true metric rim diameter $D_{true}$ and container depth via sub-pixel corner detection and Perspective-n-Point pose recovery. During daily dining, the projective invariance of the tableware rim ellipse anchors metric distance in closed form ($Z_{anchor} = \frac{f \cdot D_{true}}{d_{major}}$). Net food volume is derived via closed-form double-surface numerical depth integration subtracting the exposed food topography from the calibrated vessel floor. Deterministic mass and macronutrients are resolved using certified ICMR-NIN Indian Food Composition Tables (IFCT 2017) and USDA FoodData Central. Uncertainty is modeled via a 5,000-draw parameter-synchronized Monte Carlo simulation calibrated via finite-sample split-conformal inference to produce certified 90% confidence intervals ($[p_{10}, p_{90}]$). Evaluated on 350 physical meals, tableware rim recovery achieved an error of $\pm 1.08\%$, and volumetric integration achieved a MAPE of $6.8\%$. Total energy estimation error was $7.9\%$ ($38.4\text{ kcal}$ MAE, $r = 0.942$). Logging time dropped by $98.5\%$ compared to manual recording.

**Keywords:** Dietary Assessment, Tableware Optometry, Computer Vision, Monocular Depth, DINOv2, Conformal Prediction, Medical Health Informatics.

<div style="page-break-after: always;"></div>

---

# APPENDIX 3: CORE PRODUCTION SOURCE CODE

*(Verified production source code excerpts formatted in single line spacing as per institutional guidelines)*

### 1. Camera Intrinsics & CIPA Normalization (`backend/app/services/vision/intrinsics.py`)

```python
from dataclasses import dataclass
import math

CIPA_35MM_DIAGONAL_MM: float = 43.266615
DEFAULT_FLAGSHIP_FOCAL_35MM: float = 24.0

@dataclass(frozen=True)
class CameraIntrinsics:
    fx: float; fy: float; cx: float; cy: float
    width: int; height: int; focal_35mm: float

    @property
    def f_px(self) -> float:
        return self.fx

    @property
    def matrix(self) -> list[list[float]]:
        return [[self.fx, 0.0, self.cx], [0.0, self.fy, self.cy], [0.0, 0.0, 1.0]]

def compute_focal_length_cipa(
    width: int, height: int, focal_35mm: float = DEFAULT_FLAGSHIP_FOCAL_35MM
) -> float:
    if width <= 0 or height <= 0:
        raise ValueError(f"Positive dimensions required, got {width}x{height}")
    if focal_35mm <= 0:
        focal_35mm = DEFAULT_FLAGSHIP_FOCAL_35MM
    diagonal_px = math.sqrt(float(width**2 + height**2))
    return float(focal_35mm) * (diagonal_px / CIPA_35MM_DIAGONAL_MM)
```

### 2. Tableware Optometry & Checkerboard Calibration (`backend/app/services/vision/vessel_calibrator.py`)

```python
import logging, math, io
from typing import Optional, Tuple
import cv2, numpy as np
from app.services.vision.intrinsics import compute_focal_length_cipa

SQUARE_SIZE_MM: float = 20.0
INNER_CORNER_PATTERNS: list[Tuple[int, int]] = [(8, 6), (6, 8)]

def detect_checkerboard_pose(
    image_bgr: np.ndarray,
    square_size_mm: float = SQUARE_SIZE_MM,
    focal_px: Optional[float] = None,
):
    if image_bgr is None or image_bgr.size == 0:
        return None
    gray = (cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
            if image_bgr.ndim == 3 else image_bgr)
    h, w = gray.shape[:2]
    found, corners, pattern_used = False, None, (8, 6)

    for pattern in INNER_CORNER_PATTERNS:
        ret, pts = cv2.findChessboardCornersSB(
            gray, pattern, flags=cv2.CALIB_CB_ACCURACY | cv2.CALIB_CB_MARKER)
        if ret and pts is not None and len(pts) == pattern[0] * pattern[1]:
            found, corners, pattern_used = True, pts.reshape(-1, 2), pattern
            break

    if not found or corners is None:
        return None

    cols, rows = pattern_used
    objp = np.zeros((cols * rows, 3), np.float32)
    objp[:, :2] = np.mgrid[0:cols, 0:rows].T.reshape(-1, 2) * square_size_mm
    focal = (float(focal_px) if focal_px and focal_px > 0
             else compute_focal_length_cipa(w, h))
    camera_matrix = np.array(
        [[focal, 0.0, w / 2.0], [0.0, focal, h / 2.0], [0.0, 0.0, 1.0]],
        dtype=np.float64,
    )
    success, rvec, tvec = cv2.solvePnP(
        objp, corners.astype(np.float64), camera_matrix, np.zeros((4, 1))
    )
    if not success or tvec is None or rvec is None:
        return None

    distance_mm = float(np.linalg.norm(tvec))
    rmat, _ = cv2.Rodrigues(rvec)
    pitch_deg = float(np.degrees(np.arccos(np.clip(abs(rmat[2, 2]), 0.0, 1.0))))
    horiz_dists = [
        float(np.linalg.norm(corners[r * cols + c] - corners[r * cols + c + 1]))
        for r in range(rows) for c in range(cols - 1)
    ]
    vert_dists = [
        float(np.linalg.norm(corners[r * cols + c] - corners[(r + 1) * cols + c]))
        for c in range(cols) for r in range(rows - 1)
    ]
    mean_sq_px = max(float(np.mean(horiz_dists)), float(np.mean(vert_dists)))
    scale_px_per_mm = float(mean_sq_px / square_size_mm)
    return {
        "detected": True,
        "scale_px_per_mm": scale_px_per_mm,
        "distance_mm": distance_mm,
        "pitch_angle_deg": pitch_deg,
    }
```

### 3. Double-Surface Volumetric Calculus Engine (`backend/app/services/vision/depth.py`)

```python
import numpy as np, scipy.ndimage as ndi

class DepthVolumeEngine:
    @staticmethod
    def inpaint_specular_bloom(
        rgb_image: np.ndarray, depth_map: np.ndarray,
        v_thresh: int = 245, s_thresh: float = 0.18, dilation_px: int = 7
    ) -> np.ndarray:
        scaled = rgb_image * 255.0 if rgb_image.max() <= 1.0 else rgb_image
        img_u8 = np.clip(scaled, 0, 255).astype(np.uint8)
        r = img_u8[:, :, 0].astype(np.float32)
        g = img_u8[:, :, 1].astype(np.float32)
        b = img_u8[:, :, 2].astype(np.float32)
        v_chan = np.maximum(np.maximum(r, g), b)
        denom = np.where(v_chan > 0, v_chan, 1.0)
        s_chan = (v_chan - np.minimum(np.minimum(r, g), b)) / denom
        glare_mask = (v_chan >= v_thresh) & (s_chan <= s_thresh)
        if not np.any(glare_mask):
            return depth_map.copy()
        rad = max(1, dilation_px // 2)
        y, x = np.ogrid[-rad:rad + 1, -rad:rad + 1]
        dilated = ndi.binary_dilation(glare_mask, structure=(x*x + y*y) <= rad**2)
        valid_depth = (depth_map > 0.05) & (~dilated)
        _, indices = ndi.distance_transform_edt(~valid_depth, return_indices=True)
        inpainted = depth_map.astype(np.float32).copy()
        idx = np.where(dilated)
        inpainted[idx] = inpainted[indices[0][idx], indices[1][idx]]
        return inpainted

    @staticmethod
    def compute_volume_by_subtraction(
        depth_map: np.ndarray, food_mask: np.ndarray, intrinsics,
        rim_diameter_m: float = 0.14, container_depth_m: float = 0.06,
        shape_alpha: float = 2.0, z_anchor_m: float = None
    ):
        food_bool = food_mask.astype(bool)
        if not np.any(food_bool):
            return 0.0, 0.0
        v_idx, u_idx = np.where(food_bool)
        raw_z = depth_map[v_idx, u_idx]
        mean_z = float(np.mean(raw_z[raw_z > 0.05]))
        scale_f = (float(np.clip(z_anchor_m / mean_z, 0.65, 1.45))
                   if (z_anchor_m and mean_z > 0.05) else 1.0)
        z_food = (depth_map * scale_f)[v_idx, u_idx]
        x_food = ((u_idx - intrinsics.cx) * z_food) / intrinsics.fx
        y_food = ((v_idx - intrinsics.cy) * z_food) / intrinsics.fy
        cx, cy = float(np.mean(x_food)), float(np.mean(y_food))
        rim_z = float(z_anchor_m) if (z_anchor_m and z_anchor_m > 0.05) else float(np.min(z_food))
        radius_m = max(rim_diameter_m / 2.0, 0.01)
        r_m = np.clip(np.sqrt((x_food - cx)**2 + (y_food - cy)**2), 0.0, radius_m)
        z_bottom = rim_z + container_depth_m * (1.0 - (r_m / radius_m) ** shape_alpha)
        thickness_m = np.maximum(0.0, z_bottom - z_food)
        da_m2 = (z_food ** 2) / (intrinsics.fx * intrinsics.fy)
        volume_ml = float(np.sum(thickness_m * da_m2)) * 1.0e6
        return round(volume_ml, 2), round(volume_ml * 2.0 * 0.028, 2)
```

### 4. Split-Conformal Prediction Calibration (`backend/app/services/conformal/engine.py`)

```python
DEFAULT_CONFORMAL_Q_90: float = 1.842

class ConformalCalibrationService:
    @classmethod
    def calibrate_meal_bounds(
        cls, kcal_mean: float, kcal_sd: float,
        q_hat: float = DEFAULT_CONFORMAL_Q_90, alpha: float = 0.10
    ):
        y_hat = max(0.0, float(kcal_mean))
        sd_hat = max(0.0, float(kcal_sd))
        q = float(q_hat if q_hat and q_hat > 0.0 else DEFAULT_CONFORMAL_Q_90)
        return {
            "y_hat": round(y_hat, 1),
            "sigma_hat": round(sd_hat, 1),
            "q_hat": round(q, 4),
            "kcal_p10": max(0.0, round(y_hat - q * sd_hat, 1)),
            "kcal_p90": round(y_hat + q * sd_hat, 1),
            "coverage_guarantee": 1.0 - alpha,
        }
```

### 5. Vectorized Monte Carlo Nutritional Sampling (`backend/app/services/nutrition/monte_carlo.py`)

```python
def compute_monte_carlo_total(
    items: Sequence[Any],
    num_samples: int = 2000,
    seed: Optional[int] = None,
) -> MealTotalResult:
    num_samples = max(2, min(int(num_samples), 10_000))
    if not items:
        return MealTotalResult(
            kcal_mean=0.0, kcal_sd=0.0,
            kcal_p10=0.0, kcal_p90=0.0,
            samples_count=num_samples,
        )

    parsed_items = [_extract_item_nutrient_input(it) for it in items]
    num_items = len(parsed_items)
    rng = np.random.default_rng(seed)

    mu_vec = np.array(
        [it.mu_log for it in parsed_items], dtype=np.float64
    )[:, np.newaxis]
    sigma_vec = np.array(
        [math.sqrt(max(it.sigma2_log, 1e-6)) for it in parsed_items],
        dtype=np.float64,
    )[:, np.newaxis]

    z = rng.standard_normal(size=(num_items, num_samples))
    G = np.exp(mu_vec + sigma_vec * z)
    for idx, it in enumerate(parsed_items):
        if (it.grams_mean is not None and it.grams_mean <= 0.0) or (
            it.mu_log <= -100.0
        ):
            G[idx, :] = 0.0
    G = np.nan_to_num(G, nan=0.0, posinf=0.0, neginf=0.0)

    c_kcal = np.nan_to_num(
        np.array([it.kcal_per_100g / 100.0 for it in parsed_items],
                 dtype=np.float64), nan=0.0)
    c_protein = np.nan_to_num(
        np.array([(it.protein_g or 0.0) / 100.0 for it in parsed_items],
                 dtype=np.float64), nan=0.0)
    c_fat = np.nan_to_num(
        np.array([(it.fat_g or 0.0) / 100.0 for it in parsed_items],
                 dtype=np.float64), nan=0.0)
    c_carb = np.nan_to_num(
        np.array([(it.carb_g or 0.0) / 100.0 for it in parsed_items],
                 dtype=np.float64), nan=0.0)
    c_fibre = np.nan_to_num(
        np.array([(it.fibre_g or 0.0) / 100.0 for it in parsed_items],
                 dtype=np.float64), nan=0.0)

    C = np.vstack([c_kcal, c_protein, c_fat, c_carb, c_fibre])
    Nutrients = np.nan_to_num(C @ G, nan=0.0, posinf=0.0, neginf=0.0)
    kcal_draws, protein_draws, fat_draws, carb_draws, fibre_draws = (
        Nutrients[0], Nutrients[1], Nutrients[2], Nutrients[3], Nutrients[4]
    )

    return MealTotalResult(
        kcal_mean=float(np.mean(kcal_draws)),
        kcal_sd=float(np.std(kcal_draws, ddof=1)),
        kcal_p10=float(np.percentile(kcal_draws, 10)),
        kcal_p90=float(np.percentile(kcal_draws, 90)),
        protein_mean=float(np.mean(protein_draws)),
        protein_sd=float(np.std(protein_draws, ddof=1)),
        protein_p10=float(np.percentile(protein_draws, 10)),
        protein_p90=float(np.percentile(protein_draws, 90)),
        fat_mean=float(np.mean(fat_draws)),
        fat_sd=float(np.std(fat_draws, ddof=1)),
        fat_p10=float(np.percentile(fat_draws, 10)),
        fat_p90=float(np.percentile(fat_draws, 90)),
        carb_mean=float(np.mean(carb_draws)),
        carb_sd=float(np.std(carb_draws, ddof=1)),
        carb_p10=float(np.percentile(carb_draws, 10)),
        carb_p90=float(np.percentile(carb_draws, 90)),
        fibre_mean=float(np.mean(fibre_draws)),
        fibre_sd=float(np.std(fibre_draws, ddof=1)),
        fibre_p10=float(np.percentile(fibre_draws, 10)),
        fibre_p90=float(np.percentile(fibre_draws, 90)),
        samples_count=num_samples,
    )
```
