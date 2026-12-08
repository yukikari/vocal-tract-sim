/**
 * メインUIコントローラ
 *
 * 調音モデル・音響計算・フォルマント抽出・母音図・感度提案・A/B比較・Web Audio再生を統合する。
 */

import {
  PARAM_SPECS,
  VOICE_TYPES,
  createNeutralParams,
  sanitizeParams,
  computeVocalTract,
} from './articulator.js';
import { computeTransferFunction } from './acoustics.js';
import { extractFormants } from './formants.js';
import {
  VOWELS,
  VOWEL_SOURCES,
  CARDINAL_VOWELS,
  getVowelById,
  getVowelsByGroup,
  findNearestVowel,
} from './vowelData.js';
import { computeFormantSensitivities, recommendAdjustments } from './sensitivity.js';
import { loadPresets, getPresetParams, FALLBACK_PRESETS } from './presets.js';
import { freqToNoteLabel } from './glottalSource.js';
import { VocalSynthEngine } from './audio.js';
import { renderVocalTract } from './renderTract.js';
import { renderSpectrum } from './renderSpectrum.js';
import { renderVowelChart } from './renderVowelChart.js';

const SPECTRUM_DF = 10;

const synth = new VocalSynthEngine();

const state = {
  voiceType: 'male',
  params: createNeutralParams(),
  f0: VOICE_TYPES.male.f0Default,
  openQuotient: 0.60,
  spectralTilt: 0,
  volume: 0.60,
  vibratoEnabled: false,
  vibratoRateHz: 5.5,
  vibratoDepthCents: 35,
  includeRadiation: true,
  radiationModel: 'piston',
  chartGroup: 'all',
  axisScale: 'bark',
  showSensitivities: true,
  showCardinal: false,
  activePresetId: 'ja_a',
  targetVowelId: '',
  presets: FALLBACK_PRESETS,

  // A/B 比較
  slotA: null,
  slotB: null,
  showAB: false,
  activeSlot: null, // 'A' | 'B' | null

  // 最新計算結果キャッシュ
  tract: null,
  tf: null,
  formants: [],
  sensitivities: [],
  chartHitTargets: [],
};

// DOM参照
const el = {
  presetStatusBadge: document.getElementById('presetStatusBadge'),
  playBtn: document.getElementById('playBtn'),
  playBtnIcon: document.getElementById('playBtnIcon'),
  playBtnText: document.getElementById('playBtnText'),
  mobilePlayBtn: document.getElementById('mobilePlayBtn'),
  mobilePlayIcon: document.getElementById('mobilePlayIcon'),
  mobilePlayText: document.getElementById('mobilePlayText'),
  themeBtn: document.getElementById('themeBtn'),
  sourcesBtn: document.getElementById('sourcesBtn'),
  footerSourcesBtn: document.getElementById('footerSourcesBtn'),
  sourcesDialog: document.getElementById('sourcesDialog'),
  closeSourcesBtn: document.getElementById('closeSourcesBtn'),
  sourcesContent: document.getElementById('sourcesContent'),

  nearestVowelVal: document.getElementById('nearestVowelVal'),
  f1Val: document.getElementById('f1Val'),
  f2Val: document.getElementById('f2Val'),
  f3Val: document.getElementById('f3Val'),
  f4Val: document.getElementById('f4Val'),
  f0Readout: document.getElementById('f0Readout'),

  vizStickyWrap: document.getElementById('vizStickyWrap'),
  vizGrid: document.getElementById('vizGrid'),
  tractCanvas: document.getElementById('tractCanvas'),
  spectrumCanvas: document.getElementById('spectrumCanvas'),
  vowelChartCanvas: document.getElementById('vowelChartCanvas'),
  tractWarnChip: document.getElementById('tractWarnChip'),

  includeRadiationChk: document.getElementById('includeRadiationChk'),
  radiationModelSel: document.getElementById('radiationModelSel'),
  chartGroupSel: document.getElementById('chartGroupSel'),
  axisScaleSel: document.getElementById('axisScaleSel'),
  showSensChk: document.getElementById('showSensChk'),
  showCardinalChk: document.getElementById('showCardinalChk'),
  targetVowelSel: document.getElementById('targetVowelSel'),

  targetInfoText: document.getElementById('targetInfoText'),
  coachingBox: document.getElementById('coachingBox'),

  showABChk: document.getElementById('showABChk'),
  saveABtn: document.getElementById('saveABtn'),
  loadABtn: document.getElementById('loadABtn'),
  statusAText: document.getElementById('statusAText'),
  saveBBtn: document.getElementById('saveBBtn'),
  loadBBtn: document.getElementById('loadBBtn'),
  statusBText: document.getElementById('statusBText'),
  toggleABBtn: document.getElementById('toggleABBtn'),
  clearABBtn: document.getElementById('clearABBtn'),

  resetParamsBtn: document.getElementById('resetParamsBtn'),
  jaPresetList: document.getElementById('jaPresetList'),
  choralPresetList: document.getElementById('choralPresetList'),
  selectedVowelNote: document.getElementById('selectedVowelNote'),
  articulatorSliders: document.getElementById('articulatorSliders'),

  f0Slider: document.getElementById('f0Slider'),
  f0ValText: document.getElementById('f0ValText'),
  f0MinLabel: document.getElementById('f0MinLabel'),
  f0MaxLabel: document.getElementById('f0MaxLabel'),
  oqSlider: document.getElementById('oqSlider'),
  oqValText: document.getElementById('oqValText'),
  tiltSlider: document.getElementById('tiltSlider'),
  tiltValText: document.getElementById('tiltValText'),
  volumeSlider: document.getElementById('volumeSlider'),
  volumeValText: document.getElementById('volumeValText'),
  vibratoChk: document.getElementById('vibratoChk'),
  vibRateSlider: document.getElementById('vibRateSlider'),
  vibRateVal: document.getElementById('vibRateVal'),
  vibDepthSlider: document.getElementById('vibDepthSlider'),
  vibDepthVal: document.getElementById('vibDepthVal'),
};

const sliderInputs = new Map();
const sliderValEls = new Map();

let sensTimer = null;

function syncPlayButtons(playing) {
  const buttons = [
    { btn: el.playBtn, icon: el.playBtnIcon, text: el.playBtnText },
    { btn: el.mobilePlayBtn, icon: el.mobilePlayIcon, text: el.mobilePlayText },
  ];
  for (const item of buttons) {
    if (!item.btn) continue;
    item.btn.classList.toggle('playing', playing);
    item.btn.setAttribute('aria-pressed', String(playing));
    if (item.icon) item.icon.textContent = playing ? '■' : '▶';
    if (item.text) item.text.textContent = playing ? '停止' : '再生';
  }
}

function buildSlidersUI() {
  el.articulatorSliders.innerHTML = '';
  for (const spec of PARAM_SPECS) {
    const row = document.createElement('div');
    row.className = 'slider-row';

    const head = document.createElement('div');
    head.className = 'slider-head';

    const nameBtn = document.createElement('button');
    nameBtn.type = 'button';
    nameBtn.className = 'slider-name-btn';
    nameBtn.title = 'タップで中立 (0) に戻す';
    nameBtn.innerHTML = `<span class="dot" style="background:${spec.color}"></span><span>${spec.label}</span>`;
    nameBtn.addEventListener('click', () => {
      state.params[spec.key] = 0;
      state.activePresetId = '';
      state.activeSlot = null;
      syncSliderInputsFromState();
      recomputeAndRender({ immediateAudio: true, trackContinuity: true });
    });

    const valSpan = document.createElement('span');
    valSpan.className = 'mono val-badge';
    valSpan.textContent = '0.00';

    head.appendChild(nameBtn);
    head.appendChild(valSpan);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = '-1';
    input.max = '1';
    input.step = '0.01';
    input.value = '0';
    input.setAttribute('aria-label', spec.label);
    input.addEventListener('input', () => {
      state.params[spec.key] = Number(input.value);
      state.activePresetId = '';
      state.activeSlot = null;
      valSpan.textContent = formatSigned(state.params[spec.key]);
      recomputeAndRender({ deferSensitivity: true, trackContinuity: true });
    });
    input.addEventListener('change', () => {
      recomputeAndRender({ immediateAudio: true, trackContinuity: true });
    });

    const ends = document.createElement('div');
    ends.className = 'slider-ends';
    ends.innerHTML = `<span>${spec.lowLabel} (−1)</span><span>${spec.highLabel} (+1)</span>`;

    row.appendChild(head);
    row.appendChild(input);
    row.appendChild(ends);
    el.articulatorSliders.appendChild(row);

    sliderInputs.set(spec.key, input);
    sliderValEls.set(spec.key, valSpan);
  }
}

function formatSigned(v) {
  const rounded = Math.abs(v) < 0.005 ? 0 : v;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(2)}`;
}

function syncSliderInputsFromState() {
  for (const spec of PARAM_SPECS) {
    const val = state.params[spec.key];
    const inp = sliderInputs.get(spec.key);
    const out = sliderValEls.get(spec.key);
    if (inp) inp.value = String(val);
    if (out) out.textContent = formatSigned(val);
  }
}

function buildPresetChips() {
  el.jaPresetList.innerHTML = '';
  el.choralPresetList.innerHTML = '';

  for (const v of VOWELS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vowel-chip';
    btn.dataset.vowelId = v.id;
    const hasRef = Boolean(v.formants[state.voiceType]);
    btn.innerHTML = v.group === 'japanese'
      ? `${v.displayLabel}`
      : `${v.displayLabel}${hasRef ? '' : '<span class="chip-sub">仮</span>'}`;
    btn.title = hasRef
      ? `${v.nameJa}（基準値あり）`
      : `${v.nameJa}（${VOICE_TYPES[state.voiceType].label}基準値未収録・仮プリセット）`;

    btn.addEventListener('click', () => applyVowelPreset(v.id));

    if (v.group === 'japanese') {
      el.jaPresetList.appendChild(btn);
    } else {
      el.choralPresetList.appendChild(btn);
    }
  }
  updatePresetChipHighlights();
}

function updatePresetChipHighlights() {
  const chips = document.querySelectorAll('.vowel-chip');
  for (const chip of chips) {
    const id = chip.dataset.vowelId;
    chip.classList.toggle('active', id === state.activePresetId);
    chip.classList.toggle('is-target', id === state.targetVowelId);
  }
}

function buildTargetSelect() {
  const prev = state.targetVowelId;
  el.targetVowelSel.innerHTML = '<option value="">（なし）</option>';

  const addGroup = (label, groupId) => {
    const og = document.createElement('optgroup');
    og.label = label;
    for (const v of getVowelsByGroup(groupId)) {
      const ref = v.formants[state.voiceType];
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.disabled = !ref;
      opt.textContent = ref
        ? `${v.displayLabel} (${ref.f1}/${ref.f2} Hz)`
        : `${v.displayLabel}（基準値未収録）`;
      og.appendChild(opt);
    }
    el.targetVowelSel.appendChild(og);
  };

  addGroup('日本語 5母音', 'japanese');
  addGroup('合唱 IPA 母音', 'choral');

  const prevVowel = getVowelById(prev);
  if (prevVowel && prevVowel.formants[state.voiceType]) {
    state.targetVowelId = prev;
    el.targetVowelSel.value = prev;
  } else {
    state.targetVowelId = '';
    el.targetVowelSel.value = '';
  }
}

function applyVowelPreset(vowelId) {
  const v = getVowelById(vowelId);
  if (!v) return;
  state.params = getPresetParams(state.presets, state.voiceType, vowelId);
  state.activePresetId = vowelId;
  state.activeSlot = null;
  syncSliderInputsFromState();
  updateSelectedVowelNote(v);
  updatePresetChipHighlights();
  recomputeAndRender({ immediateAudio: true, trackContinuity: false });
}

function updateSelectedVowelNote(v) {
  if (!v) {
    el.selectedVowelNote.textContent = '';
    return;
  }
  const ref = v.formants[state.voiceType];
  if (ref) {
    const src = VOWEL_SOURCES[ref.sourceId];
    const f3Str = ref.f3 ? ` / F3 ${ref.f3} Hz` : '';
    el.selectedVowelNote.textContent =
      `${v.displayLabel} ${v.nameJa}：基準値 F1 ${ref.f1} Hz / F2 ${ref.f2} Hz${f3Str}（出典: ${src.shortLabel}）`;
  } else {
    const reason = (v.missingReason && v.missingReason[state.voiceType]) || 'この声種の公表基準値は未収録です。';
    el.selectedVowelNote.textContent = `${v.displayLabel} ${v.nameJa}：${reason}`;
  }
}

function configureF0ForVoice(voiceType, keepRatio = false) {
  const voice = VOICE_TYPES[voiceType];
  const prevMin = Number(el.f0Slider.min);
  const prevMax = Number(el.f0Slider.max);
  const prevRatio = prevMax > prevMin ? (state.f0 - prevMin) / (prevMax - prevMin) : 0.3;

  el.f0Slider.min = String(voice.f0Min);
  el.f0Slider.max = String(voice.f0Max);
  el.f0MinLabel.textContent = freqToNoteLabel(voice.f0Min);
  el.f0MaxLabel.textContent = freqToNoteLabel(voice.f0Max);

  state.f0 = keepRatio
    ? Math.max(voice.f0Min, Math.min(voice.f0Max, voice.f0Min + prevRatio * (voice.f0Max - voice.f0Min)))
    : voice.f0Default;
  el.f0Slider.value = String(state.f0.toFixed(1));
  updateF0Display();
}

function updateF0Display() {
  const txt = `${freqToNoteLabel(state.f0)} (${Math.round(state.f0)} Hz)`;
  el.f0ValText.textContent = txt;
  el.f0Readout.textContent = txt;
}

function evaluateSnapshot(slot) {
  if (!slot) return null;
  const tract = computeVocalTract(slot.params, slot.voiceType);
  const tf = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: state.includeRadiation,
    radiationModel: state.radiationModel,
    fMin: 0,
    fMax: 5000,
    df: SPECTRUM_DF,
  });
  const formants = extractFormants(tf.freqs, tf.huMag, {
    maxFormants: 4,
    voiceType: slot.voiceType,
  });
  return {
    tract,
    tf,
    formants,
    f1f2: formants[0] && formants[1] ? { f1: formants[0].freq, f2: formants[1].freq } : null,
  };
}

function recomputeAndRender({ deferSensitivity = false, immediateAudio = false, trackContinuity = false } = {}) {
  const tract = computeVocalTract(state.params, state.voiceType);
  const tf = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: state.includeRadiation,
    radiationModel: state.radiationModel,
    fMin: 0,
    fMax: 5000,
    df: SPECTRUM_DF,
  });
  const prevFormants = trackContinuity ? state.formants : null;
  const formants = extractFormants(tf.freqs, tf.huMag, {
    maxFormants: 4,
    voiceType: state.voiceType,
    prevFormants,
  });

  state.tract = tract;
  state.tf = tf;
  state.formants = formants;

  // 数値表示更新
  el.f1Val.textContent = formants[0] ? `${Math.round(formants[0].freq)} Hz` : '--';
  el.f2Val.textContent = formants[1] ? `${Math.round(formants[1].freq)} Hz` : '--';
  el.f3Val.textContent = formants[2] ? `${Math.round(formants[2].freq)} Hz` : '--';
  el.f4Val.textContent = formants[3] ? `${Math.round(formants[3].freq)} Hz` : '--';
  el.tractWarnChip.classList.toggle('hidden', !tract.hasConstrictionWarning);

  const curF1 = formants[0] ? formants[0].freq : null;
  const curF2 = formants[1] ? formants[1].freq : null;
  const nearest = (curF1 && curF2)
    ? findNearestVowel(curF1, curF2, state.voiceType, state.chartGroup)
    : null;
  el.nearestVowelVal.textContent = nearest
    ? `${nearest.vowel.displayLabel} (${nearest.distBark.toFixed(1)} Bark)`
    : '--';

  // 音声更新
  if (synth.isPlaying) {
    synth.update({
      sections: tract.sections,
      f0: state.f0,
      openQuotient: state.openQuotient,
      spectralTilt: state.spectralTilt,
      radiationModel: state.radiationModel,
    }, immediateAudio);
  }

  // 感度計算（スライダードラッグ中は軽く間引いて滑らかさを保つ）
  if (sensTimer) {
    clearTimeout(sensTimer);
    sensTimer = null;
  }
  const needSens = state.showSensitivities || Boolean(state.targetVowelId);
  if (needSens && curF1 && curF2) {
    if (deferSensitivity) {
      renderAllCanvases();
      sensTimer = setTimeout(() => {
        sensTimer = null;
        runSensitivityAndCoaching();
        renderChartOnly();
      }, 45);
    } else {
      runSensitivityAndCoaching();
      renderAllCanvases();
    }
  } else {
    state.sensitivities = [];
    updateCoachingUI();
    renderAllCanvases();
  }

  updateABButtons();
}

function runSensitivityAndCoaching() {
  const curF1 = state.formants[0] ? state.formants[0].freq : null;
  const curF2 = state.formants[1] ? state.formants[1].freq : null;
  if (!curF1 || !curF2) {
    state.sensitivities = [];
    updateCoachingUI();
    return;
  }
  // 基準値（recomputeAndRender）と摂動値で周波数刻み df を揃える
  state.sensitivities = computeFormantSensitivities(
    state.params,
    state.voiceType,
    { f1: curF1, f2: curF2 },
    {
      includeRadiation: state.includeRadiation,
      radiationModel: state.radiationModel,
      df: SPECTRUM_DF,
      baseDf: SPECTRUM_DF,
    }
  );
  updateCoachingUI();
}

function updateCoachingUI() {
  const target = getVowelById(state.targetVowelId);
  const tref = target ? target.formants[state.voiceType] : null;
  const curF1 = state.formants[0] ? state.formants[0].freq : null;
  const curF2 = state.formants[1] ? state.formants[1].freq : null;

  if (!target || !tref) {
    el.targetInfoText.textContent = '目標母音を選ぶと提案を表示';
    el.coachingBox.innerHTML = '<p class="muted-sm">目標母音を選ぶと、現在点から目標へ最も近づく動かし方を上位2つ表示します。</p>';
    return;
  }

  el.targetInfoText.textContent = `目標 ${target.displayLabel} (F1 ${tref.f1} / F2 ${tref.f2} Hz)`;

  if (!curF1 || !curF2) {
    el.coachingBox.innerHTML = '<p class="muted-sm">現在のフォルマントを検出できません。狭めを緩めてください。</p>';
    return;
  }

  const rec = recommendAdjustments({ f1: curF1, f2: curF2 }, tref, state.sensitivities);
  if (rec.isClose) {
    el.coachingBox.innerHTML = `<p class="coaching-item"><span>目標 ${target.displayLabel} にほぼ一致しています（差 ${rec.distBark.toFixed(2)} Bark）</span></p>`;
    return;
  }
  if (!rec.suggestions.length) {
    el.coachingBox.innerHTML = '<p class="muted-sm">これ以上近づける有効なスライダー移動が見つかりません。</p>';
    return;
  }

  const ul = document.createElement('ul');
  ul.className = 'coaching-list';
  rec.suggestions.forEach((item, idx) => {
    const li = document.createElement('li');
    li.className = 'coaching-item';
    li.innerHTML = `
      <span class="coaching-rank" style="background:${item.color}">${idx + 1}</span>
      <span>${item.instruction}</span>
      <span class="muted-xs">(${item.label})</span>
    `;
    ul.appendChild(li);
  });
  el.coachingBox.innerHTML = '';
  el.coachingBox.appendChild(ul);
}

function renderAllCanvases() {
  const snapA = state.showAB ? evaluateSnapshot(state.slotA) : null;
  const snapB = state.showAB ? evaluateSnapshot(state.slotB) : null;

  renderVocalTract(el.tractCanvas, state.tract, {
    tractA: snapA ? snapA.tract : null,
    tractB: snapB ? snapB.tract : null,
    showAB: state.showAB,
  });

  renderSpectrum(el.spectrumCanvas, state.tf, state.formants, {
    tfA: snapA ? snapA.tf : null,
    tfB: snapB ? snapB.tf : null,
    showAB: state.showAB,
    includeRadiation: state.includeRadiation,
  });

  renderChartOnly(snapA, snapB);
}

function renderChartOnly(preSnapA = undefined, preSnapB = undefined) {
  const snapA = preSnapA !== undefined ? preSnapA : (state.showAB ? evaluateSnapshot(state.slotA) : null);
  const snapB = preSnapB !== undefined ? preSnapB : (state.showAB ? evaluateSnapshot(state.slotB) : null);
  const target = getVowelById(state.targetVowelId);
  const curF1 = state.formants[0] ? state.formants[0].freq : null;
  const curF2 = state.formants[1] ? state.formants[1].freq : null;

  state.chartHitTargets = renderVowelChart(el.vowelChartCanvas, {
    vowels: getVowelsByGroup(state.chartGroup),
    cardinalVowels: CARDINAL_VOWELS,
    showCardinal: state.showCardinal,
    voiceType: state.voiceType,
    axisScale: state.axisScale,
    currentF1: curF1,
    currentF2: curF2,
    targetVowel: target,
    sensitivities: state.sensitivities,
    showSensitivities: state.showSensitivities,
    formantsA: snapA ? snapA.f1f2 : null,
    formantsB: snapB ? snapB.f1f2 : null,
    showAB: state.showAB,
  });
}

// --- A/B 比較 ---
function captureCurrentSlot() {
  const params = sanitizeParams(state.params);
  let f1 = state.formants[0] ? state.formants[0].freq : null;
  let f2 = state.formants[1] ? state.formants[1].freq : null;

  // 万一キャッシュ未計算のタイミングで保存されても即座に F1/F2 を算出
  if (!Number.isFinite(f1) || !Number.isFinite(f2)) {
    const snap = evaluateSnapshot({ params, voiceType: state.voiceType });
    if (snap && snap.f1f2) {
      f1 = snap.f1f2.f1;
      f2 = snap.f1f2.f2;
    }
  }

  const nearest = (Number.isFinite(f1) && Number.isFinite(f2))
    ? findNearestVowel(f1, f2, state.voiceType, 'all')
    : null;
  const vLabel = VOICE_TYPES[state.voiceType].label;
  const sym = nearest ? `${nearest.vowel.symbol} ` : '';
  const summary = (Number.isFinite(f1) && Number.isFinite(f2))
    ? `保存済: ${vLabel} ${sym}${Math.round(f1)}/${Math.round(f2)}Hz`
    : `保存済 (${vLabel})`;

  return {
    params,
    voiceType: state.voiceType,
    f0: state.f0,
    openQuotient: state.openQuotient,
    spectralTilt: state.spectralTilt,
    summary,
  };
}

function loadSlot(which) {
  const slot = which === 'A' ? state.slotA : state.slotB;
  if (!slot) return;
  if (slot.voiceType !== state.voiceType) {
    setVoiceType(slot.voiceType, false);
  }
  state.params = sanitizeParams(slot.params);
  state.f0 = slot.f0;
  state.openQuotient = slot.openQuotient;
  state.spectralTilt = slot.spectralTilt;
  state.activeSlot = which;
  state.activePresetId = '';

  el.f0Slider.value = String(state.f0.toFixed(1));
  el.oqSlider.value = String(state.openQuotient);
  el.oqValText.textContent = state.openQuotient.toFixed(2);
  el.tiltSlider.value = String(state.spectralTilt);
  el.tiltValText.textContent = `${state.spectralTilt.toFixed(1)} dB/oct`;
  updateF0Display();
  syncSliderInputsFromState();
  updatePresetChipHighlights();
  recomputeAndRender({ immediateAudio: true, trackContinuity: false });
}

function updateABButtons() {
  const hasA = Boolean(state.slotA);
  const hasB = Boolean(state.slotB);
  el.loadABtn.disabled = !hasA;
  el.loadBBtn.disabled = !hasB;
  el.toggleABBtn.disabled = !(hasA && hasB);
  el.clearABBtn.disabled = !(hasA || hasB);

  el.loadABtn.classList.toggle('active-slot', state.activeSlot === 'A');
  el.loadBBtn.classList.toggle('active-slot', state.activeSlot === 'B');

  el.statusAText.textContent = hasA ? state.slotA.summary : '未保存';
  el.statusAText.classList.toggle('is-saved', hasA);
  el.statusAText.classList.toggle('is-saved-a', hasA);

  el.statusBText.textContent = hasB ? state.slotB.summary : '未保存';
  el.statusBText.classList.toggle('is-saved', hasB);
  el.statusBText.classList.toggle('is-saved-b', hasB);
}

function setVoiceType(voiceType, keepPreset = true) {
  if (!VOICE_TYPES[voiceType]) return;
  state.voiceType = voiceType;
  document.querySelectorAll('[data-voice]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.voice === voiceType);
  });
  configureF0ForVoice(voiceType, false);
  buildPresetChips();
  buildTargetSelect();
  if (keepPreset && state.activePresetId) {
    state.params = getPresetParams(state.presets, voiceType, state.activePresetId);
    syncSliderInputsFromState();
    updateSelectedVowelNote(getVowelById(state.activePresetId));
  }
  recomputeAndRender({ immediateAudio: true, trackContinuity: false });
}

function renderSourcesDialogContent() {
  const sourceItems = Object.values(VOWEL_SOURCES)
    .map((s) => `<li><strong>${s.shortLabel}</strong>: ${s.citation}<br><span class="muted-xs">${s.note}</span></li>`)
    .join('');

  const missingItems = VOWELS.flatMap((v) => {
    const rows = [];
    for (const vt of ['male', 'female']) {
      if (!v.formants[vt]) {
        const msg = (v.missingReason && v.missingReason[vt]) || '公表一次データ未確認のため未収録';
        rows.push(`<li><strong>${v.displayLabel}（${VOICE_TYPES[vt].label}）</strong>: ${msg}</li>`);
      }
    }
    return rows;
  }).join('');

  el.sourcesContent.innerHTML = `
    <h3>調音・音響・音源モデル</h3>
    <ul>
      <li><strong>断面積変換 (A = α·d^β)</strong>: Heinz, J. M. &amp; Stevens, K. N. (1965). On the relations between lateral cineradiographs, area functions, and acoustic spectra of speech. <em>Proc. 5th ICA</em>, A44.</li>
      <li><strong>損失付き伝送行列（粘性・熱伝導・軟組織壁）</strong>: Flanagan, J. L. (1972) <em>Speech Analysis, Synthesis and Perception</em>; Sondhi, M. M. (1974) <em>JASA</em> 55(5), 1070–1075; Ishizaka, K., French, J. C. &amp; Flanagan, J. L. (1975) <em>JASA</em> 57(3), 705–713; Sondhi, M. M. &amp; Schroeter, J. (1987) <em>IEEE Trans. ASSP</em> 35(7), 955–967.</li>
      <li><strong>口唇放射インピーダンス</strong>: 無限バッフル内円形ピストンの厳密式（Bessel J1 / Struve H1; Morse &amp; Ingard 1968; Kinsler et al.）および球バッフル並列 R-L 近似（R = ρc/A, 端補正 0.72a; Flanagan 1972; Chalker &amp; Mackerras 1985）。</li>
      <li><strong>声門音源（多項式パルス）</strong>: Rosenberg, A. E. (1971). Effect of glottal pulse shape on the quality of natural vowels. <em>JASA</em> 49(2B), 583–590.</li>
      <li><strong>Bark 尺度</strong>: Traunmüller, H. (1990). Analytical expressions for the tonotopic sensory scale. <em>JASA</em> 88(1), 97–100.</li>
      <li><strong>歌唱フォルマント（喉頭管狭め）</strong>: Sundberg, J. (1974). Articulatory interpretation of the "singing formant". <em>JASA</em> 55(4), 838–844.</li>
    </ul>
    <h3>母音フォルマント基準データの出典</h3>
    <ul>${sourceItems}</ul>
    <h3>公表基準値を確認できなかった項目（未収録）</h3>
    <ul>${missingItems || '<li>なし</li>'}</ul>
  `;
}

async function togglePlayback() {
  if (synth.isPlaying) {
    synth.stop();
    syncPlayButtons(false);
    return;
  }
  try {
    synth.setVolume(state.volume);
    synth.setVibrato({
      enabled: state.vibratoEnabled,
      rateHz: state.vibratoRateHz,
      depthCents: state.vibratoDepthCents,
    });
    await synth.start({
      sections: state.tract.sections,
      f0: state.f0,
      openQuotient: state.openQuotient,
      spectralTilt: state.spectralTilt,
      radiationModel: state.radiationModel,
    });
    syncPlayButtons(true);
  } catch (err) {
    alert(err && err.message ? err.message : '音声再生の開始に失敗しました。');
  }
}

function bindEvents() {
  // 声種切替
  document.querySelectorAll('[data-voice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.voice !== state.voiceType) {
        setVoiceType(btn.dataset.voice, true);
      }
    });
  });

  // 再生 / 停止（明示的操作でのみ AudioContext を起動）
  el.playBtn.addEventListener('click', togglePlayback);
  if (el.mobilePlayBtn) {
    el.mobilePlayBtn.addEventListener('click', togglePlayback);
  }

  // テーマ切替
  el.themeBtn.addEventListener('click', () => {
    const root = document.documentElement;
    const isDarkNow =
      root.dataset.theme === 'dark' ||
      (!root.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.dataset.theme = isDarkNow ? 'light' : 'dark';
    renderAllCanvases();
  });

  // 出典モーダル
  const openSources = () => {
    renderSourcesDialogContent();
    if (typeof el.sourcesDialog.showModal === 'function') {
      el.sourcesDialog.showModal();
    } else {
      el.sourcesDialog.setAttribute('open', '');
    }
  };
  el.sourcesBtn.addEventListener('click', openSources);
  el.footerSourcesBtn.addEventListener('click', openSources);
  el.closeSourcesBtn.addEventListener('click', () => {
    if (typeof el.sourcesDialog.close === 'function') el.sourcesDialog.close();
    else el.sourcesDialog.removeAttribute('open');
  });
  el.sourcesDialog.addEventListener('click', (ev) => {
    if (ev.target === el.sourcesDialog && typeof el.sourcesDialog.close === 'function') {
      el.sourcesDialog.close();
    }
  });

  // スマホ用タブ切替
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      el.vizGrid.dataset.activeTab = tab;
      if (el.vizStickyWrap) {
        el.vizStickyWrap.dataset.activeTab = tab;
      }
      document.querySelectorAll('.tab-btn').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      requestAnimationFrame(() => renderAllCanvases());
    });
  });

  // 伝達関数オプション
  el.includeRadiationChk.addEventListener('change', () => {
    state.includeRadiation = el.includeRadiationChk.checked;
    recomputeAndRender();
  });
  el.radiationModelSel.addEventListener('change', () => {
    state.radiationModel = el.radiationModelSel.value;
    recomputeAndRender({ immediateAudio: true });
  });

  // 母音図オプション
  el.chartGroupSel.addEventListener('change', () => {
    state.chartGroup = el.chartGroupSel.value;
    recomputeAndRender();
  });
  el.axisScaleSel.addEventListener('change', () => {
    state.axisScale = el.axisScaleSel.value;
    renderChartOnly();
  });
  el.showSensChk.addEventListener('change', () => {
    state.showSensitivities = el.showSensChk.checked;
    recomputeAndRender();
  });
  if (el.showCardinalChk) {
    el.showCardinalChk.addEventListener('change', () => {
      state.showCardinal = el.showCardinalChk.checked;
      renderChartOnly();
    });
  }
  el.targetVowelSel.addEventListener('change', () => {
    state.targetVowelId = el.targetVowelSel.value;
    updatePresetChipHighlights();
    recomputeAndRender();
  });

  // 母音図タップで母音プリセット読込
  el.vowelChartCanvas.addEventListener('click', (ev) => {
    const rect = el.vowelChartCanvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    let best = null;
    let bestDist = Infinity;
    for (const hit of state.chartHitTargets) {
      const d = Math.hypot(x - hit.x, y - hit.y);
      if (d <= hit.r && d < bestDist) {
        bestDist = d;
        best = hit;
      }
    }
    if (best) {
      applyVowelPreset(best.vowel.id);
    }
  });

  // A/B 比較操作
  el.saveABtn.addEventListener('click', () => {
    state.slotA = captureCurrentSlot();
    state.activeSlot = 'A';
    state.showAB = true;
    el.showABChk.checked = true;
    updateABButtons();
    renderAllCanvases();
  });
  el.saveBBtn.addEventListener('click', () => {
    state.slotB = captureCurrentSlot();
    state.activeSlot = 'B';
    state.showAB = true;
    el.showABChk.checked = true;
    updateABButtons();
    renderAllCanvases();
  });
  el.loadABtn.addEventListener('click', () => loadSlot('A'));
  el.loadBBtn.addEventListener('click', () => loadSlot('B'));
  el.toggleABBtn.addEventListener('click', () => {
    if (!state.slotA || !state.slotB) return;
    loadSlot(state.activeSlot === 'A' ? 'B' : 'A');
  });
  el.clearABBtn.addEventListener('click', () => {
    state.slotA = null;
    state.slotB = null;
    state.activeSlot = null;
    state.showAB = false;
    el.showABChk.checked = false;
    updateABButtons();
    renderAllCanvases();
  });
  el.showABChk.addEventListener('change', () => {
    state.showAB = el.showABChk.checked;
    renderAllCanvases();
  });

  // リセット
  el.resetParamsBtn.addEventListener('click', () => {
    state.params = createNeutralParams();
    state.activePresetId = '';
    state.activeSlot = null;
    syncSliderInputsFromState();
    updatePresetChipHighlights();
    el.selectedVowelNote.textContent = '中立形状（全パラメータ 0）';
    recomputeAndRender({ immediateAudio: true, trackContinuity: false });
  });

  // 音源スライダー
  el.f0Slider.addEventListener('input', () => {
    state.f0 = Number(el.f0Slider.value);
    updateF0Display();
    if (synth.isPlaying) {
      synth.update({
        sections: state.tract.sections,
        f0: state.f0,
        openQuotient: state.openQuotient,
        spectralTilt: state.spectralTilt,
        radiationModel: state.radiationModel,
      });
    }
  });
  el.oqSlider.addEventListener('input', () => {
    state.openQuotient = Number(el.oqSlider.value);
    el.oqValText.textContent = state.openQuotient.toFixed(2);
    if (synth.isPlaying) {
      synth.update({
        sections: state.tract.sections,
        f0: state.f0,
        openQuotient: state.openQuotient,
        spectralTilt: state.spectralTilt,
        radiationModel: state.radiationModel,
      });
    }
  });
  el.tiltSlider.addEventListener('input', () => {
    state.spectralTilt = Number(el.tiltSlider.value);
    el.tiltValText.textContent = `${state.spectralTilt.toFixed(1)} dB/oct`;
    if (synth.isPlaying) {
      synth.update({
        sections: state.tract.sections,
        f0: state.f0,
        openQuotient: state.openQuotient,
        spectralTilt: state.spectralTilt,
        radiationModel: state.radiationModel,
      });
    }
  });
  el.volumeSlider.addEventListener('input', () => {
    const pct = Number(el.volumeSlider.value);
    state.volume = pct / 100;
    el.volumeValText.textContent = `${pct}%`;
    synth.setVolume(state.volume);
  });

  const updateVib = () => {
    state.vibratoEnabled = el.vibratoChk.checked;
    state.vibratoRateHz = Number(el.vibRateSlider.value);
    state.vibratoDepthCents = Number(el.vibDepthSlider.value);
    el.vibRateVal.textContent = `${state.vibratoRateHz.toFixed(1)} Hz`;
    el.vibDepthVal.textContent = `${Math.round(state.vibratoDepthCents)} ¢`;
    synth.setVibrato({
      enabled: state.vibratoEnabled,
      rateHz: state.vibratoRateHz,
      depthCents: state.vibratoDepthCents,
    });
  };
  el.vibratoChk.addEventListener('change', updateVib);
  el.vibRateSlider.addEventListener('input', updateVib);
  el.vibDepthSlider.addEventListener('input', updateVib);

  // 画面リサイズ・テーマ変化時の高DPI再描画
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderAllCanvases(), 60);
  });
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      renderAllCanvases();
    });
  }
}

async function init() {
  buildSlidersUI();
  configureF0ForVoice('male', false);
  buildPresetChips();
  buildTargetSelect();
  bindEvents();

  // presets.json 読込前でも即座に初期描画・A/B保存が可能な状態にする
  state.targetVowelId = 'ipa_aa';
  el.targetVowelSel.value = 'ipa_aa';
  applyVowelPreset('ja_a');

  state.presets = await loadPresets('./js/presets.json');
  const isProvisional = Boolean(state.presets && state.presets.meta && state.presets.meta.provisional);
  el.presetStatusBadge.textContent = isProvisional ? '仮プリセット' : '最適化済';
  el.presetStatusBadge.title = isProvisional
    ? 'tools/make-presets.mjs を実行すると公表フォルマント基準値へ最適化したプリセットを生成できます'
    : '公表フォルマント基準値へ最適化したプリセットを読み込みました';

  if (state.activePresetId) {
    applyVowelPreset(state.activePresetId);
  }
}

init();
