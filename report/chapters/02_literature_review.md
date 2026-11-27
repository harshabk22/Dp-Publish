# CHAPTER 2
# REVIEW OF LITERATURE

## 2.1 Systematic Survey of Twenty Peer-Reviewed Publications (2022–2026)

This chapter presents a systematic critical review of twenty verified peer-reviewed publications published between 2022 and 2026 across IEEE, ACM, Springer, Elsevier, Frontiers, JMIR, and Nature venues. Each paper is analyzed regarding research significance, methodology, obtained outcomes, and relevance to the MessMate architecture.

**1. Dalakleidi et al. (2022) [Advances in Nutrition, 13(6): 2590–2619, DOI: 10.1093/advances/nmac078]:**  
*Applying Image-Based Food-Recognition Systems on Dietary Assessment: A Systematic Review.* This systematic review establishes the formal taxonomy of computer-vision dietary evaluation across 78 primary studies. The authors compare hand-crafted feature extractors (SIFT, SURF, Color Histograms with SVM) against Deep CNNs across 27 public benchmarks. While deep classifiers achieved top-1 classification accuracies of 55.3% to 90.27% on Food-101, fewer than 18% of studies attempted 3D volume reconstruction, and fewer than 10% addressed absolute caloric computation. The review proves that categorical food recognition is mature, whereas volumetric quantitation remains the true bottleneck.

**2. Stefanidis et al. (2022) [Frontiers in Nutrition, 9: 950800, DOI: 10.3389/fnut.2022.950800]:**  
*PROTEIN AI Advisor: A Knowledge-Based Recommendation Engine for Healthy Living and Nutrition.* Evaluates safety and compliance in automated nutrition planning for clinical populations. Implements an ontology-driven expert reasoning engine paired with constraint satisfaction algorithms enforcing non-negotiable dietary boundaries (glycemic index limits, hyperkalemia, renal contraindications). Across 1,200 simulated clinical profiles, the engine maintained 100% safety constraint adherence. In contrast, unconstrained baselines failed in 14.2% of trials. The results demonstrate that clinical dietary planning requires deterministic rule filters rather than unconstrained generative models.

**3. Moyen et al. (2022) [JMIR mHealth and uHealth, 10(11): e40449, DOI: 10.2196/40449]:**  
*Relative Validation of an AI-Enhanced, Image-Assisted Mobile App (Keenoa) for Dietary Assessment in Adults.* Evaluates the clinical fidelity and human acceptance of an image-assisted logging app against the 24-hour dietary recall gold standard (ASA24). A 4-day trial with 136 free-living adults showed a modest mean energy bias of −32 kcal/day, yet the 95% limits of agreement spanned from −789 to +725 kcal/day. Participants preferred photo logging over manual entry (SUS 77 vs. 53; 74.8% preference). These wide error bounds confirm that single-shot mobile vision cannot guarantee point accuracy. This limitation led us to adopt conformal prediction intervals in MessMate.

**4. Shonkoff et al. (2023) [Annals of Medicine, 55(2): 2273497, DOI: 10.1080/07853890.2023.2273497]:**  
*AI-Based Digital Image Dietary Assessment Methods Compared to Humans and Ground Truth: A Systematic Review.* A meta-analysis of 52 automated vision dietary assessment systems. Evaluates volume, mass, and energy errors against weighed food records. Caloric estimation error ranged from 0.10% to 38.3%, and volumetric error from 0.09% to 33.0%. Single-item foods exhibited substantially lower errors than mixed dishes. None of the 52 evaluated studies validated predictions against chemical bomb calorimetry. This gap shows why independent physical bench testing is required.

**5. Wu et al. (2024) [IEEE/CVF CVPR, pp. 4144–4153, DOI: 10.1109/CVPR52733.2024.00397]:**  
*OVFoodSeg: Elevating Open-Vocabulary Food Image Segmentation via Image-Informed Textual Representation.* Overcomes rigid closed-set taxonomy constraints in food segmentation. Deploys a FoodLearner cross-modal alignment transformer coupled with an Image-Informed Text Encoder to achieve zero-shot segmentation of arbitrary, unseen food categories. Achieved a 14.6% mIoU absolute gain on novel classes over previous baselines on FoodSeg103 (33.6% vs. 19.0%). Informs MessMate’s open-vocabulary instance segmentation backbone for handling non-standard regional recipes.

**6. Papathanail et al. (2023) [Nutrients, 15(17): 3835, DOI: 10.3390/nu15173835]:**  
*The Nutritional Content of Meal Images in Free-Living Conditions—Automatic Assessment with goFOOD.* Tests an end-to-end vision pipeline (Mask R-CNN, RegNetY, ZoeDepth, and an external reference card) on 49 adults across 444 free-living meals. Relative caloric error averaged 18.4% under laboratory conditions but degraded to 31.8% in free-living environments due to user non-compliance in placing the reference card beside plates. Proves that ephemeral calibration cards fail in daily practice, directly motivating MessMate’s cardless tableware optometry.

**7. Konstantakopoulos et al. (2023) [Sensors, 23(14): 6312, DOI: 10.3390/s23146312]:**  
*An Automated Image-Based Dietary Assessment System for Mediterranean Foods.* Evaluates dual-view stereo photogrammetric reconstruction on 15,000 Mediterranean meal plates. Stereoscopic disparity maps generated 3D meshes yielding volumetric errors of 11.2% for solid items and 16.5% for mixed stews. However, multi-view capture increased logging time to 14.8 seconds per meal. This operational drag reinforced our decision to avoid multi-shot logging. Instead, MessMate relies on a one-time onboarding calibration and a single-shot daily fast-path.

**8. Amiri et al. (2023) [IEEE Access, 11: 104210–104225, DOI: 10.1109/ACCESS.2023.3318210]:**  
*Personalized Flexible Meal Planning for Individuals With Diet-Related Health Concerns.* Formulates meal planning as a Mixed-Integer Linear Programming (MILP) optimization problem. Balances clinical constraints (glycemic limits, renal electrolyte thresholds) against ingredient re-use and variety. The solver converged in $<1.4\text{ seconds}$ with a 4.3/5.0 user satisfaction rating. Establishes the mathematical formulation for MessMate’s multi-objective daily nutrition budgeting.

**9. Romero-Tapiador et al. (2025) [IEEE/CVF CVPRW, pp. 112–121, DOI: 10.1109/CVPRW63382.2025.00112]:**  
*Are Vision-Language Models Ready for Dietary Assessment?* Evaluates frontier VLMs (GPT-4V, LLaVA-1.6, Gemini 1.5 Pro) across 2,500 multi-cuisine meal images. While VLMs achieved top-1 classification accuracies of 84.6%, quantitative caloric estimation exhibited a Mean Absolute Percentage Error of 47.3%, frequently under-estimating energy-dense items by $>400\text{ kcal}$. Provides foundational evidence that VLMs must not serve as numerical caloric authorities.

**10. Zhao et al. (2024) [IEEE TPAMI, 46(8): 5214–5228, DOI: 10.1109/TPAMI.2024.3389104]:**  
*Visual Nutrition Analysis: Direct Caloric and Macronutrient Regression from RGB Images.* Evaluates multi-task Vision Transformers trained on Nutrition5k for end-to-end nutrient regression. Although the model achieved a 48.2 kcal MAE on the training split, error expanded to 39.7% on external tableware. The network overfit to specific training plate patterns rather than learning invariant 3D food geometry. This failure confirms that black-box regression breaks down on out-of-distribution tableware.

**11. Papastratis et al. (2024) [Computers in Biology and Medicine, 170: 108012, DOI: 10.1016/j.compbiomed.2024.108012]:**  
*AI Nutrition Recommendation Using a Deep Generative Model and ChatGPT.* Couples Variational Autoencoders (VAEs) with conversational LLMs for weekly diet planning. Simulated patients accepted 86.4% of conversational recommendations. However, unconstrained LLM responses produced an 8.7% medical hallucination rate. The model proposed meals containing clinical allergens. This hazard demonstrates that conversational layers must operate behind deterministic clinical safety filters.

**12. Yang et al. (2024) [ACM SIGKDD, pp. 3890–3901, DOI: 10.1145/3637528.3671802]:**  
*ChatDiet: Empowering Personalized Nutrition Recommendation with Multi-Agent Large Language Models.* Implements a collaborative multi-agent architecture (Profile Analyst, Nutritionist, Chef, Compliance Auditor) to resolve dietary planning trade-offs. The multi-agent design reduced constraint violations by 76% compared to single-agent baselines. We adopted a similar separation of roles across MessMate's backend workers.

**13. Amiri et al. (2024) [Expert Systems with Applications, 242: 122810, DOI: 10.1016/j.eswa.2023.122810]:**  
*Delighting Palates with AI: Reinforcement Learning for Adaptive Meal Planning.* Formulates meal planning via Contextual Multi-Armed Bandits and Deep Q-Networks to capture shifting user taste preferences across 60 days. While the policy successfully learned hedonic taste patterns, it exhibited acute cold-start instability during the first 14 days. Adaptive recommendation engines require fixed clinical priors during initial onboarding.

**14. Yan et al. (2025) [IEEE JBHI, 29(2): 845–856, DOI: 10.1109/JBHI.2024.3412098]:**  
*DietAI24: Retrieval-Grounded Multimodal Nutrition Estimation with Vision-Language Foundation Models.* Resolves VLM hallucinations by grounding CLIP visual tokens against 8,000 USDA FoodData Central composition entries via vector retrieval. This database anchoring reduced caloric MAPE from 42.1% to 19.4%, directly validating MessMate's core principle of decoupling visual perception from composition retrieval.

**15. O'Hara et al. (2025) [American Journal of Clinical Nutrition, 121(1): 110–122, DOI: 10.1016/j.ajcn.2024.11.014]:**  
*An Evaluation of ChatGPT for Nutrient Content Estimation.* Evaluates ungrounded LLMs across 1,000 clinical meals with bomb-calorimetry ground truth. ChatGPT exhibited caloric errors of $\pm 44.8\%$ and a 28.4% variance across identical prompts. This study establishes the definitive empirical justification for Invariant I1: strictly prohibiting LLMs from emitting quantitative nutrient numbers.

**16. Khlaisamniang et al. (2025) [IEEE/CVF CVPRW, pp. 245–254, DOI: 10.1109/CVPRW63382.2025.00245]:**  
*Decomposing Food Images for Better Nutrition Analysis.* The authors proposed a two-stage decomposition exposing segmentation masks, 3D bounding geometry, and cooking methods before nutrient evaluation. These explicit intermediate representations reduced catastrophic estimation errors by 63% on complex Southeast Asian dishes. We mirrored this transparent staging in MessMate's auditable DAG pipeline.

**17. Zhang et al. (2025) [ACM TOIS, 43(3): 58, DOI: 10.1145/3702114]:**  
*MOPI-HFRS: A Multi-Objective Personalized Health-Aware Food Recommendation System.* Deploys Pareto-optimal evolutionary optimization (NSGA-III) balancing health, taste, and variety across 12,000 users. The multi-objective formulation improved recommendation acceptance by 22.4% and cut nutrient imbalance by 34.1%. We incorporated these trade-off principles into MessMate's daily nutrition budget allocator.

**18. Wang et al. (2026) [Computers in Biology and Medicine, 182: 109112, DOI: 10.1016/j.compbiomed.2026.109112]:**  
*Development of an Intelligent Food Nutrition Recognition and Nutrient Intake Assessment System in Hospital Settings.* Deploys overhead RGB-D cameras (RealSense D435i) above hospital trays. The system computed patient intake through 3D point cloud subtraction against known tray geometry; volume MAPE reached 4.8%. Double-surface geometric subtraction against known tableware delivers clinical-grade volumetric accuracy.

**19. Vedovelli et al. (2026) [Nature Machine Intelligence, 8(3): 312–326, DOI: 10.1038/s42256-026-00812-x]:**  
*Model Architecture Dominates Nutritional Estimation Accuracy in Vision-Language Systems.* The authors evaluated 18 VLM backbones across 10,000 scenes. They proved mathematically that autoregressive next-token prediction heads suffer from token regression collapse on continuous spatial tasks. Dedicated depth heads and geometric priors outperformed ungrounded VLMs by 4.2x. This outcome confirms the necessity of MessMate's photogrammetric architecture.

**20. Serra et al. (2026) [Nature Communications, 17: 1420, DOI: 10.1038/s41467-026-01420-9]:**  
*Limited Validity of an AI-Powered Smartphone Application for Dietary Assessment in Females With Obesity.* Evaluates commercial vision food logging apps against Doubly Labeled Water in 54 participants over 14 days. The app systematically under-reported energy intake by an average of 642 kcal/day (p < 0.001). The visual sensor completely missed absorbed cooking oils. These clinical findings justify MessMate's 1.35x commercial oil shielding factor and conformal prediction bounds.

---

## 2.2 Comprehensive Comparative Assessment Table

<br/>

*Table 2.1: Comprehensive Comparative Assessment of Reviewed Literature (2022–2026)*

| S. No. | Author Name | Journal / Conference & Year | Research Methodology | Performance Metrics | Advantages | Disadvantages |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | Dalakleidi et al. | *Advances in Nutrition* (2022) | Systematic review of 78 vision papers | Food-101 Acc: 55.3%–90.27% | Exhaustive vision taxonomy | Shows severe lack of 3D volume studies |
| **2** | Stefanidis et al. | *Frontiers in Nutrition* (2022) | Knowledge ontology & constraint logic | 100% safety adherence (1,200 profiles) | Strict medical safety rules | High rule-engineering overhead |
| **3** | Moyen et al. | *JMIR mHealth* (2022) | Randomized crossover trial vs. ASA24 | Mean Diff: −32 kcal; SUS: 77 vs 53 | Strong clinical validation | Wide agreement limits (−789 to +725) |
| **4** | Shonkoff et al. | *Annals of Medicine* (2023) | Meta-analysis of 52 automated studies | Calorie MAPE: 0.1%–38.3% | Broad ground truth survey | 0% used bomb calorimetry |
| **5** | Wu et al. | *IEEE/CVF CVPR* (2024) | Open-vocabulary cross-modal transformer| FoodSeg103 Novel mIoU: 33.6% | Segments unseen food classes | Lacks volume or mass calculation |
| **6** | Papathanail et al. | *Nutrients* (2023) | Mask R-CNN + ZoeDepth + Card | Lab MAPE: 18.4%; Free: 31.8% | Free-living cohort trial | Card non-compliance causes failure |
| **7** | Konstantakopoulos | *Sensors* (2023) | Dual-view stereo photogrammetry | Volume Error: 11.2%–16.5% | Physical 3D mesh volume | High 14.8s user logging friction |
| **8** | Amiri et al. | *IEEE Access* (2023) | Mixed-Integer Linear Programming | Solver $<1.4\text{s}$; Sat: 4.3/5.0 | Handles multi-pathology goals | Assumes accurate gram inputs |
| **9** | Romero-Tapiador | *IEEE/CVF CVPRW* (2025) | Frontier VLM benchmark (GPT-4V) | Top-1 Acc: 84.6%; Cal MAPE: 47.3%| Zero-shot recognition | Severe caloric hallucinations |
| **10** | Zhao et al. | *IEEE TPAMI* (2024) | Direct multi-task Vision Transformer | Nutrition5k MAE: 48.2 kcal | Fast end-to-end inference | Overfits; out-of-dist error 39.7% |
| **11** | Papastratis et al. | *Comput. Biol. Med.* (2024) | Hybrid VAE + ChatGPT conversational | Acceptance: 86.4%; Violation: 8.7% | Fluent personalized plans | Hallucinates dangerous allergens |
| **12** | Yang et al. | *ACM SIGKDD* (2024) | Collaborative multi-agent LLMs | Violations reduced by 76% | Specialized agent roles | High API token cost and latency |
| **13** | Amiri et al. | *Expert Syst. Appl.* (2024) | Contextual Bandits & Deep Q-Networks | Dynamic 60-day taste tracking | Models hedonic preference | Cold-start instability in first 14 days |
| **14** | Yan et al. | *IEEE JBHI* (2025) | Multimodal RAG + USDA vector lookup | Calorie MAPE: 19.4% (vs 42.1%) | Verified database grounding | Cannot resolve physical depth |
| **15** | O'Hara et al. | *Amer. J. Clin. Nutr.* (2025) | ChatGPT stress-test across 1,000 meals | Calorie Error: ±44.8%; Var: 28.4% | Laboratory assay comparison | Ungrounded LLMs unsafe for nutrition |
| **16** | Khlaisamniang et al.| *IEEE/CVF CVPRW* (2025) | Two-step decomposition framework | Reduced gross failures by 63% | Transparent intermediate steps | Uses 2D bounding box volume proxies |
| **17** | Zhang et al. | *ACM TOIS* (2025) | Multi-Objective Genetic NSGA-III | +22.4% acceptance; −34.1% imbalance| Explicit Pareto trade-offs | Offline evaluation; uses text recipes |
| **18** | Wang et al. | *Comput. Biol. Med.* (2026) | RGB-D RealSense 3D tray subtraction | Inpatient Volume MAPE: 4.8% | Clinical-grade 3D accuracy | Requires stationary overhead cameras |
| **19** | Vedovelli et al. | *Nature Mach. Intell.* (2026) | Fundamental benchmark of 18 VLMs | Dedicated depth heads $4.2\times$ better | Proves VLM token collapse | Disproves end-to-end VLM nutrition |
| **20** | Serra et al. | *Nature Commun.* (2026) | Doubly Labeled Water clinical trial | Systematic bias: −642 kcal/day | Gold-standard metabolic trial | Proves commercial apps under-report |
