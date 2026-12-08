/**
 * プリセット読み込みヘルパ
 * ブラウザ環境では ./js/presets.json を fetch して読み込み、
 * 失敗時やオフライン起動時は内蔵の仮プリセットへフォールバックする。
 */

import { createNeutralParams, sanitizeParams } from './articulator.js';

export const FALLBACK_PRESETS = Object.freeze({
  meta: { provisional: true },
  male: {
    ja_a: { jawOpen: 0.65, tongueFrontBack: -0.35, tongueHeight: -0.78, tongueTipHeight: -0.1, lipOpen: 0.45, lipProtrusion: -0.1, larynxHeight: 0, epilarynxNarrow: 0 },
    ja_i: { jawOpen: -0.25, tongueFrontBack: 0.85, tongueHeight: 0.82, tongueTipHeight: 0.08, lipOpen: -0.05, lipProtrusion: -0.25, larynxHeight: 0, epilarynxNarrow: 0 },
    ja_u: { jawOpen: -0.32, tongueFrontBack: -0.2, tongueHeight: 0.72, tongueTipHeight: -0.1, lipOpen: -0.35, lipProtrusion: -0.1, larynxHeight: 0, epilarynxNarrow: 0 },
    ja_e: { jawOpen: 0.1, tongueFrontBack: 0.68, tongueHeight: 0.38, tongueTipHeight: 0, lipOpen: 0.12, lipProtrusion: -0.15, larynxHeight: 0, epilarynxNarrow: 0 },
    ja_o: { jawOpen: 0.08, tongueFrontBack: -0.68, tongueHeight: 0.15, tongueTipHeight: -0.15, lipOpen: -0.58, lipProtrusion: 0.35, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_i: { jawOpen: -0.28, tongueFrontBack: 0.9, tongueHeight: 0.88, tongueTipHeight: 0.08, lipOpen: 0, lipProtrusion: -0.3, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_e: { jawOpen: -0.2, tongueFrontBack: 0.8, tongueHeight: 0.62, tongueTipHeight: 0.05, lipOpen: 0.05, lipProtrusion: -0.2, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_eh: { jawOpen: 0.35, tongueFrontBack: 0.58, tongueHeight: 0.08, tongueTipHeight: 0, lipOpen: 0.25, lipProtrusion: -0.15, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_a: { jawOpen: 0.78, tongueFrontBack: -0.35, tongueHeight: -0.88, tongueTipHeight: -0.1, lipOpen: 0.55, lipProtrusion: -0.1, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_aa: { jawOpen: 0.72, tongueFrontBack: -0.78, tongueHeight: -0.85, tongueTipHeight: -0.15, lipOpen: 0.35, lipProtrusion: 0, larynxHeight: -0.08, epilarynxNarrow: 0 },
    ipa_ao: { jawOpen: 0.32, tongueFrontBack: -0.82, tongueHeight: -0.25, tongueTipHeight: -0.15, lipOpen: -0.45, lipProtrusion: 0.32, larynxHeight: -0.08, epilarynxNarrow: 0 },
    ipa_o: { jawOpen: -0.18, tongueFrontBack: -0.88, tongueHeight: 0.52, tongueTipHeight: -0.15, lipOpen: -0.78, lipProtrusion: 0.58, larynxHeight: -0.1, epilarynxNarrow: 0 },
    ipa_u: { jawOpen: -0.25, tongueFrontBack: -0.82, tongueHeight: 0.88, tongueTipHeight: -0.15, lipOpen: -0.78, lipProtrusion: 0.62, larynxHeight: -0.08, epilarynxNarrow: 0 },
    ipa_y: { jawOpen: -0.25, tongueFrontBack: 0.82, tongueHeight: 0.84, tongueTipHeight: 0.05, lipOpen: -0.72, lipProtrusion: 0.58, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_eu: { jawOpen: -0.12, tongueFrontBack: 0.74, tongueHeight: 0.52, tongueTipHeight: 0, lipOpen: -0.58, lipProtrusion: 0.45, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_oe: { jawOpen: 0.38, tongueFrontBack: 0.48, tongueHeight: -0.05, tongueTipHeight: 0, lipOpen: -0.42, lipProtrusion: 0.35, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_schwa: createNeutralParams(),
  },
  female: {
    ja_a: { jawOpen: 0.68, tongueFrontBack: -0.35, tongueHeight: -0.8, tongueTipHeight: -0.1, lipOpen: 0.48, lipProtrusion: -0.1, larynxHeight: 0, epilarynxNarrow: 0 },
    ja_i: { jawOpen: -0.25, tongueFrontBack: 0.86, tongueHeight: 0.84, tongueTipHeight: 0.08, lipOpen: -0.05, lipProtrusion: -0.25, larynxHeight: 0, epilarynxNarrow: 0 },
    ja_u: { jawOpen: -0.28, tongueFrontBack: -0.22, tongueHeight: 0.68, tongueTipHeight: -0.1, lipOpen: -0.35, lipProtrusion: -0.1, larynxHeight: 0, epilarynxNarrow: 0 },
    ja_e: { jawOpen: 0.1, tongueFrontBack: 0.68, tongueHeight: 0.38, tongueTipHeight: 0, lipOpen: 0.12, lipProtrusion: -0.15, larynxHeight: 0, epilarynxNarrow: 0 },
    ja_o: { jawOpen: 0.08, tongueFrontBack: -0.68, tongueHeight: 0.15, tongueTipHeight: -0.15, lipOpen: -0.58, lipProtrusion: 0.35, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_i: { jawOpen: -0.28, tongueFrontBack: 0.9, tongueHeight: 0.88, tongueTipHeight: 0.08, lipOpen: 0, lipProtrusion: -0.3, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_e: { jawOpen: -0.18, tongueFrontBack: 0.78, tongueHeight: 0.58, tongueTipHeight: 0.05, lipOpen: 0.05, lipProtrusion: -0.2, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_eh: { jawOpen: 0.35, tongueFrontBack: 0.6, tongueHeight: 0.08, tongueTipHeight: 0, lipOpen: 0.25, lipProtrusion: -0.15, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_a: { jawOpen: 0.82, tongueFrontBack: -0.32, tongueHeight: -0.9, tongueTipHeight: -0.1, lipOpen: 0.58, lipProtrusion: -0.1, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_aa: { jawOpen: 0.72, tongueFrontBack: -0.8, tongueHeight: -0.85, tongueTipHeight: -0.15, lipOpen: 0.35, lipProtrusion: 0, larynxHeight: -0.08, epilarynxNarrow: 0 },
    ipa_ao: { jawOpen: 0.28, tongueFrontBack: -0.82, tongueHeight: -0.2, tongueTipHeight: -0.15, lipOpen: -0.5, lipProtrusion: 0.35, larynxHeight: -0.08, epilarynxNarrow: 0 },
    ipa_o: { jawOpen: -0.18, tongueFrontBack: -0.88, tongueHeight: 0.52, tongueTipHeight: -0.15, lipOpen: -0.78, lipProtrusion: 0.58, larynxHeight: -0.1, epilarynxNarrow: 0 },
    ipa_u: { jawOpen: -0.25, tongueFrontBack: -0.82, tongueHeight: 0.86, tongueTipHeight: -0.15, lipOpen: -0.78, lipProtrusion: 0.62, larynxHeight: -0.08, epilarynxNarrow: 0 },
    ipa_y: { jawOpen: -0.25, tongueFrontBack: 0.78, tongueHeight: 0.84, tongueTipHeight: 0.05, lipOpen: -0.74, lipProtrusion: 0.62, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_eu: { jawOpen: -0.15, tongueFrontBack: 0.58, tongueHeight: 0.48, tongueTipHeight: 0, lipOpen: -0.64, lipProtrusion: 0.5, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_oe: { jawOpen: 0.22, tongueFrontBack: 0.42, tongueHeight: 0.12, tongueTipHeight: 0, lipOpen: -0.48, lipProtrusion: 0.38, larynxHeight: 0, epilarynxNarrow: 0 },
    ipa_schwa: { jawOpen: 0.08, tongueFrontBack: 0.05, tongueHeight: -0.05, tongueTipHeight: 0, lipOpen: 0.05, lipProtrusion: 0, larynxHeight: 0, epilarynxNarrow: 0 },
  },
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
  return raw ? sanitizeParams(raw) : createNeutralParams();
}
