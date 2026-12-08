/**
 * 音響計算モジュール（DOM非依存の純粋モジュール）
 *
 * 周波数領域の損失付き伝送行列法（チェイン行列）により、
 * 声門体積速度から唇体積速度および放射音圧までの伝達関数を計算する。
 *
 * 採用モデルと出典:
 * - 損失付き伝送線路（粘性・熱伝導・軟組織壁振動）:
 *   Flanagan (1972) "Speech Analysis, Synthesis and Perception",
 *   Sondhi (1974) JASA 55(5), 1070-1075,
 *   Ishizaka, French & Flanagan (1975) JASA 57(3), 705-713,
 *   Sondhi & Schroeter (1987) IEEE Trans. ASSP-35(7), 955-967.
 * - 口唇放射インピーダンス:
 *   - 'piston'（既定）: 無限バッフル内円形ピストンの厳密式（Bessel J1, Struve H1;
 *     Morse & Ingard 1968; Kinsler et al. "Fundamentals of Acoustics"）
 *   - 'sphere': 球バッフル近似（頭部球相当の並列 R-L 近似; Flanagan 1972;
 *     Chalker & Mackerras 1985）
 */

// 体温付近（約37℃）の湿潤空気の物性値（SI単位）
export const ACOUSTIC_CONSTANTS = Object.freeze({
  c: 350.0,         // 音速 [m/s] (35000 cm/s: Fant 1960; Story et al. 2000)
  rho: 1.14,        // 空気密度 [kg/m^3] (0.00114 g/cm^3)
  mu: 1.86e-5,      // 粘性係数 [Pa·s]
  eta: 1.4,         // 比熱比 [-]
  cp: 1005.0,       // 定圧比熱 [J/(kg·K)]
  lambdaT: 0.0265,  // 熱伝導率 [W/(m·K)]
  // 声道軟組織壁の単位面積あたり機械インピーダンス（Ishizaka et al. 1975; Fant et al. 1976）
  wallMass: 20.0,       // m_w [kg/m^2] (2.0 g/cm^2, 閉管壁共振約190 Hz)
  wallResist: 16000.0,  // b_w [Pa·s/m] (1600 dyne·s/cm^3)
  wallStiff: 3.0e5,     // k_w [Pa/m] (3e4 dyne/cm^3)
  defaultMicDistanceM: 0.30, // 観測点距離 r [m]
  refFreqHz: 500.0,     // 放射音圧表示の基準周波数 [Hz]
});

// --- 複素数演算ヘルパ（アロケーション削減のため必要に応じてインライン計算も併用） ---

function cSqrt(re, im) {
  const r = Math.hypot(re, im);
  if (r === 0) return { re: 0, im: 0 };
  const outRe = Math.sqrt(0.5 * (r + re));
  const outIm = Math.sqrt(0.5 * Math.max(0, r - re));
  return { re: outRe, im: im < 0 ? -outIm : outIm };
}

function cDiv(ar, ai, br, bi) {
  const d = br * br + bi * bi;
  if (d === 0) return { re: 0, im: 0 };
  return {
    re: (ar * br + ai * bi) / d,
    im: (ai * br - ar * bi) / d,
  };
}

function cCosh(re, im) {
  const ch = Math.cosh(re);
  const sh = Math.sinh(re);
  return {
    re: ch * Math.cos(im),
    im: sh * Math.sin(im),
  };
}

function cSinh(re, im) {
  const ch = Math.cosh(re);
  const sh = Math.sinh(re);
  return {
    re: sh * Math.cos(im),
    im: ch * Math.sin(im),
  };
}

/**
 * 無限バッフル内円形ピストンの正規化放射抵抗 R1(x) = 1 - 2*J1(x)/x
 * および放射リアクタンス X1(x) = 2*H1(x)/x（x = 2*k*a）をべき級数で厳密計算する。
 * 0 <= x <= 10 で倍精度精度に収束する。
 */
export function pistonRadiationFactors(x) {
  if (x <= 1e-12) {
    return { r1: 0, x1: 0 };
  }
  const halfX = 0.5 * x;
  const halfX2 = halfX * halfX;

  // R1(x) = 1 - 2*J1(x)/x = sum_{m=1..inf} (-1)^(m-1) / (m! (m+1)!) * (x/2)^(2m)
  let r1 = 0;
  let termR = halfX2 / 2; // m = 1
  for (let m = 1; m <= 30; m++) {
    r1 += termR;
    if (Math.abs(termR) < 1e-15 * Math.max(1, Math.abs(r1))) break;
    termR = -termR * halfX2 / ((m + 1) * (m + 2));
  }

  // X1(x) = 2*H1(x)/x = (4 / (3*pi)) * x * sum_{m=0..inf} (-1)^m * ...
  // term_m / term_{m-1} = -(x/2)^2 / ((m + 0.5) * (m + 1.5))
  let x1 = 0;
  let termX = (4 / (3 * Math.PI)) * x; // m = 0
  for (let m = 0; m <= 30; m++) {
    x1 += termX;
    if (Math.abs(termX) < 1e-15 * Math.max(1, Math.abs(x1))) break;
    const nextM = m + 1;
    termX = -termX * halfX2 / ((nextM + 0.5) * (nextM + 1.5));
  }

  return { r1, x1 };
}

/**
 * 唇開口面積 lipAreaM2 [m^2] と角周波数 omega [rad/s] から
 * 口唇放射インピーダンス Z_rad = Re + j Im [Pa·s/m^3] を求める。
 *
 * @param {number} omega - 角周波数 [rad/s]
 * @param {number} lipAreaM2 - 唇開口面積 [m^2]
 * @param {'piston'|'sphere'} model - 放射モデル
 */
export function computeRadiationImpedance(omega, lipAreaM2, model = 'piston') {
  if (omega <= 0 || lipAreaM2 <= 0) {
    return { re: 0, im: 0 };
  }
  const { c, rho } = ACOUSTIC_CONSTANTS;
  const a = Math.sqrt(lipAreaM2 / Math.PI);
  const k = omega / c;
  const z0 = (rho * c) / lipAreaM2;

  if (model === 'sphere') {
    // 球バッフル近似（頭部球相当の並列 R-L 近似: Flanagan 1972; Chalker & Mackerras 1985）
    // - 並列抵抗 R_rad = rho*c/A とすることで、高域 (ka >> 1) の実部が物理的な平面波限界 rho*c/A に漸近する。
    // - 並列イナータンス L_rad = 0.72*rho/(pi*a) により、低域リアクタンスは頭部球の端補正 0.72a に一致する。
    //   （注: 2素子並列 R-L で低域 4*pi 放射抵抗 (ka)^2/4 まで同時一致させると高域が 2.07*rho*c/A へ超過するため、
    //   ここでは高域漸近値 rho*c/A と端補正 0.72a を優先する。低域抵抗は 0.52*(ka)^2*z0 となる。）
    const endCorrFactor = 0.72;
    const Lrad = (endCorrFactor * rho) / (Math.PI * a);
    const Rrad = z0;
    const q = (omega * Lrad) / Rrad;
    const denom = 1 + q * q;
    return {
      re: (Rrad * q * q) / denom,
      im: (Rrad * q) / denom,
    };
  }

  // 既定: 無限バッフル内円形ピストン（Bessel J1 / Struve H1 厳密式）
  const { r1, x1 } = pistonRadiationFactors(2 * k * a);
  return {
    re: z0 * r1,
    im: z0 * x1,
  };
}

/**
 * 単一周波数 f [Hz] における声道伝達関数を計算する。
 *
 * @param {Array<{areaCm2: number, lengthCm: number}>} sections
 * @param {number} freqHz
 * @param {object} options
 * @returns {{
 *   freqHz: number,
 *   huRe: number, huIm: number, huMag: number,
 *   hpRe: number, hpIm: number, hpMag: number,
 *   displayRe: number, displayIm: number, displayMag: number, displayDb: number
 * }}
 */
export function evaluateTransferAtFreq(sections, freqHz, options = {}) {
  const {
    includeLosses = true,
    includeRadiation = true,
    includeRadiationImpedance = includeRadiation,
    includeRadiationFilter = includeRadiation,
    radiationModel = 'piston',
    micDistanceM = ACOUSTIC_CONSTANTS.defaultMicDistanceM,
  } = options;

  const {
    c, rho, mu, eta, cp, lambdaT,
    wallMass, wallResist, wallStiff, refFreqHz,
  } = ACOUSTIC_CONSTANTS;

  const omega = 2 * Math.PI * freqHz;

  // 総チェイン行列 T = T_1 * T_2 * ... * T_N（単位行列で初期化）
  let aRe = 1, aIm = 0;
  let bRe = 0, bIm = 0;
  let cRe = 0, cIm = 0;
  let dRe = 1, dIm = 0;

  if (omega > 0) {
    const rhoC2 = rho * c * c;
    const thermalPref = ((eta - 1) / rhoC2) * Math.sqrt((lambdaT * omega) / (2 * cp * rho));
    const viscousPref = Math.sqrt((rho * mu * omega) / 2);

    // 軟組織壁インピーダンス Z_w = b_w + j*(omega*m_w - k_w/omega)
    const zwRe = wallResist;
    const zwIm = omega * wallMass - wallStiff / omega;
    const zwMag2 = zwRe * zwRe + zwIm * zwIm;
    const invZwRe = zwRe / zwMag2;
    const invZwIm = -zwIm / zwMag2;

    for (let i = 0; i < sections.length; i++) {
      const areaM2 = sections[i].areaCm2 * 1e-4;
      const lenM = sections[i].lengthCm * 1e-2;
      if (areaM2 <= 0 || lenM <= 0) continue;

      let t11Re, t11Im, t12Re, t12Im, t21Re, t21Im;

      if (!includeLosses) {
        // 無損失伝送線路: Gamma = j*omega/c, Zc = rho*c/A
        const kl = (omega * lenM) / c;
        const cosKl = Math.cos(kl);
        const sinKl = Math.sin(kl);
        const zc = (rho * c) / areaM2;

        t11Re = cosKl;
        t11Im = 0;
        t12Re = 0;
        t12Im = zc * sinKl;
        t21Re = 0;
        t21Im = sinKl / zc;
      } else {
        const perimM = 2 * Math.sqrt(Math.PI * areaM2);

        // 直列インピーダンス z(omega) = R_v + j*omega*(rho/A)
        const zRe = (perimM / (areaM2 * areaM2)) * viscousPref;
        const zIm = (omega * rho) / areaM2;

        // 並列アドミタンス y(omega) = G_t + j*omega*(A/(rho*c^2)) + S/Z_w
        const yRe = perimM * thermalPref + perimM * invZwRe;
        const yIm = (omega * areaM2) / rhoC2 + perimM * invZwIm;

        // 伝搬定数 Gamma = sqrt(z * y)
        const zyRe = zRe * yRe - zIm * yIm;
        const zyIm = zRe * yIm + zIm * yRe;
        const gamma = cSqrt(zyRe, zyIm);

        // 特性インピーダンス Zc = sqrt(z / y)
        const zOverY = cDiv(zRe, zIm, yRe, yIm);
        const zc = cSqrt(zOverY.re, zOverY.im);

        const glRe = gamma.re * lenM;
        const glIm = gamma.im * lenM;
        const ch = cCosh(glRe, glIm);
        const sh = cSinh(glRe, glIm);

        // T_i = [[cosh(gl), Zc*sinh(gl)], [(1/Zc)*sinh(gl), cosh(gl)]]
        t11Re = ch.re;
        t11Im = ch.im;
        t12Re = zc.re * sh.re - zc.im * sh.im;
        t12Im = zc.re * sh.im + zc.im * sh.re;
        const shOverZc = cDiv(sh.re, sh.im, zc.re, zc.im);
        t21Re = shOverZc.re;
        t21Im = shOverZc.im;
      }

      // T_new = T * T_i (T_11 = T_22 = t11)
      const naRe = (aRe * t11Re - aIm * t11Im) + (bRe * t21Re - bIm * t21Im);
      const naIm = (aRe * t11Im + aIm * t11Re) + (bRe * t21Im + bIm * t21Re);
      const nbRe = (aRe * t12Re - aIm * t12Im) + (bRe * t11Re - bIm * t11Im);
      const nbIm = (aRe * t12Im + aIm * t12Re) + (bRe * t11Im + bIm * t11Re);

      const ncRe = (cRe * t11Re - cIm * t11Im) + (dRe * t21Re - dIm * t21Im);
      const ncIm = (cRe * t11Im + cIm * t11Re) + (dRe * t21Im + dIm * t21Re);
      const ndRe = (cRe * t12Re - cIm * t12Im) + (dRe * t11Re - dIm * t11Im);
      const ndIm = (cRe * t12Im + cIm * t12Re) + (dRe * t11Im + dIm * t11Re);

      aRe = naRe; aIm = naIm;
      bRe = nbRe; bIm = nbIm;
      cRe = ncRe; cIm = ncIm;
      dRe = ndRe; dIm = ndIm;
    }
  }

  // 唇の放射インピーダンス Z_rad
  const lipAreaM2 = sections[sections.length - 1].areaCm2 * 1e-4;
  const zRad = includeRadiationImpedance
    ? computeRadiationImpedance(omega, lipAreaM2, radiationModel)
    : { re: 0, im: 0 };

  // H_U = U_L / U_G = 1 / (C * Z_rad + D)
  const denRe = (cRe * zRad.re - cIm * zRad.im) + dRe;
  const denIm = (cRe * zRad.im + cIm * zRad.re) + dIm;
  const rawDenMag2 = denRe * denRe + denIm * denIm;

  let huRe;
  let huIm;
  let huMag;
  if (rawDenMag2 < 1e-20) {
    // 無損失極の厳密共振点上でゼロ除算・消失を防ぎ、有限上限 1e10 にクランプ
    const rawDenMag = Math.sqrt(rawDenMag2);
    if (rawDenMag > 0) {
      huRe = (denRe / rawDenMag) * 1e10;
      huIm = (-denIm / rawDenMag) * 1e10;
    } else {
      huRe = 1e10;
      huIm = 0;
    }
    huMag = 1e10;
  } else {
    huRe = denRe / rawDenMag2;
    huIm = -denIm / rawDenMag2;
    huMag = Math.hypot(huRe, huIm);
  }

  // 唇から距離 r の放射音圧伝達関数 P_r / U_G = H_U * j * omega * rho / (Omega_rad * r)
  // 無限バッフル: 2*pi*r, 球バッフル: 4*pi*r
  const solidAngle = radiationModel === 'sphere' ? 4 * Math.PI : 2 * Math.PI;
  const radScaleSI = (omega * rho) / (solidAngle * micDistanceM);
  // j * radScaleSI * (huRe + j*huIm) = (-radScaleSI * huIm) + j * (radScaleSI * huRe)
  const hpRe = -radScaleSI * huIm;
  const hpIm = radScaleSI * huRe;
  const hpMag = Math.hypot(hpRe, hpIm);

  // 表示・音声合成用正規化:
  // 放射フィルタ係数 j*omega*rho/(solidAngle*r) の大きさが基準周波数 refFreqHz (500 Hz) で
  // 1 (0 dB) になる定数 refScaleSI で除算する（f = refFreqHz で |display| = |H_U|、+6 dB/oct 傾斜を保持）。
  let displayRe = huRe;
  let displayIm = huIm;
  if (includeRadiationFilter) {
    const refScaleSI = (2 * Math.PI * refFreqHz * rho) / (solidAngle * micDistanceM);
    displayRe = hpRe / refScaleSI;
    displayIm = hpIm / refScaleSI;
  }
  const displayMag = Math.hypot(displayRe, displayIm);
  const displayDb = 20 * Math.log10(Math.max(displayMag, 1e-12));

  return {
    freqHz,
    huRe,
    huIm,
    huMag,
    hpRe,
    hpIm,
    hpMag,
    displayRe,
    displayIm,
    displayMag,
    displayDb,
  };
}

/**
 * 0〜5000 Hz（既定 10 Hz 刻み）の伝達関数スペクトルを一括計算する。
 */
export function computeTransferFunction(sections, options = {}) {
  const {
    fMin = 0,
    fMax = 5000,
    df = 10,
  } = options;

  const count = Math.floor((fMax - fMin) / df) + 1;
  const freqs = new Float64Array(count);
  const huMag = new Float64Array(count);
  const huDb = new Float64Array(count);
  const displayRe = new Float64Array(count);
  const displayIm = new Float64Array(count);
  const displayMag = new Float64Array(count);
  const displayDb = new Float64Array(count);
  const hpMagSI = new Float64Array(count);

  for (let i = 0; i < count; i++) {
    const f = fMin + i * df;
    const res = evaluateTransferAtFreq(sections, f, options);
    freqs[i] = f;
    huMag[i] = res.huMag;
    huDb[i] = 20 * Math.log10(Math.max(res.huMag, 1e-12));
    displayRe[i] = res.displayRe;
    displayIm[i] = res.displayIm;
    displayMag[i] = res.displayMag;
    displayDb[i] = res.displayDb;
    hpMagSI[i] = res.hpMag;
  }

  return {
    freqs,
    df,
    huMag,
    huDb,
    displayRe,
    displayIm,
    displayMag,
    displayDb,
    hpMagSI,
  };
}

/**
 * 検証用の均一管（断面積一定・長さ指定）のセクション配列を生成する。
 */
export function createUniformTube(lengthCm = 17.5, areaCm2 = 3.0, numSections = 40) {
  const segLen = lengthCm / numSections;
  const sections = [];
  for (let i = 0; i < numSections; i++) {
    sections.push({
      index: i,
      lengthCm: segLen,
      areaCm2,
    });
  }
  return sections;
}
