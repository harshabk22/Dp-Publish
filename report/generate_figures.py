#!/usr/bin/env python3
"""
Generate 6 clean, publication-grade 300-DPI technical diagrams and plots
strictly adhering to Dr. M. Selvam's institutional palette:
- White canvas (#FFFFFF), Black ink (#000000)
- Institutional Steel Blue (#4F81BD, #D0D8E8, #E9EDF4) from Template p. 13
- Institutional Alliance Maroon (#612322) from Template p. 12
- Typography: Times New Roman (.ttf)
"""

import os
from PIL import Image, ImageDraw, ImageFont

FONT_DIR = "/System/Library/Fonts/Supplemental"
F_REG = os.path.join(FONT_DIR, "Times New Roman.ttf")
F_BOLD = os.path.join(FONT_DIR, "Times New Roman Bold.ttf")
F_ITAL = os.path.join(FONT_DIR, "Times New Roman Italic.ttf")

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets", "figures")
os.makedirs(OUT_DIR, exist_ok=True)

# Institutional Colors (directly sampled from Template PDF streams)
WHITE = (255, 255, 255)
BLACK = (0, 0, 0)
DARK_GRAY = (50, 50, 50)
MID_GRAY = (110, 110, 110)
LIGHT_GRAY = (242, 244, 248)
BLUE_DARK = (79, 129, 189)      # #4F81BD
BLUE_MED = (208, 216, 232)      # #D0D8E8
BLUE_LIGHT = (233, 237, 244)    # #E9EDF4
MAROON = (97, 35, 34)           # #612322
MAROON_LIGHT = (248, 238, 238)


def font(size, style="reg"):
    path = F_BOLD if style == "bold" else F_ITAL if style == "ital" else F_REG
    return ImageFont.truetype(path, size)


def draw_centered_text(draw, box, text, fnt, fill=BLACK, line_spacing=6):
    x1, y1, x2, y2 = box
    lines = text.split("\n")
    heights = []
    widths = []
    for ln in lines:
        bb = draw.textbbox((0, 0), ln, font=fnt)
        widths.append(bb[2] - bb[0])
        heights.append(bb[3] - bb[1])
    total_h = sum(heights) + line_spacing * (len(lines) - 1)
    cy = y1 + (y2 - y1 - total_h) / 2
    for idx, ln in enumerate(lines):
        cx = x1 + (x2 - x1 - widths[idx]) / 2
        draw.text((cx, cy), ln, font=fnt, fill=fill)
        cy += heights[idx] + line_spacing


def draw_box(draw, box, text="", fnt=None, fill=WHITE, outline=BLACK, width=3,
             text_fill=BLACK, header=None, header_fill=BLUE_DARK, header_fnt=None):
    x1, y1, x2, y2 = box
    draw.rectangle([x1, y1, x2, y2], fill=fill, outline=outline, width=width)
    if header:
        hh = 44
        draw.rectangle([x1, y1, x2, y1 + hh], fill=header_fill, outline=outline, width=width)
        hf = header_fnt or fnt
        draw_centered_text(draw, (x1 + 8, y1, x2 - 8, y1 + hh), header, hf, fill=WHITE)
        if text:
            draw_centered_text(draw, (x1 + 12, y1 + hh + 4, x2 - 12, y2 - 4), text, fnt, fill=text_fill)
    elif text:
        draw_centered_text(draw, (x1 + 10, y1 + 4, x2 - 10, y2 - 4), text, fnt, fill=text_fill)


def draw_arrow(draw, p1, p2, fill=BLACK, width=3, head_len=16, head_w=10):
    import math
    x1, y1 = p1
    x2, y2 = p2
    draw.line([(x1, y1), (x2, y2)], fill=fill, width=width)
    ang = math.atan2(y2 - y1, x2 - x1)
    p_a = (x2 - head_len * math.cos(ang) + head_w * math.sin(ang),
           y2 - head_len * math.sin(ang) - head_w * math.cos(ang))
    p_b = (x2 - head_len * math.cos(ang) - head_w * math.sin(ang),
           y2 - head_len * math.sin(ang) + head_w * math.cos(ang))
    draw.polygon([(x2, y2), p_a, p_b], fill=fill)


def save_diagram(img, filename, target_w=1550):
    w, h = img.size
    target_h = int(h * (target_w / w))
    out = img.resize((target_w, target_h), Image.Resampling.LANCZOS)
    path = os.path.join(OUT_DIR, filename)
    out.save(path, format="PNG", dpi=(300, 300))
    print(f"Saved {filename}: {target_w}x{target_h} px")


def gen_fig_1_1():
    """Figure 1.1: MessMate Dual-Track Reverse Friction Ecosystem."""
    W, H = 2200, 1080
    img = Image.new("RGB", (W, H), WHITE)
    d = ImageDraw.Draw(img)

    # Outer Track Containers
    draw_box(d, (40, 40, 2160, 490), fill=BLUE_LIGHT, outline=BLUE_DARK, width=4)
    d.text((70, 58), "TRACK 1: AMBIENT FAST-PATH (90% DAILY ENCOUNTERS | INTERACTION < 3.0 SECONDS)",
           font=font(28, "bold"), fill=MAROON)

    draw_box(d, (40, 540, 2160, 1030), fill=LIGHT_GRAY, outline=DARK_GRAY, width=4)
    d.text((70, 558), "TRACK 2: CALIBRATED PRECISION ENGINE (ON-DEMAND OPTOMETRY | ZERO DAILY REFERENCE CARDS)",
           font=font(28, "bold"), fill=MAROON)

    # Track 1 Boxes
    b1 = [
        ((70, 140, 430, 430), "1. Mobile Capture", "Flutter Viewfinder\nPitch Guard:\n35° ≤ θ ≤ 60°\n1400px Canvas (82%)"),
        ((510, 140, 910, 430), "2. Perception Worker", "FastSAM (~40 ms)\nDINOv2 (ViT-S/14)\n384-d Tableware Re-ID\nCosine Match ≥ 0.85"),
        ((990, 140, 1450, 430), "3. Deterministic Core", "Scale Lock: Z = f·D / d_maj\nDepth Anything V2\nDouble-Surface Integral\nICMR-NIN IFCT 2017"),
        ((1530, 140, 2120, 430), "4. Honest Output", "5,000-Draw Monte Carlo\nConformal Bounds [p10, p90]\n1-Tap Refill Chips\nAttention ≤ 1 Q / meal"),
    ]
    for idx, (box, hdr, txt) in enumerate(b1):
        draw_box(d, box, text=txt, fnt=font(24), header=hdr, header_fnt=font(24, "bold"),
                 fill=WHITE, outline=BLUE_DARK, width=3)
        if idx < len(b1) - 1:
            draw_arrow(d, (box[2] + 5, 285), (b1[idx+1][0][0] - 5, 285), fill=BLACK, width=4)

    # Track 2 Boxes
    b2 = [
        ((70, 640, 460, 960), "A. Calibration Lab", "Empty Vessel on\nISO 216 A4 Grid\n(7x9, 20.0 mm Pitch)\n3-Angle Sequence"),
        ((540, 640, 960, 960), "B. Corner & Pose", "findChessboardCornersSB\n(48 Inner Corners)\nsolvePnP Extrinsics\nMetric Scale S (px/mm)"),
        ((1040, 640, 1490, 960), "C. Rim & Geometry", "fitEllipse Major Axis\nTrue Rim D_true (mm)\nFloor Profile r(z)\nBrim Capacity V_cap"),
        ((1570, 640, 2120, 960), "D. Vessel Vault", "DINOv2 Vector Stored\nWAL SQLite / Postgres\nPermanent Scale Anchor\nInherited by Track 1"),
    ]
    for idx, (box, hdr, txt) in enumerate(b2):
        draw_box(d, box, text=txt, fnt=font(24), header=hdr, header_fill=MAROON,
                 header_fnt=font(24, "bold"), fill=WHITE, outline=MAROON, width=3)
        if idx < len(b2) - 1:
            draw_arrow(d, (box[2] + 5, 800), (b2[idx+1][0][0] - 5, 800), fill=MAROON, width=4)

    # Bridge arrow between D and Stage 3 (Track 2 feeding Track 1)
    draw_arrow(d, (1845, 640), (1220, 435), fill=MAROON, width=4)
    d.rectangle([1360, 495, 1745, 535], fill=WHITE, outline=MAROON, width=2)
    draw_centered_text(d, (1360, 495, 1745, 535), "Persistent Prior D_true, r(z)", font(22, "bold"), fill=MAROON)

    save_diagram(img, "fig_1_1_dual_track.png")


def gen_fig_5_1():
    """Figure 5.1: Methodological Pipeline for Monocular Tableware Optometry."""
    W, H = 2200, 920
    img = Image.new("RGB", (W, H), WHITE)
    d = ImageDraw.Draw(img)

    stages = [
        ("STAGE I\nRegistration Lab", "ISO 216 A4 Grid\nSub-Pixel Corners\nCamera Intrinsics K"),
        ("STAGE II\nScale Recovery", "solvePnP Pose [R|t]\nEllipse Rim Fitting\nRim D_true & Profile r(z)"),
        ("STAGE III\nAmbient Capture", "IMU Pitch Telemetry\n35° ≤ θ ≤ 60°\n1400px Canvas Upload"),
        ("STAGE IV\nSegmentation & Re-ID", "FastSAM Masks Ω_k\nDINOv2 Embeddings\nCosine Match ≥ 0.85"),
        ("STAGE V\nVolume Calculus", "Depth Anything V2\nHuber Rim Alignment\nIntegral (Z_bot − Z_food)"),
        ("STAGE VI\nNutrition Output", "ICMR-NIN IFCT 2017\n5,000-Draw Monte Carlo\nConformal [p10, p90]"),
    ]
    bw = 320
    gap = 36
    x0 = 50
    for idx, (hdr, body) in enumerate(stages):
        x1 = x0 + idx * (bw + gap)
        row_y1, row_y2 = 100, 500
        # Two rows of 3 for crystal clarity at large readable font!
        break

    # 2x3 S-curve pipeline for large crisp fonts
    bw, bh = 620, 320
    xgap, ygap = 90, 140
    coords = [
        (80, 70), (80 + bw + xgap, 70), (80 + 2 * (bw + xgap), 70),
        (80 + 2 * (bw + xgap), 70 + bh + ygap), (80 + bw + xgap, 70 + bh + ygap), (80, 70 + bh + ygap)
    ]
    for idx, (x, y) in enumerate(coords):
        hdr, body = stages[idx]
        hcolor = MAROON if idx in (0, 1) else BLUE_DARK
        fillc = BLUE_LIGHT if idx >= 2 else MAROON_LIGHT
        hdr_line = hdr.replace("\n", ": ")
        draw_box(d, (x, y, x + bw, y + bh), text=body, fnt=font(27), header=hdr_line,
                 header_fill=hcolor, header_fnt=font(25, "bold"), fill=fillc, outline=hcolor, width=3)

    # Arrows: 0->1, 1->2, 2->3 (down), 3->4 (left), 4->5 (left)
    draw_arrow(d, (coords[0][0] + bw, coords[0][1] + bh//2), (coords[1][0] - 4, coords[1][1] + bh//2), width=4)
    draw_arrow(d, (coords[1][0] + bw, coords[1][1] + bh//2), (coords[2][0] - 4, coords[2][1] + bh//2), width=4)
    draw_arrow(d, (coords[2][0] + bw//2, coords[2][1] + bh), (coords[3][0] + bw//2, coords[3][1] - 4), width=4)
    draw_arrow(d, (coords[3][0], coords[3][1] + bh//2), (coords[4][0] + bw + 4, coords[4][1] + bh//2), width=4)
    draw_arrow(d, (coords[4][0], coords[4][1] + bh//2), (coords[5][0] + bw + 4, coords[5][1] + bh//2), width=4)

    save_diagram(img, "fig_5_1_methodology.png")


def gen_fig_6_1():
    """Figure 6.1: End-to-End Microservice Architecture & Asynchronous DAG Topology."""
    W, H = 2200, 1220
    img = Image.new("RGB", (W, H), WHITE)
    d = ImageDraw.Draw(img)

    # Layer 1: Mobile Client
    draw_box(d, (80, 40, 2120, 210),
             text="Flutter v3 Edge Client  |  100 Hz IMU Pitch Guard (35°–60°)  |  Canvas Downsample (1400px, 82% JPEG)  |  Tap-Only Chips",
             fnt=font(26), header="EDGE VIEWPORT LAYER (Android / iOS)", header_fill=MAROON,
             header_fnt=font(26, "bold"), fill=MAROON_LIGHT, outline=MAROON, width=3)

    draw_arrow(d, (1100, 210), (1100, 275), width=4)
    d.text((1125, 226), "HTTP/2 TLS Ingress (Caddy v2.8 | <150 KB Payload)", font=font(22, "italic"), fill=DARK_GRAY)

    # Layer 2: FastAPI DAG Gateway
    draw_box(d, (80, 280, 2120, 440),
             text="FastAPI Async ASGI Orchestrator (Uvicorn)  —  asyncio.gather Concurrent DAG Dispatch  (< 442 ms SLA Target)",
             fnt=font(26, "bold"), header="API TRANSPORT GATEWAY", header_fill=BLUE_DARK,
             header_fnt=font(26, "bold"), fill=BLUE_LIGHT, outline=BLUE_DARK, width=3)

    # Parallel Fan-out arrows
    for bx in (400, 1100, 1800):
        draw_arrow(d, (1100, 440), (bx, 505), width=4)

    # Layer 3: 3 Parallel DAG Branches
    branches = [
        ((80, 510, 720, 770), "BRANCH 1: LOCAL CV WORKER", "CIPA DC-008 K intrinsics\nFastSAM Segmentation (~40 ms)\nDINOv2 ViT-S/14 Pooling (384-d)\nDepth Anything V2 Metric Field"),
        ((780, 510, 1420, 770), "BRANCH 2: CLOUD SEMANTIC", "Gemini 2.5 Flash-Lite Async\nOpen-Vocabulary Dish Tags Only\nStrict Invariant I1 Isolation:\nZero Numeric Output Permitted"),
        ((1480, 510, 2120, 770), "BRANCH 3: CONTEXT PRE-FETCH", "Redis In-Memory Cache Query\nRegistered User Tableware Fleet\nDaily VoI Attention Counter\nHome vs Dining-Out Flag"),
    ]
    for box, hdr, txt in branches:
        draw_box(d, box, text=txt, fnt=font(24), header=hdr, header_fill=BLUE_DARK,
                 header_fnt=font(23, "bold"), fill=WHITE, outline=BLUE_DARK, width=3)
        draw_arrow(d, ((box[0] + box[2]) // 2, 770), (1100, 835), width=4)

    # Layer 4: Deterministic Core
    draw_box(d, (80, 840, 2120, 1010),
             text="Rim Lock Z = f·D_true/d_maj  |  Double-Surface Integral (Z_bot - Z_food)  |  ICMR-NIN IFCT Density  |  5k-Draw Conformal [p10, p90]",
             fnt=font(25), header="DETERMINISTIC NUMERIC & NUTRITION CORE (NumPy / SciPy)",
             header_fill=MAROON, header_fnt=font(25, "bold"), fill=BLUE_MED, outline=MAROON, width=3)

    draw_arrow(d, (1100, 1010), (1100, 1060), width=4)

    # Layer 5: Relational Storage
    draw_box(d, (80, 1065, 2120, 1185),
             text="SQLite WAL / PostgreSQL 14-Entity Relational Schema  |  Append-Only BEFORE UPDATE/DELETE Triggers (Invariant I5)",
             fnt=font(25), fill=LIGHT_GRAY, outline=BLACK, width=3)

    save_diagram(img, "fig_6_1_dag_architecture.png")


def gen_fig_6_2():
    """Figure 6.2: Decision Logic and Dining Context Gate."""
    W, H = 2200, 1120
    img = Image.new("RGB", (W, H), WHITE)
    d = ImageDraw.Draw(img)

    # Top Start node
    draw_box(d, (720, 40, 1480, 165),
             text="Meal Image Capture + EXIF (f_35mm) + IMU Pitch θ",
             fnt=font(26, "bold"), fill=BLUE_LIGHT, outline=BLUE_DARK, width=3)

    draw_arrow(d, (1100, 165), (1100, 225), width=4)

    # Gate 1: Pitch Invariant I1
    draw_box(d, (740, 230, 1460, 360),
             text="GATE 1: Photogrammetric Pitch Guard\nIs  35.0° ≤ θ ≤ 60.0° ?",
             fnt=font(26, "bold"), fill=MAROON_LIGHT, outline=MAROON, width=3)

    # Reject Branch Left
    draw_arrow(d, (740, 295), (430, 295), width=4)
    d.text((530, 258), "NO (Invalid Tilt)", font=font(22, "bold"), fill=MAROON)
    draw_box(d, (60, 230, 425, 360),
             text="Shutter Disabled\nAmber Guidance Toast:\nTilt 35° to 60°",
             fnt=font(24), fill=WHITE, outline=MAROON, width=3)

    # Pass Down to Gate 2
    draw_arrow(d, (1100, 360), (1100, 440), width=4)
    d.text((1120, 385), "YES (Capture Accepted)", font=font(22, "bold"), fill=BLACK)

    draw_box(d, (700, 445, 1500, 580),
             text="GATE 2: Execution Track & Context Router\nSelect Mode: Ambient Fast-Path vs. Calibrated Lab",
             fnt=font(26, "bold"), fill=BLUE_MED, outline=BLUE_DARK, width=3)

    # Four bottom pathways
    cols = [
        (70, "Ambient Home Dining\n(Track 1)", "DINOv2 Vessel Re-ID ≥ 0.85\nLocks Registered D_true & r(z)\nConformal [p10, p90] + Chips"),
        (590, "Commercial Dining\n(Track 1)", "Fast-Path Universal Prior\n1.35× Absorbed Oil Shield\nAttention ≤ 1 Q/meal"),
        (1110, "Vessel Calibration Lab\n(Track 2)", "ISO 216 A4 Grid (7×9, 20mm)\nsolvePnP Pose Recovery\nSaves D_true, r(z), V_cap"),
        (1630, "Clinical Weighed Audit\n(Track 2)", "Manual Digital Scale Sheet\nGround Truth Mass (±0.1 g)\nAppend-Only Audit Log (I5)"),
    ]
    cw = 500
    for idx, (cx, hdr, txt) in enumerate(cols):
        center_x = cx + cw // 2
        draw_arrow(d, (1100, 580), (center_x, 675), width=3)
        hcol = BLUE_DARK if idx < 2 else MAROON
        draw_box(d, (cx, 680, cx + cw, 1050), text=txt, fnt=font(24), header=hdr.replace("\n", " — "),
                 header_fill=hcol, header_fnt=font(22, "bold"), fill=WHITE, outline=hcol, width=3)

    save_diagram(img, "fig_6_2_decision_gate.png")


def gen_fig_8_1():
    """Figure 8.1: Laboratory Optometry Experimental Rig & Benchmarking Array."""
    W, H = 2200, 1040
    img = Image.new("RGB", (W, H), WHITE)
    d = ImageDraw.Draw(img)

    # Left half: Geometric Optical Rig Diagram
    draw_box(d, (50, 50, 1280, 980), fill=WHITE, outline=BLACK, width=3)
    d.text((80, 75), "A. GONIOMETRIC OPTICAL TESTBED GEOMETRY", font=font(26, "bold"), fill=MAROON)

    # Tabletop horizontal line
    d.line([(120, 820), (1210, 820)], fill=BLACK, width=5)
    d.text((130, 835), "Horizontal Datum Plane (Illuminance Chamber: 150 – 1,200 lux)", font=font(22), fill=DARK_GRAY)

    # Checkerboard A4 target perspective quad on tabletop
    d.polygon([(340, 820), (940, 820), (860, 735), (420, 735)], fill=BLUE_LIGHT, outline=BLACK, width=3)
    for k in range(1, 9):
        t = k / 9.0
        d.line([(340 + t * 600, 820), (420 + t * 440, 735)], fill=BLACK, width=2)
    for row_t in (0.33, 0.67):
        y_r = 820 - row_t * 85
        xl = 340 + row_t * 80
        xr = 940 - row_t * 80
        d.line([(xl, y_r), (xr, y_r)], fill=BLACK, width=2)
    d.text((445, 868), "ISO 216 A4 Checkerboard (7×9, 20.0 mm)", font=font(23, "bold"), fill=BLACK)

    # Parabolic bowl sitting on checkerboard (rim endpoints at y=650 connected directly to bowl wall arc)
    d.arc([500, 540, 780, 760], start=0, end=180, fill=MAROON, width=5)
    d.ellipse([500, 625, 780, 675], fill=BLUE_MED, outline=MAROON, width=4)
    d.line([(500, 650), (780, 650)], fill=BLACK, width=2)
    d.text((795, 635), "D_true (Rim Major Axis)", font=font(23, "bold"), fill=MAROON)

    # Phone mounted on goniometric arc at distance Z, angle theta
    draw_box(d, (170, 210, 360, 285), text="Smartphone\nVivo V2253", fnt=font(22, "bold"),
             fill=BLUE_DARK, text_fill=WHITE, outline=BLACK, width=3)
    # Optical ray from phone to bowl center
    d.line([(290, 285), (640, 650)], fill=MAROON, width=4)
    # Vertical reference line and non-overlapping Z / theta annotations cleanly to right of ray
    d.line([(290, 285), (290, 820)], fill=MID_GRAY, width=2)
    d.text((525, 365), "Working Distance Z: 25–85 cm\nPitch Angle θ: 15°–80°", font=font(24, "bold"), fill=BLACK)
    draw_arrow(d, (515, 395), (455, 445), fill=DARK_GRAY, width=2, head_len=12, head_w=7)
    d.text((130, 150), "360° Goniometer Mount\n(±0.5° Precision)", font=font(22), fill=DARK_GRAY)

    # Right half: Metrology & Ground-Truth Reference Array
    draw_box(d, (1330, 50, 2150, 980), fill=LIGHT_GRAY, outline=BLUE_DARK, width=3)
    d.text((1365, 75), "B. PHYSICAL GROUND-TRUTH INSTRUMENTATION", font=font(25, "bold"), fill=BLUE_DARK)

    inst = [
        ("Dimensional Metrology", "Mitutoyo 500-196-30 Digimatic Caliper\nRim Diameter D_true & Height H (±0.02 mm)"),
        ("Gravimetric Balance", "A&D FX-300i Analytical Balance\nPortion Component Mass (±0.001 g)"),
        ("Volumetric Displacement", "Pyrex Fluid / 0.1 mm Glass Bead Displacer\nSolids & Granular Volume (±1.0 mL)"),
        ("Photometric Calibration", "Variable LED Lux Array Chamber\nControlled 150 – 1,200 lux (±5 lux)"),
    ]
    for idx, (hdr, txt) in enumerate(inst):
        y1 = 155 + idx * 200
        draw_box(d, (1375, y1, 2105, y1 + 170), text=txt, fnt=font(23), header=hdr,
                 header_fill=BLUE_DARK if idx % 2 == 0 else MAROON, header_fnt=font(24, "bold"),
                 fill=WHITE, outline=DARK_GRAY, width=2)

    save_diagram(img, "fig_8_1_lab_rig.png")


def gen_fig_9_1():
    """Figure 9.1: Dual-Panel Empirical Volumetric MAPE & Split-Conformal Coverage Chart."""
    W, H = 2200, 960
    img = Image.new("RGB", (W, H), WHITE)
    d = ImageDraw.Draw(img)

    # Panel A: Bar chart comparing Volumetric/Caloric MAPE across systems
    d.text((90, 40), "(a) Volumetric & Caloric Error Comparison Across Systems (%)", font=font(27, "bold"), fill=BLACK)
    ax_x1, ax_y1, ax_x2, ax_y2 = 140, 120, 1030, 770
    d.line([(ax_x1, ax_y1), (ax_x1, ax_y2), (ax_x2, ax_y2)], fill=BLACK, width=4)

    # Y grid ticks 0 to 50%
    for pct in range(0, 51, 10):
        yy = ax_y2 - int((pct / 50.0) * (ax_y2 - ax_y1))
        d.line([(ax_x1 - 8, yy), (ax_x2, yy)], fill=BLUE_MED if pct > 0 else BLACK, width=2)
        d.text((ax_x1 - 65, yy - 14), f"{pct}%", font=font(22), fill=BLACK)

    systems = [
        ("Cal AI\n(Black-Box)", 44.8, 41.2),
        ("DietAI24\n(RAG VLM)", 38.6, 24.6),
        ("goFOOD\n(Ref Card)", 31.8, 26.8),
        ("MessMate\n(Proposed)", 6.8, 7.9),
    ]
    bw = 62
    for idx, (label, v_err, c_err) in enumerate(systems):
        cx = ax_x1 + 115 + idx * 215
        vh = int((v_err / 50.0) * (ax_y2 - ax_y1))
        ch = int((c_err / 50.0) * (ax_y2 - ax_y1))
        col_v = MAROON if idx == 3 else BLUE_DARK
        col_c = MAROON_LIGHT if idx == 3 else BLUE_MED
        d.rectangle([cx - bw - 4, ax_y2 - vh, cx - 4, ax_y2], fill=col_v, outline=BLACK, width=2)
        d.rectangle([cx + 4, ax_y2 - ch, cx + bw + 4, ax_y2], fill=col_c, outline=BLACK, width=2)
        d.text((cx - bw, ax_y2 - vh - 32), f"{v_err}%", font=font(20, "bold"), fill=BLACK)
        d.text((cx + 8, ax_y2 - ch - 32), f"{c_err}%", font=font(20, "bold"), fill=BLACK)
        draw_centered_text(d, (cx - 95, ax_y2 + 12, cx + 95, ax_y2 + 80), label, font(21, "bold"), fill=BLACK)

    # Panel A Legend
    d.rectangle([630, 125, 660, 152], fill=BLUE_DARK, outline=BLACK, width=2)
    d.text((670, 125), "Volumetric MAPE (Baseline / MessMate: Maroon)", font=font(19), fill=BLACK)
    d.rectangle([630, 165, 660, 192], fill=BLUE_MED, outline=BLACK, width=2)
    d.text((670, 165), "Caloric MAPE (Lower is Better)", font=font(19), fill=BLACK)

    # Panel B: Conformal Calibration Coverage & Logging Speedup
    d.text((1170, 40), "(b) Split-Conformal Coverage vs. Nominal Target (%)", font=font(27, "bold"), fill=BLACK)
    bx_x1, bx_y1, bx_x2, bx_y2 = 1230, 120, 2110, 770
    d.line([(bx_x1, bx_y1), (bx_x1, bx_y2), (bx_x2, bx_y2)], fill=BLACK, width=4)

    for pct in range(50, 101, 10):
        yy = bx_y2 - int(((pct - 50) / 50.0) * (bx_y2 - bx_y1))
        d.line([(bx_x1 - 8, yy), (bx_x2, yy)], fill=BLUE_MED if pct > 50 else BLACK, width=2)
        d.text((bx_x1 - 65, yy - 14), f"{pct}%", font=font(22), fill=BLACK)

    cov_pts = [
        ("α = 0.30\n(Nom. 70%)", 70.0, 72.4, "±28.2 kcal"),
        ("α = 0.20\n(Nom. 80%)", 80.0, 82.8, "±38.6 kcal"),
        ("α = 0.10\n(Nom. 90% I2)", 90.0, 92.4, "±52.4 kcal"),
    ]
    for idx, (lbl, nom, emp, band) in enumerate(cov_pts):
        cx = bx_x1 + 145 + idx * 270
        nh = int(((nom - 50) / 50.0) * (bx_y2 - bx_y1))
        eh = int(((emp - 50) / 50.0) * (bx_y2 - bx_y1))
        d.rectangle([cx - 62, bx_y2 - nh, cx - 4, bx_y2], fill=BLUE_MED, outline=BLACK, width=2)
        d.rectangle([cx + 4, bx_y2 - eh, cx + 62, bx_y2], fill=MAROON, outline=BLACK, width=2)
        d.text((cx - 58, bx_y2 - nh - 30), f"{nom:.0f}%", font=font(20, "bold"), fill=BLACK)
        d.text((cx + 8, bx_y2 - eh - 30), f"{emp:.1f}%", font=font(20, "bold"), fill=MAROON)
        draw_centered_text(d, (cx - 105, bx_y2 + 12, cx + 105, bx_y2 + 88), f"{lbl}\n{band}", font(20, "bold"), fill=BLACK)

    # Panel B Legend
    d.rectangle([1260, 130, 1290, 158], fill=BLUE_MED, outline=BLACK, width=2)
    d.text((1302, 130), "Nominal Target (1 − α)", font=font(20), fill=BLACK)
    d.rectangle([1260, 170, 1290, 198], fill=MAROON, outline=BLACK, width=2)
    d.text((1302, 170), "Empirical MessMate Coverage (Certified ≥ Target)", font=font(20), fill=MAROON)

    save_diagram(img, "fig_9_1_benchmarks.png")


if __name__ == "__main__":
    gen_fig_1_1()
    gen_fig_5_1()
    gen_fig_6_1()
    gen_fig_6_2()
    gen_fig_8_1()
    gen_fig_9_1()
