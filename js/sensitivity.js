/**
 * 母音図上の感度計算・目標母音への調整提案モジュール（DOM非依存の純粋モジュール）
 *
 * 母音を作る4本（顎の開き・舌の前後・舌の高さ・唇の丸め）を微小量だけ動かしたときの
 * (F1, F2) の変化（数値微分）を求め、目標母音への方向ベクトルとの内積から、
 * 最も近づける操作の上位2件を日本語で返す。
 */

import { clamp, computeVocalTract, sanitizeParams } from './articulator.js';
import { computeTransferFunction } from './acoustics.js';
import { extractFormants } from './formants.js';
import { hzToBark } from './vowelData.js';
import {
  VOWEL_PARAM_SPECS,
  RESONANCE_PARAM_SPECS,
  extractLipRound,
} from './presets.js';

const LARYNX_PARAM_SPEC = RESONANCE_PARAM_SPECS.find((s) => s.key === 'larynxHeight') || null;

function getF1F2(params, voiceType, acousticOptions = {}, prevFormants = null) {
  const df = acousticOptions.df ?? 10;
  const tract = computeVocalTract(params, voiceType);
  const tf = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: acousticOptions.includeRadiation ?? true,
    radiationModel: acousticOptions.radiationModel ?? 'piston',
    fMin: 0,
    fMax: 3600,
    df,
  });
  const formants = extractFormants(tf.freqs, tf.huMag, {
    maxFormants: 3,
    voiceType,
    prevFormants,
  });
  if (!formants[0] || !formants[1]) return null;
  return { f1: formants[0].freq, f2: formants[1].freq };
}

function buildPerturbedParams(baseParams, key, baseVal, nextVal) {
  if (key === 'lipRound') {
    const delta = nextVal - baseVal;
    return {
      ...baseParams,
      lipOpen: clamp(baseParams.lipOpen - delta, -1, 1),
      lipProtrusion: clamp(baseParams.lipProtrusion + delta, -1, 1),
    };
  }
  return { ...baseParams, [key]: nextVal };
}

/**
 * 現在のパラメータにおける母音用4パラメータの (F1, F2) 感度ベクトルを数値微分で求める。
 * 基準値と摂動値の周波数刻み df を揃えて数値微分の系統誤差を防ぐ。
 *
 * @param {object} rawParams
 * @param {'male'|'female'} voiceType
 * @param {{f1: number, f2: number}|null} baseFormants - 既知の現在 (F1, F2)（同じ df で計算された値）
 * @param {object} acousticOptions - { includeRadiation?, radiationModel?, df?, baseDf? }
 * @returns {Array<{
 *   key: string, label: string, shortLabel: string, color: string,
 *   df1PerUnit: number, df2PerUnit: number,
 *   db1PerUnit: number, db2PerUnit: number,
 *   magBark: number
 * }>}
 */
export function computeFormantSensitivities(
  rawParams,
  voiceType = 'male',
  baseFormants = null,
  acousticOptions = {}
) {
  const baseParams = sanitizeParams(rawParams);
  const lipRoundVal = extractLipRound(rawParams);
  const df = acousticOptions.df ?? 10;
  const syncedOptions = { ...acousticOptions, df };

  // baseFormants の計算時 df が明示的に異なる場合は同じ df で基準値を再計算する
  const canReuseBase = Boolean(
    baseFormants &&
    Number.isFinite(baseFormants.f1) &&
    Number.isFinite(baseFormants.f2) &&
    (acousticOptions.baseDf == null || acousticOptions.baseDf === df)
  );
  const base = canReuseBase ? baseFormants : getF1F2(baseParams, voiceType, syncedOptions);
  if (!base) return [];

  const basePrev = [{ freq: base.f1 }, { freq: base.f2 }];
  const step = 0.14;
  const includeLarynx = Boolean(acousticOptions && acousticOptions.includeLarynx);
  const specs = (includeLarynx && LARYNX_PARAM_SPEC)
    ? [...VOWEL_PARAM_SPECS, LARYNX_PARAM_SPEC]
    : VOWEL_PARAM_SPECS;
  const results = [];

  for (const spec of specs) {
    const minBound = Number.isFinite(spec.min) ? spec.min : -1;
    const maxBound = Number.isFinite(spec.max) ? spec.max : 1;
    const val = spec.key === 'lipRound'
      ? lipRoundVal
      : clamp(baseParams[spec.key], minBound, maxBound);
    // 境界から離れていれば中心差分、端では片側差分
    const pPlus = clamp(val + step, minBound, maxBound);
    const pMinus = clamp(val - step, minBound, maxBound);
    const span = pPlus - pMinus;
    if (span < 1e-4) continue;

    let fPlus = null;
    let fMinus = null;

    if (pPlus > val + 1e-4) {
      fPlus = getF1F2(
        buildPerturbedParams(baseParams, spec.key, val, pPlus),
        voiceType,
        syncedOptions,
        basePrev
      );
    } else {
      fPlus = base;
    }

    if (pMinus < val - 1e-4) {
      fMinus = getF1F2(
        buildPerturbedParams(baseParams, spec.key, val, pMinus),
        voiceType,
        syncedOptions,
        basePrev
      );
    } else {
      fMinus = base;
    }

    if (!fPlus || !fMinus) continue;

    const df1PerUnit = (fPlus.f1 - fMinus.f1) / span;
    const df2PerUnit = (fPlus.f2 - fMinus.f2) / span;
    const db1PerUnit = (hzToBark(fPlus.f1) - hzToBark(fMinus.f1)) / span;
    const db2PerUnit = (hzToBark(fPlus.f2) - hzToBark(fMinus.f2)) / span;
    const magBark = Math.hypot(db1PerUnit, db2PerUnit);

    results.push({
      key: spec.key,
      label: spec.label,
      shortLabel: spec.shortLabel,
      color: spec.color,
      incText: spec.incText || '',
      decText: spec.decText || '',
      min: minBound,
      max: maxBound,
      currentValue: val,
      df1PerUnit,
      df2PerUnit,
      db1PerUnit,
      db2PerUnit,
      magBark,
    });
  }

  return results;
}

/**
 * 現在の (F1, F2) と目標 (F1, F2)、および感度ベクトルから、
 * 目標に最も近づける調整指示（上位2件）を求める。
 * 許容楕円半径（radiusF1Bark, radiusF2Bark）が指定されている場合は楕円内を isClose とする。
 *
 * @param {{f1: number, f2: number}} currentF
 * @param {{f1: number, f2: number, radiusF1Bark?: number, radiusF2Bark?: number}} targetF
 * @param {Array} sensitivities - computeFormantSensitivities の戻り値
 * @param {object} options - { radiusF1Bark?, radiusF2Bark? }
 */
export function recommendAdjustments(currentF, targetF, sensitivities, options = {}) {
  if (!currentF || !targetF || !Array.isArray(sensitivities)) {
    return { distBark: Infinity, isClose: false, suggestions: [] };
  }

  const db1 = hzToBark(targetF.f1) - hzToBark(currentF.f1);
  const db2 = hzToBark(targetF.f2) - hzToBark(currentF.f2);
  const distBark = Math.hypot(db1, db2);

  const r1 = options.radiusF1Bark ?? targetF.radiusF1Bark;
  const r2 = options.radiusF2Bark ?? targetF.radiusF2Bark;
  const isInside = (Number.isFinite(r1) && r1 > 0 && Number.isFinite(r2) && r2 > 0)
    ? Math.hypot(db1 / r1, db2 / r2) <= 1.0
    : distBark < 0.30;

  if (isInside || distBark < 1e-9) {
    return { distBark, isClose: true, suggestions: [] };
  }

  const u1 = db1 / distBark;
  const u2 = db2 / distBark;

  const targetLarynx = Number.isFinite(Number(options.targetLarynxHeight))
    ? Number(options.targetLarynxHeight)
    : null;

  const scored = [];
  for (const s of sensitivities) {
    const rawDot = s.db1PerUnit * u1 + s.db2PerUnit * u2;
    const direction = rawDot >= 0 ? 1 : -1;
    const proj = Math.abs(rawDot);
    const cosSim = s.magBark > 1e-6 ? proj / s.magBark : 0;

    if (s.key === 'larynxHeight') {
      // 合唱・伊羅モードで喉頭が目標より高く、喉頭を下げることで目標方向へ近づくときだけ候補に含める
      if (targetLarynx === null) continue;
      if (direction >= 0) continue;
      const deficit = s.currentValue - targetLarynx;
      if (deficit <= 0.08 || s.currentValue <= -0.96) continue;
      if (proj < 0.05 || cosSim < 0.55) continue;

      const boost = 1 + 3.5 * cosSim * Math.min(1, deficit / 0.5);
      const effectiveScore = proj * (0.45 + 0.55 * cosSim) * boost;
      scored.push({
        key: s.key,
        label: s.label,
        shortLabel: s.shortLabel,
        color: s.color,
        direction: -1,
        score: effectiveScore,
        dotBark: proj,
        cosSim,
        instruction: s.decText || '喉頭を下げる',
      });
      continue;
    }

    // すでにスライダー端に張り付いている方向は除外
    if (direction > 0 && s.currentValue >= 0.96) continue;
    if (direction < 0 && s.currentValue <= -0.96) continue;
    if (proj < 0.05) continue;

    // 目標方向との一致度（cos類似度）も考慮し、横ずれが大きいだけの操作を抑える
    const effectiveScore = proj * (0.45 + 0.55 * cosSim);

    scored.push({
      key: s.key,
      label: s.label,
      shortLabel: s.shortLabel,
      color: s.color,
      direction,
      score: effectiveScore,
      dotBark: proj,
      cosSim,
      instruction: direction > 0 ? s.incText : s.decText,
    });
  }

  scored.sort((a, b) => b.score - a.score);

  return {
    distBark,
    isClose: false,
    suggestions: scored.slice(0, 2),
  };
}
