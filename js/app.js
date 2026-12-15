/**
 * メインUIコントローラ
 *
 * 声道図上の3つの直接操作つまみ（顎・舌・唇）、響き欄（喉頭を下げる・歌唱フォルマント）、
 * 歌の目標母音（日本語(話)・日本語(合唱)・伊/羅・団の目標＋音高追従＋許容楕円）、
 * 今/目標の比較、声の録音/読込による4パラメータ逆推定、詳細パネルを統合する。
 */

import {
  VOICE_TYPES,
  clamp,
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
import {
  UI_PARAM_SPECS,
  FALLBACK_PRESETS,
  createNeutralUiParams,
  extractLipRound,
  normalizeParams,
  loadPresets,
  getPresetParams,
  getChoirPresetParams,
} from './presets.js';
import {
  SINGING_DEFAULTS,
  larynxHeightForAlpha,
  getSingingModeTargets,
  resolveSingingTarget,
  isPointInTargetEllipse,
  sanitizeChoirTargets,
  loadChoirTargetsFromStorage,
  saveChoirTargetsToStorage,
  upsertChoirTarget,
  deleteChoirTarget,
  findChoirTargetConflicts,
  mergeChoirTargets,
  countChoirTargets,
  encodeChoirTargetsHash,
  decodeChoirTargetsHash,
} from './singingTargets.js';
import {
  freqToNoteLabel,
  LF_RD_DEFAULT,
  LF_RD_MIN,
  LF_RD_MAX,
} from './glottalSource.js';
import { VocalSynthEngine } from './audio.js';
import { renderVocalTract } from './renderTract.js';
import { renderSpectrum } from './renderSpectrum.js';
import { renderVowelChart } from './renderVowelChart.js';
import { getLipRoundMismatchMessage } from './ipaChart.js';
import { attachTractInteraction } from './tractInteraction.js';
import {
  analyzeVoiceSignal,
  estimateTractFromFormantsAsync,
} from './voiceAnalysis.js';

const SPECTRUM_DF = 10;
const MAX_RECORD_SEC = 10;
const MAX_VOICE_FILE_BYTES = 20 * 1024 * 1024; // 20 MB
const CHIP_LONG_PRESS_MS = 450;
const CHART_MODE_STORAGE_KEY = 'vocal-tract-sim:chart-mode:v1';

const synth = new VocalSynthEngine();

const state = {
  voiceType: 'male',
  params: createNeutralUiParams(),
  f0: VOICE_TYPES.male.f0Default,
  rd: LF_RD_DEFAULT,
  spectralTilt: 0,
  volume: 0.60,
  vibratoEnabled: false,
  vibratoRateHz: 5.5,
  vibratoDepthCents: 35,
  includeRadiation: true,
  radiationModel: 'piston',
  chartGroup: 'mode',       // 既定: 歌い方の基準に合わせる
  chartMode: 'f1f2',        // 'f1f2' | 'ipa'
  axisScale: 'bark',
  showSensitivities: false, // 既定オフ
  showCardinal: false,      // 既定オフ
  showTractLabels: false,   // 既定オフ

  // 歌の目標母音
  singingMode: 'ja_choral', // 既定: 日本語（合唱）
  singingOptions: {
    alpha: SINGING_DEFAULTS.alpha,
    wU: SINGING_DEFAULTS.wU,
  },
  choirTargets: sanitizeChoirTargets(null),
  pendingChoirImport: null,

  activePresetId: 'ja_a',
  targetVowelId: 'ja_a',
  presets: FALLBACK_PRESETS,

  // 許容楕円の内外ヒステリシス状態
  isInsideTargetEllipse: false,
  ellipseTargetKey: '',

  // 声道図の直接操作つまみ状態
  activeHandleId: null,
  focusedHandleId: null,
  tractRenderData: null,

  // A/B 比較（A = 今 / 録音、B = 目標 / 修正後）
  slotA: null,
  slotB: null,
  showAB: false,
  activeSlot: null, // 'A' | 'B' | null

  // 音声読込・解析・逆推定
  voiceAnalysis: null,
  voiceEstimatedLipRound: null,
  useVoiceF0: false,
  preVoiceF0: null,
  lastVoiceRaw: null,
  voiceTaskId: 0,
  isRecording: false,
  voiceDrawerOpen: false,

  // 最新計算キャッシュ
  tract: null,
  tf: null,
  formants: [],
  sensitivities: [],
  chartHitTargets: [],
};

const el = {
  // 上部バー・録音ドロワー・URL取り込みバー
  playBtn: document.getElementById('playBtn'),
  playBtnIcon: document.getElementById('playBtnIcon'),
  playBtnText: document.getElementById('playBtnText'),
  voiceToggleBtn: document.getElementById('voiceToggleBtn'),
  voiceBtnIcon: document.getElementById('voiceBtnIcon'),
  voiceBtnText: document.getElementById('voiceBtnText'),
  voiceDrawer: document.getElementById('voiceDrawer'),
  recordVoiceBtn: document.getElementById('recordVoiceBtn'),
  recordBtnIcon: document.getElementById('recordBtnIcon'),
  recordBtnText: document.getElementById('recordBtnText'),
  recordTimerText: document.getElementById('recordTimerText'),
  voiceFileInput: document.getElementById('voiceFileInput'),
  clearVoiceBtn: document.getElementById('clearVoiceBtn'),
  closeVoiceDrawerBtn: document.getElementById('closeVoiceDrawerBtn'),
  micReasonText: document.getElementById('micReasonText'),
  voiceStatusText: document.getElementById('voiceStatusText'),
  choirImportBanner: document.getElementById('choirImportBanner'),
  choirImportText: document.getElementById('choirImportText'),
  confirmChoirImportAddOnlyBtn: document.getElementById('confirmChoirImportAddOnlyBtn'),
  confirmChoirImportBtn: document.getElementById('confirmChoirImportBtn'),
  cancelChoirImportBtn: document.getElementById('cancelChoirImportBtn'),

  // 1. 声道図＋響き
  tractCanvas: document.getElementById('tractCanvas'),
  tractWarnChip: document.getElementById('tractWarnChip'),
  showTractLabelsChk: document.getElementById('showTractLabelsChk'),
  larynxResetBtn: document.getElementById('larynxResetBtn'),
  larynxSlider: document.getElementById('larynxSlider'),
  larynxStateText: document.getElementById('larynxStateText'),
  resonanceResetBtn: document.getElementById('resonanceResetBtn'),
  resonanceSlider: document.getElementById('resonanceSlider'),
  resonanceStateText: document.getElementById('resonanceStateText'),

  // 2. 現在母音＋助言
  nearestVowelVal: document.getElementById('nearestVowelVal'),
  targetBadgeRow: document.getElementById('targetBadgeRow'),
  targetBadgeText: document.getElementById('targetBadgeText'),
  clearTargetBtn: document.getElementById('clearTargetBtn'),
  advicePrimary: document.getElementById('advicePrimary'),
  adviceSecondary: document.getElementById('adviceSecondary'),
  pitchAdviceNote: document.getElementById('pitchAdviceNote'),
  voiceF0BadgeRow: document.getElementById('voiceF0BadgeRow'),
  voiceF0BadgeText: document.getElementById('voiceF0BadgeText'),
  clearVoiceF0Btn: document.getElementById('clearVoiceF0Btn'),
  voiceLowConfAlert: document.getElementById('voiceLowConfAlert'),

  // 3. 歌い方の基準＋母音チップ＋団の目標操作
  singingModeNote: document.getElementById('singingModeNote'),
  vowelChipBar: document.getElementById('vowelChipBar'),
  saveChoirTargetBtn: document.getElementById('saveChoirTargetBtn'),
  copyChoirLinkBtn: document.getElementById('copyChoirLinkBtn'),
  deleteChoirTargetBtn: document.getElementById('deleteChoirTargetBtn'),
  choirStatusMsg: document.getElementById('choirStatusMsg'),

  // 4. 母音図
  vowelChartCanvas: document.getElementById('vowelChartCanvas'),
  ipaChartNote: document.getElementById('ipaChartNote'),
  clearVoiceQuickBtn: document.getElementById('clearVoiceQuickBtn'),

  // 5. 今/目標 比較
  saveNowBtn: document.getElementById('saveNowBtn'),
  saveNowBtnText: document.getElementById('saveNowBtnText'),
  compareTargetBtn: document.getElementById('compareTargetBtn'),
  compareTargetBtnText: document.getElementById('compareTargetBtnText'),
  abListenRow: document.getElementById('abListenRow'),
  listenABtn: document.getElementById('listenABtn'),
  listenBBtn: document.getElementById('listenBBtn'),
  clearABBtn: document.getElementById('clearABBtn'),

  // 6. 詳細パネル
  detailsPanel: document.getElementById('detailsPanel'),
  presetStatusBadge: document.getElementById('presetStatusBadge'),
  f1Val: document.getElementById('f1Val'),
  f2Val: document.getElementById('f2Val'),
  f3Val: document.getElementById('f3Val'),
  f4Val: document.getElementById('f4Val'),
  tractLenVal: document.getElementById('tractLenVal'),
  lipAreaVal: document.getElementById('lipAreaVal'),
  f0Readout: document.getElementById('f0Readout'),
  voiceDetailBox: document.getElementById('voiceDetailBox'),
  voiceWaveCanvas: document.getElementById('voiceWaveCanvas'),
  voiceMetricsText: document.getElementById('voiceMetricsText'),

  spectrumCanvas: document.getElementById('spectrumCanvas'),
  includeRadiationChk: document.getElementById('includeRadiationChk'),
  radiationModelSel: document.getElementById('radiationModelSel'),

  saveBManualBtn: document.getElementById('saveBManualBtn'),
  resetParamsBtn: document.getElementById('resetParamsBtn'),
  articulatorSliders: document.getElementById('articulatorSliders'),

  alphaResetBtn: document.getElementById('alphaResetBtn'),
  alphaSlider: document.getElementById('alphaSlider'),
  alphaValText: document.getElementById('alphaValText'),
  wuResetBtn: document.getElementById('wuResetBtn'),
  wuSlider: document.getElementById('wuSlider'),
  wuValText: document.getElementById('wuValText'),

  f0Slider: document.getElementById('f0Slider'),
  f0ValText: document.getElementById('f0ValText'),
  f0MinLabel: document.getElementById('f0MinLabel'),
  f0MaxLabel: document.getElementById('f0MaxLabel'),
  rdSlider: document.getElementById('rdSlider'),
  rdValText: document.getElementById('rdValText'),
  tiltSlider: document.getElementById('tiltSlider'),
  tiltValText: document.getElementById('tiltValText'),
  volumeSlider: document.getElementById('volumeSlider'),
  volumeValText: document.getElementById('volumeValText'),
  vibratoChk: document.getElementById('vibratoChk'),
  vibRateSlider: document.getElementById('vibRateSlider'),
  vibRateVal: document.getElementById('vibRateVal'),
  vibDepthSlider: document.getElementById('vibDepthSlider'),
  vibDepthVal: document.getElementById('vibDepthVal'),

  chartGroupSel: document.getElementById('chartGroupSel'),
  axisScaleRow: document.getElementById('axisScaleRow'),
  axisScaleSel: document.getElementById('axisScaleSel'),
  targetVowelSel: document.getElementById('targetVowelSel'),
  showSensChk: document.getElementById('showSensChk'),
  showCardinalChk: document.getElementById('showCardinalChk'),
  selectedVowelNote: document.getElementById('selectedVowelNote'),

  sourcesBtn: document.getElementById('sourcesBtn'),
  sourcesDialog: document.getElementById('sourcesDialog'),
  closeSourcesBtn: document.getElementById('closeSourcesBtn'),
  sourcesContent: document.getElementById('sourcesContent'),
};

const sliderInputs = new Map();
const sliderValEls = new Map();
let sensTimer = null;
let resizeRafId = null;
let dprMediaQuery = null;
let choirMsgTimer = null;

// A/B スナップショットキャッシュ
const abSnapshotCache = {
  A: { slot: null, voiceType: null, includeRadiation: null, radiationModel: null, snap: null },
  B: { slot: null, voiceType: null, includeRadiation: null, radiationModel: null, snap: null },
};

function formatSigned(v) {
  const rounded = Math.abs(v) < 0.005 ? 0 : v;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(2)}`;
}

function shortVowelLabel(v) {
  if (!v) return '--';
  if (typeof v.shortLabel === 'string' && v.shortLabel) return v.shortLabel;
  if (v.group === 'japanese') {
    return v.displayLabel.split(' ')[0];
  }
  return v.displayLabel;
}

function applyParamPatch(patch) {
  state.params = normalizeParams({ ...state.params, ...patch });
}

function getEffectiveF0() {
  const va = state.voiceAnalysis;
  const repF0 = va && va.ok && va.representative ? va.representative.f0 : null;
  if (state.useVoiceF0 && Number.isFinite(repF0) && repF0 > 0) {
    const voice = VOICE_TYPES[state.voiceType] || VOICE_TYPES.male;
    const clamped = clamp(repF0, voice.f0Min, voice.f0Max);
    return { f0: clamped, rawVoiceF0: repF0, source: 'voice' };
  }
  return { f0: state.f0, rawVoiceF0: null, source: 'slider' };
}

function updateVoiceF0Banner() {
  if (!el.voiceF0BadgeRow || !el.voiceF0BadgeText) return;
  const eff = getEffectiveF0();
  if (eff.source === 'voice') {
    const usedHz = Math.round(eff.f0);
    const rawHz = Math.round(eff.rawVoiceF0);
    el.voiceF0BadgeText.textContent = usedHz === rawHz
      ? `録音の音高 ${usedHz} Hz を使用中`
      : `録音の音高 ${usedHz} Hz を使用中（録音 ${rawHz} Hz を声種範囲に調整）`;
    el.voiceF0BadgeRow.classList.remove('hidden');
  } else {
    el.voiceF0BadgeText.textContent = '';
    el.voiceF0BadgeRow.classList.add('hidden');
  }
}

function isChoralAlphaMode(mode = state.singingMode) {
  return mode === 'ja_choral' || mode === 'it_latin';
}

function getTargetLarynxHeightForMode(voiceType = state.voiceType) {
  if (!isChoralAlphaMode()) return null;
  return larynxHeightForAlpha(state.singingOptions.alpha, voiceType);
}

function getCurrentSingingOptions() {
  return {
    alpha: state.singingOptions.alpha,
    wU: state.singingOptions.wU,
    choirTargets: state.choirTargets,
  };
}

function getModeTargetsList() {
  return getSingingModeTargets(state.singingMode, state.voiceType, getCurrentSingingOptions());
}

function getActiveTarget() {
  if (!state.targetVowelId) return null;
  const { f0 } = getEffectiveF0();
  return resolveSingingTarget(
    state.singingMode,
    state.targetVowelId,
    state.voiceType,
    f0,
    getCurrentSingingOptions()
  );
}

function getNearestGroupFilter() {
  if (state.chartGroup !== 'mode') return state.chartGroup;
  if (state.singingMode === 'ja_speech' || state.singingMode === 'ja_choral') return 'japanese';
  if (state.singingMode === 'it_latin') return 'choral';
  return 'all';
}

function blendVowelFourParams(a, b, t, larynxHeight) {
  const u = clamp(t, 0, 1);
  return normalizeParams({
    jawOpen: (1 - u) * a.jawOpen + u * b.jawOpen,
    tongueFrontBack: (1 - u) * a.tongueFrontBack + u * b.tongueFrontBack,
    tongueHeight: (1 - u) * a.tongueHeight + u * b.tongueHeight,
    lipRound: (1 - u) * a.lipRound + u * b.lipRound,
    larynxHeight,
    epilarynxNarrow: 0,
  });
}

function getChoralAlphaPreset(vowelId, voiceType) {
  const alpha = clamp(state.singingOptions.alpha, 0.75, 1.05);
  const targetLarynx = larynxHeightForAlpha(alpha, voiceType);
  const defaultAlpha = SINGING_DEFAULTS.alpha;
  const defaultLarynx = larynxHeightForAlpha(defaultAlpha, voiceType);

  const choirBase = getChoirPresetParams(state.presets, voiceType, vowelId, defaultLarynx);
  if (Math.abs(alpha - defaultAlpha) < 1e-6) {
    return choirBase;
  }
  if (alpha > defaultAlpha && alpha <= 1.0) {
    const speechBase = getPresetParams(state.presets, voiceType, vowelId);
    const t = (1 - alpha) / (1 - defaultAlpha);
    return blendVowelFourParams(speechBase, choirBase, t, targetLarynx);
  }
  return normalizeParams({
    ...choirBase,
    larynxHeight: targetLarynx,
    epilarynxNarrow: 0,
  });
}

function getParamsForVowelInMode(vowelId, voiceType = state.voiceType) {
  if (state.singingMode === 'choir') {
    const saved = state.choirTargets && state.choirTargets[voiceType] && state.choirTargets[voiceType][vowelId];
    if (saved && saved.params) {
      return normalizeParams(saved.params);
    }
  }
  if (isChoralAlphaMode()) {
    const alpha = clamp(state.singingOptions.alpha, 0.75, 1.05);
    const targetLarynx = larynxHeightForAlpha(alpha, voiceType);

    if (state.singingMode === 'ja_choral' && vowelId === 'ja_u') {
      const w = clamp(state.singingOptions.wU, 0, 1);
      const defaultW = SINGING_DEFAULTS.wU;
      const defaultLarynx = larynxHeightForAlpha(SINGING_DEFAULTS.alpha, voiceType);
      const hasChoirJaU = Boolean(
        state.presets && state.presets.choir && state.presets.choir[voiceType] && state.presets.choir[voiceType].ja_u
      );
      if (!hasChoirJaU) {
        const speechJaU = getPresetParams(state.presets, voiceType, 'ja_u');
        const speechIpaU = getPresetParams(state.presets, voiceType, 'ipa_u');
        return blendVowelFourParams(speechJaU, speechIpaU, w, targetLarynx);
      }
      const choirJaU = getChoirPresetParams(state.presets, voiceType, 'ja_u', defaultLarynx);
      if (Math.abs(w - defaultW) < 1e-6) {
        return normalizeParams({
          ...choirJaU,
          larynxHeight: targetLarynx,
          epilarynxNarrow: 0,
        });
      }
      if (w < defaultW) {
        const speechJaU = getPresetParams(state.presets, voiceType, 'ja_u');
        return blendVowelFourParams(speechJaU, choirJaU, w / defaultW, targetLarynx);
      }
      const choirIpaU = getChoirPresetParams(state.presets, voiceType, 'ipa_u', defaultLarynx);
      return blendVowelFourParams(choirJaU, choirIpaU, (w - defaultW) / (1 - defaultW), targetLarynx);
    }

    return getChoralAlphaPreset(vowelId, voiceType);
  }
  return getPresetParams(state.presets, voiceType, vowelId);
}

function getTargetLipRound(activeTarget, voiceType = state.voiceType) {
  if (!activeTarget) return null;
  if (activeTarget.isChoirTarget && activeTarget.params) {
    return extractLipRound(activeTarget.params);
  }
  const targetParams = getParamsForVowelInMode(activeTarget.id, voiceType);
  return targetParams ? extractLipRound(targetParams) : null;
}

function getSaveChoirVowelId() {
  if (state.targetVowelId && getVowelById(state.targetVowelId)) {
    return state.targetVowelId;
  }
  const curF1 = state.formants[0] ? state.formants[0].freq : null;
  const curF2 = state.formants[1] ? state.formants[1].freq : null;
  if (Number.isFinite(curF1) && Number.isFinite(curF2)) {
    const near = findNearestVowel(curF1, curF2, state.voiceType, getNearestGroupFilter());
    if (near && near.vowel) return near.vowel.id;
  }
  return 'ja_a';
}

function showChoirStatusMessage(msg, autoHideMs = 4200) {
  if (!el.choirStatusMsg) return;
  if (choirMsgTimer) {
    clearTimeout(choirMsgTimer);
    choirMsgTimer = null;
  }
  if (!msg) {
    el.choirStatusMsg.textContent = '';
    el.choirStatusMsg.classList.add('hidden');
    return;
  }
  el.choirStatusMsg.textContent = msg;
  el.choirStatusMsg.classList.remove('hidden');
  if (autoHideMs > 0) {
    choirMsgTimer = setTimeout(() => {
      choirMsgTimer = null;
      if (el.choirStatusMsg) el.choirStatusMsg.classList.add('hidden');
    }, autoHideMs);
  }
}

function syncPlayButton(playing) {
  if (!el.playBtn) return;
  el.playBtn.classList.toggle('playing', playing);
  el.playBtn.setAttribute('aria-pressed', String(playing));
  if (el.playBtnIcon) el.playBtnIcon.textContent = playing ? '■' : '▶';
  if (el.playBtnText) el.playBtnText.textContent = playing ? '停止' : '再生';
}

function setVoiceDrawerOpen(open) {
  state.voiceDrawerOpen = Boolean(open);
  if (el.voiceDrawer) {
    el.voiceDrawer.classList.toggle('hidden', !state.voiceDrawerOpen);
  }
  if (el.voiceToggleBtn) {
    el.voiceToggleBtn.setAttribute('aria-expanded', String(state.voiceDrawerOpen));
    el.voiceToggleBtn.classList.toggle('is-active', state.voiceDrawerOpen && !state.isRecording);
  }
}

function syncResonanceUI() {
  const larynx = clamp(state.params.larynxHeight || 0, -1, 0);
  if (el.larynxSlider) {
    el.larynxSlider.value = String(-larynx);
  }
  if (el.larynxStateText) {
    if (larynx <= -0.55) el.larynxStateText.textContent = '低め';
    else if (larynx <= -0.15) el.larynxStateText.textContent = 'やや低め';
    else el.larynxStateText.textContent = 'ふつう';
  }

  const epi = state.params.epilarynxNarrow || 0;
  if (el.resonanceSlider) {
    el.resonanceSlider.value = String(epi);
  }
  if (el.resonanceStateText) {
    if (epi >= 0.25) el.resonanceStateText.textContent = '強め';
    else if (epi <= -0.25) el.resonanceStateText.textContent = '広め';
    else el.resonanceStateText.textContent = '標準';
  }
}

function buildSlidersUI() {
  if (!el.articulatorSliders) return;
  el.articulatorSliders.innerHTML = '';
  for (const spec of UI_PARAM_SPECS) {
    const row = document.createElement('div');
    row.className = 'slider-row';

    const head = document.createElement('div');
    head.className = 'slider-head';

    const nameBtn = document.createElement('button');
    nameBtn.type = 'button';
    nameBtn.className = 'slider-name-btn';
    nameBtn.title = 'タップで 0 に戻す';
    nameBtn.textContent = spec.label;
    nameBtn.addEventListener('click', () => {
      applyParamPatch({ [spec.key]: 0 });
      state.activePresetId = '';
      state.activeSlot = null;
      syncSliderInputsFromState();
      updatePresetChipHighlights();
      recomputeAndRender({ immediateAudio: true, trackContinuity: true });
    });

    const valSpan = document.createElement('span');
    valSpan.className = 'mono val-text';
    valSpan.textContent = '0.00';

    head.appendChild(nameBtn);
    head.appendChild(valSpan);

    const input = document.createElement('input');
    input.type = 'range';
    if (spec.invertedSlider) {
      input.min = '0';
      input.max = '1';
      input.step = '0.01';
      input.value = '0';
    } else {
      input.min = String(spec.min ?? -1);
      input.max = String(spec.max ?? 1);
      input.step = '0.01';
      input.value = '0';
    }
    input.setAttribute('aria-label', spec.label);
    input.addEventListener('input', () => {
      const rawVal = Number(input.value);
      const paramVal = spec.invertedSlider ? (rawVal === 0 ? 0 : -rawVal) : rawVal;
      applyParamPatch({ [spec.key]: paramVal });
      state.activePresetId = '';
      state.activeSlot = null;
      valSpan.textContent = formatSigned(state.params[spec.key]);
      if (spec.key === 'larynxHeight' || spec.key === 'epilarynxNarrow') syncResonanceUI();
      updatePresetChipHighlights();
      recomputeAndRender({ deferSensitivity: true, trackContinuity: true });
    });
    input.addEventListener('change', () => {
      recomputeAndRender({ immediateAudio: true, trackContinuity: true });
    });

    const ends = document.createElement('div');
    ends.className = 'slider-ends';
    ends.innerHTML = `<span>${spec.lowLabel}</span><span>${spec.highLabel}</span>`;

    row.appendChild(head);
    row.appendChild(input);
    row.appendChild(ends);
    el.articulatorSliders.appendChild(row);

    sliderInputs.set(spec.key, input);
    sliderValEls.set(spec.key, valSpan);
  }
}

function syncSliderInputsFromState() {
  for (const spec of UI_PARAM_SPECS) {
    const val = state.params[spec.key] || 0;
    const inp = sliderInputs.get(spec.key);
    const out = sliderValEls.get(spec.key);
    if (inp) {
      inp.value = spec.invertedSlider ? String(clamp(-val, 0, 1)) : String(val);
    }
    if (out) out.textContent = formatSigned(val);
  }
  syncResonanceUI();
}

function syncSingingOptionSliders() {
  const a = state.singingOptions.alpha;
  const w = state.singingOptions.wU;
  if (el.alphaSlider) el.alphaSlider.value = String(a);
  if (el.alphaValText) el.alphaValText.textContent = a.toFixed(2);
  if (el.wuSlider) el.wuSlider.value = String(w);
  if (el.wuValText) el.wuValText.textContent = w.toFixed(2);
}

function updateSingingModeUI() {
  document.querySelectorAll('[data-singing-mode]').forEach((btn) => {
    const active = btn.dataset.singingMode === state.singingMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  const aStr = state.singingOptions.alpha.toFixed(2);
  const wStr = state.singingOptions.wU.toFixed(2);
  const choirCounts = countChoirTargets(state.choirTargets);
  const voiceChoirCount = state.voiceType === 'female' ? choirCounts.female : choirCounts.male;

  if (el.singingModeNote) {
    if (state.singingMode === 'ja_choral') {
      el.singingModeNote.textContent = `目安（設計値）：喉頭低下 α=${aStr}・「う」円唇 w_u=${wStr}（詳細で変更可）`;
    } else if (state.singingMode === 'ja_speech') {
      el.singingModeNote.textContent = '日本語の話し声基準（Yazawa & Kondo 2019）';
    } else if (state.singingMode === 'it_latin') {
      el.singingModeNote.textContent = `伊 [i e ɛ a ɔ u]・羅 [i ɛ a ɔ u]（目安 α=${aStr}・独・英の実測値で代用・[o]は一次出典未確認のため非表示）`;
    } else if (state.singingMode === 'choir') {
      el.singingModeNote.textContent = voiceChoirCount > 0
        ? `保存した団の目標（${VOICE_TYPES[state.voiceType].label} ${voiceChoirCount}件・端末内に保存）`
        : 'まだ保存がありません。形を作って下のボタンで保存してください。';
    }
  }

  if (el.saveChoirTargetBtn) {
    const saveId = getSaveChoirVowelId();
    const saveVowel = getVowelById(saveId);
    const saveLbl = saveVowel ? shortVowelLabel(saveVowel) : '';
    el.saveChoirTargetBtn.textContent = saveLbl
      ? `この形を「${saveLbl}」の団目標に保存`
      : 'この形を団の目標に保存';
  }

  if (el.copyChoirLinkBtn) {
    el.copyChoirLinkBtn.classList.toggle('hidden', choirCounts.total === 0);
  }

  if (el.deleteChoirTargetBtn) {
    const canDelete = state.singingMode === 'choir'
      && Boolean(state.targetVowelId)
      && Boolean(state.choirTargets[state.voiceType] && state.choirTargets[state.voiceType][state.targetVowelId]);
    el.deleteChoirTargetBtn.classList.toggle('hidden', !canDelete);
  }
}

function buildPresetChips() {
  if (!el.vowelChipBar) return;
  el.vowelChipBar.innerHTML = '';

  const targets = getModeTargetsList();
  if (!targets.length) {
    const empty = document.createElement('span');
    empty.className = 'chip-empty';
    empty.textContent = state.singingMode === 'choir'
      ? '団の目標はまだ保存されていません'
      : '表示できる母音がありません';
    el.vowelChipBar.appendChild(empty);
    updateSingingModeUI();
    return;
  }

  for (const item of targets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vowel-chip';
    btn.dataset.vowelId = item.id;
    btn.dataset.vowelName = `${item.nameJa} ${item.shortLabel}`;
    btn.setAttribute('aria-pressed', 'false');

    const markSpan = document.createElement('span');
    markSpan.className = 'chip-mark hidden';
    markSpan.setAttribute('aria-hidden', 'true');
    const labelSpan = document.createElement('span');
    labelSpan.className = 'chip-label';
    labelSpan.textContent = item.shortLabel;
    btn.appendChild(markSpan);
    btn.appendChild(labelSpan);

    btn.title = `${item.nameJa}（タップで目標・もう一度または長押しで読込）`;

    let longPressTimer = null;
    let longPressTriggered = false;
    let downX = 0;
    let downY = 0;

    const cancelLongPress = () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    btn.addEventListener('pointerdown', (ev) => {
      if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
      longPressTriggered = false;
      downX = ev.clientX;
      downY = ev.clientY;
      cancelLongPress();
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        longPressTriggered = true;
        applyVowelPreset(item.id);
      }, CHIP_LONG_PRESS_MS);
    });

    btn.addEventListener('pointermove', (ev) => {
      if (!longPressTimer) return;
      if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 10) {
        cancelLongPress();
      }
    });

    btn.addEventListener('pointerup', cancelLongPress);
    btn.addEventListener('pointercancel', cancelLongPress);
    btn.addEventListener('pointerleave', cancelLongPress);

    btn.addEventListener('click', () => {
      if (longPressTriggered) {
        longPressTriggered = false;
        return;
      }
      handleVowelChipTap(item.id);
    });

    el.vowelChipBar.appendChild(btn);
  }
  updatePresetChipHighlights();
  updateSingingModeUI();
}

/**
 * 母音チップまたは母音図記号タップ時の統一動作:
 * 1回目タップで目標設定、すでに目標ならその形を読み込む。
 */
function handleVowelChipTap(vowelId) {
  const list = getModeTargetsList();
  const inMode = list.some((t) => t.id === vowelId);
  if (!inMode) {
    applyVowelPreset(vowelId);
    return;
  }
  if (state.targetVowelId === vowelId) {
    applyVowelPreset(vowelId);
  } else {
    setTargetVowel(vowelId);
  }
}

function setTargetVowel(vowelId) {
  const list = getModeTargetsList();
  const valid = vowelId && list.some((t) => t.id === vowelId) ? vowelId : '';
  state.targetVowelId = valid;
  if (el.targetVowelSel) {
    el.targetVowelSel.value = valid;
  }

  // 比較中または音声推定済みで目標を選んだ場合は B（目標）を自動更新
  if (valid && (state.showAB || (state.voiceAnalysis && state.voiceAnalysis.ok))) {
    if (populateSlotBFromTargetVowel(valid) && state.voiceAnalysis && state.voiceAnalysis.ok) {
      state.showAB = true;
    }
  }

  updatePresetChipHighlights();
  updateSingingModeUI();
  updateCompareUI();
  recomputeAndRender();
}

function updatePresetChipHighlights() {
  const chips = document.querySelectorAll('.vowel-chip');
  for (const chip of chips) {
    const id = chip.dataset.vowelId;
    const isLoaded = id === state.activePresetId;
    const isTarget = id === state.targetVowelId;
    chip.classList.toggle('is-loaded', isLoaded);
    chip.classList.toggle('is-target', isTarget);
    chip.setAttribute('aria-pressed', String(isLoaded || isTarget));

    const markEl = chip.querySelector('.chip-mark');
    if (markEl) {
      const mark = isTarget && isLoaded ? '◎✓' : isTarget ? '◎' : isLoaded ? '✓' : '';
      markEl.textContent = mark;
      markEl.classList.toggle('hidden', !mark);
    }

    const baseName = chip.dataset.vowelName || chip.textContent;
    const stateTags = [];
    if (isTarget) stateTags.push('目標');
    if (isLoaded) stateTags.push('読込中');
    chip.setAttribute(
      'aria-label',
      stateTags.length ? `${baseName}（${stateTags.join('・')}）` : baseName
    );
  }
}

function buildTargetSelect() {
  if (!el.targetVowelSel) return;
  const prev = state.targetVowelId;
  const targets = getModeTargetsList();
  el.targetVowelSel.innerHTML = '<option value="">なし</option>';

  for (const item of targets) {
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = `${item.displayLabel} (${Math.round(item.f1Base)}/${Math.round(item.f2Base)} Hz)`;
    el.targetVowelSel.appendChild(opt);
  }

  if (prev && targets.some((t) => t.id === prev)) {
    state.targetVowelId = prev;
    el.targetVowelSel.value = prev;
  } else {
    state.targetVowelId = '';
    el.targetVowelSel.value = '';
  }
}

function applyVowelPreset(vowelId) {
  const v = getVowelById(vowelId);
  const inChoir = state.singingMode === 'choir'
    && Boolean(state.choirTargets[state.voiceType] && state.choirTargets[state.voiceType][vowelId]);
  if (!v && !inChoir) return;

  state.params = getParamsForVowelInMode(vowelId, state.voiceType);
  state.activePresetId = vowelId;
  state.activeSlot = null;
  syncSliderInputsFromState();
  updateSelectedVowelNote(v, vowelId);
  updatePresetChipHighlights();
  recomputeAndRender({ immediateAudio: true, trackContinuity: false });
}

function updateSelectedVowelNote(v, vowelId = null) {
  if (!el.selectedVowelNote) return;
  const id = vowelId || (v && v.id);
  const targetItem = id
    ? getModeTargetsList().find((t) => t.id === id)
    : null;

  if (targetItem) {
    if (targetItem.isChoirTarget) {
      el.selectedVowelNote.textContent =
        `団の目標 ${targetItem.shortLabel}：F1 ${Math.round(targetItem.f1Base)} / F2 ${Math.round(targetItem.f2Base)} Hz（保存値）`;
      return;
    }
    const src = targetItem.sourceId ? VOWEL_SOURCES[targetItem.sourceId] : null;
    const designTag = targetItem.isDesignAdjusted ? '・目安（設計値）' : '';
    const srcStr = src ? `（${src.shortLabel}${designTag}）` : '';
    el.selectedVowelNote.textContent =
      `${targetItem.displayLabel} ${targetItem.nameJa}：F1 ${Math.round(targetItem.f1Base)} / F2 ${Math.round(targetItem.f2Base)} Hz${srcStr}`;
    return;
  }

  if (!v) {
    el.selectedVowelNote.textContent = '';
    return;
  }
  const ref = v.formants[state.voiceType];
  if (ref) {
    const src = VOWEL_SOURCES[ref.sourceId];
    const f3Str = ref.f3 ? ` / F3 ${ref.f3} Hz` : '';
    el.selectedVowelNote.textContent =
      `${v.displayLabel} ${v.nameJa}：F1 ${ref.f1} / F2 ${ref.f2} Hz${f3Str}（${src.shortLabel}）`;
  } else {
    const reason = (v.missingReason && v.missingReason[state.voiceType]) || '公表基準値は未収録です。';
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

  state.useVoiceF0 = false;
  state.preVoiceF0 = null;
  state.f0 = keepRatio
    ? Math.max(voice.f0Min, Math.min(voice.f0Max, voice.f0Min + prevRatio * (voice.f0Max - voice.f0Min)))
    : voice.f0Default;
  el.f0Slider.value = String(state.f0.toFixed(1));
  updateF0Display();
}

function updateF0Display() {
  const { f0 } = getEffectiveF0();
  const txt = `${freqToNoteLabel(f0)} (${Math.round(f0)} Hz)`;
  if (el.f0ValText) el.f0ValText.textContent = txt;
  if (el.f0Readout) el.f0Readout.textContent = txt;
  updateVoiceF0Banner();
}

function evaluateSnapshot(slot, voiceType = state.voiceType) {
  if (!slot) return null;
  const vt = voiceType || state.voiceType;
  const params = normalizeParams(slot.params);
  const tract = computeVocalTract(params, vt);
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
    voiceType: vt,
  });
  return {
    tract,
    tf,
    formants,
    f1f2: formants[0] && formants[1] ? { f1: formants[0].freq, f2: formants[1].freq } : null,
  };
}

function getCachedSlotSnapshot(key, slot) {
  const entry = abSnapshotCache[key];
  if (!slot) {
    entry.slot = null;
    entry.snap = null;
    return null;
  }
  if (
    entry.slot === slot &&
    entry.voiceType === state.voiceType &&
    entry.includeRadiation === state.includeRadiation &&
    entry.radiationModel === state.radiationModel
  ) {
    return entry.snap;
  }
  const snap = evaluateSnapshot(slot, state.voiceType);
  entry.slot = slot;
  entry.voiceType = state.voiceType;
  entry.includeRadiation = state.includeRadiation;
  entry.radiationModel = state.radiationModel;
  entry.snap = snap;
  return snap;
}

function clearABSnapshotCache() {
  for (const key of ['A', 'B']) {
    abSnapshotCache[key].slot = null;
    abSnapshotCache[key].snap = null;
  }
}

function rebindSlotToVoiceType(slot, voiceType) {
  if (!slot || slot.voiceType === voiceType) return slot;
  const voice = VOICE_TYPES[voiceType] || VOICE_TYPES.male;
  const params = normalizeParams(slot.params);
  const f0Clamped = Math.max(
    voice.f0Min,
    Math.min(voice.f0Max, Number.isFinite(slot.f0) ? slot.f0 : voice.f0Default)
  );
  const nextSlot = {
    ...slot,
    params,
    voiceType,
    f0: f0Clamped,
  };
  const snap = evaluateSnapshot(nextSlot, voiceType);
  if (snap && snap.f1f2) {
    const nearest = findNearestVowel(snap.f1f2.f1, snap.f1f2.f2, voiceType, 'all');
    if (nearest) {
      nextSlot.shortLabel = shortVowelLabel(nearest.vowel);
    }
  }
  return nextSlot;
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

  // 詳細パネル内の数値更新
  if (el.f1Val) el.f1Val.textContent = formants[0] ? `${Math.round(formants[0].freq)} Hz` : '--';
  if (el.f2Val) el.f2Val.textContent = formants[1] ? `${Math.round(formants[1].freq)} Hz` : '--';
  if (el.f3Val) el.f3Val.textContent = formants[2] ? `${Math.round(formants[2].freq)} Hz` : '--';
  if (el.f4Val) el.f4Val.textContent = formants[3] ? `${Math.round(formants[3].freq)} Hz` : '--';
  if (el.tractLenVal) el.tractLenVal.textContent = `${tract.totalLengthCm.toFixed(1)} cm`;
  if (el.lipAreaVal) el.lipAreaVal.textContent = `${tract.lipAreaCm2.toFixed(2)} cm²`;
  if (el.tractWarnChip) el.tractWarnChip.classList.toggle('hidden', !tract.hasConstrictionWarning);

  // 主画面の最寄り母音記号
  const curF1 = formants[0] ? formants[0].freq : null;
  const curF2 = formants[1] ? formants[1].freq : null;
  const nearest = (curF1 && curF2)
    ? findNearestVowel(curF1, curF2, state.voiceType, getNearestGroupFilter())
    : null;
  if (el.nearestVowelVal) {
    el.nearestVowelVal.textContent = nearest ? shortVowelLabel(nearest.vowel) : '--';
  }

  // 音声更新（目標計算と同じ声種範囲に丸めた f0 を使う）
  if (synth.isPlaying) {
    const { f0: activeF0 } = getEffectiveF0();
    synth.update({
      sections: tract.sections,
      f0: activeF0,
      rd: state.rd,
      spectralTilt: state.spectralTilt,
      radiationModel: state.radiationModel,
    }, immediateAudio);
  }

  // 感度と助言の更新（ドラッグ中は aria-live の助言を更新せず、終了時だけ更新する）
  if (sensTimer) {
    clearTimeout(sensTimer);
    sensTimer = null;
  }
  const activeTarget = getActiveTarget();
  const needSens = state.showSensitivities || Boolean(activeTarget);
  if (deferSensitivity) {
    renderAllCanvases();
    if (state.showSensitivities && curF1 && curF2) {
      sensTimer = setTimeout(() => {
        sensTimer = null;
        runSensitivityOnly();
        renderChartOnly();
      }, 65);
    }
  } else if (needSens && curF1 && curF2) {
    runSensitivityOnly();
    updateCoachingUI();
    renderAllCanvases();
  } else {
    state.sensitivities = [];
    updateCoachingUI();
    renderAllCanvases();
  }

  updateSingingModeUI();
  updateCompareUI();
}

function runSensitivityOnly() {
  const curF1 = state.formants[0] ? state.formants[0].freq : null;
  const curF2 = state.formants[1] ? state.formants[1].freq : null;
  if (!curF1 || !curF2) {
    state.sensitivities = [];
    return;
  }
  state.sensitivities = computeFormantSensitivities(
    state.params,
    state.voiceType,
    { f1: curF1, f2: curF2 },
    {
      includeRadiation: state.includeRadiation,
      radiationModel: state.radiationModel,
      df: SPECTRUM_DF,
      baseDf: SPECTRUM_DF,
      includeLarynx: isChoralAlphaMode(),
    }
  );
}

function setAdvicePrimaryText(text) {
  if (el.advicePrimary && el.advicePrimary.textContent !== text) {
    el.advicePrimary.textContent = text;
  }
}

function setAdviceSecondaryText(text) {
  if (!el.adviceSecondary) return;
  if (text) {
    el.adviceSecondary.textContent = text;
    el.adviceSecondary.classList.remove('hidden');
  } else {
    el.adviceSecondary.textContent = '';
    el.adviceSecondary.classList.add('hidden');
  }
}

function setPitchAdviceNote(activeTarget) {
  if (!el.pitchAdviceNote) return;
  if (activeTarget && activeTarget.pitchAdjusted) {
    el.pitchAdviceNote.textContent = activeTarget.pitchCapped
      ? '音が高いので口を開けた母音を目標にしています（1100 Hz 超は追従停止）'
      : '音が高いので口を開けた母音を目標にしています';
    el.pitchAdviceNote.classList.remove('hidden');
  } else {
    el.pitchAdviceNote.textContent = '';
    el.pitchAdviceNote.classList.add('hidden');
  }
}

function evaluateInsideTargetEllipse(curF1, curF2, activeTarget) {
  if (!activeTarget || !Number.isFinite(curF1) || !Number.isFinite(curF2)) {
    state.ellipseTargetKey = '';
    state.isInsideTargetEllipse = false;
    return { inside: false, normalizedDist: Infinity, distBark: Infinity };
  }
  const key = `${state.singingMode}:${state.voiceType}:${activeTarget.id}:${Math.round(activeTarget.f1)}:${Math.round(activeTarget.f2)}`;
  const wasInside = state.ellipseTargetKey === key ? state.isInsideTargetEllipse : false;
  const check = isPointInTargetEllipse(
    { f1: curF1, f2: curF2 },
    activeTarget,
    { wasInside, exitScale: SINGING_DEFAULTS.ellipseExitScale }
  );
  state.ellipseTargetKey = key;
  state.isInsideTargetEllipse = check.inside;
  return check;
}

function updateCoachingUI() {
  const activeTarget = getActiveTarget();
  const curF1 = state.formants[0] ? state.formants[0].freq : null;
  const curF2 = state.formants[1] ? state.formants[1].freq : null;
  updateVoiceF0Banner();

  if (!activeTarget) {
    state.ellipseTargetKey = '';
    state.isInsideTargetEllipse = false;
    if (el.targetBadgeRow) el.targetBadgeRow.classList.add('hidden');
    setAdvicePrimaryText('下の母音を選ぶと近づけ方を表示します');
    setAdviceSecondaryText('');
    setPitchAdviceNote(null);
    return;
  }

  const targetLbl = activeTarget.shortLabel;
  if (el.targetBadgeRow) el.targetBadgeRow.classList.remove('hidden');
  if (el.targetBadgeText) el.targetBadgeText.textContent = `目標 ${targetLbl}`;
  setPitchAdviceNote(activeTarget);

  const curLipRound = extractLipRound(state.params);
  const targetLipRound = getTargetLipRound(activeTarget, state.voiceType);
  const lipMismatchMsg = getLipRoundMismatchMessage(curLipRound, targetLipRound);

  if (!curF1 || !curF2) {
    state.isInsideTargetEllipse = false;
    setAdvicePrimaryText('狭めを少し緩めてください');
    setAdviceSecondaryText(lipMismatchMsg || '');
    return;
  }

  const ellipseCheck = evaluateInsideTargetEllipse(curF1, curF2, activeTarget);
  if (ellipseCheck.inside) {
    setAdvicePrimaryText(`目標の範囲内です（${targetLbl}）`);
    setAdviceSecondaryText(lipMismatchMsg || '');
    return;
  }

  const rec = recommendAdjustments(
    { f1: curF1, f2: curF2 },
    activeTarget,
    state.sensitivities,
    {
      radiusF1Bark: activeTarget.radiusF1Bark,
      radiusF2Bark: activeTarget.radiusF2Bark,
      targetLarynxHeight: getTargetLarynxHeightForMode(state.voiceType),
    }
  );

  if (!rec.suggestions.length) {
    setAdvicePrimaryText('つまみではこれ以上近づけにくい位置です（模型の限界）');
    setAdviceSecondaryText(lipMismatchMsg || '');
    return;
  }

  setAdvicePrimaryText(rec.suggestions[0].instruction);
  if (lipMismatchMsg) {
    setAdviceSecondaryText(lipMismatchMsg);
  } else if (rec.suggestions[1]) {
    setAdviceSecondaryText(`次に：${rec.suggestions[1].instruction}`);
  } else {
    setAdviceSecondaryText('');
  }
}

function getABSnapshots() {
  if (!state.showAB) return { snapA: null, snapB: null };
  return {
    snapA: getCachedSlotSnapshot('A', state.slotA),
    snapB: getCachedSlotSnapshot('B', state.slotB),
  };
}

function renderTractOnly(preSnaps = null) {
  const { snapA, snapB } = preSnaps || getABSnapshots();
  state.tractRenderData = renderVocalTract(el.tractCanvas, state.tract, {
    tractA: snapA ? snapA.tract : null,
    tractB: snapB ? snapB.tract : null,
    showAB: state.showAB,
    showLabels: state.showTractLabels,
    activeHandleId: state.activeHandleId,
    focusedHandleId: state.focusedHandleId,
    showHandles: true,
  });
}

function renderSpectrumOnly(preSnaps = null) {
  if (!el.detailsPanel || !el.detailsPanel.open) return;
  const { snapA, snapB } = preSnaps || getABSnapshots();
  renderSpectrum(el.spectrumCanvas, state.tf, state.formants, {
    tfA: snapA ? snapA.tf : null,
    tfB: snapB ? snapB.tf : null,
    showAB: state.showAB,
    includeRadiation: state.includeRadiation,
  });
}

function loadChartModeFromStorage() {
  try {
    const saved = globalThis.localStorage && globalThis.localStorage.getItem(CHART_MODE_STORAGE_KEY);
    return saved === 'ipa' ? 'ipa' : 'f1f2';
  } catch {
    return 'f1f2';
  }
}

function saveChartModeToStorage(mode) {
  try {
    if (globalThis.localStorage) {
      globalThis.localStorage.setItem(CHART_MODE_STORAGE_KEY, mode);
    }
  } catch {
    // プライベートモード等で保存不可でも続行
  }
}

function updateChartModeUI() {
  const isIpa = state.chartMode === 'ipa';
  document.querySelectorAll('[data-chart-mode]').forEach((btn) => {
    const active = btn.dataset.chartMode === state.chartMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  if (el.ipaChartNote) {
    el.ipaChartNote.classList.toggle('hidden', !isIpa);
  }
  if (el.axisScaleSel) {
    el.axisScaleSel.disabled = isIpa;
  }
  if (el.axisScaleRow) {
    el.axisScaleRow.classList.toggle('is-disabled', isIpa);
    el.axisScaleRow.title = isIpa ? 'F1–F2 表示のときだけ変更できます' : '';
  }
  if (el.vowelChartCanvas) {
    el.vowelChartCanvas.setAttribute(
      'aria-label',
      isIpa
        ? 'IPA母音図。現在位置と目標母音を換算表示し、母音記号のタップで目標設定・読込ができます'
        : 'F1・F2母音図。現在位置と目標母音を表示し、母音記号のタップで目標設定・読込ができます'
    );
  }
}

function setChartMode(mode, persist = true) {
  const next = mode === 'ipa' ? 'ipa' : 'f1f2';
  if (state.chartMode === next) {
    updateChartModeUI();
    return;
  }
  state.chartMode = next;
  if (persist) {
    saveChartModeToStorage(next);
  }
  updateChartModeUI();
  renderChartOnly();
}

function renderChartOnly(preSnaps = null) {
  const { snapA, snapB } = preSnaps || getABSnapshots();
  const activeTarget = getActiveTarget();
  const curF1 = state.formants[0] ? state.formants[0].freq : null;
  const curF2 = state.formants[1] ? state.formants[1].freq : null;
  const va = state.voiceAnalysis;
  const ellipseCheck = (activeTarget && curF1 && curF2)
    ? evaluateInsideTargetEllipse(curF1, curF2, activeTarget)
    : null;

  const chartVowels = state.chartGroup === 'mode'
    ? getModeTargetsList()
    : getVowelsByGroup(state.chartGroup);

  const chartSensitivities = state.sensitivities.filter((s) => s.key !== 'larynxHeight');

  state.chartHitTargets = renderVowelChart(el.vowelChartCanvas, {
    chartMode: state.chartMode,
    vowels: chartVowels,
    cardinalVowels: CARDINAL_VOWELS,
    showCardinal: state.showCardinal,
    voiceType: state.voiceType,
    presets: state.presets,
    axisScale: state.axisScale,
    currentF1: curF1,
    currentF2: curF2,
    currentLipRound: extractLipRound(state.params),
    activeTarget,
    isInsideTarget: Boolean(ellipseCheck && ellipseCheck.inside),
    sensitivities: chartSensitivities,
    showSensitivities: state.showSensitivities,
    formantsA: snapA && snapA.f1f2
      ? { ...snapA.f1f2, lipRound: state.slotA ? extractLipRound(state.slotA.params) : 0 }
      : null,
    formantsB: snapB && snapB.f1f2
      ? { ...snapB.f1f2, lipRound: state.slotB ? extractLipRound(state.slotB.params) : 0 }
      : null,
    showAB: state.showAB,
    voiceTrajectory: va ? va.voicedFrames : null,
    voiceRepresentative: va && va.ok ? va.representative : null,
    voiceLipRound: state.voiceEstimatedLipRound,
  });
}

function renderAllCanvases() {
  const snaps = getABSnapshots();
  renderTractOnly(snaps);
  renderChartOnly(snaps);
  renderSpectrumOnly(snaps);
  if (state.voiceAnalysis && el.detailsPanel && el.detailsPanel.open) {
    renderVoiceMiniPlot(el.voiceWaveCanvas, state.voiceAnalysis);
  }
}

// --- A/B 比較（今 / 目標） ---
function captureCurrentSlot() {
  const params = normalizeParams(state.params);
  let f1 = state.formants[0] ? state.formants[0].freq : null;
  let f2 = state.formants[1] ? state.formants[1].freq : null;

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
  const shortLabel = nearest ? shortVowelLabel(nearest.vowel) : '';

  return {
    params,
    voiceType: state.voiceType,
    f0: state.f0,
    rd: state.rd,
    spectralTilt: state.spectralTilt,
    shortLabel,
  };
}

function populateSlotBFromTargetVowel(vowelId) {
  const list = getModeTargetsList();
  const targetItem = list.find((t) => t.id === vowelId);
  if (!targetItem) return false;
  const targetParams = getParamsForVowelInMode(vowelId, state.voiceType);
  state.slotB = {
    params: targetParams,
    voiceType: state.voiceType,
    f0: state.f0,
    rd: state.rd,
    spectralTilt: state.spectralTilt,
    shortLabel: targetItem.shortLabel,
    targetVowelId: vowelId,
  };
  return true;
}

function loadSlot(which) {
  const slot = which === 'A' ? state.slotA : state.slotB;
  if (!slot) return;
  if (slot.voiceType !== state.voiceType) {
    setVoiceType(slot.voiceType, false);
  }
  state.useVoiceF0 = false;
  state.preVoiceF0 = null;
  state.params = normalizeParams(slot.params);
  state.f0 = slot.f0;
  // 旧スナップショットに openQuotient のみある場合は無視して既定 Rd を使う
  state.rd = Number.isFinite(Number(slot.rd))
    ? clamp(Number(slot.rd), LF_RD_MIN, LF_RD_MAX)
    : LF_RD_DEFAULT;
  state.spectralTilt = slot.spectralTilt;
  state.activeSlot = which;
  state.activePresetId = '';

  el.f0Slider.value = String(state.f0.toFixed(1));
  if (el.rdSlider) el.rdSlider.value = String(state.rd);
  if (el.rdValText) el.rdValText.textContent = state.rd.toFixed(2);
  el.tiltSlider.value = String(state.spectralTilt);
  el.tiltValText.textContent = `${state.spectralTilt.toFixed(1)} dB/oct`;
  updateF0Display();
  syncSliderInputsFromState();
  updatePresetChipHighlights();
  recomputeAndRender({ immediateAudio: true, trackContinuity: false });
}

function updateCompareUI() {
  const hasA = Boolean(state.slotA);
  const hasB = Boolean(state.slotB);
  const activeTarget = getActiveTarget();
  const targetLbl = activeTarget ? activeTarget.shortLabel : '';

  if (el.saveNowBtn) {
    el.saveNowBtn.classList.toggle('is-saved', hasA);
  }
  if (el.saveNowBtnText) {
    el.saveNowBtnText.textContent = hasA
      ? (state.slotA.shortLabel ? `今を保存 (${state.slotA.shortLabel})` : '今を保存済')
      : '今を保存';
  }

  if (el.compareTargetBtn) {
    el.compareTargetBtn.classList.toggle('is-active', state.showAB);
    el.compareTargetBtn.setAttribute('aria-pressed', String(state.showAB));
  }
  if (el.compareTargetBtnText) {
    el.compareTargetBtnText.textContent = state.showAB
      ? '比較中'
      : targetLbl ? `${targetLbl} と比べる` : '目標と比べる';
  }

  if (el.abListenRow) {
    el.abListenRow.classList.toggle('hidden', !(hasA || hasB));
  }
  if (el.listenABtn) {
    el.listenABtn.disabled = !hasA;
    el.listenABtn.classList.toggle('active', state.activeSlot === 'A');
    el.listenABtn.textContent = hasA && state.slotA.shortLabel ? `A 今 (${state.slotA.shortLabel})` : 'A 今';
  }
  if (el.listenBBtn) {
    el.listenBBtn.disabled = !hasB;
    el.listenBBtn.classList.toggle('active', state.activeSlot === 'B');
    el.listenBBtn.textContent = hasB && state.slotB.shortLabel ? `B 目標 (${state.slotB.shortLabel})` : 'B 目標';
  }
}

function setSingingMode(mode) {
  if (state.singingMode === mode) return;
  state.singingMode = mode;

  const list = getModeTargetsList();
  if (!list.some((t) => t.id === state.targetVowelId)) {
    state.targetVowelId = list.length ? list[0].id : '';
  }

  buildPresetChips();
  buildTargetSelect();
  updateSingingModeUI();

  if (state.showAB && state.targetVowelId) {
    populateSlotBFromTargetVowel(state.targetVowelId);
  }
  recomputeAndRender({ immediateAudio: false, trackContinuity: false });
}

function setVoiceType(voiceType, keepPreset = true) {
  if (!VOICE_TYPES[voiceType]) return;
  state.voiceType = voiceType;
  document.querySelectorAll('[data-voice]').forEach((btn) => {
    const active = btn.dataset.voice === voiceType;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  configureF0ForVoice(voiceType, false);
  buildPresetChips();
  buildTargetSelect();
  if (!state.targetVowelId) {
    const list = getModeTargetsList();
    if (list.length) {
      state.targetVowelId = list[0].id;
      if (el.targetVowelSel) el.targetVowelSel.value = state.targetVowelId;
    }
  }
  if (keepPreset && state.activePresetId) {
    state.params = getParamsForVowelInMode(state.activePresetId, voiceType);
    syncSliderInputsFromState();
    updateSelectedVowelNote(getVowelById(state.activePresetId), state.activePresetId);
  }
  // 声種切替時は保存済み A/B を現在の声種で再計算して縮尺とフォルマントを揃える
  if (state.slotA) {
    state.slotA = rebindSlotToVoiceType(state.slotA, voiceType);
  }
  if (state.slotB) {
    const list = getModeTargetsList();
    if (state.slotB.targetVowelId && list.some((t) => t.id === state.slotB.targetVowelId)) {
      populateSlotBFromTargetVowel(state.slotB.targetVowelId);
    } else if (state.showAB && state.targetVowelId && list.some((t) => t.id === state.targetVowelId)) {
      populateSlotBFromTargetVowel(state.targetVowelId);
    } else {
      state.slotB = rebindSlotToVoiceType(state.slotB, voiceType);
    }
  } else if (state.showAB && state.targetVowelId) {
    populateSlotBFromTargetVowel(state.targetVowelId);
  }
  updateSingingModeUI();
  recomputeAndRender({ immediateAudio: true, trackContinuity: false });
}

// --- 団の目標（保存・削除・URL #hash 共有・取り込み確認） ---
function handleSaveChoirTarget() {
  let f1 = state.formants[0] ? state.formants[0].freq : null;
  let f2 = state.formants[1] ? state.formants[1].freq : null;
  if (!Number.isFinite(f1) || !Number.isFinite(f2)) {
    const snap = evaluateSnapshot({ params: state.params, voiceType: state.voiceType });
    if (snap && snap.f1f2) {
      f1 = snap.f1f2.f1;
      f2 = snap.f1f2.f2;
    }
  }
  if (!Number.isFinite(f1) || !Number.isFinite(f2)) {
    showChoirStatusMessage('フォルマントを検出できないため保存できません。狭めを緩めてください。');
    return;
  }

  const vowelId = getSaveChoirVowelId();
  const v = getVowelById(vowelId);
  const label = v ? shortVowelLabel(v) : vowelId;

  state.choirTargets = upsertChoirTarget(state.choirTargets, state.voiceType, vowelId, {
    f1,
    f2,
    params: normalizeParams(state.params),
  });
  const saved = saveChoirTargetsToStorage(state.choirTargets);

  if (state.singingMode === 'choir') {
    state.targetVowelId = vowelId;
    buildPresetChips();
    buildTargetSelect();
    recomputeAndRender();
  } else {
    updateSingingModeUI();
    renderChartOnly();
  }

  showChoirStatusMessage(
    saved.ok
      ? `「${label}」を団の目標（${VOICE_TYPES[state.voiceType].label}）に保存しました`
      : `「${label}」を団の目標に保存しました（端末保存が制限されているためこの画面のみ有効）`
  );
}

function handleDeleteChoirTarget() {
  if (state.singingMode !== 'choir' || !state.targetVowelId) return;
  const targetId = state.targetVowelId;
  const v = getVowelById(targetId);
  const label = v ? shortVowelLabel(v) : targetId;

  state.choirTargets = deleteChoirTarget(state.choirTargets, state.voiceType, targetId);
  const saved = saveChoirTargetsToStorage(state.choirTargets);

  const list = getModeTargetsList();
  state.targetVowelId = list.length ? list[0].id : '';
  buildPresetChips();
  buildTargetSelect();
  recomputeAndRender();
  showChoirStatusMessage(
    saved.ok
      ? `「${label}」を団の目標から削除しました`
      : `「${label}」を団の目標から削除しました（端末保存が制限されているためこの画面のみ有効）`
  );
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback へ
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return Boolean(ok);
  } catch {
    return false;
  }
}

async function handleCopyChoirLink() {
  const hashPart = encodeChoirTargetsHash(state.choirTargets);
  if (!hashPart) {
    showChoirStatusMessage('保存された団の目標がありません');
    return;
  }
  const baseUrl = (window.location.origin && window.location.origin !== 'null')
    ? `${window.location.origin}${window.location.pathname}`
    : window.location.href.split('#')[0].split('?')[0];
  const shareUrl = `${baseUrl}#${hashPart}`;
  const copied = await copyTextToClipboard(shareUrl);
  if (copied) {
    showChoirStatusMessage(`団の目標の共有リンクをコピーしました（hash ${hashPart.length}文字）`);
  } else {
    showChoirStatusMessage(`コピーに失敗しました。URL: ${shareUrl}`, 0);
  }
}

function clearLocationHashSilently() {
  try {
    if (window.location.hash && typeof window.history?.replaceState === 'function') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  } catch {
    // file:// 等で失敗しても続行
  }
}

function showChoirImportBanner(decoded) {
  if (!el.choirImportBanner || !el.choirImportText) return;
  const counts = countChoirTargets(decoded);
  if (counts.total === 0) {
    el.choirImportBanner.classList.add('hidden');
    state.pendingChoirImport = null;
    return;
  }
  state.pendingChoirImport = decoded;
  const parts = [];
  if (counts.male > 0) parts.push(`男声 ${counts.male}件`);
  if (counts.female > 0) parts.push(`女声 ${counts.female}件`);

  const conflicts = findChoirTargetConflicts(state.choirTargets, decoded);
  if (conflicts.total > 0) {
    const conflictParts = [];
    if (conflicts.male.length > 0) {
      conflictParts.push(`男声 ${conflicts.male.map((c) => c.shortLabel).join('・')}`);
    }
    if (conflicts.female.length > 0) {
      conflictParts.push(`女声 ${conflicts.female.map((c) => c.shortLabel).join('・')}`);
    }
    el.choirImportText.textContent =
      `共有された団の目標（${parts.join('・')}）。上書き対象：${conflictParts.join(' / ')}`;
    if (el.confirmChoirImportBtn) {
      el.confirmChoirImportBtn.textContent = '上書きして取り込む';
    }
    if (el.confirmChoirImportAddOnlyBtn) {
      const hasNewEntries = counts.total > conflicts.total;
      el.confirmChoirImportAddOnlyBtn.classList.remove('hidden');
      el.confirmChoirImportAddOnlyBtn.disabled = !hasNewEntries;
      el.confirmChoirImportAddOnlyBtn.title = hasNewEntries ? '' : '新規追加できる母音がありません';
    }
  } else {
    el.choirImportText.textContent = `共有された団の目標（${parts.join('・')}）があります。取り込みますか？`;
    if (el.confirmChoirImportBtn) {
      el.confirmChoirImportBtn.textContent = '取り込む';
    }
    if (el.confirmChoirImportAddOnlyBtn) {
      el.confirmChoirImportAddOnlyBtn.classList.add('hidden');
      el.confirmChoirImportAddOnlyBtn.disabled = false;
    }
  }
  el.choirImportBanner.classList.remove('hidden');
}

function checkUrlHashForChoirTargets() {
  const decoded = decodeChoirTargetsHash(window.location.hash || '');
  if (decoded && countChoirTargets(decoded).total > 0) {
    showChoirImportBanner(decoded);
  }
}

function confirmChoirImport(mode = 'overwrite') {
  if (!state.pendingChoirImport) return;
  const incoming = state.pendingChoirImport;
  const incomingCounts = countChoirTargets(incoming);
  const beforeCounts = countChoirTargets(state.choirTargets);
  const importMode = mode === 'add_only' ? 'add_only' : 'overwrite';
  state.choirTargets = mergeChoirTargets(state.choirTargets, incoming, { mode: importMode });
  const afterCounts = countChoirTargets(state.choirTargets);
  const addedCount = Math.max(0, afterCounts.total - beforeCounts.total);
  const saved = saveChoirTargetsToStorage(state.choirTargets);
  state.pendingChoirImport = null;

  if (el.choirImportBanner) el.choirImportBanner.classList.add('hidden');
  clearLocationHashSilently();

  // 取り込んだ声種が現在の声種と異なる場合（片側のみ）はその声種へ切替
  if (incomingCounts[state.voiceType] === 0) {
    const other = state.voiceType === 'male' ? 'female' : 'male';
    if (incomingCounts[other] > 0) {
      setVoiceType(other, false);
    }
  }

  state.singingMode = 'choir';
  const list = getModeTargetsList();
  state.targetVowelId = list.length ? list[0].id : '';
  buildPresetChips();
  buildTargetSelect();
  recomputeAndRender();

  const baseMsg = importMode === 'add_only'
    ? `団の目標（新規 ${addedCount}件）を追加しました`
    : `団の目標（${incomingCounts.total}件）を取り込みました`;
  showChoirStatusMessage(
    saved.ok
      ? baseMsg
      : `${baseMsg}（端末保存が制限されているためこの画面のみ有効）`
  );
}

function cancelChoirImport() {
  state.pendingChoirImport = null;
  if (el.choirImportBanner) el.choirImportBanner.classList.add('hidden');
  clearLocationHashSilently();
}

function renderSourcesDialogContent() {
  const sourceItems = Object.values(VOWEL_SOURCES)
    .map((s) => `<li><strong>${s.shortLabel}</strong>: ${s.citation}<br><span class="muted-text">${s.note}</span></li>`)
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
      <li><strong>声門音源（LF モデル・Rd パラメータ化）</strong>: Fant, G., Liljencrants, J. &amp; Lin, Q. (1985). A four-parameter model of glottal flow. <em>STL-QPSR</em> 26(4), 1–13; Fant, G. (1995). The LF-model revisited. Transformations and frequency domain analysis. <em>STL-QPSR</em> 36(2-3), 119–156.</li>
      <li><strong>Bark 尺度</strong>: Traunmüller, H. (1990). Analytical expressions for the tonotopic sensory scale. <em>JASA</em> 88(1), 97–100.</li>
      <li><strong>歌唱フォルマント（喉頭管狭め）</strong>: Sundberg, J. (1974). Articulatory interpretation of the "singing formant". <em>JASA</em> 55(4), 838–844.</li>
      <li><strong>歌の目標母音・音高追従</strong>: 喉頭低下による声道伸長（Sundberg &amp; Nordström 1976; Story, Titze &amp; Hoffman 1996）、日本語「う」の非円唇性（Okada 1999）、高音域の R1:f0 チューニングと上限（Joliveau, Smith &amp; Wolfe 2004a, 2004b; Titze 2008; Garnier et al. 2010）、合唱における F1・F2 の統一（Ternström &amp; Sundberg 1989; Ternström 2003）。なお α=0.96、w_u=0.70、k=1.08、τ=50 Hz、基本許容半径 0.35 Bark は設計値（目安）であり、「伊・羅」モードの基準フォルマントは独（SS2006）・英（PB1952）の実測値で代用しています。</li>
      <li><strong>音声解析・逆推定</strong>: YIN 法（de Cheveigné &amp; Kawahara 2002）による基本周波数 f0 推定、自己相関法 LPC によるフォルマント抽出、および4パラメータ正則化付き Nelder-Mead 法による声道逆推定。</li>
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
  if (el.recordVoiceBtn) el.recordVoiceBtn.disabled = true;
  if (el.micReasonText) {
    el.micReasonText.textContent = reason;
    el.micReasonText.classList.remove('hidden');
  }
}

function clearMicDisabled() {
  if (el.recordVoiceBtn) el.recordVoiceBtn.disabled = false;
  if (el.micReasonText) {
    el.micReasonText.textContent = '';
    el.micReasonText.classList.add('hidden');
  }
}

function initMicAvailability() {
  if (!el.recordVoiceBtn) return;

  if (window.isSecureContext === false) {
    setMicDisabled('HTTPS 環境でのみマイク録音を使えます。音声ファイル読込は利用できます。');
    return;
  }

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    setMicDisabled('このブラウザはマイク録音に対応していません。音声ファイルから読み込んでください。');
    return;
  }

  const inIframe = (() => {
    try { return window.self !== window.top; } catch { return true; }
  })();

  const policy = document.permissionsPolicy || document.featurePolicy;
  if (policy && typeof policy.allowsFeature === 'function') {
    try {
      if (!policy.allowsFeature('microphone')) {
        setMicDisabled(
          inIframe
            ? '埋め込み表示ではマイクが許可されていません。音声ファイルから読み込んでください。'
            : 'このページの権限設定によりマイク利用が制限されています。音声ファイルをお試しください。'
        );
        return;
      }
    } catch {
      // 実行時判定へ委ねる
    }
  }

  if (navigator.permissions && typeof navigator.permissions.query === 'function') {
    navigator.permissions.query({ name: 'microphone' }).then((status) => {
      const applyPerm = () => {
        if (status.state === 'denied') {
          setMicDisabled('マイクの使用が拒否されています。ブラウザ設定で許可するか、音声ファイルを読み込んでください。');
        } else {
          clearMicDisabled();
        }
      };
      applyPerm();
      status.onchange = applyPerm;
    }).catch(() => {});
  }
}

function syncRecordButton(recording) {
  if (el.recordVoiceBtn) el.recordVoiceBtn.classList.toggle('recording', recording);
  if (el.recordBtnIcon) el.recordBtnIcon.textContent = recording ? '■' : '●';
  if (el.recordBtnText) el.recordBtnText.textContent = recording ? '録音停止' : 'マイク録音';
  if (el.recordTimerText) el.recordTimerText.classList.toggle('hidden', !recording);

  if (el.voiceToggleBtn) {
    el.voiceToggleBtn.classList.toggle('recording', recording);
    el.voiceToggleBtn.classList.toggle('is-active', !recording && state.voiceDrawerOpen);
  }
  if (el.voiceBtnIcon) el.voiceBtnIcon.textContent = recording ? '■' : '●';
  if (el.voiceBtnText) el.voiceBtnText.textContent = recording ? '停止' : '録音';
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

function handleMicError(err, inIframe) {
  const name = err && err.name ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    setMicDisabled(
      inIframe
        ? '埋め込み表示またはブラウザ設定でマイクが拒否されました。音声ファイルをお試しください。'
        : 'マイクの使用が拒否されました。ブラウザ設定で許可するか、音声ファイルをお試しください。'
    );
  } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    setMicDisabled('マイクが見つかりませんでした。音声ファイルから読み込んでください。');
  } else if (el.voiceStatusText) {
    el.voiceStatusText.textContent = `マイク録音ができませんでした（${name || 'エラー'}）。音声ファイルをお試しください。`;
  }
}

async function startVoiceRecording() {
  if (state.isRecording) return;

  if (synth.isPlaying) {
    synth.stop();
    syncPlayButton(false);
  }

  const inIframe = (() => {
    try { return window.self !== window.top; } catch { return true; }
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
    if (ctx.state === 'suspended') await ctx.resume();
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
    if (el.voiceStatusText) el.voiceStatusText.textContent = '録音中… 母音を1〜2秒伸ばして停止を押してください。';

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
      el.voiceStatusText.textContent = '録音が短すぎます。0.5秒以上伸ばしてから停止してください。';
    }
    return;
  }

  const pcm = new Float32Array(total);
  let offset = 0;
  for (const ch of chunks) {
    pcm.set(ch, offset);
    offset += ch.length;
  }

  processVoiceBuffer(pcm, sr, '録音');
}

async function handleVoiceFileUpload(file) {
  if (!file) return;
  if (Number.isFinite(file.size) && file.size > MAX_VOICE_FILE_BYTES) {
    if (el.voiceStatusText) {
      el.voiceStatusText.textContent = '音声ファイルが大きすぎます（20 MB 以下にしてください）。';
    }
    return;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    if (el.voiceStatusText) {
      el.voiceStatusText.textContent = 'このブラウザは音声の読み込みに対応していません。';
    }
    return;
  }

  if (el.voiceStatusText) {
    el.voiceStatusText.textContent = `「${file.name}」を読み込み中…`;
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
    const sr = audioBuf.sampleRate;
    // メモリ節約のためモノラル化の前に先頭 10 秒へ切り詰める
    const maxLen = Math.min(audioBuf.length, Math.floor(sr * MAX_RECORD_SEC));
    const mono = new Float32Array(maxLen);
    for (let ch = 0; ch < numCh; ch++) {
      const data = audioBuf.getChannelData(ch);
      for (let i = 0; i < maxLen; i++) mono[i] += data[i] / numCh;
    }
    processVoiceBuffer(mono, sr, file.name);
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
  const grid = get('--canvas-grid', '#e8edf4');
  const muted = get('--text-muted', '#5c6a80');
  const accentSoft = get('--accent-soft', 'rgba(37, 99, 235, 0.25)');
  const voiceColor = get('--color-a', '#d97706');

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const dur = Math.max(0.05, analysis.durationSec || 0.05);
  const env = analysis.waveformEnvelope || [];

  if (analysis.stableFrames && analysis.stableFrames.length > 0) {
    ctx.fillStyle = voiceColor;
    ctx.globalAlpha = 0.12;
    for (const fr of analysis.stableFrames) {
      const x = (fr.timeSec / dur) * w;
      const bwPx = Math.max(2, (0.012 / dur) * w);
      ctx.fillRect(x - bwPx * 0.5, 0, bwPx, h);
    }
    ctx.globalAlpha = 1;
  }

  const midY = h * 0.55;
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, midY);
  ctx.lineTo(w, midY);
  ctx.stroke();

  if (env.length > 0) {
    const waveHalfH = h * 0.34;
    ctx.fillStyle = accentSoft;
    ctx.globalAlpha = 0.7;
    const colW = Math.max(1, w / env.length);
    for (let i = 0; i < env.length; i++) {
      const x = (i / env.length) * w;
      const yTop = midY - env[i].max * waveHalfH;
      const yBot = midY - env[i].min * waveHalfH;
      ctx.fillRect(x, yTop, Math.max(1, colW - 0.3), Math.max(1, yBot - yTop));
    }
    ctx.globalAlpha = 1;
  }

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
      if (prevT < 0 || fr.timeSec - prevT > 0.045) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      prevT = fr.timeSec;
    }
    ctx.stroke();
  }

  ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillStyle = muted;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText('波形 / f0', 6, 4);

  const repF0 = analysis.representative && Number.isFinite(analysis.representative.f0)
    ? analysis.representative.f0
    : null;
  ctx.textAlign = 'right';
  ctx.fillStyle = voiceColor;
  ctx.fillText(
    repF0 ? `f0 ${Math.round(repF0)} Hz (${freqToNoteLabel(repF0)})` : 'f0 未検出',
    w - 6,
    4
  );
}

function updateVoiceLowConfidenceAlert(analysis) {
  if (!el.voiceLowConfAlert) return;
  if (!analysis) {
    el.voiceLowConfAlert.textContent = '';
    el.voiceLowConfAlert.classList.add('hidden');
    return;
  }

  if (!analysis.ok) {
    el.voiceLowConfAlert.textContent = '母音を検出できませんでした。少し大きめの声で1秒以上伸ばしてお試しください。';
    el.voiceLowConfAlert.classList.remove('hidden');
    return;
  }

  if (analysis.confidence && analysis.confidence.level === 'low') {
    const reasons = analysis.confidence.reasons && analysis.confidence.reasons.length
      ? analysis.confidence.reasons.join(' ')
      : '推定の信頼度が低めです。参考としてご覧ください。';
    el.voiceLowConfAlert.textContent = `推定が不安定です：${reasons}`;
    el.voiceLowConfAlert.classList.remove('hidden');
  } else {
    el.voiceLowConfAlert.textContent = '';
    el.voiceLowConfAlert.classList.add('hidden');
  }
}

async function processVoiceBuffer(samples, sampleRate, sourceLabel = '音声') {
  const myTaskId = ++state.voiceTaskId;
  state.lastVoiceRaw = { samples, sampleRate, sourceLabel };
  state.voiceEstimatedLipRound = null;

  if (el.voiceStatusText) {
    el.voiceStatusText.textContent = `${sourceLabel} を解析中…`;
  }

  const analysis = analyzeVoiceSignal(samples, sampleRate, {
    voiceType: state.voiceType,
    maxDurationSec: MAX_RECORD_SEC + 0.2,
  });

  state.voiceAnalysis = analysis;

  if (analysis.ok && analysis.representative && Number.isFinite(analysis.representative.f0) && analysis.representative.f0 > 0) {
    if (!state.useVoiceF0) {
      state.preVoiceF0 = state.f0;
    }
    const voice = VOICE_TYPES[state.voiceType];
    state.f0 = clamp(analysis.representative.f0, voice.f0Min, voice.f0Max);
    state.useVoiceF0 = true;
    if (el.f0Slider) el.f0Slider.value = String(state.f0.toFixed(1));
    updateF0Display();
    if (synth.isPlaying && state.tract) {
      synth.update({
        sections: state.tract.sections,
        f0: state.f0,
        rd: state.rd,
        spectralTilt: state.spectralTilt,
        radiationModel: state.radiationModel,
      });
    }
  } else {
    state.useVoiceF0 = false;
    updateVoiceF0Banner();
  }

  if (el.clearVoiceBtn) el.clearVoiceBtn.classList.remove('hidden');
  if (el.clearVoiceQuickBtn) el.clearVoiceQuickBtn.classList.remove('hidden');
  if (el.voiceDetailBox) el.voiceDetailBox.classList.remove('hidden');

  updateVoiceLowConfidenceAlert(analysis);
  updateCoachingUI();
  renderChartOnly();
  if (el.detailsPanel && el.detailsPanel.open) {
    renderVoiceMiniPlot(el.voiceWaveCanvas, analysis);
  }

  if (!analysis.ok) {
    if (el.voiceMetricsText) {
      el.voiceMetricsText.textContent = `${sourceLabel}：母音を検出できませんでした`;
    }
    if (el.voiceStatusText) {
      el.voiceStatusText.textContent = '母音を検出できませんでした。1秒以上まっすぐ伸ばしてお試しください。';
    }
    return;
  }

  const rep = analysis.representative;
  const f3Part = rep.f3 ? ` / F3 ${Math.round(rep.f3)}` : '';
  if (el.voiceMetricsText) {
    el.voiceMetricsText.textContent =
      `声の解析: f0 ${Math.round(rep.f0)} Hz (${freqToNoteLabel(rep.f0)}) / F1 ${Math.round(rep.f1)} / F2 ${Math.round(rep.f2)}${f3Part} Hz`;
  }
  if (el.voiceStatusText) {
    el.voiceStatusText.textContent = `${sourceLabel} から声道の形を推定中… 0%`;
  }

  // 4パラメータのみ最適化し、喉頭・喉頭管は現在の UI の値を保つ
  const est = await estimateTractFromFormantsAsync(
    { f1: rep.f1, f2: rep.f2, f3: rep.f3 },
    state.voiceType,
    {
      presets: state.presets,
      fixedParams: {
        larynxHeight: state.params.larynxHeight,
        epilarynxNarrow: state.params.epilarynxNarrow,
      },
      chunkIters: 10,
      isCancelled: () => myTaskId !== state.voiceTaskId,
      onProgress: (ratio) => {
        if (myTaskId !== state.voiceTaskId) return;
        if (el.voiceStatusText) {
          el.voiceStatusText.textContent = `${sourceLabel} から声道の形を推定中… ${Math.round(ratio * 100)}%`;
        }
      },
    }
  );

  if (!est || myTaskId !== state.voiceTaskId) return;

  const voice = VOICE_TYPES[state.voiceType];
  state.params = normalizeParams(est.params);
  state.voiceEstimatedLipRound = extractLipRound(est.params);
  if (state.useVoiceF0 && Number.isFinite(rep.f0) && rep.f0 > 0) {
    state.f0 = clamp(rep.f0, voice.f0Min, voice.f0Max);
    if (el.f0Slider) el.f0Slider.value = String(state.f0.toFixed(1));
    updateF0Display();
  }
  state.activePresetId = '';
  syncSliderInputsFromState();
  updatePresetChipHighlights();

  recomputeAndRender({ immediateAudio: false, trackContinuity: false });

  // 推定形状を「今 (A)」へ自動保存し、目標があれば「目標 (B)」と比較表示
  const near = findNearestVowel(rep.f1, rep.f2, state.voiceType, 'all');
  state.slotA = {
    params: normalizeParams(est.params),
    voiceType: state.voiceType,
    f0: state.f0,
    rd: state.rd,
    spectralTilt: state.spectralTilt,
    shortLabel: near ? shortVowelLabel(near.vowel) : '声',
  };
  state.activeSlot = 'A';

  if (state.targetVowelId) {
    populateSlotBFromTargetVowel(state.targetVowelId);
  }
  state.showAB = true;
  updateCompareUI();
  renderAllCanvases();

  if (el.voiceStatusText) {
    el.voiceStatusText.textContent = '声から推定した形を声道図と「今 (A)」に反映しました。';
  }
  if (!analysis.confidence || analysis.confidence.level !== 'low') {
    setVoiceDrawerOpen(false);
  }
}

function releaseVoiceF0Priority() {
  const wasUsingVoice = state.useVoiceF0;
  state.useVoiceF0 = false;
  if (wasUsingVoice) {
    const voice = VOICE_TYPES[state.voiceType];
    const restore = Number.isFinite(state.preVoiceF0) ? state.preVoiceF0 : voice.f0Default;
    state.f0 = clamp(restore, voice.f0Min, voice.f0Max);
    if (el.f0Slider) el.f0Slider.value = String(state.f0.toFixed(1));
  }
  state.preVoiceF0 = null;
  updateF0Display();
  if (synth.isPlaying) {
    synth.update({
      sections: state.tract.sections,
      f0: state.f0,
      rd: state.rd,
      spectralTilt: state.spectralTilt,
      radiationModel: state.radiationModel,
    });
  }
  updateCoachingUI();
  renderChartOnly();
}

function clearVoiceAnalysisUI() {
  state.voiceTaskId++;
  const wasUsingVoice = state.useVoiceF0;
  state.voiceAnalysis = null;
  state.voiceEstimatedLipRound = null;
  state.useVoiceF0 = false;
  state.lastVoiceRaw = null;
  if (wasUsingVoice) {
    const voice = VOICE_TYPES[state.voiceType];
    const restore = Number.isFinite(state.preVoiceF0) ? state.preVoiceF0 : voice.f0Default;
    state.f0 = clamp(restore, voice.f0Min, voice.f0Max);
    if (el.f0Slider) el.f0Slider.value = String(state.f0.toFixed(1));
  }
  state.preVoiceF0 = null;
  updateF0Display();
  if (synth.isPlaying) {
    synth.update({
      sections: state.tract.sections,
      f0: state.f0,
      rd: state.rd,
      spectralTilt: state.spectralTilt,
      radiationModel: state.radiationModel,
    });
  }
  if (el.clearVoiceBtn) el.clearVoiceBtn.classList.add('hidden');
  if (el.clearVoiceQuickBtn) el.clearVoiceQuickBtn.classList.add('hidden');
  if (el.voiceDetailBox) el.voiceDetailBox.classList.add('hidden');
  updateVoiceLowConfidenceAlert(null);
  if (el.voiceStatusText) {
    el.voiceStatusText.textContent = '母音を1〜2秒伸ばして録音、または音声ファイルを選ぶと声道を推定します（端末内のみで処理）。';
  }
  updateCoachingUI();
  renderChartOnly();
}

async function togglePlayback() {
  if (synth.isPlaying) {
    synth.stop();
    syncPlayButton(false);
    return;
  }
  try {
    synth.setVolume(state.volume);
    synth.setVibrato({
      enabled: state.vibratoEnabled,
      rateHz: state.vibratoRateHz,
      depthCents: state.vibratoDepthCents,
    });
    const { f0: activeF0 } = getEffectiveF0();
    await synth.start({
      sections: state.tract.sections,
      f0: activeF0,
      rd: state.rd,
      spectralTilt: state.spectralTilt,
      radiationModel: state.radiationModel,
    });
    syncPlayButton(true);
  } catch (err) {
    alert(err && err.message ? err.message : '音声再生の開始に失敗しました。');
  }
}

function scheduleCanvasRedraw() {
  if (resizeRafId !== null) return;
  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = null;
    renderAllCanvases();
  });
}

function watchDevicePixelRatio() {
  if (typeof window.matchMedia !== 'function') return;
  const register = () => {
    const dpr = window.devicePixelRatio || 1;
    const mq = window.matchMedia(`(resolution: ${dpr}dppx)`);
    dprMediaQuery = mq;
    const onChange = () => {
      if (typeof mq.removeEventListener === 'function') {
        mq.removeEventListener('change', onChange);
      } else if (typeof mq.removeListener === 'function') {
        mq.removeListener(onChange);
      }
      scheduleCanvasRedraw();
      register();
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange, { once: true });
    } else if (typeof mq.addListener === 'function') {
      mq.addListener(onChange);
    }
  };
  register();
}

function setupResizeObservers() {
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => scheduleCanvasRedraw());
    const targets = [
      el.tractCanvas && el.tractCanvas.parentElement,
      el.vowelChartCanvas && el.vowelChartCanvas.parentElement,
      el.spectrumCanvas && el.spectrumCanvas.parentElement,
      el.voiceWaveCanvas && el.voiceWaveCanvas.parentElement,
    ].filter(Boolean);
    for (const node of targets) ro.observe(node);
  } else {
    window.addEventListener('resize', scheduleCanvasRedraw);
  }
  watchDevicePixelRatio();
}

function bindEvents() {
  // 声道図上の直接操作つまみ（顎・舌・唇の3つ）
  attachTractInteraction(el.tractCanvas, {
    getContext: () => {
      if (!state.tractRenderData) return null;
      return {
        ...state.tractRenderData,
        params: state.params,
      };
    },
    onActiveChange: (handleId) => {
      state.activeHandleId = handleId;
      renderTractOnly();
    },
    onFocusChange: (handleId) => {
      state.focusedHandleId = handleId;
      renderTractOnly();
    },
    onDragFrame: (patch) => {
      applyParamPatch(patch);
      state.activePresetId = '';
      state.activeSlot = null;
      syncSliderInputsFromState();
      updatePresetChipHighlights();
      recomputeAndRender({ deferSensitivity: true, trackContinuity: true });
    },
    onDragEnd: () => {
      recomputeAndRender({ deferSensitivity: false, immediateAudio: true, trackContinuity: true });
    },
    onKeyStep: (patch) => {
      applyParamPatch(patch);
      state.activePresetId = '';
      state.activeSlot = null;
      syncSliderInputsFromState();
      updatePresetChipHighlights();
      recomputeAndRender({ deferSensitivity: false, immediateAudio: true, trackContinuity: true });
    },
    onResetHandle: (patch) => {
      applyParamPatch(patch);
      state.activePresetId = '';
      state.activeSlot = null;
      syncSliderInputsFromState();
      updatePresetChipHighlights();
      recomputeAndRender({ deferSensitivity: false, immediateAudio: true, trackContinuity: true });
    },
  });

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

  // 歌い方の基準切替
  document.querySelectorAll('[data-singing-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.singingMode) {
        setSingingMode(btn.dataset.singingMode);
      }
    });
  });

  // 団の目標（保存・共有リンクコピー・削除・URL取り込み確認）
  if (el.saveChoirTargetBtn) {
    el.saveChoirTargetBtn.addEventListener('click', handleSaveChoirTarget);
  }
  if (el.copyChoirLinkBtn) {
    el.copyChoirLinkBtn.addEventListener('click', handleCopyChoirLink);
  }
  if (el.deleteChoirTargetBtn) {
    el.deleteChoirTargetBtn.addEventListener('click', handleDeleteChoirTarget);
  }
  if (el.confirmChoirImportBtn) {
    el.confirmChoirImportBtn.addEventListener('click', () => confirmChoirImport('overwrite'));
  }
  if (el.confirmChoirImportAddOnlyBtn) {
    el.confirmChoirImportAddOnlyBtn.addEventListener('click', () => confirmChoirImport('add_only'));
  }
  if (el.cancelChoirImportBtn) {
    el.cancelChoirImportBtn.addEventListener('click', cancelChoirImport);
  }
  window.addEventListener('hashchange', checkUrlHashForChoirTargets);

  // 再生 / 停止
  if (el.playBtn) {
    el.playBtn.addEventListener('click', togglePlayback);
  }

  // 上部バー録音ボタン
  if (el.voiceToggleBtn) {
    el.voiceToggleBtn.addEventListener('click', () => {
      if (state.isRecording) {
        stopVoiceRecording();
      } else {
        setVoiceDrawerOpen(!state.voiceDrawerOpen);
      }
    });
  }
  if (el.closeVoiceDrawerBtn) {
    el.closeVoiceDrawerBtn.addEventListener('click', () => setVoiceDrawerOpen(false));
  }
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
  if (el.clearVoiceQuickBtn) {
    el.clearVoiceQuickBtn.addEventListener('click', clearVoiceAnalysisUI);
  }

  // 部位名表示切替（既定オフ）
  if (el.showTractLabelsChk) {
    el.showTractLabelsChk.addEventListener('change', () => {
      state.showTractLabels = el.showTractLabelsChk.checked;
      renderTractOnly();
    });
  }

  // 響き欄 1: 喉頭を下げる（0..1 スライダー → larynxHeight 0..-1）
  if (el.larynxSlider) {
    el.larynxSlider.addEventListener('input', () => {
      const v = Number(el.larynxSlider.value);
      applyParamPatch({ larynxHeight: v === 0 ? 0 : -v });
      state.activePresetId = '';
      state.activeSlot = null;
      syncSliderInputsFromState();
      updatePresetChipHighlights();
      recomputeAndRender({ deferSensitivity: true, trackContinuity: true });
    });
    el.larynxSlider.addEventListener('change', () => {
      recomputeAndRender({ immediateAudio: true, trackContinuity: true });
    });
  }
  if (el.larynxResetBtn) {
    el.larynxResetBtn.addEventListener('click', () => {
      applyParamPatch({ larynxHeight: 0 });
      state.activePresetId = '';
      state.activeSlot = null;
      syncSliderInputsFromState();
      updatePresetChipHighlights();
      recomputeAndRender({ immediateAudio: true, trackContinuity: true });
    });
  }

  // 響き欄 2: 歌唱フォルマント（epilarynxNarrow）
  if (el.resonanceSlider) {
    el.resonanceSlider.addEventListener('input', () => {
      applyParamPatch({ epilarynxNarrow: Number(el.resonanceSlider.value) });
      state.activePresetId = '';
      state.activeSlot = null;
      syncSliderInputsFromState();
      updatePresetChipHighlights();
      recomputeAndRender({ deferSensitivity: true, trackContinuity: true });
    });
    el.resonanceSlider.addEventListener('change', () => {
      recomputeAndRender({ immediateAudio: true, trackContinuity: true });
    });
  }
  if (el.resonanceResetBtn) {
    el.resonanceResetBtn.addEventListener('click', () => {
      applyParamPatch({ epilarynxNarrow: 0 });
      state.activePresetId = '';
      state.activeSlot = null;
      syncSliderInputsFromState();
      updatePresetChipHighlights();
      recomputeAndRender({ immediateAudio: true, trackContinuity: true });
    });
  }

  // 目標解除
  if (el.clearTargetBtn) {
    el.clearTargetBtn.addEventListener('click', () => setTargetVowel(''));
  }
  if (el.clearVoiceF0Btn) {
    el.clearVoiceF0Btn.addEventListener('click', releaseVoiceF0Priority);
  }

  // 母音図の表示切替（F1–F2 / IPA母音図）
  document.querySelectorAll('[data-chart-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.chartMode) {
        setChartMode(btn.dataset.chartMode, true);
      }
    });
  });

  // 母音図上の母音タップ（チップと同じ：1回目目標・2回目読込）
  if (el.vowelChartCanvas) {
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
        const id = best.targetId || (best.vowel && best.vowel.id);
        if (id) handleVowelChipTap(id);
      }
    });
  }

  // 今 / 目標 の比較
  if (el.saveNowBtn) {
    el.saveNowBtn.addEventListener('click', () => {
      state.slotA = captureCurrentSlot();
      state.activeSlot = 'A';
      if (state.slotB) state.showAB = true;
      updateCompareUI();
      renderAllCanvases();
    });
  }

  if (el.compareTargetBtn) {
    el.compareTargetBtn.addEventListener('click', () => {
      if (state.showAB) {
        state.showAB = false;
        updateCompareUI();
        renderAllCanvases();
        return;
      }
      if (!state.slotA) {
        state.slotA = captureCurrentSlot();
        state.activeSlot = 'A';
      }
      if (state.targetVowelId) {
        populateSlotBFromTargetVowel(state.targetVowelId);
      } else if (!state.slotB) {
        const list = getModeTargetsList();
        if (list.length) {
          state.targetVowelId = list[0].id;
          if (el.targetVowelSel) el.targetVowelSel.value = list[0].id;
          populateSlotBFromTargetVowel(list[0].id);
          updatePresetChipHighlights();
        }
      }
      state.showAB = true;
      updateCompareUI();
      recomputeAndRender();
    });
  }

  if (el.listenABtn) {
    el.listenABtn.addEventListener('click', () => loadSlot('A'));
  }
  if (el.listenBBtn) {
    el.listenBBtn.addEventListener('click', () => loadSlot('B'));
  }
  if (el.clearABBtn) {
    el.clearABBtn.addEventListener('click', () => {
      state.slotA = null;
      state.slotB = null;
      state.activeSlot = null;
      state.showAB = false;
      clearABSnapshotCache();
      updateCompareUI();
      renderAllCanvases();
    });
  }

  // 詳細内: 手動B保存・中立リセット
  if (el.saveBManualBtn) {
    el.saveBManualBtn.addEventListener('click', () => {
      state.slotB = captureCurrentSlot();
      state.activeSlot = 'B';
      state.showAB = true;
      updateCompareUI();
      renderAllCanvases();
    });
  }
  if (el.resetParamsBtn) {
    el.resetParamsBtn.addEventListener('click', () => {
      state.params = createNeutralUiParams();
      state.activePresetId = '';
      state.activeSlot = null;
      syncSliderInputsFromState();
      updatePresetChipHighlights();
      if (el.selectedVowelNote) el.selectedVowelNote.textContent = '中立形状（全パラメータ 0）';
      recomputeAndRender({ immediateAudio: true, trackContinuity: false });
    });
  }

  // 詳細内: 歌の目標設定（設計値 α・w_u）
  const onSingingOptionsChanged = () => {
    syncSingingOptionSliders();
    updateSingingModeUI();
    buildTargetSelect();
    if (state.showAB && state.targetVowelId) {
      populateSlotBFromTargetVowel(state.targetVowelId);
    }
    updateCoachingUI();
    if (state.showAB) {
      renderAllCanvases();
    } else {
      renderChartOnly();
    }
  };
  if (el.alphaSlider) {
    el.alphaSlider.addEventListener('input', () => {
      state.singingOptions.alpha = Number(el.alphaSlider.value);
      onSingingOptionsChanged();
    });
  }
  if (el.alphaResetBtn) {
    el.alphaResetBtn.addEventListener('click', () => {
      state.singingOptions.alpha = SINGING_DEFAULTS.alpha;
      onSingingOptionsChanged();
    });
  }
  if (el.wuSlider) {
    el.wuSlider.addEventListener('input', () => {
      state.singingOptions.wU = Number(el.wuSlider.value);
      onSingingOptionsChanged();
    });
  }
  if (el.wuResetBtn) {
    el.wuResetBtn.addEventListener('click', () => {
      state.singingOptions.wU = SINGING_DEFAULTS.wU;
      onSingingOptionsChanged();
    });
  }

  // 詳細開閉時に伝達関数と波形ミニプロットを描画
  if (el.detailsPanel) {
    el.detailsPanel.addEventListener('toggle', () => {
      if (el.detailsPanel.open) {
        requestAnimationFrame(() => {
          renderSpectrumOnly();
          if (state.voiceAnalysis) {
            renderVoiceMiniPlot(el.voiceWaveCanvas, state.voiceAnalysis);
          }
        });
      }
    });
  }

  // 詳細内: 伝達関数・母音図オプション
  if (el.includeRadiationChk) {
    el.includeRadiationChk.addEventListener('change', () => {
      state.includeRadiation = el.includeRadiationChk.checked;
      recomputeAndRender();
    });
  }
  if (el.radiationModelSel) {
    el.radiationModelSel.addEventListener('change', () => {
      state.radiationModel = el.radiationModelSel.value;
      recomputeAndRender({ immediateAudio: true });
    });
  }
  if (el.chartGroupSel) {
    el.chartGroupSel.addEventListener('change', () => {
      state.chartGroup = el.chartGroupSel.value;
      recomputeAndRender();
    });
  }
  if (el.axisScaleSel) {
    el.axisScaleSel.addEventListener('change', () => {
      state.axisScale = el.axisScaleSel.value;
      renderChartOnly();
    });
  }
  if (el.showSensChk) {
    el.showSensChk.addEventListener('change', () => {
      state.showSensitivities = el.showSensChk.checked;
      recomputeAndRender();
    });
  }
  if (el.showCardinalChk) {
    el.showCardinalChk.addEventListener('change', () => {
      state.showCardinal = el.showCardinalChk.checked;
      renderChartOnly();
    });
  }
  if (el.targetVowelSel) {
    el.targetVowelSel.addEventListener('change', () => {
      setTargetVowel(el.targetVowelSel.value);
    });
  }

  // 詳細内: 音源スライダー
  const updateSynthOnly = () => {
    if (!synth.isPlaying) return;
    const { f0: activeF0 } = getEffectiveF0();
    synth.update({
      sections: state.tract.sections,
      f0: activeF0,
      rd: state.rd,
      spectralTilt: state.spectralTilt,
      radiationModel: state.radiationModel,
    });
  };

  if (el.f0Slider) {
    el.f0Slider.addEventListener('input', () => {
      // スライダーを動かしたら録音 f0 の優先を外し、目標計算と合成の両方をスライダー値に揃える
      state.useVoiceF0 = false;
      state.preVoiceF0 = null;
      state.f0 = Number(el.f0Slider.value);
      updateF0Display();
      updateSynthOnly();
      // 音高に合わせて目標 F1 と許容楕円を更新
      updateCoachingUI();
      renderChartOnly();
    });
  }
  if (el.rdSlider) {
    el.rdSlider.addEventListener('input', () => {
      state.rd = clamp(Number(el.rdSlider.value), LF_RD_MIN, LF_RD_MAX);
      if (el.rdValText) el.rdValText.textContent = state.rd.toFixed(2);
      updateSynthOnly();
    });
  }
  if (el.tiltSlider) {
    el.tiltSlider.addEventListener('input', () => {
      state.spectralTilt = Number(el.tiltSlider.value);
      el.tiltValText.textContent = `${state.spectralTilt.toFixed(1)} dB/oct`;
      updateSynthOnly();
    });
  }
  if (el.volumeSlider) {
    el.volumeSlider.addEventListener('input', () => {
      const pct = Number(el.volumeSlider.value);
      state.volume = pct / 100;
      el.volumeValText.textContent = `${pct}%`;
      synth.setVolume(state.volume);
    });
  }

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
  if (el.vibratoChk) el.vibratoChk.addEventListener('change', updateVib);
  if (el.vibRateSlider) el.vibRateSlider.addEventListener('input', updateVib);
  if (el.vibDepthSlider) el.vibDepthSlider.addEventListener('input', updateVib);

  // 出典ダイアログ
  const openSources = () => {
    renderSourcesDialogContent();
    if (typeof el.sourcesDialog.showModal === 'function') {
      el.sourcesDialog.showModal();
    } else {
      el.sourcesDialog.setAttribute('open', '');
    }
  };
  if (el.sourcesBtn) el.sourcesBtn.addEventListener('click', openSources);
  if (el.closeSourcesBtn) {
    el.closeSourcesBtn.addEventListener('click', () => {
      if (typeof el.sourcesDialog.close === 'function') el.sourcesDialog.close();
      else el.sourcesDialog.removeAttribute('open');
    });
  }
  if (el.sourcesDialog) {
    el.sourcesDialog.addEventListener('click', (ev) => {
      if (ev.target === el.sourcesDialog && typeof el.sourcesDialog.close === 'function') {
        el.sourcesDialog.close();
      }
    });
  }

  // 端末の明暗設定変化に自動追従して再描画
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', scheduleCanvasRedraw);
    }
  }
}

async function init() {
  // 保存済みの団の目標を読み込む（v2 キー。未移行時は v1 から一度だけ移行しズレを検査）
  const stored = loadChoirTargetsFromStorage();
  state.choirTargets = stored.targets;
  state.chartMode = loadChartModeFromStorage();

  buildSlidersUI();
  syncSingingOptionSliders();
  if (el.rdSlider) el.rdSlider.value = String(state.rd);
  if (el.rdValText) el.rdValText.textContent = state.rd.toFixed(2);
  configureF0ForVoice('male', false);
  buildPresetChips();
  buildTargetSelect();
  updateSingingModeUI();
  updateChartModeUI();
  initMicAvailability();
  bindEvents();
  setupResizeObservers();

  state.targetVowelId = 'ja_a';
  if (el.targetVowelSel) el.targetVowelSel.value = 'ja_a';
  applyVowelPreset('ja_a');

  if (stored.driftedEntries && stored.driftedEntries.length > 0) {
    const labels = stored.driftedEntries
      .map((d) => `${VOICE_TYPES[d.voiceType].label}${d.shortLabel}`)
      .join('・');
    showChoirStatusMessage(
      `旧形式から移行した団の目標（${labels}）で形と目標値にずれがあります。形を作り直してください。`,
      0
    );
  }

  // URL #hash に共有された団の目標があれば確認バーを表示
  checkUrlHashForChoirTargets();

  state.presets = await loadPresets('./js/presets.json');
  const isProvisional = Boolean(state.presets && state.presets.meta && state.presets.meta.provisional);
  if (el.presetStatusBadge) {
    el.presetStatusBadge.textContent = isProvisional ? '仮プリセット' : '最適化済';
  }

  if (state.activePresetId) {
    applyVowelPreset(state.activePresetId);
  } else {
    updateCoachingUI();
    renderChartOnly();
  }
}

init();
