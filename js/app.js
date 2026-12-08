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
import {
  analyzeVoiceSignal,
  estimateTractFromFormantsAsync,
} from './voiceAnalysis.js';

const SPECTRUM_DF = 10;
const MAX_RECORD_SEC = 10;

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
  showTractLabels: true,
  activePresetId: 'ja_a',
  targetVowelId: '',
  presets: FALLBACK_PRESETS,

  // A/B 比較
  slotA: null,
  slotB: null,
  showAB: false,
  activeSlot: null, // 'A' | 'B' | null

  // 音声読込・解析・逆推定
  voiceAnalysis: null,
  voiceEstimation: null,
  lastVoiceRaw: null, // { samples, sampleRate, sourceLabel }
  voiceTaskId: 0,
  isRecording: false,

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
  showTractLabelsChk: document.getElementById('showTractLabelsChk'),

  recordVoiceBtn: document.getElementById('recordVoiceBtn'),
  recordBtnIcon: document.getElementById('recordBtnIcon'),
  recordBtnText: document.getElementById('recordBtnText'),
  recordTimerText: document.getElementById('recordTimerText'),
  voiceFileInput: document.getElementById('voiceFileInput'),
  clearVoiceBtn: document.getElementById('clearVoiceBtn'),
  micReasonText: document.getElementById('micReasonText'),
  voiceStatusText: document.getElementById('voiceStatusText'),
  voiceConfidenceBadge: document.getElementById('voiceConfidenceBadge'),
  voiceMiniWrap: document.getElementById('voiceMiniWrap'),
  voiceWaveCanvas: document.getElementById('voiceWaveCanvas'),
  voiceResultBox: document.getElementById('voiceResultBox'),
  voiceMetricsText: document.getElementById('voiceMetricsText'),
  voiceReasonBox: document.getElementById('voiceReasonBox'),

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
    showLabels: state.showTractLabels,
  });

  renderSpectrum(el.spectrumCanvas, state.tf, state.formants, {
    tfA: snapA ? snapA.tf : null,
    tfB: snapB ? snapB.tf : null,
    showAB: state.showAB,
    includeRadiation: state.includeRadiation,
  });

  renderChartOnly(snapA, snapB);
  if (state.voiceAnalysis) {
    renderVoiceMiniPlot(el.voiceWaveCanvas, state.voiceAnalysis);
  }
}

function renderChartOnly(preSnapA = undefined, preSnapB = undefined) {
  const snapA = preSnapA !== undefined ? preSnapA : (state.showAB ? evaluateSnapshot(state.slotA) : null);
  const snapB = preSnapB !== undefined ? preSnapB : (state.showAB ? evaluateSnapshot(state.slotB) : null);
  const target = getVowelById(state.targetVowelId);
  const curF1 = state.formants[0] ? state.formants[0].freq : null;
  const curF2 = state.formants[1] ? state.formants[1].freq : null;
  const va = state.voiceAnalysis;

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
    voiceTrajectory: va ? va.voicedFrames : null,
    voiceRepresentative: va && va.ok ? va.representative : null,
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
      <li><strong>音声解析・逆推定</strong>: YIN 法（de Cheveigné &amp; Kawahara 2002）による基本周波数 f0 推定、自己相関法 LPC によるフォルマント抽出、および正則化付き Nelder-Mead 法による声道パラメータ逆推定。</li>
    </ul>
    <h3>母音フォルマント基準データの出典</h3>
    <ul>${sourceItems}</ul>
    <h3>公表基準値を確認できなかった項目（未収録）</h3>
    <ul>${missingItems || '<li>なし</li>'}</ul>
  `;
}

// --- 音声読込・録音・解析・声道逆推定 ---
const recorderState = {
  stream: null,
  ctx: null,
  source: null,
  processor: null,
  muteGain: null,
  chunks: [],
  totalSamples: 0,
  sampleRate: 44100,
  startMs: 0,
  timerId: null,
};

function setMicDisabled(reason) {
  if (!el.recordVoiceBtn) return;
  el.recordVoiceBtn.disabled = true;
  if (el.micReasonText) {
    el.micReasonText.textContent = reason;
    el.micReasonText.classList.remove('hidden');
  }
}

function clearMicDisabled() {
  if (!el.recordVoiceBtn) return;
  el.recordVoiceBtn.disabled = false;
  if (el.micReasonText) {
    el.micReasonText.textContent = '';
    el.micReasonText.classList.add('hidden');
  }
}

function initMicAvailability() {
  if (!el.recordVoiceBtn) return;

  if (window.isSecureContext === false) {
    setMicDisabled('HTTPS 環境（または localhost）でのみマイク録音を使えます。音声ファイル読込は利用できます。');
    return;
  }

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    setMicDisabled('このブラウザはマイク録音（getUserMedia）に対応していません。音声ファイルから読み込んでください。');
    return;
  }

  const inIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const policy = document.permissionsPolicy || document.featurePolicy;
  if (policy && typeof policy.allowsFeature === 'function') {
    try {
      if (!policy.allowsFeature('microphone')) {
        setMicDisabled(
          inIframe
            ? '埋め込みフレームではマイク利用が許可されていません。新しいタブで開くか音声ファイルを読み込んでください。'
            : 'このページの権限ポリシーによりマイク利用が制限されています。音声ファイルから読み込んでください。'
        );
        return;
      }
    } catch {
      // 判定不可時は実行時チェックへ委ねる
    }
  }

  if (navigator.permissions && typeof navigator.permissions.query === 'function') {
    navigator.permissions.query({ name: 'microphone' }).then((status) => {
      const applyPerm = () => {
        if (status.state === 'denied') {
          setMicDisabled(
            inIframe
              ? '埋め込みフレームまたはブラウザ設定でマイクが拒否されています。音声ファイルから読み込んでください。'
              : 'マイクの使用が拒否されています。ブラウザの権限設定を許可するか、音声ファイルを読み込んでください。'
          );
        } else {
          clearMicDisabled();
        }
      };
      applyPerm();
      status.onchange = applyPerm;
    }).catch(() => {
      // Safari 等で microphone クエリ非対応の場合は押下時に判定
    });
  }
}

function syncRecordButton(recording) {
  if (!el.recordVoiceBtn) return;
  el.recordVoiceBtn.classList.toggle('recording', recording);
  if (el.recordBtnIcon) el.recordBtnIcon.textContent = recording ? '■' : '●';
  if (el.recordBtnText) el.recordBtnText.textContent = recording ? '録音停止' : '録音開始';
  if (el.recordTimerText) {
    el.recordTimerText.classList.toggle('hidden', !recording);
  }
}

function cleanupRecorderNodes() {
  if (recorderState.timerId) {
    clearInterval(recorderState.timerId);
    recorderState.timerId = null;
  }
  if (recorderState.processor) {
    try { recorderState.processor.disconnect(); } catch { /* noop */ }
    recorderState.processor.onaudioprocess = null;
    recorderState.processor = null;
  }
  if (recorderState.source) {
    try { recorderState.source.disconnect(); } catch { /* noop */ }
    recorderState.source = null;
  }
  if (recorderState.muteGain) {
    try { recorderState.muteGain.disconnect(); } catch { /* noop */ }
    recorderState.muteGain = null;
  }
  if (recorderState.stream) {
    for (const track of recorderState.stream.getTracks()) {
      try { track.stop(); } catch { /* noop */ }
    }
    recorderState.stream = null;
  }
  if (recorderState.ctx) {
    const oldCtx = recorderState.ctx;
    recorderState.ctx = null;
    if (typeof oldCtx.close === 'function') {
      oldCtx.close().catch(() => {});
    }
  }
}

async function startVoiceRecording() {
  if (state.isRecording) return;

  // 合成音が再生中ならハウリング防止のため停止
  if (synth.isPlaying) {
    synth.stop();
    syncPlayButtons(false);
  }

  const inIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  } catch (err) {
    const name = err && err.name ? err.name : '';
    if (name === 'OverconstrainedError') {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err2) {
        handleMicError(err2, inIframe);
        return;
      }
    } else {
      handleMicError(err, inIframe);
      return;
    }
  }

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    for (const track of stream.getTracks()) track.stop();
    setMicDisabled('このブラウザは Web Audio API に対応していません。');
    return;
  }

  try {
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const muteGain = ctx.createGain();
    muteGain.gain.value = 0;

    recorderState.stream = stream;
    recorderState.ctx = ctx;
    recorderState.source = source;
    recorderState.processor = processor;
    recorderState.muteGain = muteGain;
    recorderState.chunks = [];
    recorderState.totalSamples = 0;
    recorderState.sampleRate = ctx.sampleRate || 44100;
    recorderState.startMs = performance.now();

    const maxSamples = Math.floor(recorderState.sampleRate * MAX_RECORD_SEC);

    processor.onaudioprocess = (ev) => {
      if (!state.isRecording) return;
      const input = ev.inputBuffer.getChannelData(0);
      const remain = maxSamples - recorderState.totalSamples;
      if (remain <= 0) {
        stopVoiceRecording();
        return;
      }
      const copyLen = Math.min(input.length, remain);
      const copy = new Float32Array(copyLen);
      copy.set(input.subarray(0, copyLen));
      recorderState.chunks.push(copy);
      recorderState.totalSamples += copyLen;
      if (recorderState.totalSamples >= maxSamples) {
        stopVoiceRecording();
      }
    };

    source.connect(processor);
    processor.connect(muteGain);
    muteGain.connect(ctx.destination);

    state.isRecording = true;
    syncRecordButton(true);
    if (el.recordTimerText) el.recordTimerText.textContent = `0.0 / ${MAX_RECORD_SEC.toFixed(1)}秒`;
    if (el.voiceStatusText) el.voiceStatusText.textContent = '録音中… 母音を 1〜2 秒ほどまっすぐ伸ばして停止を押してください。';

    recorderState.timerId = setInterval(() => {
      if (!state.isRecording) return;
      const elapsed = Math.min(MAX_RECORD_SEC, (performance.now() - recorderState.startMs) / 1000);
      if (el.recordTimerText) {
        el.recordTimerText.textContent = `${elapsed.toFixed(1)} / ${MAX_RECORD_SEC.toFixed(1)}秒`;
      }
      if (elapsed >= MAX_RECORD_SEC) {
        stopVoiceRecording();
      }
    }, 100);
  } catch (err) {
    cleanupRecorderNodes();
    state.isRecording = false;
    syncRecordButton(false);
    if (el.voiceStatusText) {
      el.voiceStatusText.textContent = `録音を開始できませんでした: ${err && err.message ? err.message : '不明なエラー'}`;
    }
  }
}

function handleMicError(err, inIframe) {
  const name = err && err.name ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    setMicDisabled(
      inIframe
        ? '埋め込みフレームまたはブラウザ設定でマイクが拒否されました。新しいタブで開くか音声ファイルを読み込んでください。'
        : 'マイクの使用が拒否されました。ブラウザの権限設定を許可するか、音声ファイルを読み込んでください。'
    );
  } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    setMicDisabled('マイクが見つかりませんでした。音声ファイルから読み込んでください。');
  } else if (el.voiceStatusText) {
    el.voiceStatusText.textContent = `マイク録音ができませんでした（${name || 'エラー'}）。音声ファイル読込をお試しください。`;
  }
}

function stopVoiceRecording() {
  if (!state.isRecording) return;
  state.isRecording = false;
  syncRecordButton(false);

  const sr = recorderState.sampleRate;
  const total = recorderState.totalSamples;
  const chunks = recorderState.chunks;
  recorderState.chunks = [];
  recorderState.totalSamples = 0;

  cleanupRecorderNodes();

  if (total < Math.floor(sr * 0.12)) {
    if (el.voiceStatusText) {
      el.voiceStatusText.textContent = '録音が短すぎます。0.5 秒以上発声してから停止してください。';
    }
    return;
  }

  const pcm = new Float32Array(total);
  let offset = 0;
  for (const ch of chunks) {
    pcm.set(ch, offset);
    offset += ch.length;
  }

  processVoiceBuffer(pcm, sr, 'マイク録音');
}

async function handleVoiceFileUpload(file) {
  if (!file) return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    if (el.voiceStatusText) {
      el.voiceStatusText.textContent = 'このブラウザは音声デコード（Web Audio API）に対応していません。';
    }
    return;
  }

  if (el.voiceStatusText) {
    el.voiceStatusText.textContent = `「${file.name}」を読み込んでいます…`;
  }

  let decodeCtx = null;
  try {
    const arrayBuf = await file.arrayBuffer();
    decodeCtx = new AudioCtx();
    const audioBuf = await new Promise((resolve, reject) => {
      const maybePromise = decodeCtx.decodeAudioData(arrayBuf.slice(0), resolve, reject);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve, reject);
      }
    });
    const numCh = audioBuf.numberOfChannels;
    const len = audioBuf.length;
    const mono = new Float32Array(len);
    for (let ch = 0; ch < numCh; ch++) {
      const data = audioBuf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        mono[i] += data[i] / numCh;
      }
    }
    const sr = audioBuf.sampleRate;
    const label = audioBuf.duration > MAX_RECORD_SEC
      ? `${file.name}（先頭${MAX_RECORD_SEC}秒）`
      : file.name;
    processVoiceBuffer(mono, sr, label);
  } catch {
    if (el.voiceStatusText) {
      el.voiceStatusText.textContent = 'この音声ファイルを読み込めませんでした。WAV / MP3 / M4A 等をお試しください。';
    }
  } finally {
    if (decodeCtx && typeof decodeCtx.close === 'function') {
      decodeCtx.close().catch(() => {});
    }
  }
}

function populateSlotBFromTargetVowel(vowelId) {
  const v = getVowelById(vowelId);
  if (!v || !v.formants[state.voiceType]) return false;
  const targetParams = getPresetParams(state.presets, state.voiceType, vowelId);
  const ref = v.formants[state.voiceType];
  state.slotB = {
    params: targetParams,
    voiceType: state.voiceType,
    f0: state.f0,
    openQuotient: state.openQuotient,
    spectralTilt: state.spectralTilt,
    summary: `目標B: ${v.displayLabel} ${ref.f1}/${ref.f2}Hz`,
  };
  return true;
}

function renderVoiceMiniPlot(canvas, analysis) {
  if (!canvas || !analysis) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;
  const w = Math.round(rect.width);
  const h = Math.round(rect.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const bw = Math.round(w * dpr);
  const bh = Math.round(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cs = getComputedStyle(document.documentElement);
  const get = (name, fb) => (cs.getPropertyValue(name).trim() || fb);
  const bg = get('--canvas-bg', '#ffffff');
  const grid = get('--canvas-grid', '#e2e8f0');
  const muted = get('--text-muted', '#64748b');
  const accentSoft = get('--accent-soft', 'rgba(37, 99, 235, 0.35)');
  const voiceColor = get('--voice-color', '#9333ea');

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const dur = Math.max(0.05, analysis.durationSec || 0.05);
  const env = analysis.waveformEnvelope || [];

  // 安定区間の淡いハイライト帯
  if (analysis.stableFrames && analysis.stableFrames.length > 0) {
    ctx.fillStyle = voiceColor;
    ctx.globalAlpha = 0.11;
    for (const fr of analysis.stableFrames) {
      const x = (fr.timeSec / dur) * w;
      const bwPx = Math.max(2, (0.012 / dur) * w);
      ctx.fillRect(x - bwPx * 0.5, 0, bwPx, h);
    }
    ctx.globalAlpha = 1;
  }

  // 中央線
  const midY = h * 0.55;
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, midY);
  ctx.lineTo(w, midY);
  ctx.stroke();

  // 波形エンベロープ
  if (env.length > 0) {
    const waveHalfH = h * 0.34;
    ctx.fillStyle = accentSoft;
    ctx.globalAlpha = 0.55;
    const colW = Math.max(1, w / env.length);
    for (let i = 0; i < env.length; i++) {
      const x = (i / env.length) * w;
      const yTop = midY - env[i].max * waveHalfH;
      const yBot = midY - env[i].min * waveHalfH;
      ctx.fillRect(x, yTop, Math.max(1, colW - 0.3), Math.max(1, yBot - yTop));
    }
    ctx.globalAlpha = 1;
  }

  // f0 軌跡（有声フレーム）
  const voicedF0 = (analysis.frames || []).filter((fr) => fr.isVoiced && Number.isFinite(fr.f0));
  if (voicedF0.length > 0) {
    const f0Vals = voicedF0.map((fr) => fr.f0);
    const fMin = Math.max(50, Math.min(...f0Vals) * 0.82);
    const fMax = Math.max(fMin + 40, Math.max(...f0Vals) * 1.18);
    const toFy = (f) => 14 + (1 - (f - fMin) / (fMax - fMin)) * (h - 24);

    ctx.strokeStyle = voiceColor;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    let prevT = -1;
    for (const fr of voicedF0) {
      const x = (fr.timeSec / dur) * w;
      const y = toFy(fr.f0);
      if (prevT < 0 || fr.timeSec - prevT > 0.045) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
      prevT = fr.timeSec;
    }
    ctx.stroke();
  }

  // 小ラベル（波形 / f0・秒数）
  ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillStyle = muted;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText('波形 / f0', 5, 3);

  const repF0 = analysis.representative && Number.isFinite(analysis.representative.f0)
    ? analysis.representative.f0
    : null;
  ctx.textAlign = 'right';
  ctx.fillStyle = voiceColor;
  ctx.fillText(
    repF0 ? `f0 ${Math.round(repF0)} Hz (${freqToNoteLabel(repF0)})` : 'f0 未検出',
    w - 5,
    3
  );

  ctx.textBaseline = 'bottom';
  ctx.fillStyle = muted;
  ctx.fillText(`${dur.toFixed(1)}秒`, w - 5, h - 2);
}

function updateVoiceConfidenceUI(analysis) {
  if (!el.voiceConfidenceBadge || !el.voiceReasonBox) return;
  const conf = analysis.confidence;
  el.voiceConfidenceBadge.classList.remove('hidden', 'badge-muted', 'badge-warn', 'badge-ok', 'badge-mid');

  if (conf.level === 'low') {
    el.voiceConfidenceBadge.textContent = '信頼度: 低';
    el.voiceConfidenceBadge.classList.add('badge-warn');
  } else if (conf.level === 'medium') {
    el.voiceConfidenceBadge.textContent = '信頼度: 中';
    el.voiceConfidenceBadge.classList.add('badge-mid');
  } else {
    el.voiceConfidenceBadge.textContent = '信頼度: 高';
    el.voiceConfidenceBadge.classList.add('badge-ok');
  }

  if (conf.reasons && conf.reasons.length > 0) {
    el.voiceReasonBox.textContent = conf.reasons.join(' ');
    el.voiceReasonBox.classList.remove('hidden');
  } else {
    el.voiceReasonBox.textContent = '';
    el.voiceReasonBox.classList.add('hidden');
  }
}

async function processVoiceBuffer(samples, sampleRate, sourceLabel = '音声') {
  const myTaskId = ++state.voiceTaskId;
  state.lastVoiceRaw = { samples, sampleRate, sourceLabel };

  if (el.voiceStatusText) {
    el.voiceStatusText.textContent = `${sourceLabel} を解析中…`;
  }

  const analysis = analyzeVoiceSignal(samples, sampleRate, {
    voiceType: state.voiceType,
    maxDurationSec: MAX_RECORD_SEC + 0.2,
  });

  state.voiceAnalysis = analysis;
  state.voiceEstimation = null;

  if (el.voiceMiniWrap) el.voiceMiniWrap.classList.remove('hidden');
  if (el.voiceResultBox) el.voiceResultBox.classList.remove('hidden');
  if (el.clearVoiceBtn) el.clearVoiceBtn.classList.remove('hidden');

  updateVoiceConfidenceUI(analysis);
  renderVoiceMiniPlot(el.voiceWaveCanvas, analysis);
  requestAnimationFrame(() => {
    if (state.voiceAnalysis === analysis) {
      renderVoiceMiniPlot(el.voiceWaveCanvas, analysis);
    }
  });
  renderChartOnly();

  if (!analysis.ok) {
    if (el.voiceMetricsText) {
      const f0Str = Number.isFinite(analysis.representative.f0)
        ? `f0 ${Math.round(analysis.representative.f0)} Hz`
        : 'f0 未検出';
      el.voiceMetricsText.textContent = `${sourceLabel}：${f0Str} / F1・F2 未検出`;
    }
    if (el.voiceStatusText) {
      el.voiceStatusText.textContent = '母音を検出できませんでした。少し大きめの声で 1 秒以上伸ばしてみてください。';
    }
    return;
  }

  const rep = analysis.representative;
  const f3Part = rep.f3 ? ` / F3 ${Math.round(rep.f3)}` : '';
  const nearPart = rep.nearestVowelLabel ? `（最近傍 ${rep.nearestVowelLabel}）` : '';
  if (el.voiceMetricsText) {
    el.voiceMetricsText.textContent =
      `代表値: f0 ${Math.round(rep.f0)} Hz (${freqToNoteLabel(rep.f0)}) / F1 ${Math.round(rep.f1)} / F2 ${Math.round(rep.f2)}${f3Part} Hz ${nearPart}`;
  }
  if (el.voiceStatusText) {
    el.voiceStatusText.textContent = `${sourceLabel} から声道形状を推定中… 0%`;
  }

  // メインスレッドを長く止めない分割実行で逆推定
  const est = await estimateTractFromFormantsAsync(
    { f1: rep.f1, f2: rep.f2, f3: rep.f3 },
    state.voiceType,
    {
      presets: state.presets,
      chunkIters: 10,
      isCancelled: () => myTaskId !== state.voiceTaskId,
      onProgress: (ratio) => {
        if (myTaskId !== state.voiceTaskId) return;
        if (el.voiceStatusText) {
          el.voiceStatusText.textContent = `${sourceLabel} から声道形状を推定中… ${Math.round(ratio * 100)}%`;
        }
      },
    }
  );

  if (!est || myTaskId !== state.voiceTaskId) return;

  state.voiceEstimation = est;

  // 推定した声道形状と f0 を現在状態へ反映
  const voice = VOICE_TYPES[state.voiceType];
  state.params = sanitizeParams(est.params);
  if (Number.isFinite(rep.f0)) {
    state.f0 = Math.max(voice.f0Min, Math.min(voice.f0Max, rep.f0));
    el.f0Slider.value = String(state.f0.toFixed(1));
    updateF0Display();
  }
  state.activePresetId = '';
  syncSliderInputsFromState();
  updatePresetChipHighlights();

  recomputeAndRender({ immediateAudio: false, trackContinuity: false });

  // 推定した声道形状を A（今の歌い方）へ自動保存
  const vLabel = voice.label;
  const sym = rep.nearestVowelLabel ? `${rep.nearestVowelLabel} ` : '';
  state.slotA = {
    params: sanitizeParams(est.params),
    voiceType: state.voiceType,
    f0: state.f0,
    openQuotient: state.openQuotient,
    spectralTilt: state.spectralTilt,
    summary: `推定A: ${vLabel} ${sym}${Math.round(rep.f1)}/${Math.round(rep.f2)}Hz`,
  };
  state.activeSlot = 'A';

  // 目標母音が選択済みなら B（直した後）にそのプリセットを自動設定
  if (state.targetVowelId) {
    populateSlotBFromTargetVowel(state.targetVowelId);
  }
  state.showAB = true;
  el.showABChk.checked = true;
  updateABButtons();
  renderAllCanvases();

  const ach = est.achievedFormants;
  const achStr = ach.f1 && ach.f2
    ? ` / 推定モデル F1 ${Math.round(ach.f1)}・F2 ${Math.round(ach.f2)} Hz`
    : '';
  if (el.voiceMetricsText) {
    el.voiceMetricsText.textContent =
      `代表値: f0 ${Math.round(rep.f0)} Hz (${freqToNoteLabel(rep.f0)}) / F1 ${Math.round(rep.f1)} / F2 ${Math.round(rep.f2)}${f3Part} Hz ${nearPart}${achStr}`;
  }
  if (el.voiceStatusText) {
    el.voiceStatusText.textContent = `${sourceLabel} の声道形状（推定）を A に保存しました。目標母音を選ぶと B と比較できます。`;
  }
  el.selectedVowelNote.textContent = '音声から推定した声道形状を表示中（Aに自動保存・解は一意ではありません）';
}

function clearVoiceAnalysisUI() {
  state.voiceTaskId++;
  state.voiceAnalysis = null;
  state.voiceEstimation = null;
  state.lastVoiceRaw = null;
  if (el.voiceMiniWrap) el.voiceMiniWrap.classList.add('hidden');
  if (el.voiceResultBox) el.voiceResultBox.classList.add('hidden');
  if (el.clearVoiceBtn) el.clearVoiceBtn.classList.add('hidden');
  if (el.voiceConfidenceBadge) el.voiceConfidenceBadge.classList.add('hidden');
  if (el.voiceReasonBox) el.voiceReasonBox.classList.add('hidden');
  if (el.voiceStatusText) {
    el.voiceStatusText.textContent = '歌声を録音（最長10秒）または読み込むと、母音図に表示して声道形状を推定します。';
  }
  renderChartOnly();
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
        state.voiceTaskId++;
        setVoiceType(btn.dataset.voice, true);
        if (state.lastVoiceRaw) {
          const { samples, sampleRate, sourceLabel } = state.lastVoiceRaw;
          processVoiceBuffer(samples, sampleRate, sourceLabel);
        }
      }
    });
  });

  // 声道図 部位名表示切替
  if (el.showTractLabelsChk) {
    el.showTractLabelsChk.addEventListener('change', () => {
      state.showTractLabels = el.showTractLabelsChk.checked;
      renderAllCanvases();
    });
  }

  // 声を読み込む（録音 / ファイル読込 / 消去）
  if (el.recordVoiceBtn) {
    el.recordVoiceBtn.addEventListener('click', () => {
      if (state.isRecording) stopVoiceRecording();
      else startVoiceRecording();
    });
  }
  if (el.voiceFileInput) {
    el.voiceFileInput.addEventListener('change', () => {
      const file = el.voiceFileInput.files && el.voiceFileInput.files[0];
      el.voiceFileInput.value = '';
      if (file) handleVoiceFileUpload(file);
    });
  }
  if (el.clearVoiceBtn) {
    el.clearVoiceBtn.addEventListener('click', clearVoiceAnalysisUI);
  }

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
    // 音声解析・推定結果がある状態では、目標母音を選ぶと自動で B にそのプリセットを入れて A/B 比較へつなぐ
    if (state.voiceAnalysis && state.voiceAnalysis.ok && state.targetVowelId) {
      if (populateSlotBFromTargetVowel(state.targetVowelId)) {
        state.showAB = true;
        el.showABChk.checked = true;
      }
    }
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
  initMicAvailability();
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
