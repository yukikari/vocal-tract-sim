/**
 * 声門音源モデル（DOM非依存の純粋モジュール）
 *
 * Rosenberg (1971) 型の多項式声門体積速度パルス（開大相: 3t^2 - 2t^3, 閉鎖相: 1 - t^2）の
 * 1周期波形およびフーリエ級数（倍音スペクトル）を計算する。
 *
 * 出典:
 *   Rosenberg, A. E. (1971). "Effect of glottal pulse shape on the quality of natural vowels."
 *   J. Acoust. Soc. Am., 49(2B), 583-590.
 */

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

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
 * Rosenberg 多項式声門パルスの瞬間値 u(phase)（phase in [0, 1)）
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
 * 声門パルス 1周期の複素フーリエ係数（k = 1..maxHarmonic）を求める。
 * スペクトル傾斜（dB/oct, 正値で高域減衰・柔らかい声、負値で張り・鋭い声）を適用する。
 *
 * 戻り値: real[k], imag[k] は C_k = (2/M) * sum u(m/M) * exp(-j 2*pi*k*m/M) に対応。
 * 時間波形は sum_{k>=1} [ real[k]*cos(2*pi*k*f0*t) - imag[k]*sin(2*pi*k*f0*t) ]。
 */
export function computeGlottalHarmonics(maxHarmonic, options = {}) {
  const {
    openQuotient = 0.60,
    speedRatio = 0.65,
    spectralTiltDbPerOct = 0.0,
    numSamples = 512,
  } = options;

  const wave = new Float64Array(numSamples);
  for (let m = 0; m < numSamples; m++) {
    wave[m] = rosenbergPulse(m / numSamples, openQuotient, speedRatio);
  }

  const real = new Float64Array(maxHarmonic + 1);
  const imag = new Float64Array(maxHarmonic + 1);
  const scale = 2 / numSamples;

  for (let k = 1; k <= maxHarmonic; k++) {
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
