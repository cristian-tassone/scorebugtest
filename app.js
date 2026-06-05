/* ═══════════════════════════════════════════════════════════════
   AFL SCOREBUG  —  app.js
   ═══════════════════════════════════════════════════════════════

   Game states
   ───────────
   PREGAME   → P key
   Q1–Q4     → 1/2/3/4 keys          (IN GAME)
   HALFTIME  → H key (already H-combo — use SHIFT+H or just status)
   FULLTIME  → F key
   FLEX      → X key                 (separate layer)

   Note: HALFTIME is set automatically via the status text when in
   NON_GAME display mode. The user can press F for FULLTIME,
   P for PREGAME. HALFTIME is triggered by pressing H then T — or
   simply kept as an informational state on the control panel.
   Actually: pressing H alone (no follow-up within window) sets HALFTIME.

   Keyboard combos (1 s window)
   ────────────────────────────
   H → G   Home Goal      A → G   Away Goal
   H → B   Home Behind    A → B   Away Behind
   H alone → HALF TIME    (waits COMBO_WINDOW then fires)

   Single keys
   ────────────
   SPACE  start/pause    P  pre-game     F  full time
   X      flex toggle    U  undo         C→C  control panel
   1–4    set quarter
   ═══════════════════════════════════════════════════════════════ */

'use strict';

// ── Constants ────────────────────────────────────────────────
const STORAGE_KEY  = 'afl_scorebug_v3';
const COMBO_WIN    = 900;   // ms to complete a two-key combo

const GS = {               // game state enum
  PREGAME:  'PREGAME',
  Q1: 'Q1', Q2: 'Q2', Q3: 'Q3', Q4: 'Q4',
  HALFTIME: 'HALFTIME',
  FULLTIME: 'FULLTIME',
  FLEX:     'FLEX',
};

const INGAME    = new Set([GS.Q1, GS.Q2, GS.Q3, GS.Q4]);
const NONGAME   = new Set([GS.PREGAME, GS.HALFTIME, GS.FULLTIME]);

const STATUS_LABELS = {
  [GS.PREGAME]:  'PRE GAME',
  [GS.HALFTIME]: 'HALF TIME',
  [GS.FULLTIME]: 'FULL TIME',
};

// ── Colour palette for control panel swatches ────────────────
const PALETTE = [
  '#000000','#1c1c1c','#333333','#555555','#888888','#bbbbbb','#dddddd','#ffffff',
  '#05122b','#0d2655','#1e3a8a','#1d4ed8','#3b82f6','#60a5fa','#93c5fd','#bfdbfe',
  '#3b0a0a','#7f1d1d','#991b1b','#b91c1c','#dc2626','#ef4444','#f87171','#fca5a5',
  '#052e16','#14532d','#166534','#15803d','#22c55e','#4ade80','#86efac','#bbf7d0',
  '#2a1000','#713f12','#a16207','#ca8a04','#d97706','#f59e0b','#fbbf24','#fde68a',
  '#3b0764','#6b21a8','#7c3aed','#a855f7','#d946ef','#ec4899','#f472b6','#fda4af',
];

// ── Default state ────────────────────────────────────────────
function defaultState() {
  return {
    homeAbbr:    'ROS',
    homeName:    'ROSEBUD',
    homeC1:      '#1e3a8a',
    homeC2:      '#2a50c0',
    homeText:    '#ffffff',

    awayAbbr:    'YCW',
    awayName:    'YCW',
    awayC1:      '#b87800',
    awayC2:      '#f0a800',
    awayText:    '#1a1000',

    homeGoals:   0,
    homeBehinds: 0,
    awayGoals:   0,
    awayBehinds: 0,

    gameState:   GS.PREGAME,
    timerSecs:   0,
    timerRunning: false,

    infoText:    'ROUND 8',
    flexText:    'MPFNL DIV 1 GRAND FINAL',

    bugWidth:    920,
    bugBottom:   48,
  };
}

// ── Live state ───────────────────────────────────────────────
let state   = defaultState();
let history = [];             // undo stack (max 60)
let timerID = null;

// Keyboard combo buffer
let keyBuf      = '';
let comboTimer  = null;
let halfTimer   = null;       // delayed HALFTIME if H not followed by G/B

// ── DOM refs ─────────────────────────────────────────────────
const $ = id => document.getElementById(id);

const dom = {
  // Scorebug
  bugWrap:       $('bug-wrap'),
  bugMain:       $('bug-main'),
  bugFlex:       $('bug-flex'),
  homeBadge:     $('home-badge'),
  awayBadge:     $('away-badge'),
  homeAbbrDisp:  $('home-abbr-display'),
  awayAbbrDisp:  $('away-abbr-display'),
  hg: $('hg'), hb: $('hb'), ht: $('ht'),
  ag: $('ag'), ab: $('ab'), at: $('at'),
  homeScoreBlock: $('home-score-block'),
  awayScoreBlock: $('away-score-block'),
  centerSection: $('center-section'),
  cvIngame:      $('cv-ingame'),
  cvStatus:      $('cv-status'),
  quarterDisp:   $('quarter-display'),
  timerDisp:     $('timer-display'),
  statusDisp:    $('status-display'),
  infoPanel:     $('info-panel'),
  infoTextDisp:  $('info-text-display'),
  // Flex layer
  fhAbbr:  $('fh-abbr'),  faAbbr:  $('fa-abbr'),
  fhTotal: $('fh-total'), faTotal: $('fa-total'),
  flexTextDisp: $('flex-text-display'),
  flexHomeBadge: $('flex-home-badge'),
  flexAwayBadge: $('flex-away-badge'),
  // Control panel
  cpPanel:       $('control-panel'),
  cpBackdrop:    $('cp-backdrop'),
  cpCloseBtn:    $('cp-close-btn'),
  cpHomeAbbr:    $('cp-home-abbr'),
  cpHomeName:    $('cp-home-name'),
  cpAwayAbbr:    $('cp-away-abbr'),
  cpAwayName:    $('cp-away-name'),
  cpHomeC1:      $('cp-home-c1'),
  cpHomeC2:      $('cp-home-c2'),
  cpAwayC1:      $('cp-away-c1'),
  cpAwayC2:      $('cp-away-c2'),
  cpInfoText:    $('cp-info-text'),
  cpFlexText:    $('cp-flex-text'),
  cpWidth:       $('cp-width'),
  cpBottom:      $('cp-bottom'),
  valWidth:      $('val-width'),
  valBottom:     $('val-bottom'),
  cpApplyBtn:    $('cp-apply-btn'),
  cpResetBtn:    $('cp-reset-btn'),
  cpHomeHead:    $('cp-home-head'),
  cpAwayHead:    $('cp-away-head'),
  // Toast
  toast: $('toast'),
};

// ════════════════════════════════════════════════════════════
// INIT
// ════════════════════════════════════════════════════════════
function init() {
  loadState();
  applyCSSVars();
  renderAll();
  buildColorGrids();
  setupKeyboard();
  setupControlPanel();
}

// ════════════════════════════════════════════════════════════
// SCORING
// ════════════════════════════════════════════════════════════
const afl = (g, b) => g * 6 + b;

function scoreGoal(team) {
  saveHistory();
  if (team === 'home') {
    state.homeGoals++;
    bump(dom.ht); bump(dom.hg);
    flashPanel(dom.homeScoreBlock, 'goal');
    toast('HOME GOAL  +6');
  } else {
    state.awayGoals++;
    bump(dom.at); bump(dom.ag);
    flashPanel(dom.awayScoreBlock, 'goal');
    toast('AWAY GOAL  +6');
  }
  renderScores();
  persist();
}

function scoreBehind(team) {
  saveHistory();
  if (team === 'home') {
    state.homeBehinds++;
    bump(dom.hb);
    flashPanel(dom.homeScoreBlock, 'behind');
    toast('HOME BEHIND  +1');
  } else {
    state.awayBehinds++;
    bump(dom.ab);
    flashPanel(dom.awayScoreBlock, 'behind');
    toast('AWAY BEHIND  +1');
  }
  renderScores();
  persist();
}

// ════════════════════════════════════════════════════════════
// GAME STATE
// ════════════════════════════════════════════════════════════
function setGameState(gs) {
  saveHistory();
  const prev = state.gameState;
  state.gameState = gs;

  // Leaving FLEX → restore main layer
  if (prev === GS.FLEX && gs !== GS.FLEX) {
    dom.bugFlex.classList.remove('active');
    dom.bugMain.classList.add('active');
  }

  // Entering FLEX
  if (gs === GS.FLEX) {
    dom.bugMain.classList.remove('active');
    dom.bugFlex.classList.add('active');
    renderFlexLayer();
    toast('FLEX');
    persist();
    return;
  }

  // Handle timer reset when switching quarters
  if (INGAME.has(gs) && (!INGAME.has(prev) || gs !== prev)) {
    if (INGAME.has(prev) && gs !== prev) {
      // Moving to a different quarter — reset clock
      resetTimer();
    }
  }

  renderGameState();
  persist();

  const labels = { [GS.PREGAME]:'PRE-GAME', [GS.HALFTIME]:'HALF TIME',
                   [GS.FULLTIME]:'FULL TIME', [GS.Q1]:'QUARTER 1',
                   [GS.Q2]:'QUARTER 2', [GS.Q3]:'QUARTER 3', [GS.Q4]:'QUARTER 4' };
  toast(labels[gs] ?? gs);
}

function renderGameState() {
  const gs = state.gameState;
  if (gs === GS.FLEX) return; // handled separately

  // Layer
  dom.bugMain.classList.add('active');
  dom.bugFlex.classList.remove('active');

  if (INGAME.has(gs)) {
    // ── IN GAME ──
    // Centre: show ingame view
    dom.cvIngame.classList.remove('gone');
    dom.cvStatus.classList.add('gone');
    // Quarter label
    dom.quarterDisp.textContent = gs;
    // Info panel: expand
    dom.infoPanel.classList.remove('collapsed');
  } else {
    // ── NON GAME ──
    // Centre: show status view
    dom.cvStatus.classList.remove('gone');
    dom.cvIngame.classList.add('gone');
    // Status text
    dom.statusDisp.textContent = STATUS_LABELS[gs] ?? gs;
    // Info panel: slides into bug
    dom.infoPanel.classList.add('collapsed');
    // Pause timer
    pauseTimer();
    if (gs === GS.PREGAME) {
      state.timerSecs = 0;
      renderTimer();
    }
  }
}

// ════════════════════════════════════════════════════════════
// TIMER
// ════════════════════════════════════════════════════════════
function toggleTimer() {
  state.timerRunning ? pauseTimer() : startTimer();
}

function startTimer() {
  if (timerID) return;
  state.timerRunning = true;
  dom.timerDisp.classList.add('live');
  timerID = setInterval(tick, 1000);
  persist();
  toast('▶ TIMER');
}

function pauseTimer() {
  clearInterval(timerID);
  timerID = null;
  if (!state.timerRunning) return;
  state.timerRunning = false;
  dom.timerDisp.classList.remove('live');
  persist();
  toast('⏸ PAUSED');
}

function resetTimer() {
  pauseTimer();
  state.timerSecs   = 0;
  state.timerRunning = false;
  renderTimer();
}

function tick() {
  state.timerSecs++;
  renderTimer();
  if (state.timerSecs % 10 === 0) persist();
}

// ════════════════════════════════════════════════════════════
// UNDO
// ════════════════════════════════════════════════════════════
function saveHistory() {
  history.push(JSON.stringify(state));
  if (history.length > 60) history.shift();
}

function undo() {
  if (!history.length) { toast('NOTHING TO UNDO'); return; }
  const wasRunning = state.timerRunning;
  state = JSON.parse(history.pop());
  if (wasRunning) { clearInterval(timerID); timerID = null; }
  if (state.timerRunning) startTimer();
  applyCSSVars();
  renderAll();
  persist();
  toast('↩ UNDO');
}

// ════════════════════════════════════════════════════════════
// RENDER
// ════════════════════════════════════════════════════════════
function renderAll() {
  renderTeamNames();
  renderScores();
  renderTimer();
  renderGameState();
  renderFlexLayer();
  dom.timerDisp.classList.toggle('live', state.timerRunning);
}

function renderTeamNames() {
  dom.homeAbbrDisp.textContent = state.homeAbbr;
  dom.awayAbbrDisp.textContent = state.awayAbbr;
  dom.infoTextDisp.textContent = state.infoText;
}

function renderScores() {
  dom.hg.textContent = state.homeGoals;
  dom.hb.textContent = state.homeBehinds;
  dom.ht.textContent = afl(state.homeGoals, state.homeBehinds);
  dom.ag.textContent = state.awayGoals;
  dom.ab.textContent = state.awayBehinds;
  dom.at.textContent = afl(state.awayGoals, state.awayBehinds);
}

function renderTimer() {
  const m = Math.floor(state.timerSecs / 60);
  const s = state.timerSecs % 60;
  dom.timerDisp.textContent =
    String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

function renderFlexLayer() {
  dom.fhAbbr.textContent  = state.homeAbbr;
  dom.faAbbr.textContent  = state.awayAbbr;
  dom.fhTotal.textContent = afl(state.homeGoals, state.homeBehinds);
  dom.faTotal.textContent = afl(state.awayGoals, state.awayBehinds);
  dom.flexTextDisp.textContent = state.flexText;
}

// ════════════════════════════════════════════════════════════
// CSS VARIABLES  (applied from state to :root)
// ════════════════════════════════════════════════════════════
function applyCSSVars() {
  const r = document.documentElement.style;
  r.setProperty('--home-c1',    state.homeC1);
  r.setProperty('--home-c2',    state.homeC2);
  r.setProperty('--home-text',  state.homeText);
  r.setProperty('--away-c1',    state.awayC1);
  r.setProperty('--away-c2',    state.awayC2);
  r.setProperty('--away-text',  state.awayText);
  r.setProperty('--bug-width',  state.bugWidth  + 'px');
  r.setProperty('--bug-bottom', state.bugBottom + 'px');
  // Header accent colours in control panel
  if (dom.cpHomeHead) {
    dom.cpHomeHead.style.borderBottom = `2px solid ${state.homeC2}`;
    dom.cpAwayHead.style.borderBottom = `2px solid ${state.awayC2}`;
  }
}

// ════════════════════════════════════════════════════════════
// ANIMATIONS
// ════════════════════════════════════════════════════════════
function bump(el) {
  el.classList.remove('bump');
  void el.offsetWidth;           // force reflow to restart
  el.classList.add('bump');
  el.addEventListener('animationend', () => el.classList.remove('bump'), { once: true });
}

function flashPanel(panel, type) {
  const cls = type === 'goal' ? 'goal-flash' : 'behind-flash';
  panel.classList.remove('goal-flash', 'behind-flash');
  void panel.offsetWidth;
  panel.classList.add(cls);
  panel.addEventListener('animationend', () => panel.classList.remove(cls), { once: true });
}

// ════════════════════════════════════════════════════════════
// TOAST
// ════════════════════════════════════════════════════════════
let toastOut = null;
function toast(msg) {
  clearTimeout(toastOut);
  dom.toast.textContent = msg;
  dom.toast.classList.remove('hidden');
  dom.toast.style.animation = 'none';
  void dom.toast.offsetWidth;
  dom.toast.style.animation = '';
  toastOut = setTimeout(() => dom.toast.classList.add('hidden'), 2000);
}

// ════════════════════════════════════════════════════════════
// KEYBOARD
// ════════════════════════════════════════════════════════════
function setupKeyboard() {
  document.addEventListener('keydown', e => {
    if (isEditing(e.target)) return;

    const k = e.key === ' ' ? 'SPACE' : e.key.toUpperCase();

    // ── Single-key shortcuts ──────────────────────────────
    switch (k) {
      case 'SPACE': e.preventDefault(); toggleTimer();            clearCombo(); return;
      case 'P':     setGameState(GS.PREGAME);                     clearCombo(); return;
      case 'F':     setGameState(GS.FULLTIME);                    clearCombo(); return;
      case 'X':     setGameState(state.gameState === GS.FLEX
                      ? GS.PREGAME : GS.FLEX);                    clearCombo(); return;
      case 'U':     undo();                                        clearCombo(); return;
      case '1':     setGameState(GS.Q1);                          clearCombo(); return;
      case '2':     setGameState(GS.Q2);                          clearCombo(); return;
      case '3':     setGameState(GS.Q3);                          clearCombo(); return;
      case '4':     setGameState(GS.Q4);                          clearCombo(); return;
    }

    // ── Two-key combos ────────────────────────────────────
    if (k === 'H' || k === 'A' || k === 'C') {
      clearCombo();
      keyBuf = k;

      if (k === 'H') {
        // If H is not followed by G/B within window → HALF TIME
        halfTimer = setTimeout(() => {
          if (keyBuf === 'H') {
            setGameState(GS.HALFTIME);
            keyBuf = '';
          }
        }, COMBO_WIN);
      }

      comboTimer = setTimeout(clearCombo, COMBO_WIN + 50);
      return;
    }

    if (keyBuf.length === 1) {
      const combo = keyBuf + k;
      clearCombo();

      switch (combo) {
        case 'HG': scoreGoal('home');           return;
        case 'HB': scoreBehind('home');         return;
        case 'AG': scoreGoal('away');           return;
        case 'AB': scoreBehind('away');         return;
        case 'CC': openControlPanel();          return;
      }
    }
  });
}

function clearCombo() {
  keyBuf = '';
  clearTimeout(comboTimer);
  clearTimeout(halfTimer);
  comboTimer = null;
  halfTimer  = null;
}

function isEditing(el) {
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ||
         el.contentEditable === 'true';
}

// ════════════════════════════════════════════════════════════
// CONTROL PANEL
// ════════════════════════════════════════════════════════════
function setupControlPanel() {
  // Sliders → live value display
  dom.cpWidth.addEventListener('input', () => {
    dom.valWidth.textContent = dom.cpWidth.value;
  });
  dom.cpBottom.addEventListener('input', () => {
    dom.valBottom.textContent = dom.cpBottom.value;
  });

  // Colour pickers → live preview on the bug
  const liveColorPairs = [
    [dom.cpHomeC1, '--home-c1'],
    [dom.cpHomeC2, '--home-c2'],
    [dom.cpAwayC1, '--away-c1'],
    [dom.cpAwayC2, '--away-c2'],
  ];
  liveColorPairs.forEach(([input, cssVar]) => {
    input.addEventListener('input', () => {
      document.documentElement.style.setProperty(cssVar, input.value);
    });
  });

  // Badge text toggles
  document.querySelectorAll('.cp-tog').forEach(btn => {
    btn.addEventListener('click', () => {
      const group = btn.dataset.group;
      document.querySelectorAll(`.cp-tog[data-group="${group}"]`)
        .forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      // Live preview
      const cssVar = group === 'home-text' ? '--home-text' : '--away-text';
      document.documentElement.style.setProperty(cssVar, btn.dataset.val);
    });
  });

  // Close
  dom.cpCloseBtn.addEventListener('click', closeControlPanel);
  dom.cpBackdrop.addEventListener('click', closeControlPanel);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !dom.cpPanel.classList.contains('hidden')) {
      closeControlPanel();
    }
  });

  // Apply & Close
  dom.cpApplyBtn.addEventListener('click', () => {
    applySettings();
    closeControlPanel();
  });

  // Reset scores
  dom.cpResetBtn.addEventListener('click', () => {
    saveHistory();
    state.homeGoals = state.homeBehinds = state.awayGoals = state.awayBehinds = 0;
    renderScores();
    renderFlexLayer();
    persist();
    toast('SCORES RESET');
  });
}

function openControlPanel() {
  // Populate fields from current state
  dom.cpHomeAbbr.value  = state.homeAbbr;
  dom.cpHomeName.value  = state.homeName;
  dom.cpAwayAbbr.value  = state.awayAbbr;
  dom.cpAwayName.value  = state.awayName;
  dom.cpHomeC1.value    = state.homeC1;
  dom.cpHomeC2.value    = state.homeC2;
  dom.cpAwayC1.value    = state.awayC1;
  dom.cpAwayC2.value    = state.awayC2;
  dom.cpInfoText.value  = state.infoText;
  dom.cpFlexText.value  = state.flexText;
  dom.cpWidth.value     = state.bugWidth;
  dom.cpBottom.value    = state.bugBottom;
  dom.valWidth.textContent  = state.bugWidth;
  dom.valBottom.textContent = state.bugBottom;

  // Sync text colour toggles
  syncToggle('home-text', state.homeText);
  syncToggle('away-text', state.awayText);

  // Sync selected swatches
  syncSwatchSelected('grid-home-c1', state.homeC1);
  syncSwatchSelected('grid-home-c2', state.homeC2);
  syncSwatchSelected('grid-away-c1', state.awayC1);
  syncSwatchSelected('grid-away-c2', state.awayC2);

  dom.cpPanel.classList.remove('hidden');
}

function closeControlPanel() {
  dom.cpPanel.classList.add('hidden');
}

function applySettings() {
  state.homeAbbr  = dom.cpHomeAbbr.value.trim().toUpperCase() || state.homeAbbr;
  state.homeName  = dom.cpHomeName.value.trim()               || state.homeName;
  state.awayAbbr  = dom.cpAwayAbbr.value.trim().toUpperCase() || state.awayAbbr;
  state.awayName  = dom.cpAwayName.value.trim()               || state.awayName;
  state.homeC1    = dom.cpHomeC1.value;
  state.homeC2    = dom.cpHomeC2.value;
  state.awayC1    = dom.cpAwayC1.value;
  state.awayC2    = dom.cpAwayC2.value;
  state.infoText  = dom.cpInfoText.value.trim().toUpperCase() || state.infoText;
  state.flexText  = dom.cpFlexText.value.trim().toUpperCase() || state.flexText;
  state.bugWidth  = parseInt(dom.cpWidth.value,  10);
  state.bugBottom = parseInt(dom.cpBottom.value, 10);

  // Read active text-colour toggles
  const homeToggle = document.querySelector('.cp-tog.active[data-group="home-text"]');
  const awayToggle = document.querySelector('.cp-tog.active[data-group="away-text"]');
  if (homeToggle) state.homeText = homeToggle.dataset.val;
  if (awayToggle) state.awayText = awayToggle.dataset.val;

  applyCSSVars();
  renderAll();
  persist();
  toast('SETTINGS APPLIED');
}

// ── Colour grids ─────────────────────────────────────────────
function buildColorGrids() {
  const grids = [
    { id: 'grid-home-c1', pickerId: 'cp-home-c1', cssVar: '--home-c1' },
    { id: 'grid-home-c2', pickerId: 'cp-home-c2', cssVar: '--home-c2' },
    { id: 'grid-away-c1', pickerId: 'cp-away-c1', cssVar: '--away-c1' },
    { id: 'grid-away-c2', pickerId: 'cp-away-c2', cssVar: '--away-c2' },
  ];

  grids.forEach(({ id, pickerId, cssVar }) => {
    const grid   = $(id);
    const picker = $(pickerId);
    if (!grid || !picker) return;

    PALETTE.forEach(hex => {
      const swatch = document.createElement('div');
      swatch.className  = 'swatch';
      swatch.style.background = hex;
      swatch.title = hex;
      swatch.addEventListener('click', () => {
        picker.value = hex;
        // Live preview
        document.documentElement.style.setProperty(cssVar, hex);
        // Mark selected
        grid.querySelectorAll('.swatch').forEach(s => s.classList.remove('selected'));
        swatch.classList.add('selected');
      });
      grid.appendChild(swatch);
    });

    // Picker also updates live
    picker.addEventListener('input', () => {
      document.documentElement.style.setProperty(cssVar, picker.value);
      grid.querySelectorAll('.swatch').forEach(s => s.classList.remove('selected'));
    });
  });
}

function syncSwatchSelected(gridId, hex) {
  const grid = $(gridId);
  if (!grid) return;
  grid.querySelectorAll('.swatch').forEach(s => {
    s.classList.toggle('selected',
      s.style.background.toLowerCase() === hex.toLowerCase() ||
      hexToRgb(s.style.background)     === hexToRgb(hex));
  });
}

function syncToggle(group, val) {
  document.querySelectorAll(`.cp-tog[data-group="${group}"]`).forEach(btn => {
    btn.classList.toggle('active', btn.dataset.val.toLowerCase() === val.toLowerCase());
  });
}

// Simple hex normaliser for swatch comparison
function hexToRgb(hex) {
  // Handles both '#rrggbb' and 'rgb(r,g,b)' from style.background
  return hex.toLowerCase().replace(/\s/g,'');
}

// ════════════════════════════════════════════════════════════
// LOCALSTORAGE
// ════════════════════════════════════════════════════════════
function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (_) {}
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    state = { ...defaultState(), ...saved, timerRunning: false };
  } catch (e) {
    console.warn('[Scorebug] State load failed:', e);
  }
}

// ════════════════════════════════════════════════════════════
// START
// ════════════════════════════════════════════════════════════
init();
