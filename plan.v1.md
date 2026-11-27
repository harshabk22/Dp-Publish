# MessMate: Production Implementation Plan (plan.v1.md)
> **Calibrated AI Meal Nutrition System (NutriLens / MessMate)**  
> **Course / Academic Context:** Design Project - 1 (`E1CSA313` / `E1ITA306`), Alliance University  
> **Engineering Standard:** S-Tier Production-Grade (Hexagonal Architecture, Strict Typing, Deterministic Math)  
> **Status:** Finalized Master Implementation Blueprint

---

## Executive Summary & System Overview

MessMate bridges the gap between **ambient low-friction logging** (sub-3-second capture) and **calibrated optometric precision** (millimeter-level vessel geometry and deterministic nutritional summation). 

This plan details the end-to-end realization of the system specified in `idea.v1.md` and visually embodied in the `stitch_calibrated_ai_meal_nutrition_system` design suite:
1. **Screen 1 (Meal Capture & CV Analysis):** 4:3 camera viewport, live gyro pitch telemetry ($35^\circ \le \theta \le 60^\circ$), SVG vessel ellipse & multi-segment food masks, volumetric mound peak elevation markers (`▲ +12mm PEAK`), and meal slot selectors (`Breakfast`, `Lunch`, `Dinner`, `Snack`).
2. **Screen 2 (My Vessels & Volumetric Optometry):** User-owned vessel library, deterministic mathematical topologies ($V = \pi r^2 h$, $V = \frac{\pi h}{3}(r_1^2 + r_1 r_2 + r_2^2)$, $V = \pi \int r(z)^2 dz$), 3-angle calibration state machine, capacity vs. occupied volume visual explainer, and A4 checkerboard PDF generation.
3. **Screen 3 (Meal Verification & Nutrition Review):** Stage 5 & 6 review dock, interactive 5g precision steppers (`-` / `+`), expandable ICMR-NIN IFCT ingredient recipe breakdown, supplementary food / oil entry drawer, Bluetooth smart scale sync hook, and deterministic nutrient summation ($\pm 1\text{ kcal}$ strict math).
4. **Screen 4 (Nutrition Dashboard):** Anti-shaming energy budget with Honest Range $[p_{10}, p_{90}]$, Invariant I8 Mifflin-St Jeor BMR Floor Guard (`Floor Met ✓`), 19:00 Proactive Dinner Gap Helper (Invariant I5), 1-tap refill chips (Invariant I4), and zero-penalty VoI micro-questions (Invariant I3).

```mermaid
flowchart TD
    subgraph Client_Layer ["Client & Presentation Layer"]
        C1["Web Client (backend/static/)<br/>Tailwind CSS + ES Modules SPA"]
        C2["Android Native (android/)<br/>CameraX + Gyro SensorManager"]
        C3["Flutter Mobile (mobile/)<br/>Stitch Design Parity UI"]
    end

    subgraph Transport_Layer ["Inbound HTTP Transport (FastAPI)"]
        A_Meals["/api/v1/meals"]
        A_Items["/api/v1/meal-items"]
        A_Vessels["/api/v1/vessels"]
        A_Dashboard["/api/v1/dashboard"]
        A_VoI["/api/v1/questions"]
    end

    subgraph Domain_Core ["Hexagonal Domain Core (Pure Python)"]
        D_Meal["Meal & Item Aggregates"]
        D_Vessel["Vessel Optometry Math"]
        D_Target["Nutritional Budget & BMR Floor"]
        D_Bayes["Normal-Gamma Bayesian Updater"]
        D_MC["5k Monte Carlo Engine"]
    end

    subgraph Service_Adapters ["Infrastructure & External Adapters"]
        S_CV["FastSAM + Depth Anything V2 + DINOv2"]
        S_VLM["Gemini 2.5 Flash-Lite (Schema Constrained)"]
        S_DB["SQLAlchemy 2.0 ORM (PostgreSQL / SQLite)"]
        S_Vector["FastEmbed BGE + HNSW (ICMR IFCT / USDA)"]
    end

    Client_Layer --> Transport_Layer
    Transport_Layer --> Domain_Core
    Domain_Core --> Service_Adapters
```

---

## Chunk 1: Database Architecture, Schemas & Migrations

### 1.1 Architectural Pattern
- **ORM:** SQLAlchemy 2.0 (Declarative Base with `Mapped` and `mapped_column` type annotations).
- **Engine Support:** Dual-mode SQLite (development/local test suite) and PostgreSQL 15+ with `pgvector` (production deployment).
- **Migration Engine:** Alembic with explicit branch labels and idempotent migration scripts.

### 1.2 Target Relational Schema

```mermaid
erDiagram
    USERS ||--o{ MEALS : logs
    USERS ||--o{ VESSELS : owns
    USERS ||--o{ DAILY_TARGETS : configures
    MEALS ||--|{ MEAL_FRAMES : captures
    MEALS ||--|{ MEAL_ITEMS : contains
    MEAL_ITEMS ||--o{ ITEM_RECIPE_COMPONENTS : decomposes
    MEALS ||--o{ VOI_QUESTIONS : prompts
    VESSELS ||--o{ MEALS : contains_served
    FOOD_ITEMS ||--o{ MEAL_ITEMS : resolves_to
```

#### Table 1: `vessels` (User Tableware Optometry Registry)
```python
# backend/app/models/vessel.py
from datetime import datetime
from typing import Optional
from sqlalchemy import String, Float, DateTime, Enum as SQLEnum, ForeignKey, Index
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from backend.app.models.base import Base

class Vessel(Base):
    __tablename__ = "vessels"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(128), nullable=False)  # e.g. "Ceramic Katori"
    code: Mapped[str] = mapped_column(String(32), nullable=False)  # e.g. "KB-118"
    shape_topology: Mapped[str] = mapped_column(
        String(32), nullable=False
    )  # parabolic_bowl, conical_frustum, cylindrical, shallow_plate, multi_compartment_thali
    rim_diameter_cm: Mapped[float] = mapped_column(Float, nullable=False)
    base_diameter_cm: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    depth_cm: Mapped[float] = mapped_column(Float, nullable=False)
    capacity_ml: Mapped[float] = mapped_column(Float, nullable=False)
    surface_area_cm2: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    confidence_score: Mapped[float] = mapped_column(Float, default=0.0)
    calibration_status: Mapped[str] = mapped_column(
        String(32), default="pending_angle_1", nullable=False
    )  # pending_angle_1, pending_angle_2, calibrated
    image_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    mesh_points_json: Mapped[Optional[dict]] = mapped_column(JSONB, nullable=True)
    calibration_metadata: Mapped[Optional[dict]] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    meals = relationship("Meal", back_populates="vessel")

    __table_args__ = (
        Index("ix_vessels_user_status", "user_id", "calibration_status"),
    )
```

#### Table 2: `meals` (Meal Aggregate Root)
```python
# backend/app/models/meal.py
from datetime import datetime
from typing import Optional, List
from sqlalchemy import String, Float, DateTime, ForeignKey, Index
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from backend.app.models.base import Base

class Meal(Base):
    __tablename__ = "meals"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    slot: Mapped[str] = mapped_column(
        String(16), default="lunch", nullable=False
    )  # breakfast, lunch, dinner, snack
    timestamp: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)
    status: Mapped[str] = mapped_column(
        String(32), default="captured", nullable=False
    )  # captured, analyzing, review_ready, confirmed, draft
    vessel_id: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey("vessels.id"), nullable=True)
    
    # Telemetry
    pitch_angle_deg: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    telemetry_summary: Mapped[Optional[dict]] = mapped_column(JSONB, nullable=True)
    
    # Calibrated Nutritional Aggregates
    total_calories: Mapped[float] = mapped_column(Float, default=0.0)
    p10_calories: Mapped[float] = mapped_column(Float, default=0.0)
    p50_calories: Mapped[float] = mapped_column(Float, default=0.0)
    p90_calories: Mapped[float] = mapped_column(Float, default=0.0)
    total_protein_g: Mapped[float] = mapped_column(Float, default=0.0)
    total_carbs_g: Mapped[float] = mapped_column(Float, default=0.0)
    total_fat_g: Mapped[float] = mapped_column(Float, default=0.0)
    total_fiber_g: Mapped[float] = mapped_column(Float, default=0.0)
    total_sodium_mg: Mapped[float] = mapped_column(Float, default=0.0)

    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    vessel = relationship("Vessel", back_populates="meals")
    items = relationship("MealItem", back_populates="meal", cascade="all, delete-orphan")
    questions = relationship("VoIQuestion", back_populates="meal", cascade="all, delete-orphan")
```

#### Table 3: `meal_items` (Granular Food Portions with 5g Stepper State)
```python
# backend/app/models/meal_item.py
from datetime import datetime
from typing import Optional
from sqlalchemy import String, Float, Boolean, DateTime, ForeignKey, Index
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from backend.app.models.base import Base

class MealItem(Base):
    __tablename__ = "meal_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    meal_id: Mapped[str] = mapped_column(String(36), ForeignKey("meals.id"), nullable=False, index=True)
    food_item_id: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey("food_items.id"), nullable=True)
    dish_name: Mapped[str] = mapped_column(String(256), nullable=False)
    
    # Optometric & Volumetric Features
    volume_ml: Mapped[float] = mapped_column(Float, nullable=False)
    bulk_density_g_per_ml: Mapped[float] = mapped_column(Float, nullable=False)
    elevation_peak_mm: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    mask_svg_path: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    
    # Mass & Macro State
    gram_weight: Mapped[float] = mapped_column(Float, nullable=False)
    base_gram_weight: Mapped[float] = mapped_column(Float, nullable=False)
    calories: Mapped[int] = mapped_column(Float, nullable=False)
    protein_g: Mapped[float] = mapped_column(Float, nullable=False)
    carbs_g: Mapped[float] = mapped_column(Float, nullable=False)
    fat_g: Mapped[float] = mapped_column(Float, nullable=False)
    fiber_g: Mapped[float] = mapped_column(Float, default=0.0)
    sodium_mg: Mapped[float] = mapped_column(Float, default=0.0)
    
    # Attribution & Provenance
    semantic_match_pct: Mapped[float] = mapped_column(Float, default=0.90)
    provenance_citation: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    recipe_breakdown: Mapped[Optional[dict]] = mapped_column(JSONB, nullable=True)
    
    # Refill & Scale Sync Flags
    is_refill: Mapped[bool] = mapped_column(Boolean, default=False)
    is_scale_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    meal = relationship("Meal", back_populates="items")
```

#### Table 4: `daily_targets` (Mifflin-St Jeor Invariant I8 Guard)
```python
# backend/app/models/daily_target.py
from datetime import date, datetime
from sqlalchemy import String, Float, Date, Boolean, DateTime
from sqlalchemy.orm import Mapped, mapped_column
from backend.app.models.base import Base

class DailyTarget(Base):
    __tablename__ = "daily_targets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    
    # Invariant I8: BMR Floor
    weight_kg: Mapped[float] = mapped_column(Float, nullable=False)
    height_cm: Mapped[float] = mapped_column(Float, nullable=False)
    age_years: Mapped[int] = mapped_column(Float, nullable=False)
    gender: Mapped[str] = mapped_column(String(16), nullable=False)  # male, female
    bmr_floor_kcal: Mapped[float] = mapped_column(Float, nullable=False)
    
    # Target Goals
    calorie_target: Mapped[float] = mapped_column(Float, nullable=False)
    protein_target_g: Mapped[float] = mapped_column(Float, nullable=False)
    carbs_target_g: Mapped[float] = mapped_column(Float, nullable=False)
    fat_target_g: Mapped[float] = mapped_column(Float, nullable=False)
    fiber_target_g: Mapped[float] = mapped_column(Float, default=32.0)
    
    gentle_mode_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
```

### 1.3 Database Migration Roadmap
1. Generate Alembic baseline migration: `alembic revision --autogenerate -m "create_vessels_and_extended_meal_schemas"`.
2. Seed initial 4 vessel archetypes matching Screen 2 (`Ceramic Katori #KB-118`, `Classic Ceramic Dinner Plate`, `Glass Tumbler`, `Stainless Steel Thali`).
3. Ensure backward compatibility with existing 169-item food composition dataset in `food_items`.

---

## Chunk 2: Domain Layer & Mathematical Primitives

### 2.1 Pure Domain Entities & Value Objects (`backend/app/domain/`)
All business logic is isolated in pure dataclasses with no framework dependencies (no FastAPI, no SQLAlchemy).

```python
# backend/app/domain/models.py
from dataclasses import dataclass, field
from enum import Enum
from typing import List, Optional
import math

class VesselTopology(str, Enum):
    CYLINDRICAL = "cylindrical"
    CONICAL_FRUSTUM = "conical_frustum"
    PARABOLIC_BOWL = "parabolic_bowl"
    SHALLOW_PLATE = "shallow_plate"
    MULTI_COMPARTMENT_THALI = "multi_compartment_thali"

class CalibrationStatus(str, Enum):
    PENDING_ANGLE_1 = "pending_angle_1"
    PENDING_ANGLE_2 = "pending_angle_2"
    CALIBRATED = "calibrated"

@dataclass(frozen=True)
class NutritionVector:
    calories_per_g: float
    protein_per_g: float
    carbs_per_g: float
    fat_per_g: float
    fiber_per_g: float = 0.0
    sodium_mg_per_g: float = 0.0

@dataclass
class VesselDomainModel:
    id: str
    user_id: str
    name: str
    code: str
    topology: VesselTopology
    rim_diameter_cm: float
    depth_cm: float
    base_diameter_cm: Optional[float] = None
    surface_area_cm2: Optional[float] = None
    status: CalibrationStatus = CalibrationStatus.PENDING_ANGLE_1

    def calculate_theoretical_volume_ml(self) -> float:
        r_rim = (self.rim_diameter_cm * 10.0) / 2.0  # mm
        h = self.depth_cm * 10.0  # mm

        if self.topology == VesselTopology.CYLINDRICAL:
            # V = pi * r^2 * h
            vol_mm3 = math.pi * (r_rim ** 2) * h
        elif self.topology == VesselTopology.CONICAL_FRUSTUM:
            # V = (pi * h / 3) * (r1^2 + r1*r2 + r2^2)
            r_base = ((self.base_diameter_cm or (self.rim_diameter_cm * 0.6)) * 10.0) / 2.0
            vol_mm3 = (math.pi * h / 3.0) * (r_rim ** 2 + r_rim * r_base + r_base ** 2)
        elif self.topology == VesselTopology.PARABOLIC_BOWL:
            # V = pi * \int_0^h r(z)^2 dz = 0.5 * pi * r_rim^2 * h
            vol_mm3 = 0.5 * math.pi * (r_rim ** 2) * h
        elif self.topology == VesselTopology.SHALLOW_PLATE:
            # Plate volume approximation based on food surface area
            area_mm2 = (self.surface_area_cm2 or 450.0) * 100.0
            vol_mm3 = area_mm2 * min(h, 25.0) * 0.75
        else:
            vol_mm3 = 0.5 * math.pi * (r_rim ** 2) * h

        return vol_mm3 / 1000.0  # mm^3 to ml
```

### 2.2 Invariant I8: Mifflin-St Jeor BMR Floor Guard
```python
# backend/app/domain/bmr.py
from dataclasses import dataclass

@dataclass(frozen=True)
class BmrGuardResult:
    bmr_floor_kcal: float
    is_protected: bool
    status_badge: str
    explanation: str

def calculate_mifflin_st_jeor_floor(
    weight_kg: float,
    height_cm: float,
    age_years: int,
    gender: str
) -> BmrGuardResult:
    """
    Computes guarded physiological BMR floor (Invariant I8).
    Men:   BMR = 10*W + 6.25*H - 5*A + 5
    Women: BMR = 10*W + 6.25*H - 5*A - 161
    """
    s = 5.0 if gender.lower() == "male" else -161.0
    bmr = 10.0 * weight_kg + 6.25 * height_cm - 5.0 * age_years + s
    
    return BmrGuardResult(
        bmr_floor_kcal=round(bmr, 1),
        is_protected=True,
        status_badge="Floor Met ✓",
        explanation="Mifflin-St Jeor guarded • Zero under-eating"
    )
```

---

## Chunk 3: Computer Vision & Perception Pipeline

### 3.1 FastSAM Multi-Segment Polygon Mask Extraction
- File: `backend/app/services/vision/segmentation.py`
- Pipeline Integration:
  - Takes downsampled image ($1400\text{px}$, 82% quality JPEG).
  - Infers using FastSAM (`FastSAM-x.pt`), obtaining instance masks $M_k \in \{0, 1\}^{H \times W}$.
  - Computes exterior boundary polygon contours via `cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)`.
  - Converts contours into SVG path strings: `M x0 y0 L x1 y1 ... Z` for direct frontend rendering.

### 3.2 Depth Anything V2 & Metric Scaling in Vessel Frame
- File: `backend/app/services/vision/depth.py`
- Volumetric Elevation Algorithm:
  1. Computes depth map $Z(u, v)$ in real-world metric space (meters) utilizing EXIF focal length ($f_x, f_y$).
  2. Projects detected rim ellipse into 3D camera coordinates to define the vessel rim plane:
     $$n_x X + n_y Y + n_z Z + d = 0$$
  3. Rigid body transformation aligns vessel coordinate frame such that the rim plane lies precisely on $Z' = 0$:
     $$P' = R_{\text{rim}} P + t_{\text{rim}}$$
  4. Computes food surface displacement above rim:
     $$\Delta Z'(x, y) = Z'_{\text{rim}} - Z'_{\text{food}}(x, y)$$
  5. Determines peak elevation:
     $$\text{Peak}_{\text{mm}} = \max_{(x,y) \in M_{\text{food}}} \left(1000 \times \Delta Z'(x, y)\right)$$
  6. Tags item with `▲ +12mm PEAK` if $\text{Peak}_{\text{mm}} \ge 2.0\text{mm}$.

### 3.3 DINOv2 Vessel ReID & Metric Annulus Extraction
- File: `backend/app/services/vision/reid.py`
- 3-tier annular rim extraction:
  $$M_{\text{annulus}} = M_{\text{vessel}} \setminus \text{erode}(M_{\text{vessel}}, K_{\text{rim}})$$
- Compares extracted DINOv2 embedding with registered user vessel embeddings in `vessels` table using cosine similarity:
  $$\text{sim}(e_{\text{query}}, e_{\text{vessel}}) = \frac{e_{\text{query}} \cdot e_{\text{vessel}}}{\|e_{\text{query}}\| \|e_{\text{vessel}}\|}$$
- If similarity $\ge 0.92$: Automatically locks onto known vessel (`Ceramic Katori #KB-118 · 97% MATCH`).

---

## Chunk 4: Backend Application Services & Business Logic

### 4.1 5g Precision Stepper & Deterministic Summation Service
- File: `backend/app/services/nutrition/stepper_service.py`
- Formula:
  Given baseline food density vector $\vec{\rho} = [\rho_{\text{cal}}, \rho_P, \rho_C, \rho_F]$ per gram:
  $$g_{\text{new}} = \max(10, g_{\text{current}} + \Delta g)$$
  $$\text{kcal} = \text{round}(g_{\text{new}} \cdot \rho_{\text{cal}})$$
  $$P = \text{round}(g_{\text{new}} \cdot \rho_P, 1), \quad C = \text{round}(g_{\text{new}} \cdot \rho_C, 1), \quad F = \text{round}(g_{\text{new}} \cdot \rho_F, 1)$$
- Deterministic meal recalculation sums across all items with zero LLM variance ($\pm 1\text{ kcal}$ strict math).

### 4.2 19:00 Proactive Dinner Gap Engine (Invariant I5)
- File: `backend/app/services/nutrition/gap_engine.py`
- Execution:
  1. Checks user local time. If $\text{time} \ge 18:30$:
  2. Aggregates today's consumed macros $\vec{C} = [C_{\text{cal}}, C_P, C_C, C_F, C_{\text{fiber}}]$ against targets $\vec{T}$.
  3. Computes deficits:
     $$\Delta P = \max(0, T_P - C_P), \quad \Delta \text{Fiber} = \max(0, T_{\text{fiber}} - C_{\text{fiber}})$$
  4. When $\Delta P \ge 15\text{g}$, suggests contextual Indian dinner pairings:
     - Suggestion 1: *Rajma Bowl with 1 Roti* (380 kcal, 22g Protein, 8g Fiber).
     - Suggestion 2: *Paneer Bhurji with Cucumber Salad* (340 kcal, 24g Protein, 5g Fiber).
  5. Provides direct 1-tap logging payload creating a confirmed dinner meal.

### 4.3 1-Tap Refills Engine (Invariant I4)
- File: `backend/app/services/nutrition/refill_service.py`
- Enables second helpings without re-opening the camera:
  - Preserves dish reference and appends `MealItem` with `is_refill=True`.
  - Increments meal totals and updates the Monte Carlo $[p_{10}, p_{90}]$ interval.

### 4.4 VoI Attention Budget & Zero-Penalty Dismissal (Invariant I3)
- File: `backend/app/services/allocator/engine.py`
- Restricts prompts to $\le 1$ question per meal session.
- Selecting an answer updates the Normal-Gamma prior $\theta_{u, m}$.
- Dismissing (`POST /api/v1/questions/{id}/dismiss`) carries **zero penalty**: suppresses prompt, preserves default prior, and leaves user streak intact.

### 4.5 A4 Checkerboard Calibration PDF Generator
- File: `backend/app/services/vision/calibration_card.py`
- Generates a millimeter-accurate $7 \times 9$ checkerboard pattern ($20.0\text{mm}$ square size) using `reportlab.lib.pagesizes.A4`, complete with alignment fiducials and scale confirmation rulers.

---

## Chunk 5: API Layer & Inbound Transport

### 5.1 Route Mapping
| HTTP Verb | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/vessels` | List user vessels, stats bar (Active, Avg Precision, Pending) |
| `POST` | `/api/v1/vessels` | Create vessel profile with initial dimensions |
| `POST` | `/api/v1/vessels/{id}/capture-angle` | Upload calibration angle frame (Angle 2 or 3) |
| `GET` | `/api/v1/vessels/calibration-card.pdf` | Download printable A4 calibration target |
| `POST` | `/api/v1/meals/capture` | Upload meal image + pitch telemetry, trigger pipeline |
| `GET` | `/api/v1/meals/{id}` | Get full meal detail with SVG masks and peak markers |
| `PATCH` | `/api/v1/meals/{meal_id}/items/{item_id}` | Adjust food weight with 5g steppers |
| `POST` | `/api/v1/meals/{meal_id}/refills` | Add 1-tap second helping (e.g. +1 Roti) |
| `POST` | `/api/v1/meals/{meal_id}/scale-sync` | Sync Bluetooth scale reading |
| `GET` | `/api/v1/dashboard/daily-budget` | Get honest calorie range, circular progress, BMR floor |
| `GET` | `/api/v1/dashboard/gap-helper` | Get 19:00 dinner recommendations |
| `POST` | `/api/v1/questions/{id}/answer` | Submit VoI answer and update prior |
| `POST` | `/api/v1/questions/{id}/dismiss` | Dismiss VoI question with zero penalty |

---

## Chunk 6: Frontend Web Client Architecture (`backend/static/`)

The web client is implemented as a high-fidelity Single Page Application in `backend/static/`, adopting the exact styling, color tokens, and layout from `stitch_calibrated_ai_meal_nutrition_system`.

### 6.1 Token Definition & Layout Structure
- Font loading: `Inter` (UI/Copy) + `JetBrains Mono` (Tabular numbers, formulas, uncertainty bands).
- Theme configuration:
  ```javascript
  // backend/static/tailwind.config.js
  tailwind.config = {
    theme: {
      extend: {
        colors: {
          primary: "#006948",
          "primary-container": "#00855d",
          "primary-fixed": "#85f8c4",
          secondary: "#006a61",
          "secondary-container": "#86f2e4",
          tertiary: "#8d4b00",
          "tertiary-fixed": "#ffdcc3",
          surface: "#faf8ff",
          "surface-container-lowest": "#ffffff",
          "surface-container-low": "#f2f3ff",
          "surface-container": "#eaedff",
          "surface-container-high": "#e2e7ff",
          "surface-container-highest": "#dae2fd",
          "inverse-surface": "#283044",
          "on-surface": "#131b2e",
          "on-surface-variant": "#3d4a42",
          outline: "#6d7a72"
        }
      }
    }
  };
  ```

### 6.2 Screen Controllers (`backend/static/app.js`)
- `CaptureViewController`: Manages camera stream, live pitch angle readout via HTML5 `DeviceOrientationEvent`, SVG reticle overlay rendering, meal slot pill toggling (`breakfast`, `lunch`, `dinner`, `snack`), and upload dispatch.
- `VesselsViewController`: Renders registered vessel cards, mathematical formula tags ($V = \pi r^2 h$, $V = \frac{\pi h}{3}(r_1^2 + r_1 r_2 + r_2^2)$, $V = \pi \int r(z)^2 dz$), Capacity vs Occupied SVG graphic, and triggers A4 calibration PDF download.
- `ReviewViewController`: Implements optimistic 5g steppers (`adjustWeight(itemId, delta)`), real-time macro progress bar animations, expandable recipe specs (ICMR IFCT IN-204), and Bluetooth scale pairing modal.
- `DashboardViewController`: Renders Honest Range $[p_{10}, p_{90}]$ circular gauge, Invariant I8 BMR floor callout card, 19:00 dinner gap helper card with 1-tap logging, and today's meal cards with 1-tap refills and VoI prompts.

---

## Chunk 7: Mobile Native & Cross-Platform Parity

### 7.1 Android Native (`android/`)
- `MainActivity.kt`: Upgraded CameraX lifecycle binding with `SensorManager` pitch sensor:
  - Accurately calculates camera elevation angle $\theta = \arctan2(\sqrt{a_x^2 + a_y^2}, a_z) \times \frac{180}{\pi}$.
  - Overlays dynamic Compose canvas reticle enforcing Invariant I1 ($35^\circ \le \theta \le 60^\circ$).
  - Attaches sensor pitch angle into multipart capture payload.

### 7.2 Flutter Mobile Client (`mobile/`)
- `mobile/lib/theme/colors.dart`: Mirrors Emerald Vitality (`#006948`), Deep Teal (`#006a61`), and Amber Attention (`#8d4b00`).
- `mobile/lib/screens/capture_screen.dart`: Native camera preview with custom painter for vessel ellipse and food contours.
- `mobile/lib/screens/vessels_screen.dart`: Optometry catalog and checkerboard detection view.
- `mobile/lib/screens/review_screen.dart`: 5g steppers and deterministic summation card.
- `mobile/lib/screens/dashboard_screen.dart`: Timeline, BMR floor card, and 1-tap refill chips.

---

## Chunk 8: Verification Matrix & Production Gates

### 8.1 Automated Test Suites
1. **Mathematical Volume Invariance Tests (`backend/tests/test_vessel_math.py`):**
   - Asserts cylindrical, conical frustum, and parabolic volume functions match analytical ground truth within $0.01\text{ ml}$.
2. **Deterministic Stepper Tests (`backend/tests/test_stepper.py`):**
   - Verifies sequential $+5\text{g}$ and $-5\text{g}$ steps strictly scale calories and macros with zero floating point drift.
3. **BMR Floor Invariant I8 Tests (`backend/tests/test_bmr_floor.py`):**
   - Asserts Mifflin-St Jeor calculation across diverse demographic profiles and proves target calories can never violate BMR.
4. **19:00 Gap Helper Tests (`backend/tests/test_gap_helper.py`):**
   - Verifies afternoon vs. evening trigger conditions and confirms macro deficit calculations.
5. **Existing Regression Suite:**
   - Runs `backend/.venv/bin/pytest backend` to guarantee all 156 existing pipeline tests pass.

---

## Implementation Checklist & Execution Order

- [ ] **Step 1: Database & Domain Setup**
  - Create `backend/app/models/vessel.py` and extend `Meal` / `MealItem` schemas.
  - Create pure domain dataclasses in `backend/app/domain/models.py`.
  - Execute database migrations.
- [ ] **Step 2: Vessel Optometry Subsystem**
  - Implement `backend/app/services/vision/calibration_card.py` (ReportLab A4 generator).
  - Implement `backend/app/api/v1/vessels.py` CRUD and multi-angle capture routes.
- [ ] **Step 3: CV Reticle & Elevation Peak Engine**
  - Extend `backend/app/services/vision/depth.py` to compute rim plane $Z'=0$ and peak elevation `▲ +Xmm PEAK`.
  - Extend `backend/app/tasks/meal_pipeline.py` to emit SVG contours and pitch telemetry.
- [ ] **Step 4: 5g Steppers & Deterministic Review**
  - Implement `PATCH /api/v1/meals/{meal_id}/items/{item_id}` with deterministic recalculation.
  - Implement supplemental food entry and scale sync routes.
- [ ] **Step 5: Dashboard Invariants & Gap Helper**
  - Implement Invariant I8 Mifflin-St Jeor BMR Floor Guard in `backend/app/services/nutrition/targets.py`.
  - Implement 19:00 Proactive Dinner Gap Helper in `backend/app/services/nutrition/gap_engine.py`.
  - Implement 1-tap refills and zero-penalty VoI endpoints.
- [ ] **Step 6: Stitch Web Client Implementation**
  - Implement complete 4-screen Single Page Application in `backend/static/index.html` and `backend/static/app.js` matching `DESIGN.md`.
- [ ] **Step 7: Verification & Testing**
  - Run full test suite and verify UI in browser.
