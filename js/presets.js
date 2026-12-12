/**
 * プリセット読み込み・UIパラメータ変換ヘルパ
 *
 * 内部モデル（js/articulator.js）の8パラメータは変えず、UI とプリセットでは
 * 母音を作る4本（jawOpen, tongueFrontBack, tongueHeight, lipRound）＋
 * 響き2本（larynxHeight, epilarynxNarrow）の計6本を扱う。
 *
 * lipRound（-1=横に引く 〜 +1=丸めて突き出す）は内部の
 *   lipOpen = -lipRound, lipProtrusion = +lipRound
 * へ写像し、舌尖（tongueTipHeight）は 0 に固定する。
 * 古い8パラメータ形式（lipRound なし）からは lipRound = (lipProtrusion - lipOpen) / 2 で復元する。
 */

import { clamp, createNeutralParams } from './articulator.js';

export const VOWEL_PARAM_SPECS = Object.freeze([
  Object.freeze({
    key: 'jawOpen',
    label: '顎の開き',
    shortLabel: '顎',
    lowLabel: '閉じる',
    highLabel: '開く',
    min: -1,
    max: 1,
    color: '#e11d48',
    incText: '顎をもっと開く',
    decText: '顎を少し閉じる',
  }),
  Object.freeze({
    key: 'tongueFrontBack',
    label: '舌の前後',
    shortLabel: '舌前',
    lowLabel: '奥',
    highLabel: '前',
    min: -1,
    max: 1,
    color: '#2563eb',
    incText: '舌を前へ出す',
    decText: '舌を奥へ引く',
  }),
  Object.freeze({
    key: 'tongueHeight',
    label: '舌の高さ',
    shortLabel: '舌高',
    lowLabel: '低い',
    highLabel: '高い',
    min: -1,
    max: 1,
    color: '#0891b2',
    incText: '舌を高く上げる',
    decText: '舌を低く下げる',
  }),
  Object.freeze({
    key: 'lipRound',
    label: '唇の丸め',
    shortLabel: '唇',
    lowLabel: '横に引く',
    highLabel: '丸めて突き出す',
    min: -1,
    max: 1,
    color: '#ea580c',
    incText: '唇を丸めて突き出す',
    decText: '唇を横に引く',
  }),
]);

export const RESONANCE_PARAM_SPECS = Object.freeze([
  Object.freeze({
    key: 'larynxHeight',
    label: '喉頭を下げる',
    shortLabel: '喉頭',
    lowLabel: 'ふつう',
    highLabel: '下げる',
    min: -1,
    max: 0,
    invertedSlider: true,
    color: '#16a34a',
    decText: '喉頭を下げる',
  }),
  Object.freeze({
    key: 'epilarynxNarrow',
    label: '歌唱フォルマント',
    shortLabel: '歌唱F',
    lowLabel: '広げる',
    highLabel: '狭める',
    min: -1,
    max: 1,
    invertedSlider: false,
    color: '#db2777',
  }),
]);

export const UI_PARAM_SPECS = Object.freeze([
  ...VOWEL_PARAM_SPECS,
  ...RESONANCE_PARAM_SPECS,
]);

export const VOWEL_PARAM_KEYS = Object.freeze(VOWEL_PARAM_SPECS.map((s) => s.key));
export const UI_PARAM_KEYS = Object.freeze(UI_PARAM_SPECS.map((s) => s.key));

/**
 * 新旧どちらのパラメータ形式からでも lipRound (-1..+1) を取り出す。
 * lipRound が未定義の古い8パラメータからは (lipProtrusion - lipOpen) / 2 で復元する。
 */
export function extractLipRound(raw = {}) {
  if (raw && raw.lipRound !== undefined && raw.lipRound !== null) {
    const lr = Number(raw.lipRound);
    if (Number.isFinite(lr)) return clamp(lr, -1, 1);
  }
  const lo = Number(raw && raw.lipOpen);
  const lp = Number(raw && raw.lipProtrusion);
  const lipOpen = Number.isFinite(lo) ? clamp(lo, -1, 1) : 0;
  const lipProtrusion = Number.isFinite(lp) ? clamp(lp, -1, 1) : 0;
  return clamp((lipProtrusion - lipOpen) / 2, -1, 1);
}

/**
 * 4本＋響き2本の中立パラメータ（computeVocalTract 互換の内部キーも保持）を生成する。
 */
export function createNeutralUiParams() {
  return {
    ...createNeutralParams(),
    lipRound: 0,
  };
}

/**
 * UI / プリセット / 保存データ（古い8パラメータ含む）を、
 * lipRound 基準かつ舌尖=0 固定の正規化オブジェクトへ変換する。
 * 戻り値は lipRound に加え、computeVocalTract が直接読める
 * lipOpen = -lipRound, lipProtrusion = +lipRound, tongueTipHeight = 0 を含む。
 *
 * @param {object} raw
 * @param {object} options - { clampLarynxToLowerOnly?: boolean }
 */
export function normalizeParams(raw = {}, options = {}) {
  const { clampLarynxToLowerOnly = true } = options;
  const safeNum = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const jawOpen = clamp(safeNum(raw && raw.jawOpen), -1, 1) || 0;
  const tongueFrontBack = clamp(safeNum(raw && raw.tongueFrontBack), -1, 1) || 0;
  const tongueHeight = clamp(safeNum(raw && raw.tongueHeight), -1, 1) || 0;
  const lipRound = extractLipRound(raw) || 0;
  const rawLarynx = safeNum(raw && raw.larynxHeight);
  const larynxHeight = (clampLarynxToLowerOnly
    ? clamp(rawLarynx, -1, 0)
    : clamp(rawLarynx, -1, 1)) || 0;
  const epilarynxNarrow = clamp(safeNum(raw && raw.epilarynxNarrow), -1, 1) || 0;

  return {
    jawOpen,
    tongueFrontBack,
    tongueHeight,
    lipRound,
    tongueTipHeight: 0,
    lipOpen: lipRound === 0 ? 0 : -lipRound,
    lipProtrusion: lipRound,
    larynxHeight,
    epilarynxNarrow,
  };
}

/**
 * 4本の母音パラメータからプリセット形式（舌尖・喉頭・喉頭管=0 固定）を組み立てる。
 */
function makePreset(jawOpen, tongueFrontBack, tongueHeight, lipRound) {
  const lr = clamp(lipRound, -1, 1) || 0;
  return Object.freeze({
    jawOpen: clamp(jawOpen, -1, 1) || 0,
    tongueFrontBack: clamp(tongueFrontBack, -1, 1) || 0,
    tongueHeight: clamp(tongueHeight, -1, 1) || 0,
    lipRound: lr,
    tongueTipHeight: 0,
    lipOpen: lr === 0 ? 0 : -lr,
    lipProtrusion: lr,
    larynxHeight: 0,
    epilarynxNarrow: 0,
  });
}

export const FALLBACK_PRESETS = Object.freeze({
  meta: Object.freeze({ provisional: true }),
  male: Object.freeze({
    ja_a: makePreset(0.65, -0.35, -0.78, -0.275),
    ja_i: makePreset(-0.25, 0.85, 0.82, -0.1),
    ja_u: makePreset(-0.32, -0.3, 0.72, -0.05),
    ja_e: makePreset(0.1, 0.68, 0.38, -0.135),
    ja_o: makePreset(0.08, -0.68, 0.15, 0.465),
    ipa_i: makePreset(-0.28, 0.9, 0.88, -0.15),
    ipa_e: makePreset(-0.2, 0.8, 0.62, -0.125),
    ipa_eh: makePreset(0.35, 0.58, 0.08, -0.2),
    ipa_a: makePreset(0.78, -0.35, -0.88, -0.325),
    ipa_aa: makePreset(0.72, -0.78, -0.85, -0.175),
    ipa_ao: makePreset(0.32, -0.82, -0.25, 0.385),
    ipa_o: makePreset(-0.18, -0.88, 0.52, 0.68),
    ipa_u: makePreset(-0.25, -0.82, 0.88, 0.7),
    ipa_y: makePreset(-0.25, 0.82, 0.84, 0.65),
    ipa_eu: makePreset(-0.12, 0.74, 0.52, 0.515),
    ipa_oe: makePreset(0.38, 0.48, -0.05, 0.385),
    ipa_schwa: makePreset(0, 0, 0, 0),
  }),
  female: Object.freeze({
    ja_a: makePreset(0.68, -0.35, -0.8, -0.29),
    ja_i: makePreset(-0.25, 0.86, 0.84, -0.1),
    ja_u: makePreset(-0.28, -0.3, 0.68, -0.05),
    ja_e: makePreset(0.1, 0.68, 0.38, -0.135),
    ja_o: makePreset(0.08, -0.68, 0.15, 0.465),
    ipa_i: makePreset(-0.28, 0.9, 0.88, -0.15),
    ipa_e: makePreset(-0.18, 0.78, 0.58, -0.125),
    ipa_eh: makePreset(0.35, 0.6, 0.08, -0.2),
    ipa_a: makePreset(0.82, -0.32, -0.9, -0.34),
    ipa_aa: makePreset(0.72, -0.8, -0.85, -0.175),
    ipa_ao: makePreset(0.28, -0.82, -0.2, 0.425),
    ipa_o: makePreset(-0.18, -0.88, 0.52, 0.68),
    ipa_u: makePreset(-0.25, -0.82, 0.86, 0.7),
    ipa_y: makePreset(-0.25, 0.78, 0.84, 0.68),
    ipa_eu: makePreset(-0.15, 0.58, 0.48, 0.57),
    ipa_oe: makePreset(0.22, 0.42, 0.12, 0.43),
    ipa_schwa: makePreset(0.08, 0.05, -0.05, -0.025),
  }),
});

export async function loadPresets(url = './js/presets.json') {
  if (typeof fetch !== 'function') {
    return FALLBACK_PRESETS;
  }
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return FALLBACK_PRESETS;
    const data = await res.json();
    if (!data || !data.male || !data.female) return FALLBACK_PRESETS;
    return data;
  } catch {
    return FALLBACK_PRESETS;
  }
}

export function getPresetParams(presets, voiceType, vowelId) {
  const table = (presets && presets[voiceType]) || FALLBACK_PRESETS[voiceType] || FALLBACK_PRESETS.male;
  const raw = table[vowelId] || FALLBACK_PRESETS.male[vowelId];
  return raw ? normalizeParams(raw) : createNeutralUiParams();
}

/**
 * 合唱・伊羅モード用（喉頭低下 α=0.96 固定・最適化済み）プリセットを返す。
 * presets.choir に未収録の場合は話し声プリセットへ fallbackLarynxHeight を適用して返す。
 */
export function getChoirPresetParams(presets, voiceType, vowelId, fallbackLarynxHeight = 0) {
  const choirTable = presets && presets.choir && presets.choir[voiceType];
  if (choirTable && choirTable[vowelId]) {
    return normalizeParams(choirTable[vowelId]);
  }
  const base = getPresetParams(presets, voiceType, vowelId);
  return normalizeParams({
    ...base,
    larynxHeight: fallbackLarynxHeight,
    epilarynxNarrow: 0,
  });
}
