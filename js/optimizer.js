/**
 * 母音プリセット数値最適化モジュール（DOM非依存の純粋モジュール）
 *
 * Nelder-Mead シンプレックス法により、目標フォルマント（F1, F2, 可能なら F3）に
 * 計算結果が近づく8次元調音パラメータを求める。
 *
 * 不自然な形状を避けるため全パラメータに正則化をかけ、
 * とくに喉頭の高さ・喉頭管の狭め・唇の突き出し・舌尖が大きく振れすぎないようにする。
 */

import {
  PARAM_KEYS,
  D_MIN_CM,
  clamp,
  computeVocalTract,
  createNeutralParams,
} from './articulator.js';
import { computeTransferFunction } from './acoustics.js';
import { extractFormants } from './formants.js';

// 各パラメータの正則化重み（喉頭・喉頭管・舌尖は母音で大きく変えない）
const DEFAULT_REG_WEIGHTS = Object.freeze({
  jawOpen: 0.004,
  tongueFrontBack: 0.003,
  tongueHeight: 0.003,
  tongueTipHeight: 0.04,
  lipOpen: 0.005,
  lipProtrusion: 0.035,
  larynxHeight: 0.14,
  epilarynxNarrow: 0.22,
});

function arrayToParams(vec) {
  const p = createNeutralParams();
  for (let i = 0; i < PARAM_KEYS.length; i++) {
    p[PARAM_KEYS[i]] = clamp(vec[i], -1, 1);
  }
  return p;
}

function paramsToArray(params) {
  return PARAM_KEYS.map((k) => clamp(Number(params[k]) || 0, -1, 1));
}

/**
 * 目的関数を評価する。
 */
export function evaluateVowelObjective(vec, target, voiceType = 'male', options = {}) {
  const {
    rounded = false,
    regWeights = DEFAULT_REG_WEIGHTS,
    f3Weight = 0.22,
    df = 15,
  } = options;

  // 範囲外ペナルティ（滑らかなバリア）
  let boundPenalty = 0;
  for (let i = 0; i < vec.length; i++) {
    if (vec[i] > 1) boundPenalty += 4.0 * (vec[i] - 1) * (vec[i] - 1);
    else if (vec[i] < -1) boundPenalty += 4.0 * (-1 - vec[i]) * (-1 - vec[i]);
  }

  const params = arrayToParams(vec);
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

  // パラメータ正則化（円唇母音のみ唇突き出しの基準を +0.35 付近へ緩やかに寄せる）
  for (const key of PARAM_KEYS) {
    const w = regWeights[key] ?? 0.01;
    const center = key === 'lipProtrusion' && rounded ? 0.35 : 0;
    const diff = params[key] - center;
    loss += w * diff * diff;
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
 * 目標フォルマントに最も近づく調音パラメータを多点初期値 Nelder-Mead で最適化する。
 *
 * @param {{f1: number, f2: number, f3?: number|null}} target
 * @param {'male'|'female'} voiceType
 * @param {object} options - { initialGuess?, rounded?, maxIter? }
 */
export function optimizeVowelPreset(target, voiceType = 'male', options = {}) {
  const {
    initialGuess = null,
    rounded = false,
    maxIter = 240,
  } = options;

  const seeds = [];
  if (initialGuess) {
    seeds.push(paramsToArray(initialGuess));
  }
  seeds.push(paramsToArray(createNeutralParams()));

  // F1/F2 の位置に応じた簡易ヒューリスティック初期値も試す
  const scale = voiceType === 'female' ? 1.18 : 1.0;
  const f1Norm = clamp((target.f1 / scale - 500) / 300, -1, 1);
  const f2Norm = clamp((target.f2 / scale - 1500) / 800, -1, 1);
  seeds.push(paramsToArray({
    jawOpen: clamp(0.65 * f1Norm, -0.8, 0.9),
    tongueFrontBack: clamp(0.85 * f2Norm, -0.9, 0.9),
    tongueHeight: clamp(-0.85 * f1Norm, -0.9, 0.9),
    tongueTipHeight: 0,
    lipOpen: rounded ? -0.6 : clamp(0.45 * f1Norm, -0.5, 0.7),
    lipProtrusion: rounded ? 0.45 : -0.1,
    larynxHeight: 0,
    epilarynxNarrow: 0,
  }));

  let best = null;
  const obj = (vec) => evaluateVowelObjective(vec, target, voiceType, { rounded, df: 15 });

  for (const seed of seeds) {
    const res = nelderMead(obj, seed, { maxIter, initialStep: 0.28, tol: 1e-6 });
    if (!best || res.value < best.value) {
      best = res;
    }
  }

  // 最終微調整（10 Hz 刻み）
  const refineObj = (vec) => evaluateVowelObjective(vec, target, voiceType, { rounded, df: 10 });
  const refined = nelderMead(refineObj, best.x, { maxIter: 120, initialStep: 0.08, tol: 1e-7 });
  const bestParams = arrayToParams(refined.x);

  // 小数第3位へ丸めて見やすくする
  for (const key of PARAM_KEYS) {
    bestParams[key] = Math.round(bestParams[key] * 1000) / 1000;
  }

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
