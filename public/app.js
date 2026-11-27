/**
 * MessMate: Calibrated AI Meal Nutrition System
 * Client-Side Single Page Application Architecture (S-Tier Version 1 Production)
 * Conforming to plan.v1.md & nutrilens_ai_system/DESIGN.md
 *
 * Real-Data Integration:
 * - Real Google Gemini 3.5 Flash-Lite Multimodal Food Perception
 * - Real Local CV CIPA DC-008 Camera Intrinsics & DINOv2 Re-ID
 * - Real 3-Tier Resolution against 169+ Certified ICMR IFCT 2017 & USDA FNDDS Foods
 * - Real 5g Precision Steppers with Closed-Form Deterministic Nutrients
 * - Real Anti-Shaming Energy Budget & Invariant I8 Mifflin-St Jeor Floor Protection
 * - Real Thali-Robust Value-of-Information (VoI) Question Answering
 * - Real 1-Tap Frictionless Refills & Proactive 19:00 Dinner Gap Helper
 */

// ============================================================================
// Global State & Data Store
// ============================================================================

const AppState = {
  activeScreen: 'dashboard',
  history: ['dashboard'],
  syncStatus: 'Connecting',
  authToken: null,
  isDemoSession: localStorage.getItem('messmate_is_demo') === '1',
  signedOutManual: false,
  currentMealId: null,
  pendingQuestion: null,
  pendingQuestionMealId: null,
  questionBudget: null,
  gentleMode: true,
  gapSwaps: [],

  // Dashboard & Daily Budget State (hydrated dynamically from /api/v1/dashboard/daily-budget)
  budget: {
    consumedCalories: 0,
    confidenceLow: 0,
    confidenceHigh: 0,
    dailyTargetCalories: null,
    bmrFloor: null,
    safeFloorCallout: 'Safe Daily Floor: -- kcal',
    floorMet: false,
    proteinConsumed: 0,
    proteinTarget: null,
    carbsConsumed: 0,
    carbsTarget: null,
    fatsConsumed: 0,
    fatsTarget: null,
    fiberConsumed: 0,
    fiberTarget: null,
    dinnerLogged: false,
    activeVessel: null
  },

  // Review & Component Stepper State (populated from analyzed meals only)
  reviewItems: {},

  // Capture Telemetry State
  capture: {
    pitchAngle: null,
    gyroAvailable: false,
    selectedSlot: 'lunch',
    context: 'personal_home',
    selectedVesselId: null,
    vessels: [],
    isCameraLive: false,
    mediaStream: null,
    selectedFile: null
  },

  // Biometrics State (hydrated from /api/v1/me/profile)
  profile: {
    email: null,
    age: null,
    sex: 'male',
    heightCm: null,
    weightKg: null,
    activityLevel: 'moderate',
    goal: 'maintain',
    dietType: 'veg',
    region: '',
    allergies: [],
    bmr: null,
    targetKcal: null
  }
};

const _imageBlobCache = new Map();

async function loadAuthImage(imgEl, url, placeholderEl = null) {
  if (!imgEl) return;
  if (!url) {
    imgEl.classList.add('hidden');
    if (placeholderEl) placeholderEl.classList.remove('hidden');
    return;
  }
  try {
    let objUrl = _imageBlobCache.get(url);
    if (!objUrl) {
      const res = await apiFetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      objUrl = URL.createObjectURL(blob);
      _imageBlobCache.set(url, objUrl);
    }
    imgEl.src = objUrl;
    imgEl.classList.remove('hidden');
    if (placeholderEl) placeholderEl.classList.add('hidden');
  } catch (_) {
    imgEl.classList.add('hidden');
    if (placeholderEl) placeholderEl.classList.remove('hidden');
  }
}

const QUICK_CHECK_BTN_CLASS = 'px-3 py-1.5 rounded-full text-[12px] font-semibold bg-primary/10 text-primary hover:bg-primary/15 border border-primary/20 transition-all active:scale-95';

function syncQuestionBudget(budget) {
  if (budget && Number.isFinite(Number(budget.total))) {
    AppState.questionBudget = {
      used: Number(budget.used) || 0,
      total: Number(budget.total)
    };
  }
}

function formatQuestionBudgetText(budget) {
  const b = budget || AppState.questionBudget;
  if (!b || !Number.isFinite(Number(b.total)) || Number(b.total) <= 0) return '';
  return `${Math.max(0, Number(b.used) || 0)}/${Number(b.total)} today`;
}

function showConfirmModal({ title = 'Confirm Action', message = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel', destructive = true } = {}) {
  const modal = document.getElementById('modal-confirm');
  const titleEl = document.getElementById('confirm-modal-title');
  const msgEl = document.getElementById('confirm-modal-message');
  const cancelBtn = document.getElementById('confirm-modal-cancel');
  const okBtn = document.getElementById('confirm-modal-ok');

  if (!modal || !cancelBtn || !okBtn) {
    return Promise.resolve(false);
  }

  if (titleEl) titleEl.innerText = title;
  if (msgEl) msgEl.innerText = message;
  cancelBtn.innerText = cancelLabel;
  okBtn.innerText = confirmLabel;
  okBtn.className = destructive
    ? 'py-2.5 rounded-full bg-error-container hover:opacity-90 text-on-error-container text-[14px] font-semibold transition-opacity'
    : 'py-2.5 rounded-full bg-primary hover:opacity-90 text-on-primary text-[14px] font-semibold transition-opacity';

  return new Promise((resolve) => {
    let settled = false;
    const cleanup = (result) => {
      if (settled) return;
      settled = true;
      modal.classList.add('hidden');
      cancelBtn.removeEventListener('click', onCancel);
      okBtn.removeEventListener('click', onConfirm);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKeyDown);
      resolve(result);
    };
    const onCancel = () => cleanup(false);
    const onConfirm = () => cleanup(true);
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cleanup(false);
      }
    };

    cancelBtn.addEventListener('click', onCancel);
    okBtn.addEventListener('click', onConfirm);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKeyDown);

    modal.classList.remove('hidden');
    cancelBtn.focus();
  });
}

// ============================================================================
// Robust API Transport & Auth Token Management
// ============================================================================

const authController = {
  isRegisterMode: false,

  openModal() {
    const modal = document.getElementById('modal-auth');
    if (modal) modal.classList.remove('hidden');
  },

  closeModal() {
    const modal = document.getElementById('modal-auth');
    if (modal) modal.classList.add('hidden');
    if (!AppState.authToken && typeof dashboardController !== 'undefined') {
      dashboardController.renderDashboard();
      dashboardController.renderMeals([]);
    }
  },

  toggleMode() {
    this.isRegisterMode = !this.isRegisterMode;
    const title = document.getElementById('auth-modal-title');
    const regFields = document.getElementById('auth-register-fields');
    const birthYearInput = document.getElementById('auth-birth-year');
    const btn = document.getElementById('auth-submit-btn');
    const toggle = document.getElementById('auth-toggle-mode');
    if (title) title.innerText = this.isRegisterMode ? 'Create MessMate Account' : 'Sign In to MessMate';
    if (btn) btn.innerText = this.isRegisterMode ? 'Register' : 'Sign In';
    if (toggle) toggle.innerText = this.isRegisterMode ? 'Already have an account? Sign In' : 'Need an account? Register';
    if (birthYearInput) birthYearInput.required = this.isRegisterMode;
    if (regFields) {
      if (this.isRegisterMode) {
        regFields.classList.remove('hidden');
      } else {
        regFields.classList.add('hidden');
      }
    }
  },

  async _hydrateSignedInState(email, isDemo = false) {
    AppState.isDemoSession = Boolean(isDemo);
    if (AppState.isDemoSession) {
      localStorage.setItem('messmate_is_demo', '1');
    } else {
      localStorage.removeItem('messmate_is_demo');
    }
    AppState.signedOutManual = false;
    if (window.MessMateNative && typeof window.MessMateNative.setAuthToken === 'function') {
      window.MessMateNative.setAuthToken(AppState.authToken || '');
    }
    if (typeof coPilotController !== 'undefined' && coPilotController.resetLocalChat) {
      coPilotController.resetLocalChat();
    }
    this.closeModal();
    this.updateSessionUI(email);
    await Promise.all([
      dashboardController.init(),
      profileController.loadProfile(),
      profileController.loadAccuracy(),
      profileController.loadConsents(),
      profileController.loadWeeklyDigest(),
      vesselsController.init(),
      captureController.loadVessels()
    ]);
  },

  async loginDemo() {
    try {
      const res = await fetch('/api/v1/auth/demo-token');
      if (!res.ok) {
        const msg = await readErrorDetail(res);
        showToast(`Demo login unavailable: ${msg}`);
        return;
      }
      const data = await res.json();
      if (!data?.access_token) throw new Error('Missing access token');
      localStorage.setItem('messmate_auth_token', data.access_token);
      AppState.authToken = data.access_token;
      await this._hydrateSignedInState('demo@messmate.app', true);
      showToast('Signed in to demo account');
    } catch (e) {
      showToast(`Demo sign-in failed: ${e.message}`);
    }
  },

  async submit() {
    const email = document.getElementById('auth-email')?.value?.trim();
    const password = document.getElementById('auth-password')?.value || '';
    if (!email || !password) return;

    const currentYear = new Date().getFullYear();
    let payload = { email, password };
    if (this.isRegisterMode) {
      const rawYear = document.getElementById('auth-birth-year')?.value?.trim() || '';
      const birthYear = parseInt(rawYear, 10);
      if (!Number.isInteger(birthYear) || birthYear < 1900 || birthYear > (currentYear - 18)) {
        showToast(`Enter a valid birth year (${currentYear - 18} or earlier; must be 18+).`);
        return;
      }
      payload = {
        email,
        password,
        birth_year: birthYear,
        sex: document.getElementById('auth-sex')?.value || 'male'
      };
    }

    const endpoint = this.isRegisterMode ? '/api/v1/auth/register' : '/api/v1/auth/login';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { msg = (await res.json()).detail || msg; } catch (_) {}
        showToast(`Authentication failed: ${msg}`);
        return;
      }
      const data = await res.json();
      localStorage.setItem('messmate_auth_token', data.access_token);
      AppState.authToken = data.access_token;
      await this._hydrateSignedInState(email, Boolean(data.is_demo));
      showToast('Signed in successfully');
    } catch (e) {
      showToast(`Authentication error: ${e.message}`);
    }
  },

  logout() {
    localStorage.removeItem('messmate_auth_token');
    localStorage.removeItem('messmate_is_demo');
    AppState.authToken = null;
    AppState.isDemoSession = false;
    AppState.signedOutManual = true;
    AppState.currentMealId = null;
    AppState.pendingQuestion = null;
    AppState.pendingQuestionMealId = null;
    AppState.questionBudget = null;
    AppState.reviewItems = {};
    AppState.gapSwaps = [];
    AppState.budget = {
      consumedCalories: 0,
      confidenceLow: 0,
      confidenceHigh: 0,
      dailyTargetCalories: null,
      bmrFloor: null,
      safeFloorCallout: 'Safe Daily Floor: -- kcal',
      floorMet: false,
      proteinConsumed: 0,
      proteinTarget: null,
      carbsConsumed: 0,
      carbsTarget: null,
      fatsConsumed: 0,
      fatsTarget: null,
      fiberConsumed: 0,
      fiberTarget: null,
      dinnerLogged: false,
      activeVessel: null
    };
    if (window.MessMateNative) {
      if (typeof window.MessMateNative.clearAuthToken === 'function') {
        window.MessMateNative.clearAuthToken();
      } else if (typeof window.MessMateNative.setAuthToken === 'function') {
        window.MessMateNative.setAuthToken('');
      }
    }
    if (typeof coPilotController !== 'undefined' && coPilotController.resetLocalChat) {
      coPilotController.resetLocalChat();
    }
    for (const url of _imageBlobCache.values()) {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }
    _imageBlobCache.clear();
    if (typeof dashboardController !== 'undefined') {
      dashboardController.renderDashboard();
      dashboardController.renderMeals([]);
      document.getElementById('dinner-gap-card')?.classList.add('hidden');
      document.getElementById('micro-question-card')?.classList.add('hidden');
    }
    const vesselCards = document.querySelectorAll('#vessels-card-list .vessel-item-card');
    vesselCards.forEach(c => c.remove());
    ['prof-age', 'prof-height', 'prof-weight', 'prof-region', 'prof-allergies'].forEach(fid => {
      const el = document.getElementById(fid);
      if (el) el.value = '';
    });
    const accEl = document.getElementById('accuracy-card-body');
    if (accEl) accEl.innerText = 'Sign in to view portion tracking accuracy.';
    const wkEl = document.getElementById('weekly-digest-body');
    if (wkEl) wkEl.innerText = 'Sign in to view your weekly summary.';
    ['core_logging', 'model_improvement', 'research_dataset'].forEach(p => {
      const box = document.getElementById(`consent-${p}`);
      if (box) box.checked = false;
    });
    this.updateSessionUI(null);
    this.openModal();
    showToast('Signed out');
  },

  updateSessionUI(email) {
    const label = document.getElementById('prof-account-email');
    const signInBtn = document.getElementById('btn-open-auth');
    const signOutBtn = document.getElementById('btn-sign-out');
    if (label) {
      if (!AppState.authToken) {
        label.innerText = 'Not signed in';
      } else if (AppState.isDemoSession) {
        label.innerText = `Demo Session (${email || 'demo@messmate.app'})`;
      } else {
        label.innerText = email || 'Authenticated session';
      }
    }
    if (signInBtn && signOutBtn) {
      if (AppState.authToken) {
        signInBtn.classList.add('hidden');
        signOutBtn.classList.remove('hidden');
      } else {
        signInBtn.classList.remove('hidden');
        signOutBtn.classList.add('hidden');
      }
    }
  }
};

async function getAuthToken() {
  if (AppState.authToken) return AppState.authToken;
  if (AppState.signedOutManual) return null;
  const stored = localStorage.getItem('messmate_auth_token');
  if (stored) {
    AppState.authToken = stored;
    if (window.MessMateNative && typeof window.MessMateNative.setAuthToken === 'function') {
      window.MessMateNative.setAuthToken(stored);
    }
    authController.updateSessionUI(null);
    return stored;
  }
  authController.updateSessionUI(null);
  return null;
}

async function readErrorDetail(res) {
  let msg = `HTTP ${res.status}`;
  try {
    const body = await res.json();
    if (body && typeof body.detail === 'string') msg = body.detail;
    else if (body && Array.isArray(body.detail) && body.detail[0]?.msg) msg = body.detail[0].msg;
  } catch (_) {}
  return msg;
}

async function apiFetch(endpoint, options = {}) {
  const token = await getAuthToken();
  const headers = options.headers ? { ...options.headers } : {};
  if (token && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (!headers['Content-Type'] && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const config = { ...options, headers };
  const syncText = document.getElementById('sync-status-text');
  const syncDot = document.getElementById('sync-status-dot');
  try {
    const res = await fetch(endpoint, config);
    if (syncText && syncText.innerText !== 'Live') syncText.innerText = 'Live';
    if (syncDot) syncDot.className = 'w-2 h-2 rounded-full bg-primary animate-pulse shrink-0';
    if (res.status === 401) {
      localStorage.removeItem('messmate_auth_token');
      localStorage.removeItem('messmate_is_demo');
      AppState.authToken = null;
      AppState.isDemoSession = false;
      if (window.MessMateNative) {
        if (typeof window.MessMateNative.clearAuthToken === 'function') window.MessMateNative.clearAuthToken();
        else if (typeof window.MessMateNative.setAuthToken === 'function') window.MessMateNative.setAuthToken('');
      }
      authController.updateSessionUI(null);
      authController.openModal();
    }
    return res;
  } catch (err) {
    if (syncText) syncText.innerText = 'Offline';
    if (syncDot) syncDot.className = 'w-2 h-2 rounded-full bg-error';
    throw err;
  }
}

// ============================================================================
// Toast Notification Utility
// ============================================================================

function showToast(message, durationMs = 2800) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.innerText = message;
  toast.classList.remove('opacity-0', 'pointer-events-none');
  toast.classList.add('opacity-100', 'toast-visible');

  if (window._toastTimer) clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    toast.classList.remove('opacity-100', 'toast-visible');
    toast.classList.add('opacity-0', 'pointer-events-none');
  }, durationMs);
}

// Local wall-clock timestamp with UTC offset (e.g. 2026-11-17T08:30:00+05:30),
// so the backend files each meal under the user's own calendar day.
function localIsoNow() {
  const d = new Date();
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================================
// AppRouter: Single Page Application Navigation
// ============================================================================

const appRouter = {
  screens: ['dashboard', 'analyze-meal', 'my-vessels', 'meal-review', 'profile-targets'],

  navigate(screenId, pushHistory = true) {
    if (!this.screens.includes(screenId)) return;

    if (pushHistory && AppState.activeScreen !== screenId) {
      AppState.history.push(screenId);
    }
    AppState.activeScreen = screenId;

    // Toggle screen container visibility
    const screenMap = {
      'dashboard': 'screen-dashboard',
      'analyze-meal': 'screen-capture',
      'my-vessels': 'screen-vessels',
      'meal-review': 'screen-review',
      'profile-targets': 'screen-profile'
    };

    for (const [key, elementId] of Object.entries(screenMap)) {
      const el = document.getElementById(elementId);
      if (el) {
        if (key === screenId) {
          el.classList.remove('hidden');
          el.classList.add('flex');
        } else {
          el.classList.add('hidden');
          el.classList.remove('flex');
        }
      }
    }

    // Toggle Bottom Navigation visibility
    const bottomNav = document.getElementById('bottom-nav');
    if (bottomNav) {
      if (screenId === 'meal-review') {
        bottomNav.classList.add('hidden');
      } else {
        bottomNav.classList.remove('hidden');
      }
    }

    // Update Bottom Navigation Dock styling
    const navItems = {
      'dashboard': document.getElementById('nav-tab-dashboard'),
      'analyze-meal': document.getElementById('nav-tab-analyze'),
      'my-vessels': document.getElementById('nav-tab-vessels'),
      'profile-targets': document.getElementById('nav-tab-profile')
    };

    for (const [key, tabEl] of Object.entries(navItems)) {
      if (!tabEl) continue;
      if (key === screenId) {
        tabEl.className = 'flex flex-col items-center justify-center h-full min-w-0 px-1 text-primary font-semibold cursor-pointer';
      } else {
        tabEl.className = 'flex flex-col items-center justify-center h-full min-w-0 px-1 text-on-surface-variant cursor-pointer';
      }
    }

    // Update Top App Header Configuration
    const backBtn = document.getElementById('header-back-btn');
    const headerTitle = document.getElementById('header-title');
    const headerSubtitle = document.getElementById('header-subtitle');
    const headerLogo = document.getElementById('header-logo-icon');

    if (screenId !== 'analyze-meal' && typeof captureController !== 'undefined' && captureController.stopCamera) {
      captureController.stopCamera();
    }

    if (headerSubtitle) headerSubtitle.innerText = '';

    if (screenId === 'dashboard') {
      if (backBtn) backBtn.classList.add('hidden');
      if (headerLogo) headerLogo.classList.remove('hidden');
      if (headerTitle) headerTitle.innerText = 'MessMate';
      if (AppState.authToken) dashboardController.init();
    } else if (screenId === 'analyze-meal') {
      if (backBtn) backBtn.classList.remove('hidden');
      if (headerLogo) headerLogo.classList.add('hidden');
      if (headerTitle) headerTitle.innerText = 'Log Meal';
      captureController.init();
      captureController.startCamera();
    } else if (screenId === 'my-vessels') {
      if (backBtn) backBtn.classList.remove('hidden');
      if (headerLogo) headerLogo.classList.add('hidden');
      if (headerTitle) headerTitle.innerText = 'My Bowls';
      if (AppState.authToken) vesselsController.init();
    } else if (screenId === 'meal-review') {
      if (backBtn) backBtn.classList.remove('hidden');
      if (headerLogo) headerLogo.classList.add('hidden');
      if (headerTitle) headerTitle.innerText = 'Meal Details';
      reviewController.renderPendingQuestion();
      reviewController.recalcGrandTotals();
    } else if (screenId === 'profile-targets') {
      if (AppState.authToken) {
        profileController.loadProfile();
        profileController.loadAccuracy();
        profileController.loadConsents();
        profileController.loadWeeklyDigest();
      }
      if (backBtn) backBtn.classList.remove('hidden');
      if (headerLogo) headerLogo.classList.add('hidden');
      if (headerTitle) headerTitle.innerText = 'Profile';
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  goBack() {
    if (AppState.history.length > 1) {
      AppState.history.pop();
      const prevScreen = AppState.history[AppState.history.length - 1];
      this.navigate(prevScreen, false);
    } else {
      this.navigate('dashboard', false);
    }
  }
};

// ============================================================================
// CaptureViewController: Camera, Gyro Pitch Tracking, and Real Image Upload
// ============================================================================

const captureController = {
  _initialized: false,
  _sensorBound: false,

  init() {
    if (!this._initialized) {
      const backBtn = document.getElementById('header-back-btn');
      if (backBtn) {
        backBtn.addEventListener('click', () => {
          this.stopCamera();
          appRouter.goBack();
        });
      }
      window.onMealSlotSelected = (slot) => {
        if (slot) this.selectSlot(slot, false);
      };
      this._initialized = true;
    }
    const ts = document.getElementById('capture-time-stamp');
    if (ts) ts.innerText = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    this.initSensor();
    this.loadVessels();
  },

  async loadVessels() {
    const select = document.getElementById('capture-vessel-select');
    if (!select || !AppState.authToken) return;
    try {
      const res = await apiFetch('/api/v1/vessels');
      if (!res.ok) return;
      const data = await res.json();
      const vessels = data.vessels || [];
      AppState.capture.vessels = vessels;
      const current = AppState.capture.selectedVesselId || '';
      select.innerHTML = '<option value="">None / Not using a saved bowl</option>';
      vessels.forEach(v => {
        const opt = document.createElement('option');
        opt.value = v.id;
        opt.textContent = `${v.name} (~${Math.round(v.capacity_ml)} ml)`;
        select.appendChild(opt);
      });
      if (current && vessels.some(v => v.id === current)) {
        select.value = current;
      }
      this.onVesselChange(select.value);
    } catch (e) {
      console.warn('Capture vessels fetch skipped:', e);
    }
  },

  onVesselChange(vesselId) {
    AppState.capture.selectedVesselId = vesselId || null;
    if (window.MessMateNative && typeof window.MessMateNative.setActiveVesselId === 'function') {
      window.MessMateNative.setActiveVesselId(vesselId || '');
    }
    const v = (AppState.capture.vessels || []).find(item => item.id === vesselId) || null;
    const hudName = document.getElementById('hud-vessel-name');
    const hudStatus = document.getElementById('hud-vessel-status');
    const meta = document.getElementById('capture-vessel-meta');
    if (v) {
      if (hudName) hudName.innerText = v.name;
      if (hudStatus) hudStatus.innerText = v.calibration_status === 'calibrated' ? 'Ready' : 'Estimate';
      if (meta) meta.innerText = `${v.rim_diameter_cm} cm wide, ~${Math.round(v.capacity_ml)} ml`;
    } else {
      if (hudName) hudName.innerText = 'No Bowl';
      if (hudStatus) hudStatus.innerText = 'Optional';
      if (meta) meta.innerText = 'Only pick a bowl if it is in the photo';
    }
  },

  initSensor() {
    if (this._sensorBound) return;
    if (window.MessMateNative && typeof window.MessMateNative.isNativeAndroid === 'function' && window.MessMateNative.isNativeAndroid()) {
      this._sensorBound = true;
      this.bindNativePitchBridge();
      return;
    }
    if (window.DeviceOrientationEvent && typeof window.DeviceOrientationEvent.requestPermission === 'function') {
      const qVal = document.getElementById('telemetry-quality-val');
      if (qVal) qVal.innerText = 'Tap Angle chip to enable gyro';
      return;
    }
    if (window.DeviceOrientationEvent) {
      this._sensorBound = true;
      this.bindGyroListener();
    } else {
      this._sensorBound = true;
      this.bindNativePitchBridge();
    }
  },

  requestGyroPermission() {
    if (window.MessMateNative && typeof window.MessMateNative.isNativeAndroid === 'function' && window.MessMateNative.isNativeAndroid()) {
      this.bindNativePitchBridge();
      return;
    }
    if (window.DeviceOrientationEvent && typeof window.DeviceOrientationEvent.requestPermission === 'function') {
      window.DeviceOrientationEvent.requestPermission()
        .then(state => {
          if (state === 'granted') {
            this._sensorBound = true;
            this.bindGyroListener();
            showToast('Gyroscope telemetry active');
          } else {
            showToast('Gyroscope permission denied');
          }
        })
        .catch(() => {});
    }
  },

  bindNativePitchBridge() {
    window.onNativePitchUpdate = (pitch, isValid, badgeText, warningText) => {
      if (pitch !== null && pitch !== undefined && !isNaN(pitch)) {
        AppState.capture.gyroAvailable = true;
        this.updatePitchDisplay(Math.round(pitch), badgeText, warningText, isValid);
      }
    };

    if (window.MessMateNative && typeof window.MessMateNative.getPitchAngle === 'function') {
      try {
        const initialPitch = window.MessMateNative.getPitchAngle();
        if (!isNaN(initialPitch) && initialPitch >= 0) {
          AppState.capture.gyroAvailable = true;
          const badge = typeof window.MessMateNative.getPitchBadge === 'function' ? window.MessMateNative.getPitchBadge() : null;
          const warning = typeof window.MessMateNative.getPitchWarning === 'function' ? window.MessMateNative.getPitchWarning() : null;
          const isValid = typeof window.MessMateNative.isPitchValid === 'function' ? window.MessMateNative.isPitchValid() : null;
          this.updatePitchDisplay(Math.round(initialPitch), badge, warning, isValid);
        }
      } catch (e) {
        console.warn('Native pitch initialization skipped', e);
      }
    }
  },

  bindGyroListener() {
    if (window.MessMateNative && typeof window.MessMateNative.isNativeAndroid === 'function' && window.MessMateNative.isNativeAndroid()) {
      this.bindNativePitchBridge();
      return;
    }
    window.addEventListener('deviceorientation', (event) => {
      if (event.beta !== null && event.beta !== undefined) {
        AppState.capture.gyroAvailable = true;
        const beta = Math.round(event.beta);
        if (beta < 0 || beta > 90) {
          this.updatePitchDisplay(beta, `${beta}° ANGLE`, 'Phone tilted backwards', false);
        } else {
          this.updatePitchDisplay(beta);
        }
      }
    });
  },

  updatePitchDisplay(pitch, badgeText = null, warningText = null, isValidOverride = null) {
    AppState.capture.pitchAngle = pitch;
    const pitchDisplay = document.getElementById('hud-pitch-display');
    const qualityVal = document.getElementById('telemetry-quality-val');
    const qualityDot = document.getElementById('telemetry-quality-dot');

    if (pitchDisplay) {
      pitchDisplay.innerText = badgeText || `${pitch}° ANGLE`;
    }

    const valid = isValidOverride !== null && isValidOverride !== undefined
      ? Boolean(isValidOverride)
      : (pitch >= 35 && pitch <= 60);

    if (valid) {
      if (qualityVal) qualityVal.innerText = 'Good camera angle';
      if (qualityDot) qualityDot.className = 'w-1.5 h-1.5 rounded-full bg-primary shrink-0';
    } else {
      const guidance = warningText || (pitch < 35 ? 'Tilt phone down a little' : 'Hold phone flatter above plate');
      if (qualityVal) qualityVal.innerText = guidance;
      if (qualityDot) qualityDot.className = 'w-1.5 h-1.5 rounded-full bg-tertiary shrink-0';
    }
  },

  selectSlot(slotName, notifyNative = true) {
    AppState.capture.selectedSlot = slotName;
    if (notifyNative && window.MessMateNative && typeof window.MessMateNative.setSelectedMealSlot === 'function') {
      window.MessMateNative.setSelectedMealSlot(slotName);
    }
    const buttons = document.querySelectorAll('#meal-slot-buttons button');
    buttons.forEach(btn => {
      if (btn.getAttribute('data-slot') === slotName) {
        btn.className = 'py-2 px-1 rounded-xl text-center text-[12px] font-semibold bg-primary text-on-primary min-w-0 truncate';
      } else {
        btn.className = 'py-2 px-1 rounded-xl text-center text-[12px] text-on-surface bg-surface-container-low hover:bg-surface-container min-w-0 truncate';
      }
    });
  },

  selectContext(ctx) {
    AppState.capture.context = ctx || 'personal_home';
    if (window.MessMateNative && typeof window.MessMateNative.setDiningContext === 'function') {
      window.MessMateNative.setDiningContext(AppState.capture.context);
    }
    const buttons = document.querySelectorAll('#dining-context-buttons button');
    buttons.forEach(btn => {
      if (btn.getAttribute('data-context') === AppState.capture.context) {
        btn.className = 'py-2 px-1 rounded-xl text-center text-[12px] font-semibold bg-secondary text-on-secondary min-w-0 truncate';
      } else {
        btn.className = 'py-2 px-1 rounded-xl text-center text-[12px] text-on-surface bg-surface-container-low hover:bg-surface-container min-w-0 truncate';
      }
    });
  },

  _syncViewfinderState() {
    const imgPreview = document.getElementById('capture-image-preview');
    const ph = document.getElementById('capture-camera-placeholder');
    const hasSrc = Boolean(imgPreview && imgPreview.getAttribute('src'));
    if (imgPreview) imgPreview.classList.toggle('hidden', AppState.capture.isCameraLive || !hasSrc);
    if (ph) ph.classList.toggle('hidden', AppState.capture.isCameraLive || hasSrc);
  },

  async startCamera() {
    const video = document.getElementById('camera-video');
    const btnText = document.getElementById('btn-camera-text');

    if (AppState.capture.isCameraLive && AppState.capture.mediaStream) {
      return;
    }

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 960 }
          },
          audio: false
        });
        AppState.capture.mediaStream = stream;
        AppState.capture.isCameraLive = true;
        if (video) {
          video.srcObject = stream;
          video.classList.remove('hidden');
          await video.play().catch(() => {});
        }
        if (btnText) btnText.innerText = 'Live Feed';
        this._syncViewfinderState();
      } catch (err) {
        console.warn('Real camera stream could not be started:', err);
        AppState.capture.isCameraLive = false;
        if (video) video.classList.add('hidden');
        if (btnText) btnText.innerText = 'Camera Feed';
        this._syncViewfinderState();
      }
    } else {
      console.warn('getUserMedia not supported in this browser environment');
      AppState.capture.isCameraLive = false;
      if (video) video.classList.add('hidden');
      this._syncViewfinderState();
    }
  },

  stopCamera() {
    if (AppState.capture.mediaStream) {
      AppState.capture.mediaStream.getTracks().forEach(track => {
        try { track.stop(); } catch (e) {}
      });
      AppState.capture.mediaStream = null;
    }
    AppState.capture.isCameraLive = false;
    const video = document.getElementById('camera-video');
    if (video) {
      video.srcObject = null;
      video.classList.add('hidden');
    }
    const btnText = document.getElementById('btn-camera-text');
    if (btnText) btnText.innerText = 'Camera Feed';
    this._syncViewfinderState();
  },

  toggleCamera() {
    if (AppState.capture.isCameraLive) {
      this.stopCamera();
      showToast('Camera feed paused');
    } else {
      this.startCamera();
      showToast('Opening live camera...');
    }
  },

  handleFileUpload(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    this.stopCamera();
    AppState.capture.selectedFile = file;
    const reader = new FileReader();
    reader.onload = (e) => {
      const imgPreview = document.getElementById('capture-image-preview');
      if (imgPreview) {
        imgPreview.src = e.target.result;
      }
      this._syncViewfinderState();
      const srcStatus = document.getElementById('capture-source-status');
      if (srcStatus) srcStatus.innerText = file.name;
      showToast('Photo ready for analysis');
    };
    reader.readAsDataURL(file);
  },

  _resetCaptureSelection() {
    AppState.capture.selectedFile = null;
    const fileInput = document.getElementById('capture-file-input');
    if (fileInput) fileInput.value = '';
    const imgPreview = document.getElementById('capture-image-preview');
    if (imgPreview) {
      imgPreview.removeAttribute('src');
      imgPreview.classList.add('hidden');
    }
    const srcStatus = document.getElementById('capture-source-status');
    if (srcStatus) srcStatus.innerText = 'Ready for photo';
    this._syncViewfinderState();
  },

  async pollMealDetail(mealId, timeoutMs = 45000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const res = await apiFetch(`/api/v1/meals/${mealId}`);
      if (!res.ok) throw new Error(`Fetch meal failed: HTTP ${res.status}`);
      const detail = await res.json();
      if (detail.status === 'analyzed' || detail.status === 'confirmed' || detail.status === 'review_ready' || detail.status === 'failed') {
        return detail;
      }
      await new Promise(r => setTimeout(r, 800));
    }
    const finalRes = await apiFetch(`/api/v1/meals/${mealId}`);
    if (!finalRes.ok) throw new Error(`Fetch meal failed: HTTP ${finalRes.status}`);
    return finalRes.json();
  },

  async snapAndAnalyze() {
    const btn = document.getElementById('btn-snap-meal');
    const loadingOverlay = document.getElementById('capture-loading-overlay');
    if (loadingOverlay) loadingOverlay.classList.remove('hidden');
    if (btn) btn.disabled = true;

    try {
      let imageBlob = null;
      let previewUrl = null;

      // 1. Capture live video frame if active
      const video = document.getElementById('camera-video');
      if (AppState.capture.isCameraLive && video && video.videoWidth > 0) {
        const canvas = document.getElementById('capture-canvas') || document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        imageBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
        if (imageBlob) previewUrl = URL.createObjectURL(imageBlob);
      }

      // 2. Or use user-selected image file
      if (!imageBlob && AppState.capture.selectedFile) {
        imageBlob = AppState.capture.selectedFile;
        previewUrl = URL.createObjectURL(imageBlob);
      }

      if (!imageBlob) {
        const fileInput = document.getElementById('capture-file-input');
        if (fileInput) {
          fileInput.click();
        } else {
          showToast('Choose or take a meal photo first.');
        }
        return;
      }

      // Assemble FormData
      const formData = new FormData();
      formData.append('file', imageBlob, 'capture.jpg');
      formData.append('context', AppState.capture.context || 'personal_home');
      formData.append('meal_slot', AppState.capture.selectedSlot || 'lunch');
      if (AppState.capture.pitchAngle !== null && AppState.capture.pitchAngle !== undefined) {
        formData.append('pitch_angle_deg', String(AppState.capture.pitchAngle));
      }
      if (AppState.capture.selectedVesselId) {
        formData.append('vessel_id', AppState.capture.selectedVesselId);
      }
      formData.append('captured_at', localIsoNow());

      // Async Snap & Shove upload + poll
      const uploadRes = await apiFetch('/api/v1/meals', {
        method: 'POST',
        body: formData
      });

      if (!uploadRes.ok) {
        throw new Error(await readErrorDetail(uploadRes));
      }

      const uploadData = await uploadRes.json();
      if (uploadData.status === 'failed') {
        showToast(uploadData.message || 'Could not analyze this photo. Please retake it.', 4500);
        return;
      }
      const mealId = uploadData.meal_id;
      AppState.currentMealId = mealId;

      const mealDetail = await this.pollMealDetail(mealId);
      if (mealDetail.status === 'failed') {
        showToast('Analysis could not detect any dishes. Please try another photo.', 4500);
        return;
      }

      const thumbImg = document.getElementById('review-meal-thumbnail');
      const thumbPh = document.getElementById('review-thumbnail-placeholder');
      if (thumbImg) {
        if (previewUrl) {
          if (this._lastPreviewObjectUrl) {
            try { URL.revokeObjectURL(this._lastPreviewObjectUrl); } catch (_) {}
          }
          this._lastPreviewObjectUrl = previewUrl;
          thumbImg.src = previewUrl;
          thumbImg.classList.remove('hidden');
          if (thumbPh) thumbPh.classList.add('hidden');
        } else {
          await loadAuthImage(thumbImg, mealDetail.image_url, thumbPh);
        }
      } else if (previewUrl) {
        try { URL.revokeObjectURL(previewUrl); } catch (_) {}
      }

      reviewController.setHeader(mealDetail);
      reviewController.populateItems(mealDetail.items || [], mealDetail.total);

      AppState.pendingQuestion = mealDetail.question || null;
      AppState.pendingQuestionMealId = mealDetail.question ? mealId : null;
      syncQuestionBudget(mealDetail.budget);
      this.stopCamera();
      this._resetCaptureSelection();

      if (mealDetail.status === 'pending' || mealDetail.status === 'queued') {
        showToast('Still processing photo — check back in a moment.', 3500);
      } else {
        showToast(`Analyzed: ${(mealDetail.items || []).length} dishes identified`);
      }
      appRouter.navigate('meal-review');
    } catch (err) {
      console.error('Meal analysis error:', err);
      showToast(`Error analyzing meal: ${err.message}`);
    } finally {
      if (loadingOverlay) loadingOverlay.classList.add('hidden');
      if (btn) btn.disabled = false;
    }
  },

  async submitTextMeal() {
    const input = document.getElementById('quick-text-meal-input');
    const text = input?.value?.trim() || '';
    if (text.length < 2) {
      showToast('Enter a meal description first.');
      return;
    }
    try {
      const res = await apiFetch('/api/v1/meals/text', {
        method: 'POST',
        body: JSON.stringify({
          text,
          meal_slot: AppState.capture.selectedSlot || 'lunch',
          context: AppState.capture.context || 'personal_home',
          source: 'text',
          captured_at: localIsoNow()
        })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      const mealDetail = await res.json();
      input.value = '';
      AppState.currentMealId = mealDetail.meal_id;
      AppState.pendingQuestion = mealDetail.question || null;
      AppState.pendingQuestionMealId = mealDetail.question ? mealDetail.meal_id : null;
      syncQuestionBudget(mealDetail.budget);
      const thumbImg = document.getElementById('review-meal-thumbnail');
      const thumbPh = document.getElementById('review-thumbnail-placeholder');
      if (thumbImg) {
        thumbImg.classList.add('hidden');
        if (thumbPh) thumbPh.classList.remove('hidden');
      }
      reviewController.setHeader(mealDetail);
      reviewController.populateItems(mealDetail.items || [], mealDetail.total);
      appRouter.navigate('meal-review');
    } catch (e) {
      showToast(`Could not log meal: ${e.message}`);
    }
  },

  async reviewAndConfirm() {
    return this.snapAndAnalyze();
  }
};

// ============================================================================
// ReviewViewController: 5g Precision Steppers & Real Database Nutrients
// ============================================================================

const reviewController = {
  _patchInFlight: {},

  setHeader(meal) {
    const title = document.getElementById('review-meal-title');
    const statusBadge = document.getElementById('review-status-badge');
    const uncBadge = document.getElementById('review-uncertainty-badge');
    const uncText = document.getElementById('review-uncertainty-text');
    const vesselBadge = document.getElementById('review-vessel-badge');
    const vesselBadgeText = document.getElementById('review-vessel-badge-text');
    if (!meal) return;

    const slot = (meal.meal_slot || 'meal').replace(/^./, c => c.toUpperCase());
    const when = meal.captured_at ? new Date(meal.captured_at) : new Date();
    const stamp = when.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    if (title) title.innerText = `${slot}, ${stamp}`;
    if (statusBadge) {
      const rawStatus = String(meal.status || 'analyzed').toLowerCase();
      statusBadge.innerText = rawStatus === 'confirmed' ? 'Logged' : (rawStatus === 'pending' ? 'Checking...' : 'Ready');
    }

    if (vesselBadge && vesselBadgeText) {
      vesselBadge.classList.add('hidden');
    }

    const total = meal.total;
    if (total && Number.isFinite(Number(total.kcal_mean)) && total.kcal_mean > 0) {
      if (uncBadge) uncBadge.innerText = `Est. ${Math.round(total.kcal_p10)}–${Math.round(total.kcal_p90)} kcal`;
      if (uncText) {
        uncText.innerText = `About ${Math.round(total.kcal_p10)}–${Math.round(total.kcal_p90)} kcal range`;
      }
    } else {
      if (uncBadge) uncBadge.innerText = '';
      if (uncText) uncText.innerText = 'Adjust dish weights below if needed.';
    }
  },

  populateItems(items, total) {
    AppState.reviewItems = {};
    const container = document.getElementById('review-components-list');
    const compCountEl = document.getElementById('review-components-classified');
    const emptyEl = document.getElementById('review-empty-state');
    const actionRow = document.getElementById('review-action-row');

    const safeItems = Array.isArray(items) ? items : [];
    if (compCountEl) {
      compCountEl.innerText = `${safeItems.length} dish${safeItems.length === 1 ? '' : 'es'}`;
    }

    if (!container) return;

    const existingCards = container.querySelectorAll('article');
    existingCards.forEach(c => c.remove());

    if (emptyEl) {
      if (safeItems.length === 0) emptyEl.classList.remove('hidden');
      else emptyEl.classList.add('hidden');
    }

    safeItems.forEach((item) => {
      const itemId = item.id;
      const rawGrams = Number(item.grams_mean ?? item.vlm_grams_raw ?? 0);
      const rawCals = Number(item.kcal_mean || 0);
      const grams = Math.round(rawGrams);
      const cals = Math.round(rawCals);

      const num = (...vals) => {
        for (const v of vals) {
          if (v !== null && v !== undefined && Number.isFinite(Number(v))) return Number(v);
        }
        return 0;
      };
      const proteinG = num(item.protein_g);
      const carbG = num(item.carbs_g, item.carb_g);
      const fatG = num(item.fat_g);
      const fiberG = num(item.fiber_g, item.fibre_g);
      const sodiumMg = num(item.sodium_mg);
      const calPerG = rawGrams > 0 ? (rawCals / rawGrams) : 0;
      const proPerG = rawGrams > 0 ? (proteinG / rawGrams) : 0;
      const carbPerG = rawGrams > 0 ? (carbG / rawGrams) : 0;
      const fatPerG = rawGrams > 0 ? (fatG / rawGrams) : 0;
      const fiberPerG = rawGrams > 0 ? (fiberG / rawGrams) : 0;
      const sodiumPerG = rawGrams > 0 ? (sodiumMg / rawGrams) : 0;
      const safeLabel = escapeHtml(item.dish_name || item.dish_label || 'Dish');
      const statusHint = item.is_scale_verified
        ? 'Weighed'
        : (item.dish_uncertain ? 'Tap Change Dish to check' : (item.resolution_tier === 'exact' ? 'Standard portion' : 'Estimated'));

      AppState.reviewItems[itemId] = {
        id: itemId,
        name: item.dish_name || item.dish_label || 'Dish',
        currentGrams: grams,
        baseGrams: grams,
        calPerG,
        proPerG,
        carbPerG,
        fatPerG,
        fiberPerG,
        sodiumPerG,
        resolutionTier: item.resolution_tier || 'exact'
      };

      const article = document.createElement('article');
      article.className = 'bg-white rounded-2xl p-4 border border-outline-variant/35 flex flex-col gap-3';
      article.id = `item-card-${escapeHtml(itemId)}`;
      article.innerHTML = `
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <h4 class="text-[16px] text-on-surface font-semibold capitalize truncate">${safeLabel}</h4>
            <p class="text-[12px] text-on-surface-variant mt-0.5">${statusHint}</p>
            <p class="text-[12px] text-outline mt-1 leading-snug ${item.reason ? '' : 'hidden'}" data-role="item-reason">${escapeHtml(item.reason || '')}</p>
          </div>
          <div class="flex items-center bg-surface-container-low rounded-full p-1 shrink-0 border border-outline-variant/40">
            <button aria-label="Decrease grams" class="w-7 h-7 rounded-full bg-white text-on-surface flex items-center justify-center border border-outline-variant/40" data-step="-5" type="button">
              <span class="material-symbols-outlined text-[16px]">remove</span>
            </button>
            <div class="px-2.5 text-center tabular-nums">
              <span class="text-[14px] font-semibold text-on-surface" id="qty-${escapeHtml(itemId)}">${grams}</span><span class="text-[12px] text-on-surface-variant ml-0.5">g</span>
            </div>
            <button aria-label="Increase grams" class="w-7 h-7 rounded-full bg-white text-on-surface flex items-center justify-center border border-outline-variant/40" data-step="5" type="button">
              <span class="material-symbols-outlined text-[16px]">add</span>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-4 gap-2 bg-surface-container-low rounded-xl p-2.5 text-center tabular-nums">
          <div>
            <span class="text-[11px] block text-outline">Calories</span>
            <span class="text-[13px] font-semibold text-on-surface" id="item-cal-${escapeHtml(itemId)}">${cals} kcal</span>
          </div>
          <div>
            <span class="text-[11px] block text-outline">Protein</span>
            <span class="text-[13px] font-medium text-on-surface" id="item-pro-${escapeHtml(itemId)}">${proteinG.toFixed(1)}g</span>
          </div>
          <div>
            <span class="text-[11px] block text-outline">Carbs</span>
            <span class="text-[13px] font-medium text-on-surface" id="item-carb-${escapeHtml(itemId)}">${carbG.toFixed(1)}g</span>
          </div>
          <div>
            <span class="text-[11px] block text-outline">Fat</span>
            <span class="text-[13px] font-medium text-on-surface" id="item-fat-${escapeHtml(itemId)}">${fatG.toFixed(1)}g</span>
          </div>
        </div>

        <div class="flex items-center justify-between pt-0.5 text-[13px]">
          <button type="button" data-edit-dish class="text-primary font-medium">Change Dish</button>
          <button type="button" data-remove-item class="text-error font-medium">Remove</button>
          <span data-role="item-source" class="hidden"></span>
        </div>
      `;

      const stepButtons = article.querySelectorAll('button[data-step]');
      stepButtons.forEach(b => {
        b.addEventListener('click', () => {
          this.adjustWeight(`qty-${itemId}`, Number(b.getAttribute('data-step')), itemId);
        });
      });
      article.querySelector('[data-edit-dish]')?.addEventListener('click', () => this.openEditDishModal(itemId, item.dish_name || item.dish_label || ''));
      article.querySelector('[data-remove-item]')?.addEventListener('click', () => this.removeItem(itemId));

      if (actionRow && actionRow.parentElement === container) {
        container.insertBefore(article, actionRow);
      } else {
        container.appendChild(article);
      }
    });

    this.recalcGrandTotals();
  },

  async adjustWeight(elementId, delta, itemId) {
    const item = AppState.reviewItems[itemId];
    if (!item || this._patchInFlight[itemId]) return;

    const prevGrams = item.currentGrams;
    const nextGrams = Math.max(5, item.currentGrams + delta);
    if (nextGrams === prevGrams) return;

    item.currentGrams = nextGrams;
    this._updateItemDom(elementId, itemId, item);
    this.recalcGrandTotals();

    if (AppState.currentMealId) {
      this._patchInFlight[itemId] = true;
      try {
        const res = await apiFetch(`/api/v1/meals/${AppState.currentMealId}/items/${itemId}`, {
          method: 'PATCH',
          body: JSON.stringify({ exact_grams: nextGrams })
        });
        if (!res.ok) {
          throw new Error(await readErrorDetail(res));
        }
        const updated = await res.json();
        const rawG = Number(updated.grams_mean || nextGrams);
        const g = Math.round(rawG);
        item.currentGrams = g;
        item.calPerG = rawG > 0 ? Number(updated.kcal_mean || 0) / rawG : 0;
        item.proPerG = rawG > 0 ? Number(updated.protein_g || 0) / rawG : 0;
        item.carbPerG = rawG > 0 ? Number(updated.carbs_g || 0) / rawG : 0;
        item.fatPerG = rawG > 0 ? Number(updated.fat_g || 0) / rawG : 0;
        item.fiberPerG = rawG > 0 ? Number(updated.fiber_g || 0) / rawG : 0;
        item.sodiumPerG = rawG > 0 ? Number(updated.sodium_mg || 0) / rawG : 0;
        this._updateItemDom(elementId, itemId, item, updated);
        this.recalcGrandTotals();
        this._refreshHeaderTotals();
      } catch (err) {
        item.currentGrams = prevGrams;
        this._updateItemDom(elementId, itemId, item);
        this.recalcGrandTotals();
        showToast(`Could not update weight (${err.message})`);
      } finally {
        this._patchInFlight[itemId] = false;
      }
    }
  },

  _updateItemDom(elementId, itemId, item, updatedItem = null) {
    const qtyEl = document.getElementById(elementId);
    if (qtyEl) qtyEl.innerText = item.currentGrams;
    const calEl = document.getElementById(`item-cal-${itemId}`);
    const proEl = document.getElementById(`item-pro-${itemId}`);
    const carbEl = document.getElementById(`item-carb-${itemId}`);
    const fatEl = document.getElementById(`item-fat-${itemId}`);
    if (calEl) calEl.innerText = `${Math.round(item.currentGrams * item.calPerG)} kcal`;
    if (proEl) proEl.innerText = `${(item.currentGrams * item.proPerG).toFixed(1)}g`;
    if (carbEl) carbEl.innerText = `${(item.currentGrams * item.carbPerG).toFixed(1)}g`;
    if (fatEl) fatEl.innerText = `${(item.currentGrams * item.fatPerG).toFixed(1)}g`;
    const card = document.getElementById(`item-card-${itemId}`);
    if (card && updatedItem) {
      const reasonEl = card.querySelector('[data-role="item-reason"]');
      if (reasonEl && updatedItem.reason) {
        reasonEl.innerText = updatedItem.reason;
        reasonEl.classList.remove('hidden');
      }
      const srcEl = card.querySelector('[data-role="item-source"]');
      if (srcEl && updatedItem.portion_source) {
        srcEl.innerText = updatedItem.portion_source;
      }
    }
  },

  async _refreshHeaderTotals() {
    if (!AppState.currentMealId) return;
    try {
      const res = await apiFetch(`/api/v1/meals/${AppState.currentMealId}`);
      if (res.ok) {
        const mealDetail = await res.json();
        this.setHeader(mealDetail);
      }
    } catch (_) {}
  },

  renderPendingQuestion() {
    const card = document.getElementById('review-question-card');
    const promptEl = document.getElementById('review-question-prompt');
    const optsEl = document.getElementById('review-question-options');
    const budgetEl = document.getElementById('review-question-budget');
    if (!card || !promptEl || !optsEl) return;
    const q = AppState.pendingQuestion;
    if (!q || !AppState.currentMealId || (AppState.pendingQuestionMealId && AppState.pendingQuestionMealId !== AppState.currentMealId)) {
      card.classList.add('hidden');
      return;
    }
    if (budgetEl) {
      const budgetText = formatQuestionBudgetText();
      budgetEl.innerText = budgetText;
      budgetEl.classList.toggle('hidden', !budgetText);
    }
    promptEl.innerText = q.prompt || q.prompt_text || 'Quick question:';
    optsEl.innerHTML = '';
    (q.options || []).forEach(opt => {
      const val = typeof opt === 'object' ? opt.value : opt;
      const label = typeof opt === 'object' ? opt.label : opt;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = QUICK_CHECK_BTN_CLASS;
      btn.innerText = label;
      btn.onclick = async () => {
        await dashboardController.answerQuestion(val);
        await this._reloadCurrentReviewMeal();
      };
      optsEl.appendChild(btn);
    });
    card.classList.remove('hidden');
  },

  async _reloadCurrentReviewMeal() {
    if (!AppState.currentMealId) return;
    const res = await apiFetch(`/api/v1/meals/${AppState.currentMealId}`);
    if (res.ok) {
      const mealDetail = await res.json();
      AppState.pendingQuestion = mealDetail.question || null;
      AppState.pendingQuestionMealId = mealDetail.question ? AppState.currentMealId : null;
      syncQuestionBudget(mealDetail.budget);
      this.setHeader(mealDetail);
      this.populateItems(mealDetail.items || [], mealDetail.total);
      this.renderPendingQuestion();
    }
  },

  _editingItemId: null,

  openEditDishModal(itemId, currentLabel) {
    this._editingItemId = itemId;
    const modal = document.getElementById('modal-edit-dish');
    const input = document.getElementById('edit-dish-search-input');
    const results = document.getElementById('edit-dish-results');
    if (input) input.value = currentLabel || '';
    if (results) results.innerHTML = '';
    if (modal) modal.classList.remove('hidden');
    if (input && input.value.trim()) this.searchCatalogFoods();
  },

  closeEditDishModal() {
    this._editingItemId = null;
    const modal = document.getElementById('modal-edit-dish');
    if (modal) modal.classList.add('hidden');
  },

  _searchDebounce: null,

  debouncedSearchCatalogFoods() {
    clearTimeout(this._searchDebounce);
    this._searchDebounce = setTimeout(() => this.searchCatalogFoods(), 220);
  },

  async searchCatalogFoods() {
    const q = document.getElementById('edit-dish-search-input')?.value?.trim() || '';
    const results = document.getElementById('edit-dish-results');
    if (!results) return;
    if (!q) {
      results.innerHTML = '';
      return;
    }
    try {
      const res = await apiFetch(`/api/v1/foods/search?q=${encodeURIComponent(q)}&limit=15`);
      if (!res.ok) throw new Error(await readErrorDetail(res));
      const rows = await res.json();
      results.innerHTML = '';
      if (!rows.length) {
        results.innerHTML = '<p class="text-[12px] text-outline p-2">No matches found. Tap "Use Typed Name" to save directly.</p>';
        return;
      }
      rows.forEach(f => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'w-full text-left p-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container flex items-center justify-between gap-2 text-[13px]';
        btn.innerHTML = `<span class="font-medium text-on-surface capitalize truncate">${escapeHtml(f.name_en)}</span><span class="text-[12px] text-outline shrink-0 tabular-nums">${Math.round(f.kcal_per_100g)} kcal/100g</span>`;
        btn.onclick = () => this.applyDishRelabel(f.name_en);
        results.appendChild(btn);
      });
    } catch (e) {
      results.innerHTML = `<p class="text-[12px] text-error p-2">${escapeHtml(e.message)}</p>`;
    }
  },

  applyCustomDishLabel() {
    const label = document.getElementById('edit-dish-search-input')?.value?.trim();
    if (!label) {
      showToast('Enter a dish name first.');
      return;
    }
    this.applyDishRelabel(label);
  },

  async applyDishRelabel(dishLabel) {
    if (!this._editingItemId) return;
    try {
      const res = await apiFetch(`/api/v1/meal-items/${this._editingItemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ dish_label: dishLabel })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      this.closeEditDishModal();
      await this._reloadCurrentReviewMeal();
      await dashboardController.fetchDashboard();
      showToast(`Relabeled dish to ${dishLabel}`);
    } catch (e) {
      showToast(`Could not relabel dish (${e.message})`);
    }
  },

  async removeItem(itemId) {
    if (!AppState.currentMealId) return;
    try {
      const res = await apiFetch(`/api/v1/meals/${AppState.currentMealId}/items/${itemId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      const mealDetail = await res.json();
      this.setHeader(mealDetail);
      this.populateItems(mealDetail.items || [], mealDetail.total);
      await dashboardController.fetchDashboard();
      showToast('Removed dish from meal');
    } catch (e) {
      showToast(`Could not remove dish (${e.message})`);
    }
  },

  recalcGrandTotals() {
    let totCal = 0;
    let totPro = 0;
    let totCarb = 0;
    let totFat = 0;
    let totFiber = 0;
    let totSodiumMg = 0;

    for (const id in AppState.reviewItems) {
      const it = AppState.reviewItems[id];
      totCal += it.currentGrams * it.calPerG;
      totPro += it.currentGrams * it.proPerG;
      totCarb += it.currentGrams * it.carbPerG;
      totFat += it.currentGrams * it.fatPerG;
      totFiber += it.currentGrams * it.fiberPerG;
      totSodiumMg += it.currentGrams * (it.sodiumPerG || 0);
    }

    const grandCal = document.getElementById('grand-total-cal');
    const grandPro = document.getElementById('grand-total-pro');
    const grandCarb = document.getElementById('grand-total-carb');
    const grandFat = document.getElementById('grand-total-fat');
    const grandFiber = document.getElementById('grand-total-fiber');
    const impactEl = document.getElementById('review-target-impact');

    if (grandCal) grandCal.innerText = Math.round(totCal);
    if (grandPro) grandPro.innerText = `${totPro.toFixed(1)}g`;
    if (grandCarb) grandCarb.innerText = `${totCarb.toFixed(1)}g`;
    if (grandFat) grandFat.innerText = `${totFat.toFixed(1)}g`;
    if (grandFiber) grandFiber.innerText = `${totFiber.toFixed(1)}g`;

    const proT = AppState.budget.proteinTarget;
    const carbT = AppState.budget.carbsTarget;
    const fatT = AppState.budget.fatsTarget;
    const fibT = AppState.budget.fiberTarget;
    const calT = AppState.budget.dailyTargetCalories || 0;

    const barPro = document.getElementById('bar-pro');
    const barCarb = document.getElementById('bar-carb');
    const barFat = document.getElementById('bar-fat');
    const barFiber = document.getElementById('bar-fiber');

    if (barPro) barPro.style.width = proT ? `${Math.min(100, Math.round((totPro / proT) * 100))}%` : '0%';
    if (barCarb) barCarb.style.width = carbT ? `${Math.min(100, Math.round((totCarb / carbT) * 100))}%` : '0%';
    if (barFat) barFat.style.width = fatT ? `${Math.min(100, Math.round((totFat / fatT) * 100))}%` : '0%';
    if (barFiber) barFiber.style.width = fibT ? `${Math.min(100, Math.round((totFiber / fibT) * 100))}%` : '0%';

    if (impactEl) {
      if (totCal > 0 && calT > 0) {
        const calPct = Math.round((totCal / calT) * 100);
        const proPct = proT ? Math.round((totPro / proT) * 100) : 0;
        impactEl.innerText = `${calPct}% of daily calories, ${proPct}% of protein goal.`;
      } else {
        impactEl.innerText = 'Totals update automatically when you edit weights.';
      }
    }
  },

  async addReviewRefill(preset) {
    if (!AppState.currentMealId) {
      showToast('Select or add a meal first.');
      return;
    }
    try {
      const res = await apiFetch(`/api/v1/meals/${AppState.currentMealId}/refills`, {
        method: 'POST',
        body: JSON.stringify({ preset })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      await this._reloadCurrentReviewMeal();
      await dashboardController.fetchDashboard();
      showToast('Added second helping');
    } catch (e) {
      showToast(`Could not add helping (${e.message})`);
    }
  },

  openAddMissingModal() {
    const modal = document.getElementById('modal-add-missing');
    if (modal) modal.classList.remove('hidden');
  },

  closeAddMissingModal() {
    const modal = document.getElementById('modal-add-missing');
    if (modal) modal.classList.add('hidden');
  },

  submitCustomSupplementalItem() {
    const name = document.getElementById('supp-dish-name')?.value?.trim();
    const grams = parseFloat(document.getElementById('supp-grams')?.value || '');
    if (!name || !Number.isFinite(grams) || grams <= 0) {
      showToast('Enter a valid food name and weight in grams.');
      return;
    }
    this.addSupplementalItem(name, grams);
  },

  async addSupplementalItem(name, grams) {
    if (!AppState.currentMealId) {
      showToast('Analyze or select a meal first.');
      this.closeAddMissingModal();
      return;
    }
    try {
      const res = await apiFetch(`/api/v1/meals/${AppState.currentMealId}/supplemental-items`, {
        method: 'POST',
        body: JSON.stringify({ dish_name: name, grams: grams })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      const detailRes = await apiFetch(`/api/v1/meals/${AppState.currentMealId}`);
      if (detailRes.ok) {
        const mealDetail = await detailRes.json();
        this.setHeader(mealDetail);
        this.populateItems(mealDetail.items || [], mealDetail.total);
      }
      const nEl = document.getElementById('supp-dish-name');
      const gEl = document.getElementById('supp-grams');
      if (nEl) nEl.value = '';
      if (gEl) gEl.value = '';
      this.closeAddMissingModal();
      showToast(`Added ${name} (${grams}g)`);
    } catch (e) {
      console.warn('Supplemental item backend sync error:', e);
      showToast(`Could not add item (${e.message})`);
    }
  },

  async deleteCurrentMeal() {
    if (!AppState.currentMealId) {
      appRouter.navigate('dashboard');
      return;
    }
    const confirmed = await showConfirmModal({
      title: 'Delete Meal?',
      message: 'This will remove the meal and its dishes from your daily log.',
      confirmLabel: 'Delete Meal',
      destructive: true
    });
    if (!confirmed) {
      return;
    }
    try {
      const res = await apiFetch(`/api/v1/meals/${AppState.currentMealId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      AppState.currentMealId = null;
      AppState.pendingQuestion = null;
      AppState.pendingQuestionMealId = null;
      AppState.reviewItems = {};
      showToast('Meal deleted');
      appRouter.navigate('dashboard');
    } catch (e) {
      showToast(`Could not delete meal (${e.message})`);
    }
  },

  openScaleSyncModal() {
    const modal = document.getElementById('modal-scale-sync');
    const select = document.getElementById('scale-item-select');
    if (select) {
      select.innerHTML = '';
      for (const id in AppState.reviewItems) {
        const it = AppState.reviewItems[id];
        const opt = document.createElement('option');
        opt.value = String(it.id);
        opt.textContent = `${it.name} (est. ${Math.round(it.currentGrams)} g)`;
        select.appendChild(opt);
      }
    }
    const gross = document.getElementById('scale-gross-input');
    if (gross) gross.value = '';
    if (modal) modal.classList.remove('hidden');
    if (gross) gross.focus();
  },

  closeScaleSyncModal() {
    const modal = document.getElementById('modal-scale-sync');
    if (modal) modal.classList.add('hidden');
  },

  async applyScaleSync() {
    const itemId = document.getElementById('scale-item-select')?.value;
    const gross = parseFloat(document.getElementById('scale-gross-input')?.value || '');
    const tare = parseFloat(document.getElementById('scale-tare-input')?.value || '0') || 0;
    if (!itemId) {
      showToast('No dish to weigh yet.');
      return;
    }
    if (!Number.isFinite(gross) || gross <= 0) {
      showToast('Enter the scale reading in grams.');
      return;
    }
    if (tare < 0 || tare >= gross) {
      showToast('Tare must be less than the scale reading.');
      return;
    }
    if (!AppState.currentMealId) {
      showToast('Analyze a meal first.');
      return;
    }
    try {
      const res = await apiFetch(`/api/v1/meals/${AppState.currentMealId}/scale-sync`, {
        method: 'POST',
        body: JSON.stringify({ scale_reading_grams: gross, tare_grams: tare, item_id: itemId })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      const detailRes = await apiFetch(`/api/v1/meals/${AppState.currentMealId}`);
      if (detailRes.ok) {
        const mealDetail = await detailRes.json();
        this.setHeader(mealDetail);
        this.populateItems(mealDetail.items, mealDetail.total);
      }
      const gInput = document.getElementById('scale-gross-input');
      const tInput = document.getElementById('scale-tare-input');
      if (gInput) gInput.value = '';
      if (tInput) tInput.value = '0';
      this.closeScaleSyncModal();
      const clampedNet = Math.max(5.0, gross - tare);
      showToast(`Scale weight saved: ${clampedNet.toFixed(1)} g`);
    } catch (e) {
      console.warn('Scale sync error:', e);
      showToast(`Could not save scale weight (${e.message})`);
    }
  },

  async logMealFinal() {
    const btn = document.querySelector('#screen-review button[onclick="reviewController.logMealFinal()"]');
    if (btn) btn.disabled = true;

    let confirmedOk = true;
    if (AppState.currentMealId) {
      confirmedOk = false;
      try {
        const res = await apiFetch(`/api/v1/meals/${AppState.currentMealId}/confirm`, {
          method: 'POST'
        });
        if (res.ok) {
          confirmedOk = true;
          showToast('Meal confirmed and logged to daily journal!');
        } else {
          showToast(`Could not confirm meal (${await readErrorDetail(res)})`);
        }
      } catch (err) {
        console.warn('Confirm meal error:', err);
        showToast('Could not confirm meal: network error');
      }
    }

    if (confirmedOk) {
      await dashboardController.fetchDashboard();
      await dashboardController.fetchMeals();
      setTimeout(() => {
        if (btn) btn.disabled = false;
        appRouter.navigate('dashboard');
      }, 300);
    } else if (btn) {
      btn.disabled = false;
    }
  }
};

// ============================================================================
// VesselsViewController: Optometry Library, 3D Mesh, and A4 Checkerboard PDF
// ============================================================================

const VESSEL_PRESETS = {
  katori: { name: 'Small Katori', topology: 'parabolic_bowl', rim: 11.5, base: 5.0, depth: 4.5 },
  medium_bowl: { name: 'Medium Bowl', topology: 'parabolic_bowl', rim: 14.0, base: 6.5, depth: 5.5 },
  large_bowl: { name: 'Large Serving Bowl', topology: 'conical_frustum', rim: 17.5, base: 8.5, depth: 7.0 },
  plate: { name: 'Dinner Plate', topology: 'shallow_plate', rim: 26.0, base: 20.0, depth: 2.2 },
  glass: { name: 'Drinking Glass', topology: 'cylindrical', rim: 7.5, base: 6.5, depth: 12.0 },
  thali: { name: 'Steel Thali', topology: 'multi_compartment_thali', rim: 32.0, base: 30.0, depth: 3.0 }
};

const vesselsController = {
  _vessels: [],
  _filterMode: 'all',
  _lastCalibratedVessel: null,

  async init() {
    const emptyEl = document.getElementById('vessels-empty-state');
    try {
      const res = await apiFetch('/api/v1/vessels');
      if (!res.ok) {
        if (emptyEl) {
          emptyEl.classList.remove('hidden');
          emptyEl.innerText = 'Sign in to load your tableware vessels.';
        }
        return;
      }
      const data = await res.json();
      this._vessels = data.vessels || [];
      this.renderVessels(this._vessels, data.stats);
    } catch (err) {
      console.warn('Failed to load vessels from backend:', err);
      if (emptyEl) {
        emptyEl.classList.remove('hidden');
        emptyEl.innerText = 'Could not load registered vessels right now.';
      }
    }
  },

  renderVessels(vessels, stats) {
    if (stats) {
      const statsActive = document.getElementById('stats-active-vessels');
      const statsAvg = document.getElementById('stats-avg-precision');
      const statsPending = document.getElementById('stats-pending-vessels');
      const active = stats.active ?? stats.active_count ?? 0;
      const pending = stats.pending ?? stats.pending_count ?? 0;
      if (statsActive) statsActive.innerText = `${active}`;
      if (statsPending) statsPending.innerText = `${pending}`;
      if (statsAvg && Number.isFinite(Number(stats.avg_precision))) {
        const errPct = ((1.0 - Number(stats.avg_precision)) * 100).toFixed(1);
        statsAvg.innerText = `±${errPct}%`;
      }
    }

    const listTitle = document.getElementById('vessels-list-title');
    if (listTitle) listTitle.innerText = `Saved Bowls (${vessels.length})`;

    const container = document.getElementById('vessels-card-list');
    const emptyEl = document.getElementById('vessels-empty-state');
    if (!container) return;

    const cards = container.querySelectorAll('.vessel-item-card');
    cards.forEach(c => c.remove());

    const visible = this._filterMode === 'pending'
      ? vessels.filter(v => v.calibration_status !== 'calibrated')
      : vessels;

    if (emptyEl) {
      if (visible.length === 0) {
        emptyEl.classList.remove('hidden');
        emptyEl.innerText = 'No saved bowls yet.';
      } else {
        emptyEl.classList.add('hidden');
      }
    }

    const shapeNames = {
      parabolic_bowl: 'Deep Bowl',
      conical_frustum: 'Tapered Bowl',
      cylindrical: 'Glass / Mug',
      shallow_plate: 'Plate',
      multi_compartment_thali: 'Thali Plate'
    };

    visible.forEach(v => {
      const card = document.createElement('div');
      card.className = 'vessel-item-card bg-white rounded-2xl p-4 border border-outline-variant/35 flex flex-col gap-3';
      const isCalibrated = v.calibration_status === 'calibrated';
      const statusLabel = isCalibrated
        ? 'Ready'
        : (v.calibration_status === 'pending_angle_2' ? '1 photo needed' : 'Measure');
      const nextStep = isCalibrated ? 3 : (v.calibration_status === 'pending_angle_2' ? 3 : 2);
      const safeName = escapeHtml(v.name);
      const safeShape = escapeHtml(shapeNames[v.shape_topology] || 'Bowl');

      card.innerHTML = `
        <div class="flex items-start justify-between gap-2">
          <div class="flex flex-col min-w-0 flex-1">
            <span class="text-[16px] text-on-surface font-semibold truncate">${safeName}</span>
            <span class="text-[13px] text-on-surface-variant truncate">${safeShape}, ${Number(v.rim_diameter_cm).toFixed(1)} × ${Number(v.depth_cm).toFixed(1)} cm</span>
          </div>
          <div class="flex flex-col items-end shrink-0 text-right tabular-nums">
            <span class="text-[15px] font-semibold text-on-surface">${Math.round(Number(v.capacity_ml || 0))} ml</span>
            <span class="text-[11px] font-medium ${isCalibrated ? 'text-primary' : 'text-tertiary'}">${statusLabel}</span>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2 pt-1 border-t border-outline-variant/30">
          <button type="button" data-action="edit" class="py-2 rounded-full bg-surface-container-low text-on-surface text-[13px] font-medium text-center">Edit</button>
          <button type="button" data-action="calibrate" class="py-2 rounded-full ${isCalibrated ? 'bg-surface-container-low text-on-surface' : 'bg-primary text-on-primary'} text-[13px] font-semibold text-center">${isCalibrated ? 'Remeasure' : `Measure (Angle ${nextStep})`}</button>
        </div>
      `;

      card.querySelector('[data-action="edit"]').addEventListener('click', () => this.openEditModal(v));
      card.querySelector('[data-action="calibrate"]').addEventListener('click', () => this.triggerCalibrationUpload(v, nextStep));
      container.appendChild(card);
    });
  },

  inspectVessel(vessel) {
    const area = vessel.surface_area_cm2 ? ` • Surface ${Math.round(vessel.surface_area_cm2)} cm²` : '';
    if (vessel.calibration_status === 'calibrated' && vessel.confidence_score > 0) {
      const errPct = ((1.0 - Number(vessel.confidence_score)) * 100).toFixed(1);
      showToast(`${vessel.name}: ${Math.round(vessel.capacity_ml)} ml (±${errPct}% uncertainty${area})`, 3800);
    } else {
      showToast(`${vessel.name}: ${Math.round(vessel.capacity_ml)} ml nominal (uncalibrated${area})`, 3800);
    }
  },

  triggerCalibrationUpload(vessel, step) {
    const fileInput = document.getElementById('vessel-calibration-file-input');
    if (!fileInput) return;
    fileInput.value = '';
    fileInput.onchange = async (event) => {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      const formData = new FormData();
      formData.append('angle_index', String(step));
      const measuredPitch = AppState.capture.pitchAngle;
      if (measuredPitch !== null && measuredPitch !== undefined && Number.isFinite(Number(measuredPitch))) {
        formData.append('pitch_angle_deg', String(measuredPitch));
      }
      formData.append('file', file, file.name);
      try {
        showToast(`Uploading Angle ${step} calibration photo...`);
        const res = await apiFetch(`/api/v1/vessels/${vessel.id}/capture-angle`, {
          method: 'POST',
          body: formData
        });
        if (!res.ok) {
          const detail = await readErrorDetail(res);
          showToast(`Calibration failed: ${detail}`, 4000);
          return;
        }
        const updated = await res.json();
        await this.init();
        captureController.loadVessels();
        this.showCalibrationResult(updated, step);
      } catch (e) {
        showToast(`Calibration error: ${e.message}`);
      }
    };
    fileInput.click();
  },

  applyPreset(key) {
    const preset = VESSEL_PRESETS[key];
    if (!preset) return;
    const nameEl = document.getElementById('new-vessel-name');
    const topoEl = document.getElementById('new-vessel-topology');
    const rimEl = document.getElementById('new-vessel-rim');
    const baseEl = document.getElementById('new-vessel-base');
    const depthEl = document.getElementById('new-vessel-depth');
    const capEl = document.getElementById('new-vessel-capacity');
    if (nameEl) nameEl.value = preset.name;
    if (topoEl) topoEl.value = preset.topology;
    if (rimEl) rimEl.value = String(preset.rim);
    if (baseEl) baseEl.value = String(preset.base);
    if (depthEl) depthEl.value = String(preset.depth);
    if (capEl) capEl.value = '';
  },

  openRegisterModal() {
    const rimEl = document.getElementById('new-vessel-rim');
    const depthEl = document.getElementById('new-vessel-depth');
    if (rimEl && !rimEl.value && depthEl && !depthEl.value) {
      this.applyPreset('katori');
    }
    const modal = document.getElementById('modal-register-vessel');
    if (modal) modal.classList.remove('hidden');
  },

  closeRegisterModal() {
    const modal = document.getElementById('modal-register-vessel');
    if (modal) modal.classList.add('hidden');
  },

  showCalibrationResult(vessel, step) {
    this._lastCalibratedVessel = vessel;
    const modal = document.getElementById('modal-calibration-result');
    if (!modal) {
      showToast(`Calibrated ${vessel.name}: ${Number(vessel.rim_diameter_cm).toFixed(1)} cm Ø · ${Math.round(vessel.capacity_ml || 0)} ml`, 3500);
      return;
    }
    const meta = vessel.calibration_metadata || {};
    const isCalibrated = vessel.calibration_status === 'calibrated';
    const isPendingAngle1 = vessel.calibration_status === 'pending_angle_1';
    const confPct = Math.round((Number(vessel.confidence_score) || 0) * 100);
    const titleEl = document.getElementById('calib-res-title');
    const subEl = document.getElementById('calib-res-subtitle');
    const rimEl = document.getElementById('calib-res-rim');
    const depthEl = document.getElementById('calib-res-depth');
    const volEl = document.getElementById('calib-res-vol');
    const noteEl = document.getElementById('calib-res-note');
    const primaryBtn = document.getElementById('calib-res-primary-btn');
    const editBtn = document.getElementById('calib-res-edit-btn');

    if (titleEl) {
      titleEl.innerText = isCalibrated
        ? `${vessel.name} Calibrated (${confPct}%)`
        : (isPendingAngle1 ? `${vessel.name} Saved!` : `Angle ${step} Saved`);
    }
    if (subEl) {
      subEl.innerText = isCalibrated
        ? 'Your bowl fingerprint and measured rim size are saved for future meal photos.'
        : (isPendingAngle1
          ? 'Place the bowl beside the printed A4 checkerboard and tap below to measure its rim width.'
          : 'One more side-angle photo next to the checkerboard completes calibration.');
    }
    if (rimEl) rimEl.innerText = `${Number(vessel.rim_diameter_cm).toFixed(1)} cm`;
    if (depthEl) depthEl.innerText = `${Number(vessel.depth_cm).toFixed(1)} cm`;
    if (volEl) volEl.innerText = `${Math.round(vessel.capacity_ml || 0)} ml`;
    if (noteEl) {
      if (isPendingAngle1) {
        noteEl.innerText = 'Starting values come from your preset or entry. Taking the Angle 2 photo next to the A4 checkerboard auto-measures rim width.';
      } else {
        const measuredRim = meta.measured_rim_diameter_cm != null ? `${Number(meta.measured_rim_diameter_cm).toFixed(1)} cm` : null;
        const measuredDepth = meta.measured_depth_cm != null ? `${Number(meta.measured_depth_cm).toFixed(1)} cm` : null;
        let summary = '';
        if (measuredRim && measuredDepth) {
          summary = `Measured rim (${measuredRim}) and depth (${measuredDepth}) optically from your photo.`;
        } else if (measuredRim || meta.rim_detected) {
          summary = `Rim width${measuredRim ? ` (${measuredRim})` : ''} was measured optically from your photo. ${isCalibrated ? 'Tap below if you want to fine-tune depth or enter known ml.' : 'Take Angle 3 from a side angle to measure depth.'}`;
        } else if (measuredDepth) {
          summary = `Side-angle depth (${measuredDepth}) was measured optically from your photo.`;
        } else if (meta.checkerboard_detected) {
          summary = 'Checkerboard scale was detected, but the bowl rim contour was unclear — kept your saved dimensions.';
        } else {
          summary = 'Checkerboard reference was not clearly visible — kept your saved dimensions (tap below to adjust manually or retake next to the A4 sheet).';
        }
        const serverNote = typeof meta.notes === 'string' ? meta.notes.trim() : '';
        noteEl.innerText = serverNote && !summary.toLowerCase().includes(serverNote.toLowerCase())
          ? `${summary} ${serverNote}`
          : summary;
      }
    }
    if (primaryBtn) {
      if (!isCalibrated) {
        const nextStep = isPendingAngle1 ? 2 : 3;
        primaryBtn.innerText = isPendingAngle1 ? 'Take Angle 2 Photo Now' : 'Next: Take Angle 3 Photo';
        primaryBtn.onclick = () => {
          this.closeCalibrationResult();
          this.triggerCalibrationUpload(vessel, nextStep);
        };
      } else {
        primaryBtn.innerText = 'Looks Good';
        primaryBtn.onclick = () => this.closeCalibrationResult();
      }
    }
    if (editBtn) {
      editBtn.onclick = () => {
        this.closeCalibrationResult();
        this.openEditModal(vessel);
      };
    }
    modal.classList.remove('hidden');
  },

  closeCalibrationResult() {
    document.getElementById('modal-calibration-result')?.classList.add('hidden');
  },

  openEditModal(v) {
    const idEl = document.getElementById('edit-vessel-id');
    const nameEl = document.getElementById('edit-vessel-name');
    const codeEl = document.getElementById('edit-vessel-code');
    const topoEl = document.getElementById('edit-vessel-topology');
    const rimEl = document.getElementById('edit-vessel-rim');
    const baseEl = document.getElementById('edit-vessel-base');
    const depthEl = document.getElementById('edit-vessel-depth');
    const capEl = document.getElementById('edit-vessel-capacity');
    if (idEl) idEl.value = v.id;
    if (nameEl) nameEl.value = v.name || '';
    if (codeEl) codeEl.value = v.code || '';
    if (topoEl) topoEl.value = v.shape_topology || 'parabolic_bowl';
    if (rimEl) rimEl.value = v.rim_diameter_cm || '';
    if (baseEl) baseEl.value = v.base_diameter_cm ?? '';
    if (depthEl) depthEl.value = v.depth_cm || '';
    if (capEl) {
      capEl.value = '';
      capEl.placeholder = `now ~${Math.round(v.capacity_ml || 0)} ml`;
    }
    document.getElementById('modal-edit-vessel')?.classList.remove('hidden');
  },

  closeEditModal() {
    document.getElementById('modal-edit-vessel')?.classList.add('hidden');
  },

  async submitEditVessel() {
    const id = document.getElementById('edit-vessel-id')?.value;
    if (!id) return;
    const name = document.getElementById('edit-vessel-name')?.value?.trim();
    const code = document.getElementById('edit-vessel-code')?.value?.trim() || null;
    const topology = document.getElementById('edit-vessel-topology')?.value;
    const rim = parseFloat(document.getElementById('edit-vessel-rim')?.value || '');
    const depthRaw = document.getElementById('edit-vessel-depth')?.value;
    const depth = depthRaw ? parseFloat(depthRaw) : null;
    const capRaw = document.getElementById('edit-vessel-capacity')?.value;
    const capacityMl = capRaw ? parseFloat(capRaw) : null;
    const baseRaw = document.getElementById('edit-vessel-base')?.value;
    const base = baseRaw ? parseFloat(baseRaw) : null;
    const hasDepthOrCap = (depth !== null && Number.isFinite(depth) && depth > 0)
      || (capacityMl !== null && Number.isFinite(capacityMl) && capacityMl > 0);
    if (!name || !Number.isFinite(rim) || rim <= 0 || !hasDepthOrCap) {
      showToast('Enter vessel name, rim diameter, and either depth (cm) or volume (ml).');
      return;
    }
    try {
      const payload = { name, shape_topology: topology, rim_diameter_cm: rim };
      if (depth !== null && Number.isFinite(depth) && depth > 0) {
        payload.depth_cm = depth;
      } else if (capacityMl !== null && Number.isFinite(capacityMl) && capacityMl > 0) {
        payload.capacity_ml = capacityMl;
      }
      if (code) payload.code = code;
      if (base !== null && Number.isFinite(base) && base > 0) payload.base_diameter_cm = base;
      const res = await apiFetch(`/api/v1/vessels/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      const updated = await res.json();
      this.closeEditModal();
      showToast(`Saved ${updated.name}: ${Number(updated.depth_cm).toFixed(1)} cm depth · ${Math.round(updated.capacity_ml || 0)} ml`);
      this.init();
      captureController.loadVessels();
    } catch (e) {
      showToast(`Could not update vessel: ${e.message}`);
    }
  },

  async deleteEditingVessel() {
    const id = document.getElementById('edit-vessel-id')?.value;
    if (!id) return;
    const confirmed = await showConfirmModal({
      title: 'Remove Bowl?',
      message: 'Remove this bowl from your saved list? Existing logged meals will stay intact.',
      confirmLabel: 'Remove Bowl',
      destructive: true
    });
    if (!confirmed) return;
    try {
      const res = await apiFetch(`/api/v1/vessels/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      this.closeEditModal();
      showToast('Bowl removed');
      this.init();
      captureController.loadVessels();
    } catch (e) {
      showToast(`Could not remove bowl: ${e.message}`);
    }
  },

  async submitNewVessel(calibrateNow = false) {
    const name = document.getElementById('new-vessel-name')?.value?.trim();
    const code = document.getElementById('new-vessel-code')?.value?.trim() || null;
    const topology = document.getElementById('new-vessel-topology')?.value || 'parabolic_bowl';
    const rim = parseFloat(document.getElementById('new-vessel-rim')?.value || '');
    const depthVal = document.getElementById('new-vessel-depth')?.value;
    const depth = depthVal ? parseFloat(depthVal) : null;
    const capVal = document.getElementById('new-vessel-capacity')?.value;
    const capacityMl = capVal ? parseFloat(capVal) : null;
    const baseVal = document.getElementById('new-vessel-base')?.value;
    const base = baseVal ? parseFloat(baseVal) : null;

    if (!name || !Number.isFinite(rim) || rim <= 0) {
      showToast('Enter a vessel name and rim diameter (or tap a preset).');
      return;
    }

    try {
      const payload = {
        name,
        shape_topology: topology,
        rim_diameter_cm: rim
      };
      if (depth !== null && Number.isFinite(depth) && depth > 0) {
        payload.depth_cm = depth;
      } else if (capacityMl !== null && Number.isFinite(capacityMl) && capacityMl > 0) {
        payload.capacity_ml = capacityMl;
      }
      if (code) payload.code = code;
      if (base !== null && Number.isFinite(base) && base > 0) payload.base_diameter_cm = base;

      const res = await apiFetch('/api/v1/vessels', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const created = await res.json();
        const ml = Math.round(created.capacity_ml || 0);
        ['new-vessel-name', 'new-vessel-code', 'new-vessel-rim', 'new-vessel-base', 'new-vessel-depth', 'new-vessel-capacity'].forEach(fid => {
          const el = document.getElementById(fid);
          if (el) el.value = '';
        });
        this.closeRegisterModal();
        await this.init();
        captureController.loadVessels();
        if (calibrateNow) {
          this.showCalibrationResult(created, 1);
        } else {
          showToast(`Registered "${created.name}" (#${created.code}) · ${ml} ml estimated`);
        }
      } else {
        showToast(`Could not register vessel: ${await readErrorDetail(res)}`);
      }
    } catch (e) {
      console.warn('Register vessel error:', e);
      showToast('Could not register vessel: network error');
    }
  },

  toggleFilter() {
    this._filterMode = this._filterMode === 'all' ? 'pending' : 'all';
    const lbl = document.getElementById('vessels-filter-label');
    if (lbl) lbl.innerText = this._filterMode === 'all' ? 'All' : 'Pending';
    this.renderVessels(this._vessels, null);
  },

  async downloadCalibrationCard() {
    const pdfPath = '/api/v1/vessels/calibration-card.pdf';
    const filename = 'messmate_a4_calibration_target.pdf';
    if (window.MessMateNative && typeof window.MessMateNative.downloadPdf === 'function') {
      window.MessMateNative.downloadPdf(pdfPath, filename);
      showToast('Downloading A4 Calibration Card PDF...');
      return;
    }
    try {
      const res = await fetch(pdfPath, {
        headers: AppState.authToken ? { Authorization: `Bearer ${AppState.authToken}` } : {}
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast('A4 Calibration Card PDF downloaded. Print at 100% scale.');
    } catch (e) {
      console.warn('Calibration PDF download error:', e);
      showToast(`Could not download PDF (${e.message})`);
    }
  }
};

// ============================================================================
// DashboardViewController: Anti-Shaming Energy, 1-Tap Refills & VoI Questions
// ============================================================================

const dashboardController = {
  currentDateOffset: 0,

  getCurrentAnchorDate() {
    const d = new Date();
    d.setDate(d.getDate() + this.currentDateOffset);
    return d;
  },

  prevDate() {
    this.currentDateOffset -= 1;
    this.updateDateDisplay();
  },

  nextDate() {
    if (this.currentDateOffset < 0) {
      this.currentDateOffset += 1;
      this.updateDateDisplay();
    } else {
      showToast('Viewing latest journal date (Today)');
    }
  },

  async updateDateDisplay(silent = false) {
    const label = document.getElementById('dashboard-date-label');
    if (!label) return;
    const d = this.getCurrentAnchorDate();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    if (this.currentDateOffset === 0) {
      label.innerText = `Today, ${months[d.getMonth()]} ${d.getDate()}`;
    } else if (this.currentDateOffset === -1) {
      label.innerText = `Yesterday, ${months[d.getMonth()]} ${d.getDate()}`;
    } else {
      label.innerText = `${months[d.getMonth()]} ${d.getDate()}`;
    }
    if (silent) return;
    AppState.budget.dinnerLogged = false;
    await Promise.all([this.fetchDashboard(), this.fetchMeals()]);
    await this.fetchGapHelper();
  },

  getDateString() {
    const d = this.getCurrentAnchorDate();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  toggleGentleMode() {
    AppState.gentleMode = !AppState.gentleMode;
    const modeEl = document.getElementById('gentle-mode-pill');
    if (modeEl) {
      modeEl.innerText = AppState.gentleMode ? 'Range On' : 'Exact';
    }
    this.renderDashboard();
    this.fetchMeals();
  },

  async init() {
    this.updateDateDisplay(true);
    await Promise.all([this.fetchDashboard(), this.fetchMeals()]);
    await this.fetchGapHelper();
    this.renderActiveQuestion();
  },

  async fetchDashboard() {
    try {
      const dateParam = `?date=${this.getDateString()}`;
      const res = await apiFetch(`/api/v1/dashboard/daily-budget${dateParam}`);
      if (res.ok) {
        const data = await res.json();
        AppState.budget.consumedCalories = Math.round(data.consumed_kcal || 0);
        AppState.budget.confidenceLow = Math.round(data.honest_range?.p10 ?? data.consumed_kcal ?? 0);
        AppState.budget.confidenceHigh = Math.round(data.honest_range?.p90 ?? data.consumed_kcal ?? 0);
        AppState.budget.dailyTargetCalories = data.target_kcal ? Math.round(data.target_kcal) : null;
        AppState.budget.bmrFloor = data.safe_floor_kcal ? Math.round(data.safe_floor_kcal) : null;
        AppState.budget.safeFloorCallout = data.bmr_floor_callout || (AppState.budget.bmrFloor ? `Safe Daily Floor: ${AppState.budget.bmrFloor.toLocaleString()} kcal` : 'Safe Daily Floor: -- kcal');
        AppState.budget.floorMet = Boolean(data.floor_met);

        if (data.macro_breakdown) {
          AppState.budget.proteinConsumed = data.macro_breakdown.protein_consumed_g || 0;
          AppState.budget.proteinTarget = data.macro_breakdown.protein_target_g || null;
          AppState.budget.carbsConsumed = data.macro_breakdown.carbs_consumed_g || 0;
          AppState.budget.carbsTarget = data.macro_breakdown.carbs_target_g || null;
          AppState.budget.fatsConsumed = data.macro_breakdown.fat_consumed_g || 0;
          AppState.budget.fatsTarget = data.macro_breakdown.fat_target_g || null;
          AppState.budget.fiberConsumed = data.macro_breakdown.fiber_consumed_g || 0;
          AppState.budget.fiberTarget = data.macro_breakdown.fiber_target_g || null;
        }

        AppState.budget.activeVessel = data.active_vessel || null;
        this.renderDashboard();
      }
    } catch (err) {
      console.warn('Dashboard fetch error:', err);
    }
  },

  async fetchMeals() {
    if (this._pendingPollTimer) {
      clearTimeout(this._pendingPollTimer);
      this._pendingPollTimer = null;
    }
    try {
      const dateParam = `?date=${this.getDateString()}`;
      const res = await apiFetch(`/api/v1/meals${dateParam}`);
      if (res.ok) {
        const meals = await res.json();
        const mealWithBudget = Array.isArray(meals) ? meals.find(m => m && m.budget) : null;
        if (mealWithBudget) syncQuestionBudget(mealWithBudget.budget);
        AppState.budget.dinnerLogged = meals.some(m => String(m.meal_slot || '').toLowerCase() === 'dinner');
        this.renderMeals(meals);
        const hasPending = meals.some(m => m.status === 'pending' || m.status === 'queued');
        if (hasPending) {
          this._pendingPollTimer = setTimeout(() => {
            this.fetchDashboard();
            this.fetchMeals();
          }, 2500);
        }
      }
    } catch (err) {
      console.warn('Dashboard fetch meals error:', err);
    }
  },

  renderMeals(meals) {
    const container = document.getElementById('dash-meals-timeline');
    const countEl = document.getElementById('dash-meals-count');
    if (!AppState.authToken) {
      if (countEl) countEl.innerText = 'Not signed in';
      if (container) {
        container.innerHTML = `
          <div class="bg-white rounded-2xl p-6 border border-outline-variant/35 flex flex-col items-center justify-center text-center space-y-3">
            <p class="text-[15px] text-on-surface font-semibold">Sign in to view and log your meals</p>
            <p class="text-[13px] text-on-surface-variant max-w-xs">Sign in or try the demo account to track meals, bowls, and daily nutrition targets.</p>
            <button type="button" onclick="authController.openModal()" class="px-4 py-2 rounded-full bg-primary text-on-primary text-[13px] font-semibold hover:opacity-90 transition-opacity">Sign In</button>
          </div>
        `;
      }
      return;
    }
    if (countEl) {
      countEl.innerText = `${meals.length} logged`;
    }
    if (!container) return;
    container.innerHTML = '';

    if (!meals || meals.length === 0) {
      container.innerHTML = `
        <div class="bg-white rounded-2xl p-6 border border-outline-variant/35 flex flex-col items-center justify-center text-center space-y-2">
          <p class="text-[15px] text-on-surface font-semibold">No meals logged yet</p>
          <p class="text-[13px] text-on-surface-variant max-w-xs">Tap Log Meal below to type a meal or snap a photo.</p>
        </div>
      `;
      return;
    }

    meals.forEach(meal => {
      const card = document.createElement('div');
      card.className = 'bg-white rounded-2xl p-4 border border-outline-variant/35 space-y-2.5';

      const rawSlot = String(meal.meal_slot || 'meal');
      const slotTitle = escapeHtml(rawSlot.charAt(0).toUpperCase() + rawSlot.slice(1));
      const timeStr = meal.captured_at ? escapeHtml(new Date(meal.captured_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })) : '--';
      const dishesSummary = meal.items && meal.items.length > 0
        ? meal.items.map(i => escapeHtml(i.dish_name || i.dish_label)).join(', ')
        : (meal.status === 'pending' ? 'Checking photo...' : 'Meal entry');

      const p10 = Math.round(meal.total?.kcal_p10 || meal.total?.kcal_mean || 0);
      const p90 = Math.round(meal.total?.kcal_p90 || meal.total?.kcal_mean || 0);
      const mean = Math.round(meal.total?.kcal_mean || 0);
      const calDisplay = AppState.gentleMode && p10 && p90 && p10 !== p90 ? `${p10}–${p90}` : `${mean}`;

      const pro = Math.round(meal.total?.protein_g || 0);
      const carb = Math.round(meal.total?.carb_g || 0);
      const fat = Math.round(meal.total?.fat_g || 0);
      const fiber = Math.round(meal.total?.fibre_g || 0);
      const safeMealId = escapeHtml(meal.meal_id);

      let questionHtml = '';
      if (meal.question && meal.question.prompt) {
        const budgetText = formatQuestionBudgetText(meal.budget);
        questionHtml = `
          <div class="bg-surface-container-low rounded-xl p-3 border border-outline-variant/40" id="micro-question-${safeMealId}">
            <div class="flex items-center justify-between gap-2 mb-1">
              <div class="flex items-center gap-2">
                <span class="text-[12px] font-semibold text-primary">Quick check</span>
                ${budgetText ? `<span class="text-[11px] text-outline tabular-nums">${escapeHtml(budgetText)}</span>` : ''}
              </div>
              <button type="button" data-dismiss-q="${safeMealId}" class="text-[12px] text-on-surface-variant hover:text-on-surface">Skip</button>
            </div>
            <p class="text-[13px] text-on-surface mb-2">${escapeHtml(meal.question.prompt)}</p>
            <div class="flex items-center gap-1.5 flex-wrap" data-q-opts="${safeMealId}"></div>
          </div>
        `;
      }

      const statusText = meal.status === 'pending'
        ? 'Checking...'
        : (meal.status === 'failed' ? 'Could not check photo' : '');

      card.innerHTML = `
        <div class="flex items-center justify-between gap-3 cursor-pointer" data-open-review="${safeMealId}">
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <div class="w-12 h-12 rounded-xl bg-surface-container-low flex items-center justify-center shrink-0 overflow-hidden relative">
              <span class="material-symbols-outlined text-outline text-[20px]" data-meal-ph>restaurant</span>
              <img class="hidden w-full h-full object-cover" alt="${slotTitle}" data-meal-img/>
            </div>
            <div class="flex flex-col min-w-0 flex-1">
              <div class="flex items-baseline justify-between gap-2">
                <span class="text-[15px] text-on-surface font-semibold truncate">${slotTitle}</span>
                <span class="text-[12px] text-outline shrink-0">${timeStr}</span>
              </div>
              <p class="text-[13px] text-on-surface-variant mt-0.5 truncate">${dishesSummary}</p>
              ${statusText ? `<span class="text-[11px] text-primary font-medium mt-0.5">${statusText}</span>` : ''}
            </div>
          </div>
          <div class="flex flex-col items-end shrink-0 tabular-nums">
            <span class="text-[16px] text-on-surface font-semibold">${calDisplay}</span>
            <span class="text-[11px] text-outline">kcal</span>
          </div>
        </div>

        <div class="flex items-center justify-between pt-2 border-t border-outline-variant/30 text-[12px] text-on-surface-variant tabular-nums">
          <span>Protein ${pro}g, Carbs ${carb}g, Fat ${fat}g${fiber ? `, Fiber ${fiber}g` : ''}</span>
          <button type="button" data-delete-meal="${safeMealId}" class="text-error font-medium shrink-0 ml-2">Delete</button>
        </div>

        ${questionHtml}
      `;

      const imgEl = card.querySelector('[data-meal-img]');
      const phEl = card.querySelector('[data-meal-ph]');
      loadAuthImage(imgEl, meal.image_url, phEl);

      card.querySelector('[data-open-review]')?.addEventListener('click', () => this.openMealReview(meal.meal_id));
      card.querySelector('[data-delete-meal]')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const confirmed = await showConfirmModal({
          title: 'Delete Meal?',
          message: 'This will remove the meal and update your daily totals.',
          confirmLabel: 'Delete Meal',
          destructive: true
        });
        if (confirmed) {
          this.deleteMeal(meal.meal_id);
        }
      });
      card.querySelectorAll('button[data-refill]').forEach(btn => {
        btn.addEventListener('click', () => this.addMealItemRefill(meal.meal_id, btn.getAttribute('data-refill'), btn));
      });
      card.querySelector('[data-dismiss-q]')?.addEventListener('click', () => this.dismissMealQuestion(meal.meal_id));
      const optsContainer = card.querySelector('[data-q-opts]');
      if (optsContainer && meal.question?.options) {
        meal.question.options.forEach(opt => {
          const val = typeof opt === 'object' ? opt.value : opt;
          const lbl = typeof opt === 'object' ? opt.label : opt;
          const b = document.createElement('button');
          b.type = 'button';
          b.className = QUICK_CHECK_BTN_CLASS;
          b.innerText = lbl;
          b.addEventListener('click', () => this.answerMealQuestion(meal.meal_id, val));
          optsContainer.appendChild(b);
        });
      }

      container.appendChild(card);
    });
  },

  async deleteMeal(mealId) {
    try {
      const res = await apiFetch(`/api/v1/meals/${mealId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      if (AppState.pendingQuestionMealId === mealId || AppState.currentMealId === mealId) {
        AppState.pendingQuestion = null;
        AppState.pendingQuestionMealId = null;
        if (AppState.currentMealId === mealId) AppState.currentMealId = null;
      }
      showToast('Meal deleted');
      await Promise.all([this.fetchDashboard(), this.fetchMeals()]);
      await this.fetchGapHelper();
      this.renderActiveQuestion();
    } catch (e) {
      showToast(`Delete failed (${e.message})`);
    }
  },

  async addMealItemRefill(mealId, type, btn) {
    if (btn) {
      btn.classList.add('opacity-50', 'pointer-events-none');
    }
    try {
      const res = await apiFetch(`/api/v1/meals/${mealId}/refills`, {
        method: 'POST',
        body: JSON.stringify({ preset: type })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      const refillLabels = { roti: '+1 Roti', dal: '+½ Katori Dal', rice: '+1 Katori Rice' };
      showToast(`Added refill: ${refillLabels[type] || type}`);
      await Promise.all([this.fetchDashboard(), this.fetchMeals()]);
      await this.fetchGapHelper();
    } catch (e) {
      console.warn('Meal refill error:', e);
      showToast(`Refill error: ${e.message}`);
    } finally {
      if (btn) {
        btn.classList.remove('opacity-50', 'pointer-events-none');
      }
    }
  },

  async answerMealQuestion(mealId, choice) {
    try {
      const res = await apiFetch(`/api/v1/meals/${mealId}/answer`, {
        method: 'POST',
        body: JSON.stringify({ answer: String(choice), skipped: false })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      if (AppState.pendingQuestionMealId === mealId || AppState.currentMealId === mealId) {
        AppState.pendingQuestion = null;
        AppState.pendingQuestionMealId = null;
      }
      this.renderActiveQuestion();
      showToast('Saved');
      await Promise.all([this.fetchDashboard(), this.fetchMeals()]);
    } catch (e) {
      console.warn('Answer question error:', e);
      showToast(`Could not save answer (${e.message})`);
    }
  },

  async dismissMealQuestion(mealId) {
    try {
      const res = await apiFetch(`/api/v1/meals/${mealId}/answer`, {
        method: 'POST',
        body: JSON.stringify({ skipped: true })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      if (AppState.pendingQuestionMealId === mealId || AppState.currentMealId === mealId) {
        AppState.pendingQuestion = null;
        AppState.pendingQuestionMealId = null;
      }
      this.renderActiveQuestion();
      showToast('Skipped');
      await this.fetchMeals();
    } catch (e) {
      showToast(`Could not dismiss (${e.message})`);
    }
  },

  async openMealReview(mealId) {
    try {
      let mealDetail = await captureController.pollMealDetail(mealId, 5000);
      AppState.currentMealId = mealId;
      AppState.pendingQuestion = mealDetail.question || null;
      AppState.pendingQuestionMealId = mealDetail.question ? mealId : null;
      syncQuestionBudget(mealDetail.budget);
      const thumb = document.getElementById('review-meal-thumbnail');
      const thumbPh = document.getElementById('review-thumbnail-placeholder');
      await loadAuthImage(thumb, mealDetail.image_url, thumbPh);
      reviewController.setHeader(mealDetail);
      reviewController.populateItems(mealDetail.items || [], mealDetail.total);
      appRouter.navigate('meal-review');
    } catch (e) {
      console.warn('Failed to open meal review:', e);
      showToast('Could not open meal details');
    }
  },

  async fetchGapHelper() {
    const card = document.getElementById('dinner-gap-card');
    try {
      const res = await apiFetch(`/api/v1/dashboard/gap-helper?date=${this.getDateString()}`);
      if (!res.ok) {
        if (card) card.classList.add('hidden');
        return;
      }
      const data = await res.json();
      AppState.gapSwaps = data.suggested_swaps || [];
      if (!AppState.gapSwaps.length || AppState.budget.dinnerLogged) {
        if (card) card.classList.add('hidden');
        return;
      }
      if (card) card.classList.remove('hidden');

      const advice = data.advice || data.advice_text || '';
      const def = data.macro_deficits || {};
      const defLine = (def.protein_g || def.fiber_g)
        ? ` (${Math.round(def.protein_g || 0)}g protein & ${Math.round(def.fiber_g || 0)}g fiber left today)`
        : '';
      const descEl = document.getElementById('dinner-gap-desc');
      if (descEl) descEl.innerText = `${advice}${defLine}`.trim();

      const primary = AppState.gapSwaps[0];
      const alt = AppState.gapSwaps[1];
      const btnText = document.getElementById('btn-log-rajma-text');
      if (btnText && primary) {
        btnText.innerText = `Log ${primary.name} (${Math.round(primary.calories)} kcal)`;
      }
      const altBtn = document.getElementById('btn-gap-alt');
      const altText = document.getElementById('btn-gap-alt-text');
      if (altBtn && altText) {
        if (alt) {
          altText.innerText = `Log ${alt.name} (${Math.round(alt.calories)} kcal)`;
          altBtn.classList.remove('hidden');
        } else {
          altBtn.classList.add('hidden');
        }
      }
    } catch (err) {
      console.warn('Gap helper fetch error:', err);
      if (card) card.classList.add('hidden');
    }
  },

  renderActiveQuestion() {
    const card = document.getElementById('micro-question-card');
    if (!card) return;
    const qMealId = AppState.pendingQuestionMealId || AppState.currentMealId;
    const alreadyInline = qMealId && document.getElementById(`micro-question-${qMealId}`);
    if (!AppState.pendingQuestion || alreadyInline) {
      card.classList.add('hidden');
      return;
    }

    const q = AppState.pendingQuestion;
    const budgetEl = document.getElementById('micro-question-budget');
    if (budgetEl) {
      const budgetText = formatQuestionBudgetText();
      budgetEl.innerText = budgetText;
      budgetEl.classList.toggle('hidden', !budgetText);
    }
    const promptEl = card.querySelector('h4');
    if (promptEl) {
      promptEl.innerText = q.prompt || q.prompt_text || 'Quick question:';
    }

    const buttonsContainer = card.querySelector('.flex.gap-2');
    if (buttonsContainer && q.options && q.options.length) {
      buttonsContainer.innerHTML = '';
      q.options.forEach(opt => {
        const val = typeof opt === 'object' ? opt.value : opt;
        const label = typeof opt === 'object' ? opt.label : opt;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = QUICK_CHECK_BTN_CLASS;
        btn.innerText = label;
        btn.onclick = () => dashboardController.answerQuestion(val);
        buttonsContainer.appendChild(btn);
      });
    }
    card.classList.remove('hidden');
  },

  renderDashboard() {
    const consumedEl = document.getElementById('dash-consumed-calories');
    const eatenPctEl = document.getElementById('dash-eaten-percentage');
    const ringEl = document.getElementById('dash-progress-ring');
    const proEl = document.getElementById('dash-protein-val');
    const carbsEl = document.getElementById('dash-carbs-val');
    const fatsEl = document.getElementById('dash-fats-val');
    const fiberEl = document.getElementById('dash-fiber-val');
    const proSub = document.getElementById('dash-protein-sub');
    const carbsSub = document.getElementById('dash-carbs-sub');
    const fatsSub = document.getElementById('dash-fats-sub');
    const fiberSub = document.getElementById('dash-fiber-sub');
    const proBar = document.getElementById('dash-protein-bar');
    const carbsBar = document.getElementById('dash-carbs-bar');
    const fatsBar = document.getElementById('dash-fats-bar');
    const fiberBar = document.getElementById('dash-fiber-bar');

    const cals = AppState.budget.consumedCalories;
    const target = AppState.budget.dailyTargetCalories;
    const pct = target && target > 0 ? Math.min(100, Math.round((cals / target) * 100)) : 0;

    if (consumedEl) consumedEl.innerText = cals.toLocaleString();
    const bandEl = document.getElementById('dash-calorie-band');
    if (bandEl) {
      if (AppState.gentleMode && cals > 0 && AppState.budget.confidenceLow !== AppState.budget.confidenceHigh) {
        bandEl.innerText = `Est. ${AppState.budget.confidenceLow.toLocaleString()}–${AppState.budget.confidenceHigh.toLocaleString()} kcal • Goal ${target ? target.toLocaleString() : '--'}`;
      } else {
        bandEl.innerText = target ? `Goal: ${target.toLocaleString()} kcal` : 'Goal: -- kcal';
      }
    }
    if (eatenPctEl) eatenPctEl.innerText = target ? `${pct}%` : '--';

    if (ringEl) {
      const circ = 188.5;
      ringEl.style.strokeDashoffset = circ - (pct / 100) * circ;
    }

    const fmtMacro = (c, t) => `${Math.round(c)}/${t ? Math.round(t) : '--'}g`;
    const fmtRem = (c, t) => (!t ? '--' : (t - c > 0 ? `${Math.round(t - c)}g left` : 'Target reached'));
    const fmtPct = (c, t) => (t && t > 0 ? `${Math.min(100, Math.round((c / t) * 100))}%` : '0%');

    if (proEl) proEl.innerText = fmtMacro(AppState.budget.proteinConsumed, AppState.budget.proteinTarget);
    if (carbsEl) carbsEl.innerText = fmtMacro(AppState.budget.carbsConsumed, AppState.budget.carbsTarget);
    if (fatsEl) fatsEl.innerText = fmtMacro(AppState.budget.fatsConsumed, AppState.budget.fatsTarget);
    if (fiberEl) fiberEl.innerText = fmtMacro(AppState.budget.fiberConsumed, AppState.budget.fiberTarget);

    if (proSub) proSub.innerText = fmtRem(AppState.budget.proteinConsumed, AppState.budget.proteinTarget);
    if (carbsSub) carbsSub.innerText = fmtRem(AppState.budget.carbsConsumed, AppState.budget.carbsTarget);
    if (fatsSub) fatsSub.innerText = fmtRem(AppState.budget.fatsConsumed, AppState.budget.fatsTarget);
    if (fiberSub) fiberSub.innerText = fmtRem(AppState.budget.fiberConsumed, AppState.budget.fiberTarget);

    if (proBar) proBar.style.width = fmtPct(AppState.budget.proteinConsumed, AppState.budget.proteinTarget);
    if (carbsBar) carbsBar.style.width = fmtPct(AppState.budget.carbsConsumed, AppState.budget.carbsTarget);
    if (fatsBar) fatsBar.style.width = fmtPct(AppState.budget.fatsConsumed, AppState.budget.fatsTarget);
    if (fiberBar) fiberBar.style.width = fmtPct(AppState.budget.fiberConsumed, AppState.budget.fiberTarget);

    const av = AppState.budget.activeVessel;
    const vBadge = document.getElementById('dash-active-vessel-badge');
    const vName = document.getElementById('dash-active-vessel-name');
    const vSub = document.getElementById('dash-active-vessel-sub');
    const vStatus = document.getElementById('dash-active-vessel-status');
    const vVol = document.getElementById('dash-active-vessel-vol');
    if (av) {
      if (vBadge) vBadge.innerText = `Calibrated #${av.code}`;
      if (vName) vName.innerText = av.name;
      if (vSub) vSub.innerText = `Match confidence: ${Math.round(av.match_pct || 0)}%`;
      if (vStatus) vStatus.innerText = av.status || 'calibrated';
      if (vVol) vVol.innerText = av.capacity_ml ? `Vol: ~${Math.round(av.capacity_ml)}ml` : '';
    } else {
      if (vBadge) vBadge.innerText = 'Tableware Registry';
      if (vName) vName.innerText = 'No calibrated vessel loaded';
      if (vSub) vSub.innerText = 'Select or calibrate tableware in My Vessels';
      if (vStatus) vStatus.innerText = 'Unset';
      if (vVol) vVol.innerText = '';
    }

    const floorEl = document.getElementById('dash-bmr-floor-text');
    const floorBadge = document.getElementById('dash-bmr-status-badge');
    if (floorEl) {
      floorEl.innerText = AppState.budget.bmrFloor !== null
        ? `Daily minimum: ${AppState.budget.bmrFloor.toLocaleString()} kcal`
        : 'Daily minimum: -- kcal';
    }
    if (floorBadge) {
      floorBadge.innerText = AppState.budget.bmrFloor === null
        ? ''
        : (AppState.budget.floorMet ? 'On track' : '');
    }
  },

  async answerQuestion(choice) {
    const card = document.getElementById('micro-question-card');
    const reviewCard = document.getElementById('review-question-card');
    const mealId = AppState.pendingQuestionMealId || AppState.currentMealId;
    if (!mealId) return;
    try {
      const res = await apiFetch(`/api/v1/meals/${mealId}/answer`, {
        method: 'POST',
        body: JSON.stringify({ answer: String(choice), skipped: false })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      if (card) card.classList.add('hidden');
      if (reviewCard) reviewCard.classList.add('hidden');
      AppState.pendingQuestion = null;
      AppState.pendingQuestionMealId = null;
      await Promise.all([this.fetchDashboard(), this.fetchMeals()]);
      showToast('Saved');
    } catch (e) {
      showToast(`Answer failed (${e.message})`);
    }
  },

  async dismissQuestion() {
    const card = document.getElementById('micro-question-card');
    const reviewCard = document.getElementById('review-question-card');
    const mealId = AppState.pendingQuestionMealId || AppState.currentMealId;
    if (!mealId) {
      if (card) card.classList.add('hidden');
      if (reviewCard) reviewCard.classList.add('hidden');
      AppState.pendingQuestion = null;
      AppState.pendingQuestionMealId = null;
      return;
    }
    try {
      const res = await apiFetch(`/api/v1/meals/${mealId}/answer`, {
        method: 'POST',
        body: JSON.stringify({ skipped: true })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      if (card) card.classList.add('hidden');
      if (reviewCard) reviewCard.classList.add('hidden');
      AppState.pendingQuestion = null;
      AppState.pendingQuestionMealId = null;
      await this.fetchMeals();
      showToast('Skipped');
    } catch (e) {
      showToast(`Dismiss failed (${e.message})`);
    }
  },

  async _logDinnerSwap(swap) {
    if (AppState.budget.dinnerLogged) {
      showToast('Dinner already logged.');
      return;
    }
    if (!swap) {
      showToast('No dinner suggestion loaded from server.');
      return;
    }
    const payload = swap.one_tap_payload;
    const text = payload?.recipe_summary || payload?.dish_name || swap.name;
    if (!text) return;

    try {
      const res = await apiFetch('/api/v1/meals/text', {
        method: 'POST',
        body: JSON.stringify({
          text,
          meal_slot: 'dinner',
          context: AppState.capture.context || 'personal_home',
          source: 'text',
          captured_at: localIsoNow()
        })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      AppState.budget.dinnerLogged = true;
      await Promise.all([this.fetchDashboard(), this.fetchMeals()]);
      await this.fetchGapHelper();
      showToast(`${swap.name} logged to dinner.`);
    } catch (e) {
      console.warn('Log dinner error:', e);
      showToast(`Could not log dinner (${e.message})`);
    }
  },

  async logRajmaDinner() {
    return this._logDinnerSwap((AppState.gapSwaps || [])[0]);
  },

  async logAltDinner() {
    return this._logDinnerSwap((AppState.gapSwaps || [])[1]);
  },

  suggestPaneerBhurji() {
    return this.logAltDinner();
  }
};

// ============================================================================
// CoPilotViewController: Conversational Grounded Guidance
// ============================================================================

const coPilotController = {
  _historyLoaded: false,
  _isSending: false,

  resetLocalChat() {
    this._historyLoaded = false;
    const container = document.getElementById('copilot-messages');
    if (container) {
      container.innerHTML = `
        <div class="bg-surface-container-low p-3 rounded-2xl text-on-surface max-w-[85%] text-[14px] leading-relaxed">
          Ask about your meals today, protein remaining, or simple dinner ideas.
        </div>
      `;
    }
  },

  async openChat(initialPrompt = null) {
    const modal = document.getElementById('modal-copilot');
    if (modal) modal.classList.remove('hidden');
    if (!this._historyLoaded) {
      await this.loadHistory();
    }
    if (initialPrompt) {
      const input = document.getElementById('copilot-input');
      if (input) input.value = initialPrompt;
    }
  },

  async loadHistory() {
    try {
      const res = await apiFetch('/api/v1/chat/history?limit=30');
      if (!res.ok) return;
      const history = await res.json();
      if (Array.isArray(history) && history.length > 0) {
        const container = document.getElementById('copilot-messages');
        if (container) container.innerHTML = '';
        history.forEach(item => {
          this.appendMessage(item.role || item.sender || 'assistant', item.message || item.content || item.text || '');
        });
      }
      this._historyLoaded = true;
    } catch (e) {
      console.warn('Chat history load skipped:', e);
    }
  },

  closeChat() {
    const modal = document.getElementById('modal-copilot');
    if (modal) modal.classList.add('hidden');
  },

  submitInput() {
    const input = document.getElementById('copilot-input');
    if (!input || !input.value.trim() || this._isSending) return;
    const msg = input.value.trim();
    input.value = '';
    this.sendMessage(msg);
  },

  async sendMessage(messageText) {
    if (this._isSending || !messageText) return;
    this._isSending = true;
    this.appendMessage('user', messageText);
    const thinkingRow = this.appendMessage('assistant', 'Thinking...');

    try {
      const res = await apiFetch('/api/v1/chat', {
        method: 'POST',
        body: JSON.stringify({ message: messageText, date_query: dashboardController.getDateString() })
      });
      if (thinkingRow) thinkingRow.remove();
      if (res.ok) {
        const data = await res.json();
        const reply = data.reply || 'No response received.';
        const m = data.macros;
        const metaLine = m ? `${Math.round(m.remaining_kcal || 0)} kcal left, ${Math.round(m.protein_g || 0)}g protein eaten` : null;
        this.appendMessage('assistant', reply, metaLine);
        return;
      }
      const errDetail = await readErrorDetail(res);
      this.appendMessage('assistant', `Request error: ${errDetail}`);
    } catch (e) {
      if (thinkingRow) thinkingRow.remove();
      console.warn('Chat error:', e);
      this.appendMessage('assistant', 'Could not reach the MessMate server. Check your connection or sign in.');
    } finally {
      this._isSending = false;
    }
  },

  appendMessage(role, text, metaLine = null) {
    const container = document.getElementById('copilot-messages');
    if (!container) return null;

    const safeText = escapeHtml(text).replace(/\n/g, '<br/>');
    const safeMeta = metaLine ? `<div class="mt-1.5 pt-1 border-t border-outline-variant/40 text-[11px] text-outline tabular-nums">${escapeHtml(metaLine)}</div>` : '';
    const row = document.createElement('div');
    row.className = role === 'user' ? 'flex justify-end' : 'flex justify-start';

    if (role === 'user') {
      row.innerHTML = `
        <div class="bg-primary text-on-primary px-3.5 py-2.5 rounded-2xl text-[14px] max-w-[85%] leading-relaxed">
          ${safeText}
        </div>
      `;
    } else {
      row.innerHTML = `
        <div class="bg-surface-container-low p-3 rounded-2xl text-on-surface max-w-[85%] text-[14px] leading-relaxed">
          ${safeText}${safeMeta}
        </div>
      `;
    }

    container.appendChild(row);
    container.scrollTop = container.scrollHeight;
    return row;
  }
};

// ============================================================================
// ProfileViewController: Mifflin-St Jeor Invariant I8 BMR Floor Guard
// ============================================================================

const profileController = {
  recalculateBMR() {
    const age = parseInt(document.getElementById('prof-age')?.value, 10);
    const sex = document.getElementById('prof-sex')?.value || 'male';
    const height = parseFloat(document.getElementById('prof-height')?.value);
    const weight = parseFloat(document.getElementById('prof-weight')?.value);
    const bmrDisplay = document.getElementById('prof-bmr-display');
    const formula = document.getElementById('prof-bmr-formula');

    if (!Number.isFinite(age) || !Number.isFinite(height) || !Number.isFinite(weight)) {
      if (bmrDisplay) bmrDisplay.innerText = '-- kcal';
      if (formula) formula.innerText = 'Enter age, height, and weight to compute BMR.';
      return;
    }

    let bmr = (10 * weight) + (6.25 * height) - (5 * age);
    if (sex === 'male') bmr += 5;
    else if (sex === 'female') bmr -= 161;
    else bmr -= 78;

    const calculatedBmr = Math.round(bmr);
    AppState.profile.bmr = calculatedBmr;

    if (bmrDisplay) bmrDisplay.innerText = `${calculatedBmr.toLocaleString()} kcal`;
    if (formula) {
      formula.innerText = `Resting energy: ${calculatedBmr.toLocaleString()} kcal/day`;
    }
  },

  async loadProfile() {
    try {
      const [profRes, budRes] = await Promise.all([
        apiFetch('/api/v1/me/profile'),
        apiFetch(`/api/v1/dashboard/daily-budget?date=${dashboardController.getDateString()}`)
      ]);
      if (profRes.ok) {
        const p = await profRes.json();
        const setVal = (id, v) => {
          const el = document.getElementById(id);
          if (el && v !== null && v !== undefined) el.value = v;
        };
        if (p.email) authController.updateSessionUI(p.email);
        if (p.birth_year) setVal('prof-age', new Date().getFullYear() - p.birth_year);
        if (p.sex === 'male' || p.sex === 'female' || p.sex === 'other') setVal('prof-sex', p.sex);
        if (p.height_cm) setVal('prof-height', Math.round(p.height_cm));
        if (p.weight_kg) setVal('prof-weight', Math.round(p.weight_kg * 10) / 10);
        if (p.activity_level) setVal('prof-activity', p.activity_level);
        if (p.goal) setVal('prof-goal', p.goal);
        if (p.diet_type) setVal('prof-diet-type', p.diet_type);
        if (p.region !== undefined && p.region !== null) setVal('prof-region', p.region);
        if (Array.isArray(p.allergies)) setVal('prof-allergies', p.allergies.join(', '));
        this.recalculateBMR();
        if (p.bmr) {
          const bmrDisplay = document.getElementById('prof-bmr-display');
          if (bmrDisplay) bmrDisplay.innerText = `${Math.round(p.bmr).toLocaleString()} kcal`;
          const guardEl = document.getElementById('prof-bmr-guard-text');
          if (guardEl) {
            guardEl.innerText = `Daily calorie targets will never drop below ${Math.round(p.bmr).toLocaleString()} kcal.`;
          }
        }
      }
      if (budRes.ok) {
        const b = await budRes.json();
        const gCal = document.getElementById('prof-goal-kcal');
        const gPro = document.getElementById('prof-goal-pro');
        const gCarb = document.getElementById('prof-goal-carb');
        const gFat = document.getElementById('prof-goal-fat');
        if (gCal && b.target_kcal) gCal.innerText = `${Math.round(b.target_kcal).toLocaleString()} kcal`;
        if (gPro && b.macro_breakdown?.protein_target_g) gPro.innerText = `${Math.round(b.macro_breakdown.protein_target_g)}g`;
        if (gCarb && b.macro_breakdown?.carbs_target_g) gCarb.innerText = `${Math.round(b.macro_breakdown.carbs_target_g)}g`;
        if (gFat && b.macro_breakdown?.fat_target_g) gFat.innerText = `${Math.round(b.macro_breakdown.fat_target_g)}g`;
      }
    } catch (e) {
      console.warn('Profile load error:', e);
    }
  },

  async loadAccuracy() {
    const el = document.getElementById('accuracy-card-body');
    if (!el) return;
    try {
      const res = await apiFetch('/api/v1/monitor/accuracy?days=30');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const m = await res.json();
      const pct = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);
      const qStats = m.questions || {};
      const qHatVal = m.calibration && m.calibration.q_hat != null ? Number(m.calibration.q_hat).toFixed(2) : null;
      const rangeAccuracyLabel = m.calibration?.provisional
        ? (qHatVal ? `q̂ = ${qHatVal} (default)` : 'Starting default')
        : (qHatVal ? `q̂ = ${qHatVal} (${m.calibration.fitted_meals} weighed meals)` : `Adjusted from ${m.calibration.fitted_meals} weighed meals`);
      const rows = [
        ['Meals analysed (30 days)', String(m.meals_analysed)],
        ['Meals / items edited', `${pct(m.meal_edit_rate)} / ${pct(m.item_edit_rate)}`],
        ['Dish corrections / missed added', `${m.dish_identity_corrections ?? 0} / ${m.missed_dishes_added_by_user ?? 0}`],
        ['Weighed on a scale', m.scale_checked_items ? `${m.scale_checked_items} items, off by ${m.scale_mae_g} g avg` : 'none yet'],
        ['Portion bias vs scale', m.scale_bias_pct === null ? '—' : `${m.scale_bias_pct > 0 ? '+' : ''}${m.scale_bias_pct}%`],
        ['Questions (answered / skipped)', `${qStats.answered ?? 0} / ${qStats.skipped ?? 0} of ${qStats.asked ?? 0}`],
        ['Range contained truth', m.fully_verified_meals ? `${pct(m.interval_coverage_verified)} of ${m.fully_verified_meals} checked meals` : 'needs weighed meals'],
        ['Bowls learned', m.priors.filter(p => p.observations > 0).length ? m.priors.filter(p => p.observations > 0).map(p => `${p.unit.replace(/_/g, ' ')} ~${p.typical_ml_or_g} (${p.observations})`).join(', ') : 'none yet'],
        ['Range accuracy', rangeAccuracyLabel],
      ];
      el.innerHTML = rows.map(([k, v]) => `<div class="flex justify-between gap-3 py-1.5 border-b border-outline-variant/30 last:border-0"><span class="text-on-surface-variant">${escapeHtml(k)}</span><span class="text-on-surface font-medium text-right">${escapeHtml(v)}</span></div>`).join('');
    } catch (e) {
      el.innerText = 'Accuracy stats unavailable right now.';
    }
  },

  _currentIsoWeek() {
    const d = new Date();
    const tmp = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = tmp.getUTCDay() || 7;
    tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((tmp - yearStart) / 86400000) + 1) / 7);
    return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  },

  async loadWeeklyDigest() {
    const el = document.getElementById('weekly-digest-body');
    if (!el) return;
    try {
      const isoWeek = this._currentIsoWeek();
      const res = await apiFetch(`/api/v1/weeks/${isoWeek}`);
      if (!res.ok) throw new Error(await readErrorDetail(res));
      const w = await res.json();
      const swaps = (w.top_swaps || []).slice(0, 3);
      const swapsHtml = swaps.length
        ? `<div class="pt-2 space-y-1.5"><span class="text-[12px] text-on-surface-variant font-medium block">Simple meal ideas</span>${swaps.map(s => `<div class="bg-surface-container-low rounded-xl px-3 py-2 text-[13px]"><strong class="text-on-surface">${escapeHtml(s.name)}</strong> — ${escapeHtml(s.rationale)}</div>`).join('')}</div>`
        : '';
      el.innerHTML = `
        <div class="grid grid-cols-3 gap-2 text-center pb-1 tabular-nums">
          <div class="bg-surface-container-low rounded-xl p-2"><span class="block text-[11px] text-outline">Days</span><strong class="text-on-surface text-[14px]">${w.days_logged ?? 0}/7</strong></div>
          <div class="bg-surface-container-low rounded-xl p-2"><span class="block text-[11px] text-outline">Avg kcal</span><strong class="text-on-surface text-[14px]">${Math.round(w.avg_kcal || 0)}</strong></div>
          <div class="bg-surface-container-low rounded-xl p-2"><span class="block text-[11px] text-outline">Avg Protein</span><strong class="text-primary text-[14px]">${Math.round(w.avg_protein_g || 0)}g</strong></div>
        </div>
        ${swapsHtml}
      `;
    } catch (e) {
      el.innerText = 'Weekly digest unavailable right now.';
    }
  },

  async loadConsents() {
    try {
      const res = await apiFetch('/api/v1/me/consents');
      if (!res.ok) return;
      const list = await res.json();
      const latest = {};
      (list || []).forEach(c => {
        if (!(c.purpose in latest)) latest[c.purpose] = Boolean(c.granted);
      });
      ['core_logging', 'model_improvement', 'research_dataset'].forEach(p => {
        const box = document.getElementById(`consent-${p}`);
        if (box) box.checked = Boolean(latest[p]);
      });
    } catch (_) {}
  },

  async toggleConsent(purpose, granted) {
    try {
      const res = await apiFetch('/api/v1/me/consents', {
        method: 'POST',
        body: JSON.stringify({ purpose, granted: Boolean(granted), notice_version: 'v1.0' })
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      showToast(`Consent updated: ${purpose.replace(/_/g, ' ')}`);
    } catch (e) {
      showToast(`Consent update failed (${e.message})`);
      this.loadConsents();
    }
  },

  async exportUserData() {
    try {
      const res = await apiFetch('/api/v1/me/export');
      if (!res.ok) throw new Error(await readErrorDetail(res));
      const bundle = await res.json();
      const filename = `messmate_export_${dashboardController.getDateString()}.json`;
      const jsonStr = JSON.stringify(bundle, null, 2);
      if (window.MessMateNative && typeof window.MessMateNative.exportJsonFile === 'function') {
        window.MessMateNative.exportJsonFile(filename, jsonStr);
        showToast('Opening save & share options');
        return;
      }
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Data file downloaded');
    } catch (e) {
      showToast(`Export failed (${e.message})`);
    }
  },

  async deleteAccount() {
    const confirmed = await showConfirmModal({
      title: 'Delete Account Permanently?',
      message: 'This permanently erases your account, meals, vessels, and calibration history. This cannot be undone.',
      confirmLabel: 'Erase Account',
      destructive: true
    });
    if (!confirmed) {
      return;
    }
    try {
      const res = await apiFetch('/api/v1/me', { method: 'DELETE' });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      showToast('Account erased permanently');
      authController.logout();
    } catch (e) {
      showToast(`Account deletion failed (${e.message})`);
    }
  },

  async saveProfile() {
    this.recalculateBMR();
    const age = parseInt(document.getElementById('prof-age')?.value, 10);
    const height = parseFloat(document.getElementById('prof-height')?.value);
    const weight = parseFloat(document.getElementById('prof-weight')?.value);
    const sex = document.getElementById('prof-sex')?.value || 'male';
    const activity_level = document.getElementById('prof-activity')?.value || 'moderate';
    const goal = document.getElementById('prof-goal')?.value || 'maintain';
    const diet_type = document.getElementById('prof-diet-type')?.value || 'veg';
    const region = document.getElementById('prof-region')?.value?.trim() || null;
    const allergiesRaw = document.getElementById('prof-allergies')?.value || '';
    const allergies = allergiesRaw.split(',').map(s => s.trim()).filter(Boolean);
    if (!Number.isFinite(age) || age < 18 || age > 110) {
      showToast('Age must be between 18 and 110.');
      return;
    }
    if (!Number.isFinite(height) || height < 100 || height > 250) {
      showToast('Height must be between 100 and 250 cm.');
      return;
    }
    if (!Number.isFinite(weight) || weight < 30 || weight > 300) {
      showToast('Weight must be between 30 and 300 kg.');
      return;
    }
    try {
      const res = await apiFetch('/api/v1/me/profile', {
        method: 'PUT',
        body: JSON.stringify({
          birth_year: new Date().getFullYear() - age,
          sex,
          height_cm: height,
          weight_kg: weight,
          activity_level,
          goal,
          diet_type,
          region,
          allergies
        })
      });
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try { detail = (await res.json()).detail || detail; } catch (_) {}
        throw new Error(detail);
      }
      const p = await res.json();
      await this.loadProfile();
      await dashboardController.fetchDashboard();
      await dashboardController.fetchGapHelper();
      await this.loadWeeklyDigest();
      showToast(`Profile saved • Daily target ${Math.round(p.clamped_target_kcal || p.target_kcal || 0).toLocaleString()} kcal`);
    } catch (e) {
      console.warn('Profile save error:', e);
      showToast(`Could not save profile: ${e.message}`);
    }
  }
};

// ============================================================================
// Application Bootstrap & Lifecycle Initialization
// ============================================================================

document.addEventListener('DOMContentLoaded', async () => {
  const token = await getAuthToken();

  captureController.init();
  appRouter.navigate('dashboard', false);

  if (!token) {
    dashboardController.renderDashboard();
    dashboardController.renderMeals([]);
    authController.openModal();
  } else {
    dashboardController.init();
    profileController.loadProfile();
  }

  fetch('/api/v1/health')
    .then(async res => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .then(() => {
      const badge = document.getElementById('header-sync-badge');
      const syncText = document.getElementById('sync-status-text');
      const syncDot = document.getElementById('sync-status-dot');
      if (badge) {
        badge.classList.add('hidden');
        badge.classList.remove('flex');
      }
      if (syncText) syncText.innerText = 'Live';
      if (syncDot) syncDot.className = 'w-1.5 h-1.5 rounded-full bg-primary shrink-0';
    })
    .catch(() => {
      const badge = document.getElementById('header-sync-badge');
      const syncText = document.getElementById('sync-status-text');
      const syncDot = document.getElementById('sync-status-dot');
      if (badge) {
        badge.classList.remove('hidden');
        badge.classList.add('flex');
      }
      if (syncText) syncText.innerText = 'Offline';
      if (syncDot) syncDot.className = 'w-1.5 h-1.5 rounded-full bg-error shrink-0';
    });
});

// Expose quickDemoAuth for test harness / dev quick login
window.quickDemoAuth = async function(email, password) {
  try {
    if (!email && !password) {
      const tokenRes = await fetch('/api/v1/auth/demo-token');
      if (tokenRes.ok) {
        const d = await tokenRes.json();
        if (d.access_token) {
          localStorage.setItem('messmate_auth_token', d.access_token);
          AppState.authToken = d.access_token;
          if (window.MessMateNative && typeof window.MessMateNative.setAuthToken === 'function') {
            window.MessMateNative.setAuthToken(d.access_token);
          }
          return d.access_token;
        }
      }
    }
    if (!email || !password) return null;
    const res = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    if (res.ok) {
      const data = await res.json();
      localStorage.setItem('messmate_auth_token', data.access_token);
      AppState.authToken = data.access_token;
      if (window.MessMateNative && typeof window.MessMateNative.setAuthToken === 'function') {
        window.MessMateNative.setAuthToken(data.access_token);
      }
      return data.access_token;
    }
  } catch (e) {
    console.warn('quickDemoAuth error:', e);
  }
  return null;
};

// Expose loadMealById for Android Native Notification and Reticle Bridge
window.loadMealById = async function(mealId) {
  if (!mealId) return;
  try {
    const mealDetail = await captureController.pollMealDetail(mealId, 45000);
    if (mealDetail.status === 'failed') {
      showToast('Meal analysis failed. Please try again.');
      return;
    }
    AppState.currentMealId = mealId;
    const thumb = document.getElementById('review-meal-thumbnail');
    const thumbPh = document.getElementById('review-thumbnail-placeholder');
    await loadAuthImage(thumb, mealDetail.image_url, thumbPh);
    reviewController.setHeader(mealDetail);
    reviewController.populateItems(mealDetail.items || [], mealDetail.total);
    AppState.pendingQuestion = mealDetail.question || null;
    AppState.pendingQuestionMealId = mealDetail.question ? mealId : null;
    syncQuestionBudget(mealDetail.budget);
    showToast(`Loaded meal: ${(mealDetail.items || []).length} items`);
    appRouter.navigate('meal-review');
  } catch (err) {
    console.warn('loadMealById error:', err);
  }
};


