---
name: NutriLens AI System
colors:
  surface: '#faf8ff'
  surface-dim: '#d2d9f4'
  surface-bright: '#faf8ff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f2f3ff'
  surface-container: '#eaedff'
  surface-container-high: '#e2e7ff'
  surface-container-highest: '#dae2fd'
  on-surface: '#131b2e'
  on-surface-variant: '#3d4a42'
  inverse-surface: '#283044'
  inverse-on-surface: '#eef0ff'
  outline: '#6d7a72'
  outline-variant: '#bccac0'
  surface-tint: '#006c4a'
  primary: '#006948'
  on-primary: '#ffffff'
  primary-container: '#00855d'
  on-primary-container: '#f5fff7'
  inverse-primary: '#68dba9'
  secondary: '#006a61'
  on-secondary: '#ffffff'
  secondary-container: '#86f2e4'
  on-secondary-container: '#006f66'
  tertiary: '#8d4b00'
  on-tertiary: '#ffffff'
  tertiary-container: '#b15f00'
  on-tertiary-container: '#fffbff'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#85f8c4'
  primary-fixed-dim: '#68dba9'
  on-primary-fixed: '#002114'
  on-primary-fixed-variant: '#005137'
  secondary-fixed: '#89f5e7'
  secondary-fixed-dim: '#6bd8cb'
  on-secondary-fixed: '#00201d'
  on-secondary-fixed-variant: '#005049'
  tertiary-fixed: '#ffdcc3'
  tertiary-fixed-dim: '#ffb77d'
  on-tertiary-fixed: '#2f1500'
  on-tertiary-fixed-variant: '#6e3900'
  background: '#faf8ff'
  on-background: '#131b2e'
  surface-variant: '#dae2fd'
typography:
  headline-xl:
    fontFamily: Inter
    fontSize: 40px
    fontWeight: '700'
    lineHeight: 48px
    letterSpacing: -0.02em
  headline-xl-mobile:
    fontFamily: Inter
    fontSize: 30px
    fontWeight: '700'
    lineHeight: 36px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Inter
    fontSize: 32px
    fontWeight: '600'
    lineHeight: 40px
    letterSpacing: -0.015em
  headline-lg-mobile:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.015em
  headline-md:
    fontFamily: Inter
    fontSize: 22px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: -0.005em
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
  label-lg:
    fontFamily: JetBrains Mono
    fontSize: 14px
    fontWeight: '500'
    lineHeight: 18px
    letterSpacing: 0.02em
  label-md:
    fontFamily: JetBrains Mono
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.03em
  label-sm:
    fontFamily: JetBrains Mono
    fontSize: 10px
    fontWeight: '500'
    lineHeight: 14px
    letterSpacing: 0.04em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1rem
  gutter-mobile: 0.75rem
  margin: 1.5rem
  margin-mobile: 1rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2rem
---

## Brand & Style

This design system pairs the diagnostic precision of clinical nutrition science with the warmth and approachability of an empathetic health companion. It serves health-conscious individuals, individuals managing metabolic conditions, and high-performance athletes who demand algorithmic transparency and nutritional fidelity without clinical intimidation.

The visual expression blends **Modern Clean Corporate** discipline with **Tactile Clarity**:
- **Diagnostic Rigor**: Crisp data presentation, clear measurement boundaries, explicit confidence/uncertainty indicators, and distinct vessel calibration states.
- **Empathetic Warmth**: Soft organic surface tones, generous negative space, gentle transitions, and encouraging visual micro-milestones that eliminate guilt and diet fatigue.
- **Visual Tenets**:
  - Utilitarian precision balanced by human-scale softness.
  - Optical honesty: AI predictions expose statistical certainty levels directly within macronutrient cards.
  - High signal-to-noise ratio: Content drives color; interface chrome steps back.

## Colors

The palette establishes an immediate sense of biological vitality, empirical trust, and ergonomic focus under varying lighting conditions.

### Palette Architecture
- **Primary (`#059669` / Emerald Vitality)**: Drives key affirmative actions, optimal nutritional ranges, AI confirmation states, and validated health goals.
- **Secondary (`#0D9488` / Deep Teal Insight)**: Represents analytical depth, scan sensor overlays, calibration outlines, and secondary interactive utilities.
- **Tertiary (`#D97706` / Amber Attention)**: Reserved for dietary threshold warnings, metabolic alerts, and moderate-confidence AI scans requiring user verification.
- **Neutral (`#0F172A` / Rich Obsidian Slate)**: Defines high-contrast typography, crisp borders, and anchored base components.
- **Canvas (`#F8FAFC` / Soft Frost Slate)**: Provides a daylight-balanced, anti-glare canvas that preserves battery and reduces eye strain.

### Functional Data Visualization Palette
- **Protein**: `#2563EB` (Cobalt Blue)
- **Net Carbohydrates**: `#D97706` (Golden Wheat)
- **Healthy Fats**: `#E11D48` (Rose Crimson)
- **Dietary Fiber**: `#059669` (Emerald)
- **AI Confidence High (>90%)**: `#059669`
- **AI Confidence Moderate (70–89%)**: `#D97706`
- **AI Confidence Low (<70% / Needs Review)**: `#E11D48`
- **Surface Elevation (`#FFFFFF`)**: Pure crisp white for cards, sheets, and sensory inspection modules.

## Typography

The typographic strategy balances humanistic readability with scientific precision. 

- **Primary Typeface (`Inter`)**: Deployed across headlines and body copy. Features tall x-height, neutral aperture, and robust legibility under glancing mobile conditions.
- **Monospace Accent Typeface (`JetBrains Mono`)**: Deployed selectively for quantitative nutrition metrics, uncertainty ranges (e.g., `±42 kcal`), time-stamped biometric logs, and calibration coordinates. This explicit pairing instantly communicates algorithmic integrity and empirical data.
- **Vertical Rhythm**: All text elements sit within an 8pt baseline grid with proportional leading. Tabular figures (`tnum`) must remain permanently active on numeric values to ensure layout stability during real-time calorie calculation streams.

## Layout & Spacing

The layout is built upon a mobile-first, 4-column adaptive fluid grid for handheld devices, expanding to an 8-column layout for tablets and landscape analysis boards.

### Layout Rules
- **Mobile Handheld (up to 599px)**: 4 columns, `gutter-mobile` (12px), `margin-mobile` (16px). Bottom-edge thumb accessibility zones must house all primary action triggers (camera shutter, scan accept, meal log).
- **Tablet / Expanded Screen (600px–1023px)**: 8 columns, `gutter` (16px), `margin` (24px). Split-view mode pairs the camera calibration/reticle viewport on the left with macro breakdowns on the right.
- **Component Flow**: Internal component padding follows a strict 4px/8px rhythm. Data density scales dynamically: scanning viewports maximize viewable area, while analysis summary cards compress vertical margins using `space-sm` and `space-md` to avoid scroll fatigue.

## Elevation & Depth

Visual hierarchy uses a refined hybrid of **low-contrast precision outlines** and **ambient natural shadows** tinted with slate blue. Flat harsh drop shadows are strictly prohibited to maintain clinical neutrality.

### Surface Tiers
- **Surface 0 (Canvas)**: Background `#F8FAFC`. Unbordered, purely receded.
- **Surface 1 (Cards & Data Badges)**: Pure `#FFFFFF`, delineated by a 1px hairline stroke (`rgba(15, 23, 42, 0.08)`). Shadow: `0 1px 3px rgba(15, 23, 42, 0.04), 0 1px 2px rgba(15, 23, 42, 0.02)`.
- **Surface 2 (Interactive Floating Modules & Modals)**: Pure `#FFFFFF`, 1px stroke (`rgba(15, 23, 42, 0.10)`). Shadow: `0 10px 15px -3px rgba(15, 23, 42, 0.06), 0 4px 6px -4px rgba(15, 23, 42, 0.04)`.
- **Surface 3 (Overlays & Calibration Heads-Up Displays)**: Backdrop blur (12px) over `rgba(15, 23, 42, 0.75)` with high-contrast emerald vector reticles.
- **Active Scanning State**: Elevated cards feature an inner ambient glow of `0 0 0 1.5px #059669` to signal ongoing AI inference without visual clutter.

## Shapes

The design uses a balanced geometric curve language that avoids childlike over-rounding while softening clinical sterility.

- **Base Radius (`0.5rem` / 8px)**: Applied to input fields, macronutrient data pills, micro chips, and inline metric badges.
- **Medium Radius (`1rem` / 16px)**: Applied to primary meal cards, image viewports, nutritional insight containers, and bottom action sheets.
- **Large Radius (`1.5rem` / 24px)**: Applied to modal containers, camera frame masks, and parent nutrient overview summaries.
- **Pill Form (Full Radius)**: Exclusively reserved for quantitative macro pills, status indicators, and primary call-to-action buttons.

## Components

### Buttons
- **Primary Action (Scan / Log Meal)**: Full-bleed or floating pill, background `#059669`, text `#FFFFFF`, font weight 600. Active states drop scale by 0.98 with an emerald shadow bloom.
- **Secondary (Calibrate / Manual Entry)**: Surface `#FFFFFF`, border 1px solid `#CBD5E1`, text `#0F172A`. Hover/focus border switches to `#0D9488`.
- **Ghost Action**: Unbordered, text `#059669` or `#0F172A`, 8px padding, for low-priority navigational operations.

### Data Visualization Badges & Macro Metrics
- **Macronutrient Capsules**: Compact layout displaying nutrient title, quantity, and daily allocation percentage. Uses semantic tinted background fills at 10% opacity with solid text (e.g., Protein uses background `rgba(37, 99, 235, 0.10)` with text `#1E40AF`).
- **Uncertainty & Confidence Indicators**: Displayed as an inline badge combining an icon with monospace text (e.g., `±24 kcal · 94% CONF`). Color changes dynamically: Emerald for high confidence, Amber for moderate confidence, Rose for user review required.

### Vessel Calibration & Reticle Viewport
- **Camera Viewfinder**: Live optical viewport with 4-corner targeting brackets (rounded 4px, color `#059669`).
- **Vessel Alignment Target**: Dashed interactive vector contour identifying plates, bowls, or glasses. Real-time feedback transitions from dashed Amber (searching/calibrating) to solid Emerald with a subtle pulse when volume depth is locked.

### Cards
- **Meal Analysis Card**: Surface white, 16px border-radius, thin slate border. Top row contains food imagery with an overlaid confidence badge. Middle section displays calories and linear macro progress bars. Bottom tray houses granular micronutrient toggles and validation controls.

### Form Inputs & Adjustments
- **Portion Slider & Stepper**: High-precision manual adjustment controls using tactile grab-handles and monospace digital readout steps (`5g` / `10g` increments).
- **Text Inputs**: Crisp slate borders transitioning to `#0D9488` with a 2px focus ring. Error messages utilize amber warnings before severe red alerts to maintain a supportive user experience.

### Lists & Timelines
- **Nutrition Log Items**: Minimal horizontal item rows separated by hairline dividers (`#F1F5F9`). Left side contains timestamp and meal thumbnail; right side houses right-aligned calorie count and macro distribution mini-stripes.