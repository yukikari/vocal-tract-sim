/**
 * フォルマント抽出モジュール（DOM非依存の純粋モジュール）
 *
 * 伝達関数の振幅スペクトル（通常は放射傾斜を含まない |H_U(f)|、
 * ただし放射インピーダンスの負荷効果は含まれる）から、
 * 極近傍で 1/|H(f)|^2 が放物線になる性質を利用した放物線補間で
 * フォルマント周波数 F1〜F4 と帯域幅を抽出する。
 */

/**
 * 振幅配列 mags と周波数配列 freqs からフォルマントピークを抽出する。
 *
 * @param {ArrayLike<number>} freqs - 等間隔周波数配列 [Hz]
 * @param {ArrayLike<number>} mags - 線形振幅 |H(f)|（正値）
 * @param {object} options
 * @returns {Array<{freq: number, bandwidth: number, ampDb: number, index: number}>}
 */
export function extractFormants(freqs, mags, options = {}) {
  const {
    maxFormants = 4,
    minFreqHz = 150,
    maxFreqHz = 4800,
    minProminenceDb = 0.6,
    minSpacingHz = 120,
  } = options;

  const n = freqs.length;
  if (n < 5) return [];
  const df = freqs[1] - freqs[0];

  const db = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    db[i] = 20 * Math.log10(Math.max(mags[i], 1e-12));
  }

  const candidates = [];

  for (let i = 1; i < n - 1; i++) {
    const f = freqs[i];
    if (f < minFreqHz || f > maxFreqHz) continue;

    // 厳密な局所極大（平坦ピークの左端も許容）
    const isPeak = (mags[i] > mags[i - 1] && mags[i] >= mags[i + 1]) &&
                   (mags[i] > mags[i + 1] || (i + 2 < n && mags[i] > mags[i + 2]));
    if (!isPeak) continue;

    // 局所プロミネンス評価（左右 250 Hz 程度内の最小谷との差）
    const win = Math.max(3, Math.round(280 / df));
    let leftMin = db[i];
    for (let j = i - 1; j >= Math.max(0, i - win); j--) {
      if (db[j] < leftMin) leftMin = db[j];
      if (db[j] > db[i]) break;
    }
    let rightMin = db[i];
    for (let j = i + 1; j <= Math.min(n - 1, i + win); j++) {
      if (db[j] < rightMin) rightMin = db[j];
      if (db[j] > db[i]) break;
    }
    const prominence = db[i] - Math.max(leftMin, rightMin);
    if (prominence < minProminenceDb) continue;

    // 放物線補間:
    // 単極共振の近傍では g(f) = 1 / |H(f)|^2 = a*(f - fp)^2 + b が厳密に2次関数になる。
    // 極が無損失で非常に鋭い場合でも高精度に極位置と帯域幅が得られる。
    const gPrev = 1 / Math.max(mags[i - 1] * mags[i - 1], 1e-24);
    const gCurr = 1 / Math.max(mags[i] * mags[i], 1e-24);
    const gNext = 1 / Math.max(mags[i + 1] * mags[i + 1], 1e-24);
    const denom = gPrev - 2 * gCurr + gNext;

    let delta = 0;
    let bandwidth = 0;
    if (denom > 1e-24) {
      delta = 0.5 * (gPrev - gNext) / denom;
      delta = Math.max(-0.5, Math.min(0.5, delta));
      const gMin = Math.max(0, gCurr - 0.25 * (gPrev - gNext) * delta);
      const gSecond = denom / (df * df);
      bandwidth = gSecond > 0 ? 2 * Math.sqrt((2 * gMin) / gSecond) : 0;
    } else {
      // フォールバック: dB空間の放物線補間
      const dbDenom = db[i - 1] - 2 * db[i] + db[i + 1];
      if (dbDenom < -1e-12) {
        delta = Math.max(-0.5, Math.min(0.5, 0.5 * (db[i - 1] - db[i + 1]) / dbDenom));
      }
    }

    const peakFreq = f + delta * df;
    // 補間後のピーク振幅（dB）
    const dbDenom = db[i - 1] - 2 * db[i] + db[i + 1];
    const peakDb = dbDenom < -1e-12
      ? db[i] - 0.25 * (db[i - 1] - db[i + 1]) * delta
      : db[i];

    candidates.push({
      freq: peakFreq,
      bandwidth,
      ampDb: peakDb,
      prominence,
      index: i,
    });
  }

  // 極めて近接した重複ピークを統合（振幅が大きい方を残す）
  const filtered = [];
  for (const cand of candidates) {
    const prev = filtered[filtered.length - 1];
    if (prev && cand.freq - prev.freq < minSpacingHz) {
      if (cand.ampDb > prev.ampDb) {
        filtered[filtered.length - 1] = cand;
      }
    } else {
      filtered.push(cand);
    }
  }

  return filtered.slice(0, maxFormants);
}
