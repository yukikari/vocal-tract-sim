/**
 * 母音プリセット数値最適化モジュール（DOM非依存の純粋モジュール）
 *
 * Nelder-Mead シンプレックス法により、目標フォルマント（F1, F2, 可能なら F3）に
 * 計算結果が近づく4次元母音パラメータ（jawOpen, tongueFrontBack, tongueHeight, lipRound）を求める。
 * 舌尖（tongueTipHeight）は 0 固定、喉頭（larynxHeight）と喉頭管（epilarynxNarrow）は
 * fixedParams（既定 0）に固定する。
 */

import {
  D_MIN_CM,
  clamp,
  computeVocalTract,
} from './articulator.js';
import { computeTransferFunction } from './acoustics.js';
import { extractFormants } from './formants.js';
import {
  VOWEL_PARAM_KEYS,
  createNeutralUiParams,
  normalizeParams,
} from './presets.js';

export const OPT_PARAM_KEYS = VOWEL_PARAM_KEYS;

// 音声学的ソフト制約の既定ペナルティ係数（フォルマント誤差が数%増える程度までは制約を優先）
export const DEFAULT_CONSTRAINT_WEIGHT = 1.5;

// 各パラメータの正則化重み（不自然な極端形状を避けるための弱い正則化）
const DEFAULT_REG_WEIGHTS = Object.freeze({
  jawOpen: 0.004,
  tongueFrontBack: 0.003,
  tongueHeight: 0.003,
  lipRound: 0.006,
});

/**
 * 母音の音声学的分類（height / backness / rounding）に応じたソフト制約の二乗ペナルティを返す。
 *
 * - rounding:
 *     rounded    : lipRound >= +0.3
 *     unrounded  : lipRound <= 0
 *     compressed : |lipRound| <= 0.15
 * - height:
 *     close      : tongueHeight >= +0.2 かつ jawOpen <= 0
 *     open       : tongueHeight <= 0 かつ jawOpen >= +0.2
 *     close-mid  : |tongueHeight| <= 0.7
 *     open-mid   : -0.85 <= tongueHeight <= 0.25（半狭母音 [o] 等より舌を低く保つ）
 *     mid        : |tongueHeight| <= 0.45
 * - backness:
 *     front      : tongueFrontBack >= +0.2
 *     back       : tongueFrontBack <= -0.2
 *     central    : |tongueFrontBack| <= 0.4
 */
export function computePhoneticConstraintPenalty(params, classification) {
  if (!classification || typeof classification !== 'object') return 0;
  const { height = null, backness = null, rounding = null } = classification;
  const jawOpen = Number(params && params.jawOpen) || 0;
  const tongueFrontBack = Number(params && params.tongueFrontBack) || 0;
  const tongueHeight = Number(params && params.tongueHeight) || 0;
  const lipRound = Number(params && params.lipRound) || 0;
  let pen = 0;

  // rounding
  if (rounding === 'rounded') {
    if (lipRound < 0.3) {
      const d = 0.3 - lipRound;
      pen += d * d;
    }
  } else if (rounding === 'unrounded') {
    if (lipRound > 0) {
      pen += lipRound * lipRound;
    }
  } else if (rounding === 'compressed') {
    const absLr = Math.abs(lipRound);
    if (absLr > 0.15) {
      const d = absLr - 0.15;
      pen += d * d;
    }
  }

  // height
  if (height === 'close') {
    if (tongueHeight < 0.2) {
      const d = 0.2 - tongueHeight;
      pen += d * d;
    }
    if (jawOpen > 0) {
      pen += jawOpen * jawOpen;
    }
  } else if (height === 'open') {
    if (tongueHeight > 0) {
      pen += tongueHeight * tongueHeight;
    }
    if (jawOpen < 0.2) {
      const d = 0.2 - jawOpen;
      pen += d * d;
    }
  } else if (height === 'close-mid') {
    const absTh = Math.abs(tongueHeight);
    if (absTh > 0.7) {
      const d = absTh - 0.7;
      pen += d * d;
    }
  } else if (height === 'open-mid') {
    if (tongueHeight > 0.25) {
      const d = tongueHeight - 0.25;
      pen += d * d;
    } else if (tongueHeight < -0.85) {
      const d = -0.85 - tongueHeight;
      pen += d * d;
    }
  } else if (height === 'mid') {
    const absTh = Math.abs(tongueHeight);
    if (absTh > 0.45) {
      const d = absTh - 0.45;
      pen += d * d;
    }
  }

  // backness
  if (backness === 'front') {
    if (tongueFrontBack < 0.2) {
      const d = 0.2 - tongueFrontBack;
      pen += d * d;
    }
  } else if (backness === 'back') {
    if (tongueFrontBack > -0.2) {
      const d = tongueFrontBack - (-0.2);
      pen += d * d;
    }
  } else if (backness === 'central') {
    const absFb = Math.abs(tongueFrontBack);
    if (absFb > 0.4) {
      const d = absFb - 0.4;
      pen += d * d;
    }
  }

  return pen;
}

/**
 * 音声学的分類を満たす領域内の標準的な初期値ベクトル [jawOpen, tongueFrontBack, tongueHeight, lipRound] を生成する。
 */
export function buildClassificationSeed(classification, target = null, voiceType = 'male') {
  const scale = voiceType === 'female' ? 1.18 : 1.0;
  const f1Norm = target && Number.isFinite(target.f1)
    ? clamp((target.f1 / scale - 500) / 300, -1, 1)
    : 0;
  const f2Norm = target && Number.isFinite(target.f2)
    ? clamp((target.f2 / scale - 1500) / 800, -1, 1)
    : 0;

  let jawOpen = clamp(0.65 * f1Norm, -0.8, 0.9);
  let tongueFrontBack = clamp(0.85 * f2Norm, -0.9, 0.9);
  let tongueHeight = clamp(-0.85 * f1Norm, -0.9, 0.9);
  let lipRound = clamp(-0.20 * Math.max(0, f1Norm), -0.4, 0);

  if (classification && typeof classification === 'object') {
    const { height, backness, rounding } = classification;
    if (height === 'close') {
      jawOpen = clamp(jawOpen, -0.6, -0.15);
      tongueHeight = clamp(tongueHeight, 0.55, 0.9);
    } else if (height === 'open') {
      jawOpen = clamp(jawOpen, 0.45, 0.85);
      tongueHeight = clamp(tongueHeight, -0.9, -0.35);
    } else if (height === 'close-mid') {
      tongueHeight = clamp(tongueHeight, -0.4, 0.55);
    } else if (height === 'open-mid') {
      tongueHeight = clamp(tongueHeight, -0.45, 0.25);
    } else if (height === 'mid') {
      jawOpen = clamp(jawOpen, -0.2, 0.2);
      tongueHeight = clamp(tongueHeight, -0.2, 0.2);
    }

    if (backness === 'front') {
      tongueFrontBack = clamp(tongueFrontBack, 0.35, 0.85);
    } else if (backness === 'back') {
      tongueFrontBack = clamp(tongueFrontBack, -0.85, -0.35);
    } else if (backness === 'central') {
      tongueFrontBack = clamp(tongueFrontBack, -0.3, 0.3);
    }

    if (rounding === 'rounded') {
      lipRound = 0.55;
    } else if (rounding === 'compressed') {
      lipRound = -0.04;
    } else if (rounding === 'unrounded') {
      lipRound = clamp(lipRound, -0.35, -0.05);
    }
  }

  return [jawOpen, tongueFrontBack, tongueHeight, lipRound];
}

/**
 * 4次元ベクトル [jawOpen, tongueFrontBack, tongueHeight, lipRound] を
 * computeVocalTract 互換のパラメータオブジェクトへ展開する。
 */
export function vec4ToParams(vec, fixedParams = {}) {
  const jawOpen = clamp(Number(vec[0]) || 0, -1, 1) || 0;
  const tongueFrontBack = clamp(Number(vec[1]) || 0, -1, 1) || 0;
  const tongueHeight = clamp(Number(vec[2]) || 0, -1, 1) || 0;
  const lipRound = clamp(Number(vec[3]) || 0, -1, 1) || 0;
  const larynxHeight = clamp(Number(fixedParams && fixedParams.larynxHeight) || 0, -1, 1) || 0;
  const epilarynxNarrow = clamp(Number(fixedParams && fixedParams.epilarynxNarrow) || 0, -1, 1) || 0;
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
 * パラメータオブジェクト（新旧形式どちらでも可）から4次元ベクトルを取り出す。
 */
export function paramsToVec4(params = {}) {
  const p = normalizeParams(params, { clampLarynxToLowerOnly: false });
  return [p.jawOpen, p.tongueFrontBack, p.tongueHeight, p.lipRound];
}

/**
 * 目的関数を評価する（4次元母音パラメータ＋固定の喉頭・喉頭管）。
 */
export function evaluateVowelObjective(vec, target, voiceType = 'male', options = {}) {
  const {
    rounded = false,
    classification = null,
    constraintWeight = DEFAULT_CONSTRAINT_WEIGHT,
    regWeights = DEFAULT_REG_WEIGHTS,
    fixedParams = null,
    f3Weight = 0.22,
    df = 15,
  } = options;

  // 範囲外ペナルティ（滑らかなバリア）
  let boundPenalty = 0;
  for (let i = 0; i < vec.length; i++) {
    if (vec[i] > 1) boundPenalty += 4.0 * (vec[i] - 1) * (vec[i] - 1);
    else if (vec[i] < -1) boundPenalty += 4.0 * (-1 - vec[i]) * (-1 - vec[i]);
  }

  const params = vec4ToParams(vec, fixedParams || {});
  const tract = computeVocalTract(params, voiceType);
  const tf = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: true,
    radiationModel: 'piston',
    fMin: 0,
    fMax: target.f3 ? Math.max(4200, Math.min(5000, target.f3 + 600)) : 3400,
    df,
  });
  const formants = extractFormants(tf.freqs, tf.huMag, { maxFormants: 4, voiceType });

  if (!formants[0] || !formants[1]) {
    return 1e4 + boundPenalty;
  }

  const f1 = formants[0].freq;
  const f2 = formants[1].freq;
  const e1 = Math.log(f1 / target.f1);
  const e2 = Math.log(f2 / target.f2);
  let loss = e1 * e1 + e2 * e2;

  if (target.f3 && formants[2]) {
    const e3 = Math.log(formants[2].freq / target.f3);
    loss += f3Weight * e3 * e3;
  }

  // パラメータ正則化（円唇・圧縮・非円唇で lipRound の緩やかな中心を切り替える）
  const roundingMode = classification && classification.rounding
    ? classification.rounding
    : (rounded ? 'rounded' : 'unrounded');
  const lipCenter = roundingMode === 'rounded'
    ? 0.40
    : roundingMode === 'compressed'
      ? -0.03
      : -0.10;
  for (const key of OPT_PARAM_KEYS) {
    const w = regWeights[key] ?? 0.005;
    const center = key === 'lipRound' ? lipCenter : 0;
    const diff = params[key] - center;
    loss += w * diff * diff;
  }

  // 音声学的分類（height / backness / rounding）に基づくソフト制約ペナルティ
  if (classification && constraintWeight > 0) {
    loss += constraintWeight * computePhoneticConstraintPenalty(params, classification);
  }

  // 閉鎖下限に近い極端な狭めへのペナルティ
  const safeFloor = D_MIN_CM + 0.14;
  if (tract.minDistanceCm < safeFloor) {
    const pen = (safeFloor - tract.minDistanceCm) / safeFloor;
    loss += 0.35 * pen * pen;
  }

  return loss + boundPenalty;
}

/**
 * Nelder-Mead 法（最小化）
 */
export function nelderMead(fn, x0, options = {}) {
  const {
    maxIter = 240,
    initialStep = 0.25,
    tol = 1e-6,
  } = options;

  const n = x0.length;
  const alpha = 1.0;
  const gamma = 2.0;
  const rho = 0.5;
  const sigma = 0.5;

  const simplex = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const v = x0.slice();
    v[i] = clamp(v[i] + (v[i] > 0.5 ? -initialStep : initialStep), -1, 1);
    simplex.push(v);
  }

  const values = simplex.map((v) => fn(v));
  let iter = 0;

  for (iter = 0; iter < maxIter; iter++) {
    // 昇順ソート
    const order = values.map((val, idx) => ({ val, idx })).sort((a, b) => a.val - b.val);
    const sortedSimplex = order.map((o) => simplex[o.idx]);
    const sortedValues = order.map((o) => o.val);
    for (let i = 0; i <= n; i++) {
      simplex[i] = sortedSimplex[i];
      values[i] = sortedValues[i];
    }

    if (values[n] - values[0] < tol) break;

    // 重心（最悪点を除く）
    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        centroid[j] += simplex[i][j] / n;
      }
    }

    // 反射
    const xr = centroid.map((c, j) => c + alpha * (c - simplex[n][j]));
    const fr = fn(xr);

    if (fr < values[0]) {
      // 拡大
      const xe = centroid.map((c, j) => c + gamma * (xr[j] - c));
      const fe = fn(xe);
      if (fe < fr) {
        simplex[n] = xe;
        values[n] = fe;
      } else {
        simplex[n] = xr;
        values[n] = fr;
      }
    } else if (fr < values[n - 1]) {
      simplex[n] = xr;
      values[n] = fr;
    } else {
      // 収縮
      const xc = fr < values[n]
        ? centroid.map((c, j) => c + rho * (xr[j] - c))
        : centroid.map((c, j) => c + rho * (simplex[n][j] - c));
      const fc = fn(xc);
      if (fc < Math.min(fr, values[n])) {
        simplex[n] = xc;
        values[n] = fc;
      } else {
        // 全体縮小
        for (let i = 1; i <= n; i++) {
          for (let j = 0; j < n; j++) {
            simplex[i][j] = simplex[0][j] + sigma * (simplex[i][j] - simplex[0][j]);
          }
          values[i] = fn(simplex[i]);
        }
      }
    }
  }

  let bestIdx = 0;
  for (let i = 1; i <= n; i++) {
    if (values[i] < values[bestIdx]) bestIdx = i;
  }
  return { x: simplex[bestIdx], value: values[bestIdx], iterations: iter };
}

/**
 * 目標フォルマントに最も近づく4次元母音パラメータを多点初期値 Nelder-Mead で最適化する。
 * 舌尖・喉頭・喉頭管は 0（または fixedParams）に固定する。
 *
 * @param {{f1: number, f2: number, f3?: number|null}} target
 * @param {'male'|'female'} voiceType
 * @param {object} options - { initialGuess?, rounded?, maxIter?, fixedParams? }
 */
export function optimizeVowelPreset(target, voiceType = 'male', options = {}) {
  const {
    initialGuess = null,
    rounded = false,
    classification = null,
    constraintWeight = DEFAULT_CONSTRAINT_WEIGHT,
    maxIter = 240,
    fixedParams = { larynxHeight: 0, epilarynxNarrow: 0 },
  } = options;

  const effClassification = classification || (rounded ? { rounding: 'rounded' } : null);
  const seeds = [];
  if (initialGuess) {
    seeds.push(paramsToVec4(initialGuess));
  }
  seeds.push(buildClassificationSeed(effClassification, target, voiceType));
  seeds.push(paramsToVec4(createNeutralUiParams()));

  let best = null;
  const obj = (vec) => evaluateVowelObjective(vec, target, voiceType, {
    rounded,
    classification,
    constraintWeight,
    fixedParams,
    df: 15,
  });

  for (const seed of seeds) {
    const res = nelderMead(obj, seed, { maxIter, initialStep: 0.28, tol: 1e-6 });
    if (!best || res.value < best.value) {
      best = res;
    }
  }

  // 最終微調整（10 Hz 刻み）
  const refineObj = (vec) => evaluateVowelObjective(vec, target, voiceType, {
    rounded,
    classification,
    constraintWeight,
    fixedParams,
    df: 10,
  });
  const refined = nelderMead(refineObj, best.x, { maxIter: 120, initialStep: 0.08, tol: 1e-7 });

  const round3 = (v) => {
    const r = Math.round(clamp(v, -1, 1) * 1000) / 1000;
    return Object.is(r, -0) ? 0 : r;
  };
  const roundedVec = refined.x.map(round3);
  const bestParams = vec4ToParams(roundedVec, fixedParams);
  bestParams.lipOpen = round3(-bestParams.lipRound);
  bestParams.lipProtrusion = round3(bestParams.lipRound);
  bestParams.larynxHeight = round3(bestParams.larynxHeight);
  bestParams.epilarynxNarrow = round3(bestParams.epilarynxNarrow);

  const finalTract = computeVocalTract(bestParams, voiceType);
  const finalTf = computeTransferFunction(finalTract.sections, {
    includeLosses: true,
    includeRadiation: true,
    radiationModel: 'piston',
    fMin: 0,
    fMax: 5000,
    df: 10,
  });
  const achieved = extractFormants(finalTf.freqs, finalTf.huMag, { maxFormants: 4, voiceType });

  return {
    params: bestParams,
    achievedFormants: {
      f1: achieved[0] ? Math.round(achieved[0].freq) : null,
      f2: achieved[1] ? Math.round(achieved[1].freq) : null,
      f3: achieved[2] ? Math.round(achieved[2].freq) : null,
    },
    loss: refined.value,
    iterations: best.iterations + refined.iterations,
  };
}
