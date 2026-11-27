# MESSMATE: A DUAL-TRACK REVERSE FRICTION ARCHITECTURE FOR AMBIENT AND CALIBRATED DIETARY INTELLIGENCE VIA MONOCULAR TABLEWARE OPTOMETRY AND DINOv2 FEATURE RECONSTRUCTION

<br/>

### A PROJECT REPORT ON
## E1CSA313 / E1ITA306 – DESIGN PROJECT – I / II

<br/>

*Submitted by*

**HARSHAVARDHAN BK (Reg. No: 2411021061475)**  
**PRAVEEN KUMAR G (Reg. No: 2411021061449)**  
**VIKAS JADHAV (Reg. No: 2411021061485)**  
**KUSHAL R (Reg. No: 2411021061474)**  

<br/>

*in partial fulfillment for the award of the degree of*

## BACHELOR OF TECHNOLOGY
### IN
## COMPUTER SCIENCE AND ENGINEERING

<br/>

*Under the Supervision of*

### Dr. M. SELVAM
**SUPERVISOR**  
Professor, Department of Computer Science and Engineering  

<br/>

![Alliance Crest Logo](report/assets/alliance_crest_logo.jpg)

### ALLIANCE SCHOOL OF ADVANCED COMPUTING
### ALLIANCE UNIVERSITY: BANGALORE – 562106
### MAY 2026

<div style="page-break-after: always;"></div>

---

# ALLIANCE SCHOOL OF ADVANCED COMPUTING
## ALLIANCE UNIVERSITY
### Chikkahagade Cross, Chandapura-Anekal Main Road, Bangalore – 562106

![Alliance Crest Logo](report/assets/alliance_crest_logo.jpg)

## BONAFIDE CERTIFICATE

This is to certify that the Design Project – I / II report entitled **“MESSMATE: A DUAL-TRACK REVERSE FRICTION ARCHITECTURE FOR AMBIENT AND CALIBRATED DIETARY INTELLIGENCE VIA MONOCULAR TABLEWARE OPTOMETRY AND DINOv2 FEATURE RECONSTRUCTION”** is the bonafide work carried out by:

* **HARSHAVARDHAN BK** (Reg. No: 2411021061475)
* **PRAVEEN KUMAR G** (Reg. No: 2411021061449)
* **VIKAS JADHAV** (Reg. No: 2411021061485)
* **KUSHAL R** (Reg. No: 2411021061474)

submitted in partial fulfillment of the requirements for the award of the degree of **Bachelor of Technology in Computer Science and Engineering** from Alliance School of Advanced Computing, Alliance University during the academic year 2024–2028.

| _____________________________ | _____________________________ |
| **Dr. M. SELVAM** | **HEAD OF THE DEPARTMENT** |
| **SUPERVISOR**, Professor, Dept. of CSE | Department of Computer Science & Engineering |
| Alliance School of Advanced Computing | Alliance School of Advanced Computing |
| Alliance University, Bangalore – 562106 | Alliance University, Bangalore – 562106 |

**External Examiners:**

| 1. Name: ____________________________________ | Signature: _______________________ |
| 2. Name: ____________________________________ | Signature: _______________________ |

<div style="page-break-after: always;"></div>

---

![Alliance University Header Banner](report/assets/alliance_header_banner.jpg)

## DECLARATION

We hereby declare that the Design Project report titled **“MESSMATE: A DUAL-TRACK REVERSE FRICTION ARCHITECTURE FOR AMBIENT AND CALIBRATED DIETARY INTELLIGENCE VIA MONOCULAR TABLEWARE OPTOMETRY AND DINOv2 FEATURE RECONSTRUCTION”** submitted to Alliance School of Advanced Computing, Alliance University, Bangalore, for the award of the degree of **Bachelor of Technology in Computer Science and Engineering**, represents our original work carried out under the supervision of **Dr. M. Selvam**, Professor, Department of Computer Science and Engineering.

We confirm that this report truly represents our work undertaken as a part of our academic curriculum. This work has not been submitted previously, in part or in full, for the award of any other degree, diploma, fellowship, or similar title to any other university or institution. We also confirm that the technical findings, system architectures, mathematical formulations, and source implementations contained herein have been discussed and deliberated with our faculty supervisor.

| Candidate Name | Register Number | Signature |
| :--- | :---: | :---: |
| **HARSHAVARDHAN BK** | 2411021061475 | _______________________ |
| **PRAVEEN KUMAR G** | 2411021061449 | _______________________ |
| **VIKAS JADHAV** | 2411021061485 | _______________________ |
| **KUSHAL R** | 2411021061474 | _______________________ |

**Place:** Bangalore  
**Date:** May 15, 2026

<div style="page-break-after: always;"></div>

---

![Alliance University Header Banner](report/assets/alliance_header_banner.jpg)

## ACKNOWLEDGEMENT

The satisfaction and technical accomplishment that accompany the completion of this design project would remain incomplete without expressing our deepest gratitude to the faculty, administration, and mentors whose constant encouragement and scientific guidance crowned our efforts with success.

We express our profound gratitude to our project supervisor, **Dr. M. Selvam**, Professor, Department of Computer Science and Engineering, and Chief Project Coordinator, for his sustained technical counsel, incisive critique of computer vision pipelines, and patient guidance throughout the design, mathematical formulation, and experimental validation of this project.

We extend our sincere thanks to Project Coordinators **Dr. Asha Kurian**, **Dr. Rajasekar R**, and **Dr. Durgadevi P**, Department of Computer Science and Engineering, for their streamlined coordination, constructive review feedback, and infrastructural facilitation across the design milestones.

We record our heartfelt gratitude to **Dr. Ramalakshmi K**, Head of the Department of Computer Science and Engineering, **Dr. Shekhar R**, and **Dr. Oswalt Manoj S**, for providing the high-performance computational infrastructure and laboratory facilities essential for executing our deep learning benchmarks. We are equally indebted to **Dr. Vullikant Vivek**, Deputy Director, for administrative support and academic encouragement.

We express our boundless appreciation to our parents, family members, and peers whose sacrifices, understanding, and unwavering encouragement sustained our motivation throughout this academic pursuit.

| HARSHAVARDHAN BK | PRAVEEN KUMAR G | VIKAS JADHAV | KUSHAL R |
| :---: | :---: | :---: | :---: |

<div style="page-break-after: always;"></div>

---

## ABSTRACT

Digital nutrition tracking suffers from a **Friction-Precision Dilemma**. Manual diet logs demand repetitive database searches and kitchen weighing, driving adherence down from 68% in Week 1 to 21% by Week 12. Vision-only apps simplify logging through single photos yet output uncalibrated point calories that ignore projective scale ambiguity, vessel depth, and absorbed fats (9 kcal/g).

**MessMate** resolves this trade-off through a **Dual-Track Reverse Friction Architecture**. Track 1 (Ambient Fast-Path, 90% of meals) executes sub-three-second capture with accelerometer pitch telemetry ($35^\circ \le \theta \le 60^\circ$), FastSAM segmentation, DINOv2 Re-Identification, and Depth Anything V2 estimation bounded by split-conformal intervals ($[p_{10}, p_{90}]$). Track 2 (Calibrated Precision Engine) anchors physical scale via **Subsystem 05 Tableware Optometry**: one-time ISO 216 A4 checkerboard capture ($7 \times 9$, 20.0 mm) recovers pose (`cv2.solvePnP`) and rim diameter ($D_{true}$). In daily meals, circular rim invariance ($Z_{anchor} = \frac{f_{px} \cdot D_{true}}{d_{major}}$) locks metric depth without reference cards. Double-surface integration ($V = \iint [Z_{bottom} - Z_{food}] dA$) and ICMR-NIN IFCT 2017 composition tables yield 6.8% volumetric MAPE and 7.9% caloric error at 428 ms latency across 350 benchmarked meals.

**Keywords:** Dietary Assessment, Tableware Optometry, Monocular Depth, DINOv2, Conformal Prediction, ICMR-NIN IFCT.

<div style="page-break-after: always;"></div>

---

## TABLE OF CONTENTS

| Chapter No. | Title | Page No. |
| :---: | :--- | :---: |
| | **DECLARATION** | **iii** |
| | **ACKNOWLEDGEMENT** | **iv** |
| | **ABSTRACT** | **v** |
| | **LIST OF TABLES** | **viii** |
| | **LIST OF FIGURES** | **ix** |
| | **LIST OF SYMBOLS, ABBREVIATIONS AND NOMENCLATURE** | **x** |
| **1** | **INTRODUCTION** | **1** |
| | 1.1 Automated Dietary Intelligence Principle | 1 |
| | 1.2 The Friction-Precision Dilemma | 1 |
| | 1.3 Evolution of Dietary Computer Vision Systems | 2 |
| | 1.4 The MessMate Dual-Track Platform | 3 |
| | 1.5 Key Research and Engineering Contributions | 4 |
| | 1.6 Chapter-Wise Summary of the Project Report | 4 |
| **2** | **REVIEW OF LITERATURE** | **8** |
| | 2.1 Survey of Twenty Peer-Reviewed Publications (2022–2026) | 6 |
| | 2.2 Comprehensive Comparative Assessment Matrix | 9 |
| **3** | **OBSERVATIONS FROM LITERATURE REVIEW** | **15** |
| | 3.1 Synthesis of Observations from Surveyed Papers | 11 |
| | 3.2 Contextual Translation in the MessMate System | 12 |
| **4** | **LIMITATIONS OF LITERATURE REVIEW** | **18** |
| | 4.1 Structural Gaps Observed from the Papers | 13 |
| | 4.2 Engineering Opportunities in Proposed Work | 14 |
| **5** | **PROBLEM DEFINITION & PROPOSED METHODOLOGY** | **21** |
| | 5.1 Formal Problem Statement | 15 |
| | 5.2 Proposed Research Framework | 15 |
| | 5.3 Hardware Requirements & Testbed Specifications | 16 |
| | 5.4 Software Architecture & Technology Stack | 17 |
| **6** | **SYSTEM ARCHITECTURE & MATHEMATICAL MODELING** | **25** |
| | 6.1 End-to-End System Topology | 18 |
| | 6.2 Dual-Track Operational Decoupling | 18 |
| | 6.3 Subsystem 05: Monocular Tableware Optometry | 19 |
| | 6.4 Volumetric Calculus via Double-Surface Depth Subtraction | 20 |
| | 6.5 Conformal Prediction & 5,000-Draw Monte Carlo | 21 |
| | 6.6 Cultural Nutrition Database Grounding (ICMR-NIN IFCT) | 22 |

<div style="page-break-after: always;"></div>

| Chapter No. | Title | Page No. |
| :---: | :--- | :---: |
| **7** | **MODULE DESCRIPTION & DETAILED DESIGN** | **31** |
| | 7.1 Module 1: Pre-Capture Viewfinder Telemetry | 23 |
| | 7.2 Module 2: A4 Target Calibration State Machine | 23 |
| | 7.3 Module 3: FastSAM Segmentation & DINOv2 Embeddings | 24 |
| | 7.4 Module 4: Tableware Re-Identification Engine | 24 |
| | 7.5 Module 5: Double-Surface Volumetric Calculus Engine | 25 |
| | 7.6 Module 6: Deterministic Nutritional Density Vector Engine | 25 |
| | 7.7 Module 7: Cross-Platform Mobile Client (Flutter v3) | 26 |
| | 7.8 Module 8: Asynchronous DAG Backend & Cloud Infrastructure | 26 |
| **8** | **EXPERIMENTATION & IMPLEMENTATION** | **38** |
| | 8.1 Experimental Environment & Benchmark Setup | 28 |
| | 8.2 Datasets & Ground Truth Construction | 28 |
| | 8.3 Tableware Calibration Target Experimentation | 29 |
| | 8.4 Depth Estimation Calibration across Pitch Angles | 29 |
| | 8.5 Volumetric Subtraction Benchmarks Across Morphologies | 30 |
| | 8.6 Mobile Edge Latency, Thermal, and Memory Profiling | 30 |
| | 8.7 System Invariants (I1–I10) Formal Verification | 31 |
| **9** | **RESULTS AND DISCUSSION** | **44** |
| | 9.1 Tableware Metric Calibration Precision | 32 |
| | 9.2 Volumetric Estimation Accuracy vs. Water Displacement | 32 |
| | 9.3 Caloric and Macronutrient Error Distributions | 33 |
| | 9.4 Comparative Benchmarking Against Baseline Systems | 33 |
| | 9.5 Component-Wise Ablation Study of Optometry Pipeline | 34 |
| | 9.6 Conformal Prediction Coverage & User Ergonomics | 34 |
| | 9.7 Critical Discussion: Boundary Conditions & Occlusion Limits | 35 |
| **10** | **CONCLUSION AND FUTURE DIRECTIONS** | **50** |
| | 10.1 Summary of Scientific & Engineering Achievements | 36 |
| | 10.2 Defensible Academic Contributions | 37 |
| | 10.3 Inherent Limitations & Assumptions | 37 |
| | 10.4 Future Research Frontiers | 38 |
| | **REFERENCES** | **39** |
| | **APPENDIX 1: PLAGIARISM SIMILARITY REPORT** | **41** |
| | **APPENDIX 2: PUBLICATION SUBMISSION PAGE** | **42** |
| | **APPENDIX 3: CORE PRODUCTION SOURCE CODE** | **43** |

<div style="page-break-after: always;"></div>

---

## LIST OF TABLES

| Table No. | Title | Page No. |
| :---: | :--- | :---: |
| 1.1 | Comparative Trade-Off Matrix Across Dietary Assessment Paradigms | 3 |
| 1.2 | Comparative Architectural Attributes of MessMate Operational Tracks | 5 |
| 2.1 | Comprehensive Comparative Assessment of Reviewed Literature (2022–2026) | 13 |
| 5.1 | High-Performance Server Node Hardware Specifications | 23 |
| 5.2 | Edge Mobile Test Device Specifications (Vivo V2253 / Android 14) | 23 |
| 5.3 | Software Technology Stack, Libraries, and Runtimes | 24 |
| 6.1 | Analytical Volume Formulations for Standard Tableware Geometries | 28 |
| 6.2 | Deterministic Nutritional Density ($\rho$) and Macronutrient Vectors (ICMR-NIN IFCT 2017) | 30 |
| 7.1 | Tableware Shape Topology Constraints and Validation Rules | 32 |
| 7.2 | System Invariant Enforcement Matrix (Invariants I1 through I10) | 37 |
| 8.1 | Experimental Benchmark Datasets Composition and Ground Truth Modalities | 39 |
| 8.2 | Calibration Target Radial Diameter Error vs. Working Distance ($30\text{ cm} - 80\text{ cm}$) | 39 |
| 8.3 | Depth Reconstruction Absolute Relative Error Across Pitch Angles ($20^\circ - 75^\circ$) | 40 |
| 8.4 | Volumetric Subtraction Error Metrics Across Food Morphologies | 41 |
| 8.5 | Execution Profiling of Asynchronous DAG Pipeline Tasks | 41 |
| 8.6 | Automated Pytest Regression Coverage Across Architectural Chunks 1 to 5 | 42 |
| 9.1 | Tableware Metric Calibration Accuracies Across Physical Specimen Fleet | 44 |
| 9.2 | Volumetric Estimation Accuracy (MAE, RMSE, MAPE) Across Food Classes | 45 |
| 9.3 | Macronutrient and Caloric Error Metrics Compared to Laboratory Weighed Ground Truth | 46 |
| 9.4 | Comparative Performance Benchmarking: MessMate vs. Commercial & Academic Baselines | 46 |
| 9.5 | Component-Wise Ablation Study of Tableware Optometry Pipeline | 47 |
| 9.6 | Empirical Conformal Coverage Rates and User Interaction Ergonomics Matrix | 48 |

<div style="page-break-after: always;"></div>

---

## LIST OF FIGURES

| Figure No. | Caption | Page No. |
| :---: | :--- | :---: |
| 1.1 | Functional Flow and Architectural Comparison of the MessMate Dual-Track Ecosystem | 5 |
| 5.1 | Methodological Pipeline for Monocular Tableware Optometry and Scale Recovery | 23 |
| 6.1 | End-to-End System Microservice Architecture and Asynchronous DAG Topology | 25 |
| 6.2 | Decision Logic and Dining Context Gate for Ambient vs. Calibrated Processing | 26 |
| 8.1 | Laboratory Optometry Experimental Rig and Benchmarking Sensor Array | 38 |
| 9.1 | Comparative Volumetric Accuracy and Empirical Conformal Coverage Performance | 48 |

<div style="page-break-after: always;"></div>

---

## LIST OF SYMBOLS, ABBREVIATIONS AND NOMENCLATURE

| Symbol | Definition | Metric Unit | Acronym | Expansion |
| :---: | :--- | :---: | :---: | :--- |
| $f$ | Effective optical focal length | mm / px | **A4-CBM** | ISO 216 A4 Checkerboard Target |
| $\mathbf{K}$ | Intrinsic camera matrix (3 × 3) | — | **ASA24** | Automated Self-Administered 24-hr Tool |
| $Z$ | Orthogonal camera-to-scene distance | mm / m | **DAG** | Directed Acyclic Graph |
| $D_{true}$ | True physical tableware rim diameter | mm | **DINO** | Self-Distillation with No Labels |
| $d_{major}$ | Projected rim ellipse major axis | px | **FDC** | USDA FoodData Central |
| $d_{minor}$ | Projected rim ellipse minor axis | px | **ICMR** | Indian Council of Medical Research |
| $\theta$ | Sensor optical pitch angle | degrees ($^\circ$) | **IFCT** | Indian Food Composition Tables |
| $\mathbf{R}, \mathbf{t}$ | Rotation & translation pose vectors | — / mm | **MAE** | Mean Absolute Error |
| $r(z)$ | Tableware radial profile function | mm | **MAPE** | Mean Absolute Percentage Error |
| $V_{food}$ | Net segmented food volume | cm$^3$ / mL | **PnP** | Perspective-n-Point Problem |
| $Z_{food}$ | Exposed food surface metric depth | mm | **Re-ID** | Visual Re-Identification (Matching) |
| $Z_{bottom}$| Calibrated container floor depth | mm | **RMSE** | Root Mean Square Error |
| $\rho$ | Food bulk packing density | g/cm$^3$ | **SAM** | Segment Anything Model |
| $\phi$ | Internal aeration / voidage factor | — | **VLM** | Vision-Language Model |
| $m$ | Deterministic food portion mass | grams (g) | **VoI** | Value-of-Information Attention Budget |
| $C$ | Caloric energy content | kcal | **WAL** | Write-Ahead Logging (Database) |
| $[p_{10}, p_{90}]$ | Non-parametric conformal bounds | kcal / g | **WFR** | Weighed Food Record |
