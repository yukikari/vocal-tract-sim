/**
 * 声門音源モデル（DOM非依存の純粋モジュール）
 *
 * Liljencrants–Fant（LF）モデルの声門流量微分波形 E(t) を Fant (1995) の
 * 単一形状パラメータ Rd で生成し、1周期 DFT から流量スペクトル U_k = E_k / (j·2πk)
 * （T0 = 1 正規化）を求める。
 *
 * 出典:
 *   Fant, G., Liljencrants, J., & Lin, Q. (1985). "A four-parameter model of glottal flow."
 *   STL-QPSR, 26(4), 1–13.
 *   Fant, G. (1995). "The LF-model revisited. Transformations and frequency domain analysis."
 *   STL-QPSR, 36(2-3), 119–156.
 *   Rosenberg, A. E. (1971). "Effect of glottal pulse shape on the quality of natural vowels."
 *   J. Acoust. Soc. Am., 49(2B), 583–590.（比較・フォールバック用）
 */

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export const LF_RD_MIN = 0.3;
export const LF_RD_MAX = 2.7;
export const LF_RD_DEFAULT = 1.0;
export const LF_DEFAULT_SAMPLES = 2048;

const LF_RD_CACHE_PRECISION = 1000;
const LF_MAX_CACHE_ENTRIES = 128;

// 2048点 DFT 用の三角関数テーブル（モジュール読込時に一度だけ生成）
const COS_2048 = new Float64Array(LF_DEFAULT_SAMPLES);
const SIN_2048 = new Float64Array(LF_DEFAULT_SAMPLES);
for (let m = 0; m < LF_DEFAULT_SAMPLES; m++) {
  const ang = (2 * Math.PI * m) / LF_DEFAULT_SAMPLES;
  COS_2048[m] = Math.cos(ang);
  SIN_2048[m] = Math.sin(ang);
}

// Rd（丸めた値）・maxHarmonic・numSamples ごとの無傾斜（tilt=0）流量倍音キャッシュ
const lfHarmonicsCache = new Map();

/**
 * 周波数 [Hz] を音名表記（例: "A3 (220 Hz)" / "C4 +5¢"）に変換する。
 */
export function freqToNoteLabel(freqHz) {
  if (!Number.isFinite(freqHz) || freqHz <= 0) return '--';
  const midiFloat = 69 + 12 * Math.log2(freqHz / 440);
  const midi = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midi) * 100);
  const noteName = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  const centStr = cents === 0 ? '' : cents > 0 ? ` +${cents}¢` : ` ${cents}¢`;
  return `${noteName}${octave}${centStr}`;
}

/**
 * Rd を有効範囲 [0.3, 2.7] にクランプする（非有限値は既定値 1.0）。
 */
export function clampRd(rd) {
  const v = Number(rd);
  if (!Number.isFinite(v)) return LF_RD_DEFAULT;
  return Math.max(LF_RD_MIN, Math.min(LF_RD_MAX, v));
}

/**
 * Fant (1995) の変換式により Rd から (Rap, Rkp, Rgp) および T0=1 正規化時刻 (tp, te, ta) を求める。
 *
 *   Rap = (-1 + 4.8 * Rd) / 100
 *   Rkp = (22.4 + 11.8 * Rd) / 100
 *   Rgp = Rkp / (4 * (0.11 * Rd / (0.5 + 1.2 * Rkp) - Rap))
 *     （Fant 1995: Rd = (1/0.11) * (0.5 + 1.2*Rk) * (Rk/(4*Rg) + Ra) を Rg について解いた式）
 *   tp = 1 / (2 * Rgp), te = tp * (1 + Rkp), ta = Rap
 */
export function rdToLfTiming(rd = LF_RD_DEFAULT) {
  const rdClamped = clampRd(rd);
  const rap = (-1 + 4.8 * rdClamped) / 100;
  const rkp = (22.4 + 11.8 * rdClamped) / 100;
  const denomInner = (0.11 * rdClamped) / (0.5 + 1.2 * rkp) - rap;
  const rgp = denomInner > 1e-6 ? rkp / (4 * denomInner) : 1.0;

  let tp = 1 / (2 * rgp);
  let te = tp * (1 + rkp);
  let ta = rap;

  // 範囲外の数値破綻を防ぐクランプ（0 < tp < te < 1, ta > 0, te + ta < 1）
  tp = Math.max(1e-4, Math.min(0.95, tp));
  te = Math.max(tp + 1e-4, Math.min(0.99, te));
  ta = Math.max(1e-5, ta);
  if (te + ta >= 0.999) {
    ta = Math.max(1e-5, 0.999 - te);
  }

  return {
    rd: rdClamped,
    rap,
    rkp,
    rgp,
    tp,
    te,
    ta,
    oq: te + ta,
  };
}

/**
 * 単一の Rd 値に対して LF モデルの波形パラメータ (ε, α, E0) を数値的に解く。
 * 収束しない場合は null を返す。
 */
function solveLfSingle(rdVal) {
  const timing = rdToLfTiming(rdVal);
  const { tp, te, ta } = timing;
  const delta = 1 - te;
  if (
    !Number.isFinite(tp) ||
    !Number.isFinite(te) ||
    !Number.isFinite(ta) ||
    !(tp > 0 && te > tp && te < 1 && ta > 0 && ta < delta)
  ) {
    return null;
  }

  // 1. 戻り相の時定数逆数 ε: ε * ta = 1 - exp(-ε * (1 - te)) をニュートン法で解く。
  //    g(ε) = ε*ta - 1 + exp(-ε*delta) は厳密凸関数であり、初期値 ε0 = 1/ta (> ε*) から
  //    単調減少・二次収束することが保証される。
  let eps = 1 / ta;
  let epsConverged = false;
  for (let i = 0; i < 64; i++) {
    const expTerm = Math.exp(-eps * delta);
    const g = eps * ta - 1 + expTerm;
    if (Math.abs(g) < 1e-13) {
      epsConverged = true;
      break;
    }
    const dg = ta - delta * expTerm;
    if (!Number.isFinite(dg) || Math.abs(dg) < 1e-15) return null;
    const nextEps = eps - g / dg;
    if (!Number.isFinite(nextEps) || nextEps <= 0) return null;
    if (Math.abs(nextEps - eps) <= 1e-13 * (1 + eps)) {
      eps = nextEps;
      epsConverged = Math.abs(eps * ta - 1 + Math.exp(-eps * delta)) < 1e-9;
      break;
    }
    eps = nextEps;
  }
  if (!epsConverged && Math.abs(eps * ta - 1 + Math.exp(-eps * delta)) >= 1e-9) {
    return null;
  }

  // 2. 戻り相の面積（正値）: -∫_{te}^{1} E(t) dt （Ee = 1）
  const expEpsDelta = Math.exp(-eps * delta);
  const returnArea = ((1 - expEpsDelta) / eps - delta * expEpsDelta) / (eps * ta);
  if (!Number.isFinite(returnArea) || returnArea <= 0) return null;

  // 3. 開放相の指数係数 α: ∫_{0}^{te} E(t) dt = returnArea（1周期積分 = 0）を二分法で解く。
  //    E(te) = -Ee (-1) を代入すると E0 * exp(α*te) = -1 / sin(ωg*te) となり、
  //    開放相積分 I_open(α) は単調減少して一意の解を持つ。
  const wg = Math.PI / tp;
  const theta = wg * te;
  const sinTheta = Math.sin(theta);
  const cosTheta = Math.cos(theta);
  if (!Number.isFinite(sinTheta) || sinTheta >= -1e-9) return null;
  const negSin = -sinTheta;

  const openIntegral = (a) => {
    const expNeg = Math.exp(-a * te);
    return ((wg * expNeg - wg * cosTheta) / negSin - a) / (a * a + wg * wg);
  };
  const residual = (a) => openIntegral(a) - returnArea;

  let lo = 0;
  let hi = 0;
  const f0 = residual(0);
  if (!Number.isFinite(f0)) return null;

  if (f0 > 0) {
    hi = 1;
    let fHi = residual(hi);
    for (let i = 0; i < 40 && fHi > 0; i++) {
      lo = hi;
      hi *= 2;
      if (hi > 1e5) return null;
      fHi = residual(hi);
    }
    if (!Number.isFinite(fHi) || fHi > 0) return null;
  } else if (f0 < 0) {
    lo = -1;
    let fLo = residual(lo);
    for (let i = 0; i < 40 && fLo < 0; i++) {
      hi = lo;
      lo *= 2;
      if (-lo * te > 60) return null;
      fLo = residual(lo);
    }
    if (!Number.isFinite(fLo) || fLo < 0) return null;
  }

  let alpha = 0.5 * (lo + hi);
  for (let i = 0; i < 80; i++) {
    alpha = 0.5 * (lo + hi);
    const fMid = residual(alpha);
    if (!Number.isFinite(fMid)) return null;
    if (Math.abs(fMid) < 1e-13 || Math.abs(hi - lo) <= 1e-13 * (1 + Math.abs(alpha))) {
      break;
    }
    if (fMid > 0) lo = alpha;
    else hi = alpha;
  }
  if (Math.abs(residual(alpha)) > 1e-7) return null;

  const e0 = -1 / (Math.exp(alpha * te) * sinTheta);
  if (!Number.isFinite(e0) || e0 <= 0) return null;

  return {
    converged: true,
    ...timing,
    wg,
    eps,
    alpha,
    e0,
    ee: 1,
    sinWgTe: sinTheta,
    expEpsDelta,
  };
}

/**
 * Rd から LF パラメータを解く。万一収束しない場合は Rd をわずかにずらして再試行し、
 * すべて失敗した場合は null を返す。
 */
export function solveLfParameters(rd = LF_RD_DEFAULT) {
  const baseRd = clampRd(rd);
  const offsets = [0, 0.01, -0.01, 0.03, -0.03, 0.06, -0.06];
  const tried = new Set();

  for (const d of offsets) {
    const cand = clampRd(baseRd + d);
    const key = cand.toFixed(6);
    if (tried.has(key)) continue;
    tried.add(key);
    const solved = solveLfSingle(cand);
    if (solved) return solved;
  }
  return null;
}

/**
 * LF モデルの流量微分波形 E(t)（t in [0, 1)、T0 = 1, Ee = 1 正規化）を評価する。
 * @param {number} t - 正規化時刻 [0, 1)
 * @param {object} params - solveLfParameters() の戻り値
 */
export function lfFlowDerivative(t, params) {
  if (!params || t < 0 || t >= 1) return 0;
  if (t <= params.te) {
    // E0 * exp(αt) * sin(ωg t) = (-Ee / sin(ωg te)) * exp(α(t - te)) * sin(ωg t)
    return (-params.ee / params.sinWgTe) * Math.exp(params.alpha * (t - params.te)) * Math.sin(params.wg * t);
  }
  return -(params.ee / (params.eps * params.ta)) * (
    Math.exp(-params.eps * (t - params.te)) - params.expEpsDelta
  );
}

/**
 * 指定 Rd の LF 流量微分波形 E(t) を 1 周期標本化して返す。
 */
export function sampleLfDerivativeWave(rd = LF_RD_DEFAULT, numSamples = LF_DEFAULT_SAMPLES) {
  const params = solveLfParameters(rd);
  if (!params) return null;
  const n = Math.max(16, Math.floor(numSamples));
  const wave = new Float64Array(n);
  for (let m = 0; m < n; m++) {
    wave[m] = lfFlowDerivative(m / n, params);
  }
  return { params, wave };
}

/**
 * Rosenberg 多項式声門パルスの瞬間値 u(phase)（phase in [0, 1)）
 * 比較・テストおよび LF 非収束時のフォールバック用に保持。
 * @param {number} phase - 正規化位相 [0, 1)
 * @param {number} openQuotient - 開放率 Oq (0.3 .. 0.9)
 * @param {number} speedRatio - 開放期中の開大相割合 Tp / (Tp + Tn) (既定 0.65)
 */
export function rosenbergPulse(phase, openQuotient = 0.60, speedRatio = 0.65) {
  const oq = Math.max(0.25, Math.min(0.95, openQuotient));
  const tp = oq * speedRatio;
  const tn = oq * (1 - speedRatio);

  if (phase < 0 || phase >= oq) return 0;
  if (phase <= tp) {
    const r = phase / tp;
    return 3 * r * r - 2 * r * r * r;
  }
  const r = (phase - tp) / tn;
  return 1 - r * r;
}

/**
 * Rosenberg 多項式パルス 1周期の複素フーリエ係数（比較・フォールバック用）。
 */
export function computeRosenbergHarmonics(maxHarmonic, options = {}) {
  const nHarm = Math.max(0, Math.floor(maxHarmonic));
  const {
    openQuotient = 0.60,
    speedRatio = 0.65,
    spectralTiltDbPerOct = 0.0,
    numSamples = 512,
  } = options;

  const real = new Float64Array(nHarm + 1);
  const imag = new Float64Array(nHarm + 1);
  if (nHarm === 0) return { real, imag };

  const wave = new Float64Array(numSamples);
  for (let m = 0; m < numSamples; m++) {
    wave[m] = rosenbergPulse(m / numSamples, openQuotient, speedRatio);
  }

  const scale = 2 / numSamples;
  for (let k = 1; k <= nHarm; k++) {
    let re = 0;
    let im = 0;
    const step = (2 * Math.PI * k) / numSamples;
    for (let m = 0; m < numSamples; m++) {
      const ang = step * m;
      const w = wave[m];
      re += w * Math.cos(ang);
      im -= w * Math.sin(ang);
    }
    const tiltGain = Math.pow(10, (-spectralTiltDbPerOct * Math.log2(k)) / 20);
    real[k] = re * scale * tiltGain;
    imag[k] = im * scale * tiltGain;
  }

  return { real, imag };
}

/**
 * 倍音キャッシュを消去する（テスト用）。
 */
export function clearGlottalHarmonicsCache() {
  lfHarmonicsCache.clear();
}

/**
 * LF 声門音源 1周期の流量複素フーリエ係数 U_k（k = 1..maxHarmonic）を求める。
 * 流量微分波形 E(t) を 2048 点以上で標本化して DFT し、U_k = E_k / (j·2πk)（T0=1 正規化）
 * として流量スペクトルに変換した上で、スペクトル傾斜（dB/oct）を適用する。
 *
 * 戻り値: real[k], imag[k] は U_k = (2/M) * sum u(m/M) * exp(-j 2*pi*k*m/M) に対応
 * （real[0] = imag[0] = 0、長さ maxHarmonic + 1）。
 * 時間波形は sum_{k>=1} [ real[k]*cos(2*pi*k*f0*t) - imag[k]*sin(2*pi*k*f0*t) ]。
 */
export function computeGlottalHarmonics(maxHarmonic, options = {}) {
  const nHarm = Math.max(0, Math.floor(maxHarmonic));
  const real = new Float64Array(nHarm + 1);
  const imag = new Float64Array(nHarm + 1);
  if (nHarm === 0) return { real, imag };

  const rd = clampRd(options.rd);
  const rdRounded = Math.round(rd * LF_RD_CACHE_PRECISION) / LF_RD_CACHE_PRECISION;
  const spectralTiltDbPerOct = Number.isFinite(Number(options.spectralTiltDbPerOct))
    ? Number(options.spectralTiltDbPerOct)
    : 0.0;
  const numSamples = Number.isFinite(Number(options.numSamples))
    ? Math.max(16, Math.floor(Number(options.numSamples)))
    : LF_DEFAULT_SAMPLES;

  const cacheKey = `${rdRounded.toFixed(3)}|${nHarm}|${numSamples}`;
  let base = lfHarmonicsCache.get(cacheKey);

  if (!base) {
    const sampled = sampleLfDerivativeWave(rdRounded, numSamples);
    if (sampled) {
      const wave = sampled.wave;
      const baseReal = new Float64Array(nHarm + 1);
      const baseImag = new Float64Array(nHarm + 1);
      const scale = 2 / numSamples;
      const useTable = numSamples === LF_DEFAULT_SAMPLES;

      for (let k = 1; k <= nHarm; k++) {
        let eRe = 0;
        let eIm = 0;
        if (useTable) {
          for (let m = 0; m < numSamples; m++) {
            const idx = (k * m) & 2047;
            const w = wave[m];
            eRe += w * COS_2048[idx];
            eIm -= w * SIN_2048[idx];
          }
        } else {
          const step = (2 * Math.PI * k) / numSamples;
          for (let m = 0; m < numSamples; m++) {
            const ang = step * m;
            const w = wave[m];
            eRe += w * Math.cos(ang);
            eIm -= w * Math.sin(ang);
          }
        }
        eRe *= scale;
        eIm *= scale;

        // U_k = E_k / (j * 2πk) = (eIm - j * eRe) / (2πk)
        const invTwoPiK = 1 / (2 * Math.PI * k);
        baseReal[k] = eIm * invTwoPiK;
        baseImag[k] = -eRe * invTwoPiK;
      }

      base = { real: baseReal, imag: baseImag };
    } else {
      // 最終安全策: LF が収束しない場合は Rosenberg へフォールバック
      const fallbackOq = Math.max(0.35, Math.min(0.85, 0.30 + 0.25 * rdRounded));
      base = computeRosenbergHarmonics(nHarm, {
        openQuotient: fallbackOq,
        spectralTiltDbPerOct: 0.0,
        numSamples: Math.min(numSamples, 512),
      });
    }

    if (lfHarmonicsCache.size >= LF_MAX_CACHE_ENTRIES) {
      const oldestKey = lfHarmonicsCache.keys().next().value;
      lfHarmonicsCache.delete(oldestKey);
    }
    lfHarmonicsCache.set(cacheKey, base);
  }

  if (spectralTiltDbPerOct === 0) {
    real.set(base.real);
    imag.set(base.imag);
  } else {
    for (let k = 1; k <= nHarm; k++) {
      const tiltGain = Math.pow(10, (-spectralTiltDbPerOct * Math.log2(k)) / 20);
      real[k] = base.real[k] * tiltGain;
      imag[k] = base.imag[k] * tiltGain;
    }
  }

  return { real, imag };
}
