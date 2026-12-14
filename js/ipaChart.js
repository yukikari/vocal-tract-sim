/**
 * IPA 母音図（母音四角形・台形）の座標系・正準位置・Bark 空間換算モジュール
 * （DOM 非依存の純粋モジュール）
 *
 * 座標系:
 *   - x ∈ [0, 1]: 0 = 前舌（狭母音）, 1 = 後舌
 *   - y ∈ [0, 1]: 0 = 狭 (close), 1/3 = 半狭 (close-mid), 1/2 = 中 (mid),
 *                 2/3 = 半広 (open-mid), 1 = 広 (open)
 *   - 前舌側の左端は y に比例して右へずれる: xFront(y) = 0.5 * y
 *   - 後舌側の右端は常に 1: xBack(y) = 1
 *   - 中舌の位置は左端と右端の中点: xCentral(y) = 0.5 * (xFront(y) + 1)
 *
 * 換算式（Bark 空間の一次式 + ガウス基底による基準母音補正）:
 *   入力ベクトル q = (B1, B2, s * r), B1 = hzToBark(F1), B2 = hzToBark(F2), r = lipRound
 *   1. 一次式（アフィン変換）:
 *      x_aff = a0 + a1 * B1 + a2 * B2 + a3 * r
 *      y_aff = b0 + b1 * B1 + b2 * B2
 *      係数は声種（male / female）ごとに、その声種の公表基準母音（formants が null でない
 *      話し声系列）の (F1, F2) と presets の lipRound を入力、正準位置を出力として
 *      正規方程式（最小二乗法）で求める。
 *   2. ガウス基底（RBF）による残差補正:
 *      各基準母音 i の残差 e_i = 正準位置 - 一次式(q_i) に対して
 *      (Φ + λI) W = E（Φ_ij = exp(-|q_i - q_j|² / (2σ²))）を解き、
 *      p(q) = 一次式(q) + Σ_i W_i φ(|q - q_i|) で写す。
 *      基準母音付近では正準位置に一致し、十分に離れると一次式に戻る。
 *      結果はプリセットオブジェクトごとにキャッシュする。
 */

import { VOWELS, getVowelById, hzToBark } from './vowelData.js';
import { FALLBACK_PRESETS, extractLipRound } from './presets.js';

export const IPA_HEIGHT_Y = Object.freeze({
  close: 0,
  'close-mid': 1 / 3,
  mid: 0.5,
  'open-mid': 2 / 3,
  open: 1,
});

export const IPA_HEIGHT_LEVELS = Object.freeze([
  Object.freeze({ key: 'close', label: '狭', y: 0 }),
  Object.freeze({ key: 'close-mid', label: '半狭', y: 1 / 3 }),
  Object.freeze({ key: 'open-mid', label: '半広', y: 2 / 3 }),
  Object.freeze({ key: 'open', label: '広', y: 1 }),
]);

export const IPA_CLAMP_MARGIN = 0.08;

/**
 * 現在と目標の lipRound の差に対して助言を出すしきい値。
 */
export const LIP_ROUND_MISMATCH_THRESHOLD = 0.35;

/**
 * ガウス基底補正の入力ベクトル q = (B1, B2, s * r) における lipRound の重み係数 s（設計値）。
 * 唇の丸め 1 を Bark 1.5 相当として扱う。
 */
export const IPA_RBF_LIP_SCALE = 1.5;

/**
 * ガウス基底 φ(d) = exp(-d² / (2σ²)) の幅 σ [Bark]。
 */
export const IPA_RBF_SIGMA = 1.0;

/**
 * ガウス基底補間 (Φ + λI) W = E の正則化係数 λ。
 */
export const IPA_RBF_LAMBDA = 0.2;

/**
 * 正準位置の上書き表。
 * - ipa_a は IPA 公式図どおり「広・前舌」（vowelData では最適化の都合で central）。
 * - 日本語 5 母音は IPA 図上の対応位置を明示（ja_u は狭・後舌寄りの中舌）。
 */
export const CANONICAL_OVERRIDES = Object.freeze({
  ipa_a: Object.freeze({ height: 'open', backness: 'front', rounded: false }),
  ja_a: Object.freeze({ height: 'open', backness: 'central', rounded: false }),
  ja_u: Object.freeze({ height: 'close', backness: 'central-back', rounded: false }),
  ja_o: Object.freeze({ height: 'close-mid', backness: 'back', rounded: true }),
  ja_e: Object.freeze({ height: 'close-mid', backness: 'front', rounded: false }),
  ja_i: Object.freeze({ height: 'close', backness: 'front', rounded: false }),
});

/**
 * 基本母音の参照系列（CARDINAL_VOWELS: cv_*）の IPA 図上の正準位置。
 */
export const CARDINAL_CANONICAL_SPECS = Object.freeze({
  cv_i: Object.freeze({ height: 'close', backness: 'front', rounded: false }),
  cv_e: Object.freeze({ height: 'close-mid', backness: 'front', rounded: false }),
  cv_eh: Object.freeze({ height: 'open-mid', backness: 'front', rounded: false }),
  cv_a: Object.freeze({ height: 'open', backness: 'front', rounded: false }),
  cv_aa: Object.freeze({ height: 'open', backness: 'back', rounded: false }),
  cv_ao: Object.freeze({ height: 'open-mid', backness: 'back', rounded: true }),
  cv_o: Object.freeze({ height: 'close-mid', backness: 'back', rounded: true }),
  cv_u: Object.freeze({ height: 'close', backness: 'back', rounded: true }),
  cv_y: Object.freeze({ height: 'close', backness: 'front', rounded: true }),
  cv_eu: Object.freeze({ height: 'close-mid', backness: 'front', rounded: true }),
  cv_oe: Object.freeze({ height: 'open-mid', backness: 'front', rounded: true }),
  cv_u_unr: Object.freeze({ height: 'close', backness: 'back', rounded: false }),
});

const transformCache = new WeakMap();

/**
 * IPA 母音台形の左端（前舌）x 座標: xFront(y) = 0.5 * y。
 */
export function xFront(y) {
  return 0.5 * y;
}

/**
 * IPA 母音台形の右端（後舌）x 座標: 常に 1。
 */
export function xBack(_y = 0) {
  return 1;
}

/**
 * IPA 母音台形の中舌 x 座標（左端と右端の中点）。
 */
export function xCentral(y) {
  return 0.5 * (xFront(y) + 1);
}

/**
 * height と backness から台形内の正準座標 (x, y) を計算する。
 */
export function positionFromHeightBackness(height, backness) {
  const y = Object.prototype.hasOwnProperty.call(IPA_HEIGHT_Y, height)
    ? IPA_HEIGHT_Y[height]
    : 0.5;
  let x;
  if (backness === 'front') {
    x = xFront(y);
  } else if (backness === 'back') {
    x = 1;
  } else if (backness === 'central-back') {
    x = 0.5 * (xCentral(y) + 1);
  } else {
    x = xCentral(y);
  }
  return { x, y };
}

/**
 * 母音オブジェクトまたは母音 ID の IPA 図上の正準位置を返す。
 * 円唇の組は同じ (x, y) を返し、左右のずらしは描画側が rounded フラグで行う。
 */
export function getCanonicalIpaPosition(vowelOrId) {
  const id = typeof vowelOrId === 'string'
    ? vowelOrId
    : (vowelOrId && vowelOrId.id) || null;

  if (id && Object.prototype.hasOwnProperty.call(CARDINAL_CANONICAL_SPECS, id)) {
    const spec = CARDINAL_CANONICAL_SPECS[id];
    const pos = positionFromHeightBackness(spec.height, spec.backness);
    return { ...pos, height: spec.height, backness: spec.backness, rounded: spec.rounded };
  }

  if (id && Object.prototype.hasOwnProperty.call(CANONICAL_OVERRIDES, id)) {
    const spec = CANONICAL_OVERRIDES[id];
    const pos = positionFromHeightBackness(spec.height, spec.backness);
    return { ...pos, height: spec.height, backness: spec.backness, rounded: spec.rounded };
  }

  const v = typeof vowelOrId === 'string'
    ? getVowelById(vowelOrId)
    : (vowelOrId && vowelOrId.vowel) || vowelOrId;
  if (!v || !v.height || !v.backness) return null;

  const pos = positionFromHeightBackness(v.height, v.backness);
  const rounded = Boolean(v.rounded || v.rounding === 'rounded');
  return { ...pos, height: v.height, backness: v.backness, rounded };
}

/**
 * 台形から外れた点を余白 margin（既定 0.08）でクランプする。
 */
export function clampToIpaTrapezoid(rawX, rawY, margin = IPA_CLAMP_MARGIN) {
  const m = Math.max(0, Number.isFinite(margin) ? margin : IPA_CLAMP_MARGIN);
  const yBase = Math.max(0, Math.min(1, rawY));
  const outsideTrapezoid = rawY < 0 || rawY > 1 || rawX < xFront(yBase) || rawX > 1;

  const y = Math.max(-m, Math.min(1 + m, rawY));
  const yRef = Math.max(0, Math.min(1, y));
  const minX = xFront(yRef) - m;
  const maxX = 1 + m;
  const x = Math.max(minX, Math.min(maxX, rawX));
  const clamped = x !== rawX || y !== rawY;

  return { x, y, rawX, rawY, clamped, outsideTrapezoid };
}

/**
 * 部分ピボット選択付きガウス消去法で連立一次方程式 A x = b を解く。
 */
export function solveLinearSystem(matrix, rhs) {
  const n = rhs.length;
  if (!Array.isArray(matrix) || matrix.length !== n || n === 0) {
    throw new Error('Invalid matrix dimensions for solveLinearSystem');
  }

  const aug = new Array(n);
  for (let i = 0; i < n; i++) {
    const row = new Float64Array(n + 1);
    for (let j = 0; j < n; j++) row[j] = matrix[i][j];
    row[n] = rhs[i];
    aug[i] = row;
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(aug[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-12) {
      throw new Error('Singular or ill-conditioned matrix in solveLinearSystem');
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = aug[r][col] / pivot;
      if (factor === 0) continue;
      aug[r][col] = 0;
      for (let c = col + 1; c <= n; c++) {
        aug[r][c] -= factor * aug[col][c];
      }
    }
  }

  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = aug[r][n];
    for (let c = r + 1; c < n; c++) {
      sum -= aug[r][c] * x[c];
    }
    x[r] = sum / aug[r][r];
  }
  return x;
}

function fitOrdinaryLeastSquares(rows, targets) {
  const m = rows.length;
  const p = rows[0].length;
  const ata = Array.from({ length: p }, () => new Float64Array(p));
  const aty = new Float64Array(p);

  for (let i = 0; i < m; i++) {
    const row = rows[i];
    const y = targets[i];
    for (let j = 0; j < p; j++) {
      const rj = row[j];
      aty[j] += rj * y;
      for (let k = j; k < p; k++) {
        ata[j][k] += rj * row[k];
      }
    }
  }
  for (let j = 0; j < p; j++) {
    for (let k = 0; k < j; k++) {
      ata[j][k] = ata[k][j];
    }
  }

  return solveLinearSystem(ata, aty);
}

/**
 * 指定した声種の基準母音（formants が null でない話し声系列）と presets の lipRound から、
 * Bark 空間 → IPA 台形座標の一次換算係数（最小二乗法）と、
 * 基準母音での残差を補間するガウス基底（RBF）の重みを求める。
 */
export function fitIpaTransform(voiceType = 'male', presets = FALLBACK_PRESETS) {
  const vt = voiceType === 'female' ? 'female' : 'male';
  const presetTable = (presets && presets[vt]) || FALLBACK_PRESETS[vt] || FALLBACK_PRESETS.male;

  const xRows = [];
  const xTargets = [];
  const yRows = [];
  const yTargets = [];
  const samples = [];

  for (const v of VOWELS) {
    const ref = v.formants && v.formants[vt];
    if (!ref || !Number.isFinite(ref.f1) || !Number.isFinite(ref.f2)) continue;
    const canonical = getCanonicalIpaPosition(v);
    if (!canonical) continue;

    const rawPreset = presetTable[v.id] || (FALLBACK_PRESETS[vt] && FALLBACK_PRESETS[vt][v.id]);
    const r = rawPreset ? extractLipRound(rawPreset) : 0;
    const b1 = hzToBark(ref.f1);
    const b2 = hzToBark(ref.f2);

    xRows.push([1, b1, b2, r]);
    xTargets.push(canonical.x);
    yRows.push([1, b1, b2]);
    yTargets.push(canonical.y);
    samples.push({ id: v.id, b1, b2, r, canonical });
  }

  const ax = fitOrdinaryLeastSquares(xRows, xTargets);
  const by = fitOrdinaryLeastSquares(yRows, yTargets);

  const n = samples.length;
  const lipScale = IPA_RBF_LIP_SCALE;
  const sigma = IPA_RBF_SIGMA;
  const lambda = IPA_RBF_LAMBDA;
  const invTwoSigmaSq = 1 / (2 * sigma * sigma);

  const centers = new Array(n);
  const resX = new Array(n);
  const resY = new Array(n);
  let sumAffineDist = 0;

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const pxAff = ax[0] + ax[1] * s.b1 + ax[2] * s.b2 + ax[3] * s.r;
    const pyAff = by[0] + by[1] * s.b1 + by[2] * s.b2;
    const ex = s.canonical.x - pxAff;
    const ey = s.canonical.y - pyAff;
    resX[i] = ex;
    resY[i] = ey;
    sumAffineDist += Math.hypot(ex, ey);
    centers[i] = Object.freeze([s.b1, s.b2, lipScale * s.r]);
  }
  const affineMeanError = n > 0 ? sumAffineDist / n : 0;

  let weights = [];
  if (n > 0) {
    const gram = Array.from({ length: n }, () => new Float64Array(n));
    for (let i = 0; i < n; i++) {
      gram[i][i] = 1 + lambda;
      const ci = centers[i];
      for (let j = i + 1; j < n; j++) {
        const cj = centers[j];
        const d0 = ci[0] - cj[0];
        const d1 = ci[1] - cj[1];
        const d2 = ci[2] - cj[2];
        const phi = Math.exp(-(d0 * d0 + d1 * d1 + d2 * d2) * invTwoSigmaSq);
        gram[i][j] = phi;
        gram[j][i] = phi;
      }
    }
    const wx = solveLinearSystem(gram, resX);
    const wy = solveLinearSystem(gram, resY);
    weights = new Array(n);
    for (let i = 0; i < n; i++) {
      weights[i] = Object.freeze([wx[i], wy[i]]);
    }
  }

  const baseTransform = {
    voiceType: vt,
    ax: Object.freeze(ax), // [a0, a1, a2, a3]
    by: Object.freeze(by), // [b0, b1, b2]
    centers: Object.freeze(centers),
    weights: Object.freeze(weights),
    sigma,
    lambda,
    lipScale,
    sampleCount: n,
    affineMeanError,
  };

  let sumDist = 0;
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const mapped = barkToIpa(s.b1, s.b2, s.r, baseTransform);
    sumDist += Math.hypot(mapped.x - s.canonical.x, mapped.y - s.canonical.y);
  }
  const meanError = n > 0 ? sumDist / n : 0;

  return Object.freeze({
    ...baseTransform,
    meanError,
  });
}

/**
 * 声種・プリセットごとの換算係数を取得する（キャッシュあり）。
 */
export function getIpaTransform(voiceType = 'male', presets = FALLBACK_PRESETS) {
  const vt = voiceType === 'female' ? 'female' : 'male';
  const key = (presets && typeof presets === 'object') ? presets : FALLBACK_PRESETS;
  let bucket = transformCache.get(key);
  if (!bucket) {
    bucket = { male: null, female: null };
    transformCache.set(key, bucket);
  }
  if (!bucket[vt]) {
    bucket[vt] = fitIpaTransform(vt, key);
  }
  return bucket[vt];
}

/**
 * Bark 座標 (b1, b2) と lipRound から IPA 図の未クランプ座標 (x, y) を計算する。
 * transform.weights が空でない場合は、一次式にガウス基底による基準母音補正を加える。
 */
export function barkToIpa(b1, b2, lipRound = 0, transform) {
  const r = Number.isFinite(lipRound) ? lipRound : 0;
  const [a0, a1, a2, a3] = transform.ax;
  const [b0, b1c, b2c] = transform.by;
  let x = a0 + a1 * b1 + a2 * b2 + a3 * r;
  let y = b0 + b1c * b1 + b2c * b2;

  const centers = transform.centers;
  const weights = transform.weights;
  if (Array.isArray(centers) && Array.isArray(weights) && weights.length > 0) {
    const n = Math.min(centers.length, weights.length);
    const sigma = Number.isFinite(transform.sigma) && transform.sigma > 0
      ? transform.sigma
      : IPA_RBF_SIGMA;
    const lipScale = Number.isFinite(transform.lipScale)
      ? transform.lipScale
      : IPA_RBF_LIP_SCALE;
    const invTwoSigmaSq = 1 / (2 * sigma * sigma);
    const q2 = lipScale * r;

    for (let i = 0; i < n; i++) {
      const c = centers[i];
      const w = weights[i];
      const d0 = b1 - c[0];
      const d1 = b2 - c[1];
      const d2 = q2 - c[2];
      const phi = Math.exp(-(d0 * d0 + d1 * d1 + d2 * d2) * invTwoSigmaSq);
      x += w[0] * phi;
      y += w[1] * phi;
    }
  }

  return { x, y };
}

/**
 * フォルマント (f1, f2) [Hz] と lipRound から IPA 図上の座標（余白クランプ付き）を求める。
 */
export function formantsToIpa(
  f1,
  f2,
  lipRound = 0,
  voiceType = 'male',
  presets = FALLBACK_PRESETS,
  options = {}
) {
  if (!Number.isFinite(f1) || !Number.isFinite(f2)) return null;
  const transform = options.transform || getIpaTransform(voiceType, presets);
  const raw = barkToIpa(hzToBark(f1), hzToBark(f2), lipRound, transform);
  const margin = Number.isFinite(options.margin) ? options.margin : IPA_CLAMP_MARGIN;
  return clampToIpaTrapezoid(raw.x, raw.y, margin);
}

/**
 * Bark 空間の許容楕円（中心 centerF1, centerF2、半径 radiusF1Bark × radiusF2Bark）の
 * 境界点を1点ずつ換算式で IPA 図上の閉曲線へ写す。
 * ガウス基底の補正を含むため厳密な楕円にはならないが、境界点をそのまま写すことで許容域を表す。
 */
export function projectEllipseToIpa(
  centerF1,
  centerF2,
  radiusF1Bark,
  radiusF2Bark,
  lipRound = 0,
  voiceType = 'male',
  presets = FALLBACK_PRESETS,
  segments = 48,
  options = {}
) {
  if (!Number.isFinite(centerF1) || !Number.isFinite(centerF2)) return null;
  const r1 = Number.isFinite(radiusF1Bark) ? radiusF1Bark : 0.35;
  const r2 = Number.isFinite(radiusF2Bark) ? radiusF2Bark : 0.35;
  const transform = (options && options.transform) || getIpaTransform(voiceType, presets);
  const b1c = hzToBark(centerF1);
  const b2c = hzToBark(centerF2);
  const center = barkToIpa(b1c, b2c, lipRound, transform);

  const n = Math.max(8, Math.round(segments));
  const points = new Array(n);
  for (let i = 0; i < n; i++) {
    const th = (2 * Math.PI * i) / n;
    const b1 = b1c + r1 * Math.sin(th);
    const b2 = b2c + r2 * Math.cos(th);
    points[i] = barkToIpa(b1, b2, lipRound, transform);
  }

  return {
    center,
    points,
    linearMatrix: [
      [transform.ax[1], transform.ax[2]],
      [transform.by[1], transform.by[2]],
    ],
  };
}

/**
 * 現在と目標の唇の丸め（lipRound ∈ [-1, +1]）の差がしきい値（既定 0.35）を超えるか判定する。
 *
 * @param {number} current - 現在の lipRound
 * @param {number} target - 目標の lipRound
 * @param {number} [threshold=0.35] - 許容差の上限（これを超えると mismatch=true）
 * @returns {{ mismatch: boolean, direction: 'more' | 'less' | null, diff: number }}
 *   - direction === 'more': 目標より丸めが足りない（もっと丸める）
 *   - direction === 'less': 目標より丸めが強い（丸めを緩める）
 *   - direction === null: しきい値以下、または入力が有限数でない
 */
export function lipRoundMismatch(current, target, threshold = LIP_ROUND_MISMATCH_THRESHOLD) {
  if (!Number.isFinite(current) || !Number.isFinite(target)) {
    return { mismatch: false, direction: null, diff: 0 };
  }
  const thr = Number.isFinite(threshold) && threshold >= 0
    ? threshold
    : LIP_ROUND_MISMATCH_THRESHOLD;
  const diff = current - target;
  if (Math.abs(diff) <= thr + 1e-12) {
    return { mismatch: false, direction: null, diff };
  }
  return {
    mismatch: true,
    direction: diff < 0 ? 'more' : 'less',
    diff,
  };
}

/**
 * 唇の丸めの差に対する助言文（2行目用）を返す。しきい値以内なら null。
 */
export function getLipRoundMismatchMessage(
  current,
  target,
  threshold = LIP_ROUND_MISMATCH_THRESHOLD
) {
  const res = lipRoundMismatch(current, target, threshold);
  if (!res.mismatch) return null;
  return res.direction === 'more'
    ? '唇の丸めが目標と違います（もっと丸める）'
    : '唇の丸めが目標と違います（丸めを緩める）';
}

/**
 * IPA 母音図（台形 [0, 1] × [0, 1]）の Canvas 描画レイアウトを計算する。
 * 台形の左右・上下に十分な余白を取り、クランプ余白（±0.08）の点、円唇/非円唇の組記号、
 * および高音域（最大 2 倍半径）の許容楕円が枠内に収まるように配置する。
 */
export function computeIpaChartLayout(w, h) {
  const width = Math.max(120, Number.isFinite(w) ? w : 360);
  const height = Math.max(120, Number.isFinite(h) ? h : 320);
  const compact = width < 300 || height < 240;

  const baseR = compact ? 9.5 : 10.5;
  const targetR = baseR + 2;
  const pairOffset = compact ? 11.5 : 13;
  const dotOuterR = 11; // 現在点外周リング 9.5 + 線幅余裕
  const edgePad = 6;

  // 左端: 高さの段ラベル（狭・半狭・半広・広）の専有領域
  const heightLabelX = compact ? 25 : 29;
  const leftChrome = compact ? 30 : 35;
  // 上端: 左上の表示切替ピル（高さ約 36px, top: 6px → y=42）の下に前舌・中舌・後舌ラベル
  const topLabelY = compact ? 54 : 56;
  const topChrome = topLabelY + 4;
  const rightChrome = edgePad;
  const bottomChrome = edgePad;

  const availW = Math.max(60, width - leftChrome - rightChrome);
  const availH = Math.max(60, height - topChrome - bottomChrome);

  // 座標空間での余白比（クランプ余白 0.08 と高音域 2 倍楕円が収まる比率）
  const fracL = 0.18;
  const fracR = 0.22;
  const fracT = 0.15;
  const fracB = 0.18;

  const minMarginL = pairOffset + targetR + 3;
  const minMarginR = Math.max(targetR + 6, dotOuterR + 10);
  const minMarginT = Math.max(targetR + 6, dotOuterR + 10);
  const minMarginB = Math.max(targetR + 6, dotOuterR + 10);

  let trapW = availW / (1 + fracL + fracR);
  let marginL = Math.max(minMarginL, IPA_CLAMP_MARGIN * trapW + dotOuterR + 1, fracL * trapW);
  let marginR = Math.max(minMarginR, IPA_CLAMP_MARGIN * trapW + dotOuterR + 1, fracR * trapW);
  if (availW - marginL - marginR < 60) {
    const scale = Math.max(0, (availW - 60) / (marginL + marginR));
    marginL *= scale;
    marginR *= scale;
  }
  trapW = Math.max(60, availW - marginL - marginR);
  const trapL = leftChrome + marginL;

  let trapH = availH / (1 + fracT + fracB);
  let marginT = Math.max(minMarginT, IPA_CLAMP_MARGIN * trapH + dotOuterR + 1, fracT * trapH);
  let marginB = Math.max(minMarginB, IPA_CLAMP_MARGIN * trapH + dotOuterR + 1, fracB * trapH);
  if (availH - marginT - marginB < 60) {
    const scale = Math.max(0, (availH - 60) / (marginT + marginB));
    marginT *= scale;
    marginB *= scale;
  }
  trapH = Math.max(60, availH - marginT - marginB);
  const trapT = topChrome + marginT;

  const clipBounds = {
    left: 4,
    right: width - 4,
    top: topLabelY + 2,
    bottom: height - 4,
  };

  return {
    compact,
    baseR,
    targetR,
    pairOffset,
    heightLabelX,
    topLabelY,
    trapL,
    trapR: width - (trapL + trapW),
    trapT,
    trapB: height - (trapT + trapH),
    trapW,
    trapH,
    clipBounds,
  };
}
