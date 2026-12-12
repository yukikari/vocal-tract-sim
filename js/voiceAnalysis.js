/**
 * 音声解析・声道逆推定モジュール（DOM非依存の純粋モジュール）
 *
 * 1. ダウンサンプリング（アンチエイリアシング付き窓付き sinc リサンプラ）
 * 2. YIN 法による基本周波数 f0 推定と無声・無音区間除外
 * 3. プリエンファシス＋ハミング窓＋自己相関法 LPC（Levinson-Durbin）＋
 *    Aberth-Ehrlich 複素多項式求根による F1〜F3 時系列抽出
 * 4. 安定区間（f0・F1・F2 変動が小さい区間）の中央値算出と信頼度判定
 * 5. 正則化付き Nelder-Mead 法（分割実行対応）による声道調音パラメータの逆推定
 * 6. テスト・検証用の純数値計算による母音波形合成（AudioContext 不使用）
 */

import {
  clamp,
  computeVocalTract,
} from './articulator.js';
import { computeTransferFunction, evaluateTransferAtFreq } from './acoustics.js';
import { extractFormants } from './formants.js';
import { findNearestVowel } from './vowelData.js';
import {
  evaluateVowelObjective,
  buildClassificationSeed,
  vec4ToParams,
  paramsToVec4,
} from './optimizer.js';
import { getPresetParams, FALLBACK_PRESETS, createNeutralUiParams } from './presets.js';
import { computeGlottalHarmonics } from './glottalSource.js';

export const VOICE_ANALYSIS_CONFIG = Object.freeze({
  male: Object.freeze({
    targetFs: 10000,
    lpcOrder: 12,
    f0Min: 65,
    f0Max: 600,
    minFormantHz: 170,
    maxFormantHz: 4500,
    formantScale: 1.0,
  }),
  female: Object.freeze({
    targetFs: 11000,
    lpcOrder: 10,
    f0Min: 120,
    f0Max: 1050,
    minFormantHz: 190,
    maxFormantHz: 4900,
    formantScale: 1.15,
  }),
});

// 逆推定用の正則化重み（4本の母音パラメータのみを最適化、舌尖は 0・喉頭/喉頭管は UI 値で固定）
export const INVERSE_REG_WEIGHTS = Object.freeze({
  jawOpen: 0.003,
  tongueFrontBack: 0.002,
  tongueHeight: 0.002,
  lipRound: 0.005,
});

// 逆推定用の音声学的ソフト制約重み（プリセット最適化 1.5 より弱め、実測フォルマント適合を優先）
export const INVERSE_CONSTRAINT_WEIGHT = 0.25;

function median(arr) {
  if (!arr.length) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function quantile(arr, q) {
  if (!arr.length) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function mad(arr) {
  const m = median(arr);
  if (m === null) return 0;
  const devs = arr.map((v) => Math.abs(v - m));
  return median(devs) || 0;
}

function iqr(arr) {
  if (arr.length < 2) return 0;
  const q75 = quantile(arr, 0.75);
  const q25 = quantile(arr, 0.25);
  return Math.max(0, q75 - q25);
}

/**
 * ハミング窓付き sinc ローパスフィルタによるダウンサンプリング。
 * 入力サンプリング周波数が目標値以下ならそのまま Float64Array を返す。
 */
export function downsampleSignal(samples, inputFs, targetFs) {
  if (!samples || samples.length === 0) {
    return { samples: new Float64Array(0), sampleRate: targetFs };
  }
  if (!Number.isFinite(inputFs) || inputFs <= 0) {
    return { samples: new Float64Array(0), sampleRate: targetFs };
  }
  if (inputFs <= targetFs * 1.005) {
    return { samples: Float64Array.from(samples), sampleRate: inputFs };
  }

  const ratio = inputFs / targetFs;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float64Array(outLen);

  // カットオフ周波数は目標ナイキスト周波数の 90%（0.45 * targetFs）
  const bw = 0.45 / ratio;
  const halfSpan = Math.min(80, Math.max(16, Math.round(12 * ratio)));
  const twoPiBw = 2 * Math.PI * bw;
  const piOverSpan = Math.PI / halfSpan;
  const nIn = samples.length;

  for (let m = 0; m < outLen; m++) {
    const pos = m * ratio;
    const kStart = Math.max(0, Math.ceil(pos - halfSpan));
    const kEnd = Math.min(nIn - 1, Math.floor(pos + halfSpan));
    let sum = 0;
    let wSum = 0;

    for (let k = kStart; k <= kEnd; k++) {
      const d = k - pos;
      const sinc = Math.abs(d) < 1e-9
        ? 2 * bw
        : Math.sin(twoPiBw * d) / (Math.PI * d);
      const win = 0.54 + 0.46 * Math.cos(piOverSpan * d);
      const w = sinc * win;
      sum += w * samples[k];
      wSum += w;
    }
    out[m] = wSum > 1e-12 ? sum / wSum : 0;
  }

  return { samples: out, sampleRate: targetFs };
}

/**
 * YIN 法（de Cheveigné & Kawahara 2002）による単一フレームの f0 推定。
 *
 * @param {ArrayLike<number>} frame - 時間波形フレーム（最低でも 2/f0Min 秒以上）
 * @param {number} fs - サンプリング周波数 [Hz]
 * @param {object} options - { f0Min, f0Max, threshold }
 * @returns {{ f0: number, cmndfMin: number } | null} 無声・非周期なら null
 */
export function estimateF0Yin(frame, fs, options = {}) {
  const {
    f0Min = 65,
    f0Max = 600,
    threshold = 0.15,
    fallbackThreshold = 0.28,
  } = options;

  const n = frame.length;
  const tauMin = Math.max(2, Math.floor(fs / f0Max));
  const tauMax = Math.min(Math.floor(n / 2) - 1, Math.ceil(fs / f0Min));
  if (tauMax <= tauMin + 1) return null;

  const win = n - tauMax - 1;
  if (win < tauMin) return null;

  // 直流成分除去（マイク収録のオフセット対策）
  let mean = 0;
  for (let i = 0; i < n; i++) mean += frame[i];
  mean /= n;

  const x = new Float64Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const v = frame[i] - mean;
    x[i] = v;
    energy += v * v;
  }
  if (energy <= 1e-12) return null;

  // Step 2 & 3: 差関数 d(tau) と累積平均正規化差関数 CMNDF(tau)
  const cmndf = new Float64Array(tauMax + 1);
  cmndf[0] = 1;
  let runningSum = 0;

  for (let tau = 1; tau <= tauMax; tau++) {
    let diffSum = 0;
    for (let j = 0; j < win; j++) {
      const d = x[j] - x[j + tau];
      diffSum += d * d;
    }
    runningSum += diffSum;
    cmndf[tau] = runningSum > 1e-18 ? (diffSum * tau) / runningSum : 1;
  }

  // Step 4: 絶対閾値による最初の谷を探索（オクターブ下げ誤検出を防止）
  let bestTau = -1;
  for (let tau = tauMin; tau < tauMax; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= tauMax && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  // 閾値未満がない場合、やや緩い閾値内で全体の局所最小を確認
  if (bestTau < 0) {
    let minVal = Infinity;
    let minIdx = -1;
    for (let tau = tauMin + 1; tau < tauMax; tau++) {
      if (cmndf[tau] < minVal && cmndf[tau] <= cmndf[tau - 1] && cmndf[tau] <= cmndf[tau + 1]) {
        minVal = cmndf[tau];
        minIdx = tau;
      }
    }
    if (minIdx >= 0 && minVal < fallbackThreshold) {
      bestTau = minIdx;
    } else {
      return null;
    }
  }

  // Step 5: 放物線補間によるサブサンプル周期推定
  let refinedTau = bestTau;
  if (bestTau > 1 && bestTau < tauMax) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (s0 - 2 * s1 + s2);
    if (Math.abs(denom) > 1e-12) {
      const delta = clamp((s0 - s2) / denom, -0.5, 0.5);
      refinedTau = bestTau + delta;
    }
  }

  const f0 = fs / refinedTau;
  if (!Number.isFinite(f0) || f0 < f0Min * 0.92 || f0 > f0Max * 1.05) {
    return null;
  }

  return { f0, cmndfMin: cmndf[bestTau] };
}

/**
 * ハン窓付き DFT の単一周波数パワー（Goertzel 相当）。
 */
function bandPower(frame, fs, freq) {
  const n = frame.length;
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, n - 1));
    const ang = (2 * Math.PI * freq * i) / fs;
    re += w * frame[i] * Math.cos(ang);
    im -= w * frame[i] * Math.sin(ang);
  }
  return re * re + im * im;
}

/**
 * オクターブ上の誤り（F1 が 2f0 付近にあり半周期で波形がほぼ繰り返す場合）を補正する。
 * 候補 f0 の半分の奇数倍音（f0/2, 3f0/2, ...）に有意なエネルギーがあれば、真の f0 は半分とみなす。
 * 窓内に半分の f0 が 8 周期以上入る場合だけ判定する（窓の漏れで誤判定しないため）。
 *
 * @returns {number} 補正後の f0
 */
export function correctOctaveError(frame, fs, f0, options = {}) {
  const { f0Min = 65, thresholdDb = -30 } = options;
  const half = f0 / 2;
  const durationSec = frame.length / fs;
  if (half < f0Min || half * durationSec < 8) return f0;

  const nyq = 0.45 * fs;
  let harm = 0;
  let sub = 0;
  for (let k = 1; k * f0 < nyq && k <= 12; k++) harm += bandPower(frame, fs, k * f0);
  for (let k = 0; (k + 0.5) * f0 < nyq && k <= 12; k++) sub += bandPower(frame, fs, (k + 0.5) * f0);
  if (harm <= 0) return f0;
  return 10 * Math.log10(sub / harm) > thresholdDb ? half : f0;
}

/**
 * 自己相関法 + Levinson-Durbin 再帰により LPC 予測誤差フィルタ係数
 * A(z) = 1 + a[1] z^-1 + ... + a[order] z^-order を求める。
 */
export function computeLpcAutocorr(windowedFrame, order) {
  const n = windowedFrame.length;
  if (n <= order + 2 || order < 2) return null;

  const r = new Float64Array(order + 1);
  for (let k = 0; k <= order; k++) {
    let sum = 0;
    const limit = n - k;
    for (let i = 0; i < limit; i++) {
      sum += windowedFrame[i] * windowedFrame[i + k];
    }
    r[k] = sum;
  }

  if (!(r[0] > 1e-18)) return null;
  // 数値安定化のための微小対角荷重
  r[0] *= 1 + 1e-8;

  const a = new Float64Array(order + 1);
  const aPrev = new Float64Array(order + 1);
  a[0] = 1;
  let err = r[0];

  for (let m = 1; m <= order; m++) {
    let acc = r[m];
    for (let j = 1; j < m; j++) {
      acc += a[j] * r[m - j];
    }
    const kRefl = -acc / err;
    if (!Number.isFinite(kRefl) || Math.abs(kRefl) >= 0.999999) {
      return null;
    }
    for (let j = 1; j < m; j++) {
      aPrev[j] = a[j];
    }
    for (let j = 1; j < m; j++) {
      a[j] = aPrev[j] + kRefl * aPrev[m - j];
    }
    a[m] = kRefl;
    err *= 1 - kRefl * kRefl;
    if (err <= 1e-24) break;
  }

  return a;
}

/**
 * Aberth-Ehrlich 法で実係数モニック多項式
 * P(z) = coeffs[0]*z^p + coeffs[1]*z^(p-1) + ... + coeffs[p] = 0
 * の全複素根を求める（3次収束）。
 *
 * @param {ArrayLike<number>} coeffs - 長さ p + 1（coeffs[0] !== 0）
 * @returns {Array<{ re: number, im: number }>}
 */
export function findPolynomialRoots(coeffs, options = {}) {
  const { maxIter = 70, tol = 1e-11 } = options;

  let deg = coeffs.length - 1;
  const c0 = coeffs[0];
  if (deg < 1 || !Number.isFinite(c0) || Math.abs(c0) < 1e-18) return [];

  const roots = [];
  // 末尾のゼロ根を分離
  while (deg > 0 && Math.abs(coeffs[deg]) < 1e-16) {
    roots.push({ re: 0, im: 0 });
    deg--;
  }
  if (deg === 0) return roots;

  const c = new Float64Array(deg + 1);
  for (let i = 0; i <= deg; i++) {
    c[i] = coeffs[i] / c0;
  }

  if (deg === 1) {
    roots.push({ re: -c[1], im: 0 });
    return roots;
  }

  // 非対称円上に初期値を配置（実軸対称停滞を回避）
  const zRe = new Float64Array(deg);
  const zIm = new Float64Array(deg);
  for (let k = 0; k < deg; k++) {
    const ang = (2 * Math.PI * k) / deg + 0.137;
    const rad = 0.84 + 0.035 * (k % 3);
    zRe[k] = rad * Math.cos(ang);
    zIm[k] = rad * Math.sin(ang);
  }

  for (let iter = 0; iter < maxIter; iter++) {
    let maxStep = 0;

    for (let k = 0; k < deg; k++) {
      const xr = zRe[k];
      const xi = zIm[k];

      // Horner 法で P(z_k) と P'(z_k) を同時評価
      let pRe = 1;
      let pIm = 0;
      let dRe = 0;
      let dIm = 0;
      for (let j = 1; j <= deg; j++) {
        const ndRe = dRe * xr - dIm * xi + pRe;
        const ndIm = dRe * xi + dIm * xr + pIm;
        dRe = ndRe;
        dIm = ndIm;

        const npRe = pRe * xr - pIm * xi + c[j];
        const npIm = pRe * xi + pIm * xr;
        pRe = npRe;
        pIm = npIm;
      }

      const pMag = Math.hypot(pRe, pIm);
      if (pMag < 1e-14) continue;

      const dMag2 = dRe * dRe + dIm * dIm;
      if (dMag2 < 1e-24) {
        zRe[k] += 1e-4 * Math.cos(k + iter);
        zIm[k] += 1e-4 * Math.sin(k + iter);
        continue;
      }

      // Newton ステップ u = P(z_k) / P'(z_k)
      const uRe = (pRe * dRe + pIm * dIm) / dMag2;
      const uIm = (pIm * dRe - pRe * dIm) / dMag2;

      // 他の根との逆距離和 sum_{j != k} 1 / (z_k - z_j)
      let sRe = 0;
      let sIm = 0;
      for (let j = 0; j < deg; j++) {
        if (j === k) continue;
        const dr = xr - zRe[j];
        const di = xi - zIm[j];
        const dm2 = dr * dr + di * di;
        if (dm2 > 1e-24) {
          sRe += dr / dm2;
          sIm -= di / dm2;
        }
      }

      // Aberth 分母 den = 1 - u * s
      const denRe = 1 - (uRe * sRe - uIm * sIm);
      const denIm = -(uRe * sIm + uIm * sRe);
      const denMag2 = denRe * denRe + denIm * denIm;

      let wRe = uRe;
      let wIm = uIm;
      if (denMag2 > 1e-24) {
        wRe = (uRe * denRe + uIm * denIm) / denMag2;
        wIm = (uIm * denRe - uRe * denIm) / denMag2;
      }

      // 発散防止のステップ幅ガード
      const step = Math.hypot(wRe, wIm);
      if (step > 1.5) {
        const sc = 1.5 / step;
        wRe *= sc;
        wIm *= sc;
      }

      zRe[k] = xr - wRe;
      zIm[k] = xi - wIm;
      if (step > maxStep) maxStep = step;
    }

    if (maxStep < tol) break;
  }

  for (let k = 0; k < deg; k++) {
    roots.push({ re: zRe[k], im: zIm[k] });
  }
  return roots;
}

/**
 * LPC 全極スペクトル -20*log10(|A(e^-jw)|) を周波数 freqHz で評価する。
 */
function evaluateLpcSpectrumDb(a, freqHz, fs) {
  const omega = (2 * Math.PI * freqHz) / fs;
  let re = 0;
  let im = 0;
  for (let k = 0; k < a.length; k++) {
    const ang = k * omega;
    re += a[k] * Math.cos(ang);
    im -= a[k] * Math.sin(ang);
  }
  return -20 * Math.log10(Math.max(1e-12, Math.hypot(re, im)));
}

/**
 * プリエンファシス済みフレームからハミング窓＋自己相関法 LPC＋根の帯域幅選別により
 * F1〜F3 を抽出する。
 */
export function extractLpcFormants(preEmphFrame, fs, order, options = {}) {
  const {
    minFormantHz = 170,
    maxFormantHz = Math.min(4600, fs * 0.45),
    formantScale = 1.0,
    maxBwLowHz = 450,
    maxBwHighHz = 650,
    minQ = 0.85,
  } = options;

  const n = preEmphFrame.length;
  if (n <= order + 4) return null;

  // 平均除去 + ハミング窓
  let mean = 0;
  for (let i = 0; i < n; i++) mean += preEmphFrame[i];
  mean /= n;

  const windowed = new Float64Array(n);
  const denom = Math.max(1, n - 1);
  for (let i = 0; i < n; i++) {
    const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / denom);
    windowed[i] = (preEmphFrame[i] - mean) * w;
  }

  const a = computeLpcAutocorr(windowed, order);
  if (!a) return null;

  const roots = findPolynomialRoots(a);
  const rawPoles = [];

  for (const rt of roots) {
    // 共役対の片側（上半平面）のみ採用し、実軸上の傾斜極を除外
    if (rt.im <= 1e-6) continue;
    const rad = Math.hypot(rt.re, rt.im);
    if (rad <= 0.1 || rad >= 1.0) continue;

    const angle = Math.atan2(rt.im, rt.re);
    const freq = (angle * fs) / (2 * Math.PI);
    const bw = -(fs / Math.PI) * Math.log(rad);

    if (freq < minFormantHz || freq > maxFormantHz) continue;
    const bwLimit = freq < 1800 ? maxBwLowHz : maxBwHighHz;
    if (!(bw > 0) || bw > bwLimit) continue;
    if (freq / bw < minQ) continue;

    const ampDb = evaluateLpcSpectrumDb(a, freq, fs);
    rawPoles.push({ freq, bandwidth: bw, ampDb });
  }

  if (rawPoles.length < 2) return null;

  // 極端に微弱な偽極を除外
  let maxDb = -Infinity;
  for (const p of rawPoles) {
    if (p.ampDb > maxDb) maxDb = p.ampDb;
  }
  const filtered = rawPoles
    .filter((p) => p.ampDb >= maxDb - 36)
    .sort((x, y) => x.freq - y.freq);

  // 極近接（< 130 Hz）の分裂極は帯域幅の狭い方を採用
  const merged = [];
  for (const cand of filtered) {
    const prev = merged[merged.length - 1];
    if (prev && cand.freq - prev.freq < 130) {
      if (cand.bandwidth < prev.bandwidth) {
        merged[merged.length - 1] = cand;
      }
    } else {
      merged.push(cand);
    }
  }

  // 音声学的な帯域チェック（F1, F2, F3 スロットへ割り当て）
  const f1Max = 1150 * formantScale;
  const f2Min = 500 * formantScale;
  const f2Max = 3100 * formantScale;
  const f3Min = 1350 * formantScale;
  const f3Max = maxFormantHz;

  let f1 = null;
  let f2 = null;
  let f3 = null;

  let idx = 0;
  while (idx < merged.length && merged[idx].freq < minFormantHz) idx++;
  if (idx < merged.length && merged[idx].freq <= f1Max) {
    f1 = merged[idx];
    idx++;
  }
  while (idx < merged.length && merged[idx].freq < f2Min) idx++;
  if (idx < merged.length && merged[idx].freq <= f2Max) {
    f2 = merged[idx];
    idx++;
  }
  while (idx < merged.length && merged[idx].freq < f3Min) idx++;
  if (idx < merged.length && merged[idx].freq <= f3Max) {
    f3 = merged[idx];
  }

  if (!f1 || !f2) return null;

  return {
    f1: f1.freq,
    f2: f2.freq,
    f3: f3 ? f3.freq : null,
    bw1: f1.bandwidth,
    bw2: f2.bandwidth,
    bw3: f3 ? f3.bandwidth : null,
    poles: merged,
  };
}

/**
 * 波形サムネイル表示用の最小・最大バケット配列を生成する。
 */
function buildWaveformEnvelope(samples, numBuckets = 160) {
  const n = samples.length;
  if (n === 0) return [];
  const buckets = Math.min(numBuckets, n);
  const step = n / buckets;
  const out = new Array(buckets);
  let peakAbs = 1e-6;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(samples[i]);
    if (a > peakAbs) peakAbs = a;
  }
  for (let b = 0; b < buckets; b++) {
    const s0 = Math.floor(b * step);
    const s1 = Math.max(s0 + 1, Math.min(n, Math.floor((b + 1) * step)));
    let mn = 1;
    let mx = -1;
    for (let i = s0; i < s1; i++) {
      const v = samples[i] / peakAbs;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    out[b] = { min: mn, max: mx };
  }
  return out;
}

/**
 * モノラル音声波形から f0・F1〜F3 時系列・安定区間代表値・信頼度を解析する。
 *
 * @param {ArrayLike<number>} rawSamples - モノラル PCM（[-1, 1] 程度）
 * @param {number} sampleRate - 入力サンプリング周波数 [Hz]
 * @param {object} options - { voiceType?: 'male'|'female', maxDurationSec?: number }
 */
export function analyzeVoiceSignal(rawSamples, sampleRate, options = {}) {
  const voiceType = options.voiceType === 'female' ? 'female' : 'male';
  const cfg = { ...VOICE_ANALYSIS_CONFIG[voiceType], ...(options.config || {}) };
  const maxDurationSec = options.maxDurationSec ?? 10.5;

  if (!rawSamples || rawSamples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return {
      ok: false,
      voiceType,
      durationSec: 0,
      sampleRate: cfg.targetFs,
      representative: null,
      frames: [],
      voicedFrames: [],
      stableFrames: [],
      waveformEnvelope: [],
      confidence: {
        level: 'low',
        isLow: true,
        reasons: ['音声データが空です。'],
      },
    };
  }

  // 最長秒数で安全にトリム
  const maxSamples = Math.min(rawSamples.length, Math.floor(sampleRate * maxDurationSec));
  const trimmed = maxSamples < rawSamples.length
    ? rawSamples.subarray ? rawSamples.subarray(0, maxSamples) : rawSamples.slice(0, maxSamples)
    : rawSamples;

  const durationSec = trimmed.length / sampleRate;
  const waveformEnvelope = buildWaveformEnvelope(trimmed, 160);

  // 1. 声種に応じたサンプリング周波数へアンチエイリアシング付きダウンサンプル
  const ds = downsampleSignal(trimmed, sampleRate, cfg.targetFs);
  const sig = ds.samples;
  const fs = ds.sampleRate;
  const n = sig.length;

  // 2. プリエンファシス（50 Hz コーナー、約 +6 dB/oct で声門+放射傾斜を補償）
  const preAlpha = cfg.preEmphasis ?? Math.exp((-2 * Math.PI * 50) / fs);
  const pre = new Float64Array(n);
  if (n > 0) {
    pre[0] = sig[0];
    for (let i = 1; i < n; i++) {
      pre[i] = sig[i] - preAlpha * sig[i - 1];
    }
  }

  // フレーム設定: YIN 40 ms / LPC 25 ms / ホップ 10 ms
  const hopLen = Math.max(1, Math.round(0.010 * fs));
  const lpcWinLen = Math.round((cfg.lpcWinSec ?? 0.025) * fs);
  const f0WinLen = Math.round(0.040 * fs);
  const lpcHalf = Math.floor(lpcWinLen / 2);
  const f0Half = Math.floor(f0WinLen / 2);
  const margin = Math.max(lpcHalf, f0Half);

  // 全体の有音エネルギー基準を算出（無音・背景雑音の除外用）
  const frameRmsList = [];
  for (let c = margin; c + margin <= n; c += hopLen) {
    let e = 0;
    const s0 = c - lpcHalf;
    const s1 = s0 + lpcWinLen;
    for (let i = s0; i < s1; i++) e += sig[i] * sig[i];
    frameRmsList.push(Math.sqrt(e / lpcWinLen));
  }
  const peakRms = frameRmsList.length ? Math.max(...frameRmsList) : 0;
  const rmsFloor = Math.max(1e-4, peakRms * 0.08);

  // 3. フレームごとの YIN f0 推定＋LPC フォルマント抽出
  const frames = [];
  const yinVoicedF0s = [];
  let rmsIdx = 0;

  for (let c = margin; c + margin <= n; c += hopLen) {
    const timeSec = c / fs;
    const rms = frameRmsList[rmsIdx++] || 0;
    let f0 = null;
    let cmndfMin = 1;
    let isVoiced = false;
    let f1 = null;
    let f2 = null;
    let f3 = null;

    if (rms >= rmsFloor) {
      const f0Frame = sig.subarray(c - f0Half, c - f0Half + f0WinLen);
      const yin = estimateF0Yin(f0Frame, fs, {
        f0Min: cfg.f0Min,
        f0Max: cfg.f0Max,
        threshold: 0.15,
        fallbackThreshold: 0.28,
      });
      if (yin) {
        f0 = correctOctaveError(f0Frame, fs, yin.f0, { f0Min: cfg.f0Min });
        cmndfMin = yin.cmndfMin;
        isVoiced = true;
        yinVoicedF0s.push(f0);

        const lpcFrame = pre.subarray(c - lpcHalf, c - lpcHalf + lpcWinLen);
        const fm = extractLpcFormants(lpcFrame, fs, cfg.lpcOrder, {
          minFormantHz: cfg.minFormantHz,
          maxFormantHz: cfg.maxFormantHz,
          formantScale: cfg.formantScale,
        });
        if (fm) {
          f1 = fm.f1;
          f2 = fm.f2;
          f3 = fm.f3;
        }
      }
    }

    frames.push({
      timeSec,
      rms,
      isVoiced,
      f0,
      cmndfMin,
      f1,
      f2,
      f3,
      isStable: false,
      instability: Infinity,
    });
  }

  const voicedFrames = frames.filter((fr) => fr.isVoiced && fr.f1 !== null && fr.f2 !== null);

  // 4. 安定区間抽出（近傍フレーム間の f0・F1・F2 の相対変動が小さいフレーム群）
  if (voicedFrames.length > 0) {
    const halfNb = 3;
    for (let i = 0; i < voicedFrames.length; i++) {
      const cur = voicedFrames[i];
      const nbF0 = [];
      const nbF1 = [];
      const nbF2 = [];
      for (let j = Math.max(0, i - halfNb); j <= Math.min(voicedFrames.length - 1, i + halfNb); j++) {
        if (Math.abs(voicedFrames[j].timeSec - cur.timeSec) <= 0.065) {
          nbF0.push(Math.log2(voicedFrames[j].f0));
          nbF1.push(Math.log2(voicedFrames[j].f1));
          nbF2.push(Math.log2(voicedFrames[j].f2));
        }
      }
      if (nbF1.length >= 2) {
        cur.instability = mad(nbF0) * 2.0 + mad(nbF1) * 1.6 + mad(nbF2) * 1.6;
      } else {
        cur.instability = 0.5;
      }
    }

    const instabVals = voicedFrames.map((fr) => fr.instability);
    const q45 = quantile(instabVals, 0.45) ?? 0.06;
    const cutoff = Math.max(0.055, q45 + 1e-6);

    const ranked = [...voicedFrames].sort((a, b) => a.instability - b.instability);
    const minKeep = Math.min(voicedFrames.length, Math.max(5, Math.ceil(voicedFrames.length * 0.40)));
    for (let i = 0; i < ranked.length; i++) {
      if (i < minKeep || ranked[i].instability <= cutoff) {
        ranked[i].isStable = true;
      }
    }
  }

  const stableFrames = voicedFrames.filter((fr) => fr.isStable);

  // 5. 安定区間の中央値を代表値にする
  const repF0 = stableFrames.length
    ? median(stableFrames.map((fr) => fr.f0))
    : median(yinVoicedF0s);
  const repF1 = stableFrames.length ? median(stableFrames.map((fr) => fr.f1)) : null;
  const repF2 = stableFrames.length ? median(stableFrames.map((fr) => fr.f2)) : null;
  const stableF3s = stableFrames.map((fr) => fr.f3).filter((v) => Number.isFinite(v));
  const repF3 = stableF3s.length >= Math.max(2, Math.floor(stableFrames.length * 0.35))
    ? median(stableF3s)
    : null;

  const f1SpreadRel = stableFrames.length >= 2 && repF1
    ? iqr(stableFrames.map((fr) => fr.f1)) / repF1
    : 0;
  const f2SpreadRel = stableFrames.length >= 2 && repF2
    ? iqr(stableFrames.map((fr) => fr.f2)) / repF2
    : 0;

  // 6. 信頼度判定
  const reasons = [];
  let isLow = false;

  if (voicedFrames.length === 0 || !repF1 || !repF2) {
    isLow = true;
    reasons.push('有声区間から F1/F2 を安定して検出できませんでした。');
  } else {
    if (voicedFrames.length < 8) {
      isLow = true;
      reasons.push(`有声フレームが少ない（${voicedFrames.length} フレーム）ため推定が不安定です。`);
    }
    if (f1SpreadRel > 0.16 || f2SpreadRel > 0.16) {
      isLow = true;
      reasons.push('F1/F2 のばらつきが大きく、母音が安定していません。');
    }
  }

  if (Number.isFinite(repF0) && repF0 >= 350) {
    isLow = true;
    reasons.push(`基本周波数が高い（${Math.round(repF0)} Hz ≧ 350 Hz）ため倍音間隔が広く、フォルマント推定の信頼度が低くなります。`);
  }

  let level = 'high';
  if (isLow) {
    level = 'low';
  } else if (Number.isFinite(repF0) && repF0 >= 280) {
    level = 'medium';
    reasons.push(`やや高い声（${Math.round(repF0)} Hz）のため誤差が出やすくなります。`);
  }

  const ok = Boolean(repF1 && repF2);
  const nearest = ok ? findNearestVowel(repF1, repF2, voiceType, 'all') : null;

  return {
    ok,
    voiceType,
    durationSec,
    sampleRate: fs,
    lpcOrder: cfg.lpcOrder,
    representative: ok
      ? {
          f0: repF0,
          f1: repF1,
          f2: repF2,
          f3: repF3,
          nearestVowelId: nearest ? nearest.vowel.id : null,
          nearestVowelLabel: nearest ? nearest.vowel.displayLabel : null,
          f1SpreadRel,
          f2SpreadRel,
          lowConfidence: isLow,
        }
      : {
          f0: repF0,
          f1: null,
          f2: null,
          f3: null,
          nearestVowelId: null,
          nearestVowelLabel: null,
          f1SpreadRel,
          f2SpreadRel,
          lowConfidence: true,
        },
    frames,
    voicedFrames,
    stableFrames,
    waveformEnvelope,
    confidence: {
      level,
      isLow,
      reasons,
      voicedFrameCount: voicedFrames.length,
      stableFrameCount: stableFrames.length,
      f1SpreadRel,
      f2SpreadRel,
    },
  };
}

// ===========================================================================
// 声道形状の逆推定（4次元・正則化付き Nelder-Mead・分割実行対応）
// 喉頭・喉頭管は fixedParams（現在の UI 値）を保ち、舌尖は 0 に固定する。
// ===========================================================================

function createSimplexState(fn, x0, initialStep = 0.22) {
  const n = x0.length;
  const simplex = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const v = x0.slice();
    v[i] = clamp(v[i] + (v[i] > 0.5 ? -initialStep : initialStep), -1, 1);
    simplex.push(v);
  }
  const values = simplex.map((v) => fn(v));
  return { n, simplex, values, iter: 0, done: false };
}

function stepSimplex(state, fn, maxIter, tol, steps) {
  const { n, simplex, values } = state;
  const alpha = 1.0;
  const gamma = 2.0;
  const rho = 0.5;
  const sigma = 0.5;

  let ran = 0;
  while (ran < steps && state.iter < maxIter && !state.done) {
    const order = values.map((val, idx) => ({ val, idx })).sort((a, b) => a.val - b.val);
    const sortedSimplex = order.map((o) => simplex[o.idx]);
    const sortedValues = order.map((o) => o.val);
    for (let i = 0; i <= n; i++) {
      simplex[i] = sortedSimplex[i];
      values[i] = sortedValues[i];
    }

    if (values[n] - values[0] < tol) {
      state.done = true;
      break;
    }

    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        centroid[j] += simplex[i][j] / n;
      }
    }

    const xr = centroid.map((c, j) => c + alpha * (c - simplex[n][j]));
    const fr = fn(xr);

    if (fr < values[0]) {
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
      const xc = fr < values[n]
        ? centroid.map((c, j) => c + rho * (xr[j] - c))
        : centroid.map((c, j) => c + rho * (simplex[n][j] - c));
      const fc = fn(xc);
      if (fc < Math.min(fr, values[n])) {
        simplex[n] = xc;
        values[n] = fc;
      } else {
        for (let i = 1; i <= n; i++) {
          for (let j = 0; j < n; j++) {
            simplex[i][j] = simplex[0][j] + sigma * (simplex[i][j] - simplex[0][j]);
          }
          values[i] = fn(simplex[i]);
        }
      }
    }

    state.iter++;
    ran++;
  }

  if (state.iter >= maxIter) {
    state.done = true;
  }
}

function bestFromSimplex(state) {
  let bestIdx = 0;
  for (let i = 1; i <= state.n; i++) {
    if (state.values[i] < state.values[bestIdx]) bestIdx = i;
  }
  return { x: state.simplex[bestIdx].slice(), value: state.values[bestIdx], iterations: state.iter };
}

function buildInverseContext(targetFormants, voiceType, options = {}) {
  const {
    presets = FALLBACK_PRESETS,
    regWeights = INVERSE_REG_WEIGHTS,
    f3Weight = 0.08,
    maxIterCoarse = 200,
    maxIterRefine = 100,
  } = options;

  const rawFixed = options.fixedParams || options.baseParams || {};
  const fixedParams = {
    larynxHeight: clamp(
      Number(rawFixed.larynxHeight ?? options.larynxHeight) || 0,
      -1,
      1
    ),
    epilarynxNarrow: clamp(
      Number(rawFixed.epilarynxNarrow ?? options.epilarynxNarrow) || 0,
      -1,
      1
    ),
  };

  const target = {
    f1: Number(targetFormants.f1),
    f2: Number(targetFormants.f2),
    f3: Number.isFinite(Number(targetFormants.f3)) && Number(targetFormants.f3) > 0
      ? Number(targetFormants.f3)
      : null,
  };

  // 母音図上で最も近い母音のプリセットを初期値にし、最寄り母音の音声学的分類を弱い制約として使う
  const nearest = findNearestVowel(target.f1, target.f2, voiceType, 'all');
  const nearestVowel = nearest && nearest.vowel ? nearest.vowel : null;
  const rounded = Boolean(nearestVowel && nearestVowel.rounded);
  const classification = nearestVowel
    ? {
        height: nearestVowel.height,
        backness: nearestVowel.backness,
        rounding: nearestVowel.rounding,
      }
    : null;
  const baseConstraintWeight = Number.isFinite(Number(options.constraintWeight))
    ? Math.max(0, Number(options.constraintWeight))
    : INVERSE_CONSTRAINT_WEIGHT;
  const distBark = nearest && Number.isFinite(nearest.distBark) ? nearest.distBark : 0;
  // 最寄り基準母音から離れるほど制約をさらに弱め、中間母音でも F1/F2 再現を損なわないようにする
  const constraintWeight = classification
    ? baseConstraintWeight / (1 + distBark * distBark)
    : 0;
  const presetSeed = nearestVowel
    ? getPresetParams(presets, voiceType, nearestVowel.id)
    : createNeutralUiParams();

  // 第2シード（最寄り母音の分類と F1/F2 に沿った初期値）も比較して局所解を回避
  const heuristicVec = buildClassificationSeed(classification, target, voiceType);

  const seeds = [paramsToVec4(presetSeed), heuristicVec];
  const coarseFn = (vec) => evaluateVowelObjective(vec, target, voiceType, {
    rounded,
    classification,
    constraintWeight,
    regWeights,
    fixedParams,
    f3Weight,
    df: 15,
  });
  const refineFn = (vec) => evaluateVowelObjective(vec, target, voiceType, {
    rounded,
    classification,
    constraintWeight,
    regWeights,
    fixedParams,
    f3Weight,
    df: 10,
  });

  return {
    target,
    nearest,
    fixedParams,
    seeds,
    coarseFn,
    refineFn,
    maxIterCoarse,
    maxIterRefine,
  };
}

function finalizeInverseResult(bestVec, loss, totalIter, target, nearest, voiceType, fixedParams) {
  const round3 = (v) => {
    const r = Math.round(clamp(v, -1, 1) * 1000) / 1000;
    return Object.is(r, -0) ? 0 : r;
  };
  const roundedVec = bestVec.map(round3);
  const bestParams = vec4ToParams(roundedVec, fixedParams);
  bestParams.lipOpen = round3(-bestParams.lipRound);
  bestParams.lipProtrusion = round3(bestParams.lipRound);
  bestParams.larynxHeight = round3(fixedParams.larynxHeight);
  bestParams.epilarynxNarrow = round3(fixedParams.epilarynxNarrow);

  const tract = computeVocalTract(bestParams, voiceType);
  const tf = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: true,
    radiationModel: 'piston',
    fMin: 0,
    fMax: 5000,
    df: 10,
  });
  const achieved = extractFormants(tf.freqs, tf.huMag, { maxFormants: 4, voiceType });

  const af1 = achieved[0] ? achieved[0].freq : null;
  const af2 = achieved[1] ? achieved[1].freq : null;
  const af3 = achieved[2] ? achieved[2].freq : null;

  return {
    params: bestParams,
    initialVowelId: nearest ? nearest.vowel.id : null,
    initialVowelLabel: nearest ? nearest.vowel.displayLabel : null,
    targetFormants: target,
    achievedFormants: { f1: af1, f2: af2, f3: af3 },
    relErrorF1: af1 && target.f1 ? Math.abs(af1 - target.f1) / target.f1 : null,
    relErrorF2: af2 && target.f2 ? Math.abs(af2 - target.f2) / target.f2 : null,
    loss,
    iterations: totalIter,
  };
}

/**
 * 同期版の声道逆推定（Node テスト等で直接利用可能）。
 */
export function estimateTractFromFormants(targetFormants, voiceType = 'male', options = {}) {
  const ctx = buildInverseContext(targetFormants, voiceType, options);

  let best = null;
  let totalIter = 0;

  for (const seed of ctx.seeds) {
    const st = createSimplexState(ctx.coarseFn, seed, 0.24);
    stepSimplex(st, ctx.coarseFn, ctx.maxIterCoarse, 1e-6, ctx.maxIterCoarse);
    const res = bestFromSimplex(st);
    totalIter += res.iterations;
    if (!best || res.value < best.value) {
      best = res;
    }
  }

  const refSt = createSimplexState(ctx.refineFn, best.x, 0.08);
  stepSimplex(refSt, ctx.refineFn, ctx.maxIterRefine, 1e-7, ctx.maxIterRefine);
  const refined = bestFromSimplex(refSt);
  totalIter += refined.iterations;

  return finalizeInverseResult(
    refined.x,
    refined.value,
    totalIter,
    ctx.target,
    ctx.nearest,
    voiceType,
    ctx.fixedParams
  );
}

/**
 * 分割実行（非同期）版の声道逆推定。
 * メインスレッドを長時間ブロックしないよう chunkIters 回ごとに setTimeout(0) で制御を返す。
 *
 * @param {{ f1: number, f2: number, f3?: number|null }} targetFormants
 * @param {'male'|'female'} voiceType
 * @param {object} options - { presets?, fixedParams?, chunkIters?, onProgress?, isCancelled? }
 */
export async function estimateTractFromFormantsAsync(targetFormants, voiceType = 'male', options = {}) {
  const {
    chunkIters = 12,
    onProgress = null,
    isCancelled = null,
  } = options;

  const ctx = buildInverseContext(targetFormants, voiceType, options);
  const yieldMain = () => new Promise((resolve) => setTimeout(resolve, 0));

  const totalBudget = ctx.seeds.length * ctx.maxIterCoarse + ctx.maxIterRefine;
  let completed = 0;
  let totalIter = 0;
  let best = null;

  for (let s = 0; s < ctx.seeds.length; s++) {
    if (isCancelled && isCancelled()) return null;
    const st = createSimplexState(ctx.coarseFn, ctx.seeds[s], 0.24);
    while (!st.done) {
      if (isCancelled && isCancelled()) return null;
      const before = st.iter;
      stepSimplex(st, ctx.coarseFn, ctx.maxIterCoarse, 1e-6, chunkIters);
      completed += st.iter - before;
      if (onProgress) onProgress(Math.min(0.95, completed / totalBudget));
      if (!st.done) await yieldMain();
    }
    const res = bestFromSimplex(st);
    totalIter += res.iterations;
    completed = (s + 1) * ctx.maxIterCoarse;
    if (!best || res.value < best.value) {
      best = res;
    }
    await yieldMain();
  }

  if (isCancelled && isCancelled()) return null;
  const refSt = createSimplexState(ctx.refineFn, best.x, 0.08);
  while (!refSt.done) {
    if (isCancelled && isCancelled()) return null;
    const before = refSt.iter;
    stepSimplex(refSt, ctx.refineFn, ctx.maxIterRefine, 1e-7, chunkIters);
    completed += refSt.iter - before;
    if (onProgress) onProgress(Math.min(0.99, completed / totalBudget));
    if (!refSt.done) await yieldMain();
  }

  const refined = bestFromSimplex(refSt);
  totalIter += refined.iterations;
  if (onProgress) onProgress(1);

  return finalizeInverseResult(
    refined.x,
    refined.value,
    totalIter,
    ctx.target,
    ctx.nearest,
    voiceType,
    ctx.fixedParams
  );
}

/**
 * 既存の声門音源（Rosenberg）× 声道伝達関数（放射込み）で母音時間波形を数値合成する。
 * AudioContext を使わないため Node.js 環境でもそのまま動作する。
 *
 * @param {object} params - 8次元調音パラメータ
 * @param {'male'|'female'} voiceType
 * @param {object} options - { f0?, durationSec?, sampleRate?, openQuotient?, spectralTilt?, radiationModel? }
 */
export function synthesizeVowelWaveform(params, voiceType = 'male', options = {}) {
  const {
    f0 = voiceType === 'female' ? 220 : 120,
    durationSec = 0.5,
    sampleRate = 16000,
    openQuotient = 0.60,
    spectralTilt = 0,
    radiationModel = 'piston',
  } = options;

  const tract = computeVocalTract(params, voiceType);
  const maxFreq = Math.min(voiceType === 'female' ? 5500 : 5000, sampleRate * 0.46);
  const maxHarmonic = Math.max(1, Math.min(80, Math.floor(maxFreq / f0)));

  const glottal = computeGlottalHarmonics(maxHarmonic, {
    openQuotient,
    spectralTiltDbPerOct: spectralTilt,
  });

  const yRe = new Float64Array(maxHarmonic + 1);
  const yIm = new Float64Array(maxHarmonic + 1);
  for (let k = 1; k <= maxHarmonic; k++) {
    const tf = evaluateTransferAtFreq(tract.sections, k * f0, {
      includeLosses: true,
      includeRadiation: true,
      radiationModel,
    });
    const gRe = glottal.real[k];
    const gIm = glottal.imag[k];
    yRe[k] = gRe * tf.displayRe - gIm * tf.displayIm;
    yIm[k] = gRe * tf.displayIm + gIm * tf.displayRe;
  }

  const n = Math.max(1, Math.round(durationSec * sampleRate));
  const samples = new Float64Array(n);
  const fadeSamples = Math.min(Math.floor(n * 0.1), Math.round(0.015 * sampleRate));
  const twoPiF0OverFs = (2 * Math.PI * f0) / sampleRate;

  let peak = 1e-12;
  for (let i = 0; i < n; i++) {
    const w = twoPiF0OverFs * i;
    const c1 = Math.cos(w);
    const s1 = Math.sin(w);
    let ck = c1;
    let sk = s1;
    let val = 0;

    for (let k = 1; k <= maxHarmonic; k++) {
      val += yRe[k] * ck - yIm[k] * sk;
      const nck = ck * c1 - sk * s1;
      const nsk = sk * c1 + ck * s1;
      ck = nck;
      sk = nsk;
    }

    // 立ち上がり・立ち下がりの短いフェード
    let env = 1;
    if (fadeSamples > 0) {
      if (i < fadeSamples) {
        env = 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples));
      } else if (i >= n - fadeSamples) {
        env = 0.5 * (1 - Math.cos((Math.PI * (n - 1 - i)) / fadeSamples));
      }
    }
    const s = val * env;
    samples[i] = s;
    const a = Math.abs(s);
    if (a > peak) peak = a;
  }

  const norm = 0.85 / peak;
  for (let i = 0; i < n; i++) {
    samples[i] *= norm;
  }

  // 合成に使った声道の真のフォルマントも返す
  const tfSpec = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: true,
    radiationModel,
    fMin: 0,
    fMax: 5000,
    df: 10,
  });
  const trueFormants = extractFormants(tfSpec.freqs, tfSpec.huMag, {
    maxFormants: 4,
    voiceType,
  });

  return {
    samples,
    sampleRate,
    f0,
    voiceType,
    tract,
    trueFormants: {
      f1: trueFormants[0] ? trueFormants[0].freq : null,
      f2: trueFormants[1] ? trueFormants[1].freq : null,
      f3: trueFormants[2] ? trueFormants[2].freq : null,
    },
  };
}
