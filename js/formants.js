/**
 * フォルマント抽出モジュール（DOM非依存の純粋モジュール）
 *
 * 伝達関数の振幅スペクトル（通常は放射傾斜を含まない |H_U(f)|、
 * ただし放射インピーダンスの負荷効果は含まれる）から、
 * 極近傍で 1/|H(f)|^2 が放物線になる性質を利用した放物線補間で
 * フォルマント周波数 F1〜F4 と帯域幅を抽出する。
 *
 * 番号ずれ対策:
 * - F1 下限（既定 150 Hz）および各フォルマント帯域の妥当性チェックを適用する。
 * - F2 等が隣接フォルマントの裾に埋もれて「肩」になった場合、dB スペクトルの
 *   2階差分（負の曲率極小）から肩候補を検出し、F3 が F2 へ繰り上がるのを防ぐ。
 * - 前回値 prevFormants が与えられた場合は、順序保存の最小コスト対応付けで
 *   連続性を保ち、欠損フォルマントを null として後続の番号ずれを防ぐ。
 */

function getSlotBounds(maxFormants, minFreqHz, maxFreqHz, voiceType) {
  const scale = voiceType === 'female' ? 1.15 : 1.0;
  const base = [
    [minFreqHz, Math.min(maxFreqHz, 1300 * scale)],
    [Math.max(minFreqHz, 480 * scale), Math.min(maxFreqHz, 3150 * scale)],
    [Math.max(minFreqHz, 1350 * scale), Math.min(maxFreqHz, 4350 * scale)],
    [Math.max(minFreqHz, 2100 * scale), maxFreqHz],
  ];
  const bounds = [];
  for (let m = 0; m < maxFormants; m++) {
    if (m < base.length) {
      bounds.push(base[m]);
    } else {
      bounds.push([Math.max(minFreqHz, (2100 + 700 * (m - 3)) * scale), maxFreqHz]);
    }
  }
  return bounds;
}

/**
 * dB スペクトルの2階差分（負の曲率）から指定周波数範囲内の「肩」共振候補を検出する。
 * 2つの極の間に別の極がない谷では 2階微分は常に正となるため、真の肩のみが負の極小を持つ。
 */
function findBestShoulderInRange(freqs, db, df, rangeMinHz, rangeMaxHz, existingPeaks, minSpacingHz) {
  const n = freqs.length;
  const stencil = Math.max(2, Math.round(40 / df));
  if (n < 2 * stencil + 3 || rangeMaxHz <= rangeMinHz) return null;

  const h = stencil * df;
  const normFactor = (40 / h) * (40 / h);
  const curv = new Float64Array(n);

  for (let i = stencil; i < n - stencil; i++) {
    curv[i] = (db[i - stencil] - 2 * db[i] + db[i + stencil]) * normFactor;
  }

  let best = null;
  const startIdx = Math.max(stencil + 1, Math.ceil((rangeMinHz - freqs[0]) / df));
  const endIdx = Math.min(n - stencil - 2, Math.floor((rangeMaxHz - freqs[0]) / df));

  for (let i = startIdx; i <= endIdx; i++) {
    const c = curv[i];
    // 十分に鋭い上に凸（負の曲率）の局所極小のみ採用
    if (c >= -0.35) continue;
    if (!(c < curv[i - 1] && c <= curv[i + 1])) continue;

    const f = freqs[i];
    let tooClose = false;
    for (const pk of existingPeaks) {
      const guard = Math.max(minSpacingHz + h, Math.min(260, (pk.bandwidth || 80) + h));
      if (Math.abs(f - pk.freq) < guard) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    // 曲率極小の放物線補間
    const denom = curv[i - 1] - 2 * c + curv[i + 1];
    let delta = 0;
    if (denom > 1e-12) {
      delta = Math.max(-0.5, Math.min(0.5, 0.5 * (curv[i - 1] - curv[i + 1]) / denom));
    }
    const peakFreq = f + delta * df;

    // 曲率の深さから概算帯域幅を算出（単極近似: curv_raw = -20*log10(1 + (h/(B/2))^2)）
    const rawCurv = c / normFactor;
    const ratio = Math.pow(10, -rawCurv / 20) - 1;
    const estBw = ratio > 1e-4 ? Math.min(500, Math.max(40, (2 * h) / Math.sqrt(ratio))) : 200;

    if (!best || c < best.curvVal) {
      best = {
        freq: peakFreq,
        bandwidth: estBw,
        ampDb: db[i],
        prominence: 0,
        index: i,
        isShoulder: true,
        curvVal: c,
      };
    }
  }

  if (best) {
    delete best.curvVal;
  }
  return best;
}

/**
 * 前回値 prevFormants との連続性を保ちつつ、順序保存の最小コスト対応付けで
 * 候補ピーク群を F1..F_maxFormants スロットへ割り当てる。
 */
function assignWithContinuity(candidates, prevFormants, bounds, maxFormants, voiceType) {
  const M = maxFormants;
  const K = candidates.length;
  const scale = voiceType === 'female' ? 1.15 : 1.0;
  const nominal = [500, 1500, 2500, 3500];

  const skipSlotCost = 0.55;
  const skipCandCost = 0.12;
  const INF = 1e9;

  // dp[m][j]: 先頭 m スロットと先頭 j 候補を処理した最小コスト
  const dp = Array.from({ length: M + 1 }, () => new Float64Array(K + 1).fill(INF));
  const choice = Array.from({ length: M + 1 }, () => new Uint8Array(K + 1)); // 1:skipSlot, 2:skipCand, 3:match

  dp[0][0] = 0;
  for (let m = 1; m <= M; m++) {
    dp[m][0] = m * skipSlotCost;
    choice[m][0] = 1;
  }
  for (let j = 1; j <= K; j++) {
    dp[0][j] = j * skipCandCost;
    choice[0][j] = 2;
  }

  for (let m = 1; m <= M; m++) {
    const [lo, hi] = bounds[m - 1];
    const prev = prevFormants[m - 1];
    const hasPrev = prev && Number.isFinite(prev.freq) && prev.freq > 0;

    for (let j = 1; j <= K; j++) {
      const cand = candidates[j - 1];

      let bestCost = dp[m - 1][j] + skipSlotCost;
      let bestAct = 1;

      const cSkipCand = dp[m][j - 1] + skipCandCost;
      if (cSkipCand < bestCost) {
        bestCost = cSkipCand;
        bestAct = 2;
      }

      if (cand.freq >= lo && cand.freq <= hi) {
        let mCost;
        if (hasPrev) {
          const octDiff = Math.abs(Math.log2(cand.freq / prev.freq));
          mCost = octDiff <= 0.65 ? octDiff + (cand.isShoulder ? 0.12 : 0) : INF;
        } else {
          const nom = (nominal[m - 1] || (2500 + 1000 * (m - 3))) * scale;
          mCost = 0.25 * Math.abs(Math.log2(cand.freq / nom)) + (cand.isShoulder ? 0.10 : 0);
        }

        if (mCost < INF) {
          const cMatch = dp[m - 1][j - 1] + mCost;
          if (cMatch < bestCost) {
            bestCost = cMatch;
            bestAct = 3;
          }
        }
      }

      dp[m][j] = bestCost;
      choice[m][j] = bestAct;
    }
  }

  // バックトラック
  const assigned = new Array(M).fill(null);
  let m = M;
  let j = K;
  while (m > 0 || j > 0) {
    const act = choice[m][j];
    if (act === 3) {
      assigned[m - 1] = { ...candidates[j - 1], formantNumber: m };
      m--;
      j--;
    } else if (act === 1) {
      assigned[m - 1] = null;
      m--;
    } else {
      j--;
    }
  }

  // 末尾の null を切り詰めて返す（途中の null は F番号保持のため残す）
  let end = assigned.length;
  while (end > 0 && assigned[end - 1] === null) end--;
  return assigned.slice(0, end);
}

/**
 * 単フレーム時の帯域妥当性チェック付きスロット割り当て。
 */
function assignStateless(candidates, bounds, maxFormants) {
  const assigned = new Array(maxFormants).fill(null);
  let slot = 0;

  for (const cand of candidates) {
    // 現在のスロット上限を超える候補は、該当する上位スロットへ進める（例: F1欠損時に F2 へ配置）
    while (slot < maxFormants && cand.freq > bounds[slot][1]) {
      slot++;
    }
    if (slot >= maxFormants) break;
    if (cand.freq < bounds[slot][0]) {
      continue;
    }
    assigned[slot] = { ...cand, formantNumber: slot + 1 };
    slot++;
  }

  let end = assigned.length;
  while (end > 0 && assigned[end - 1] === null) end--;
  return assigned.slice(0, end);
}

/**
 * 振幅配列 mags と周波数配列 freqs からフォルマントピークを抽出する。
 *
 * @param {ArrayLike<number>} freqs - 等間隔周波数配列 [Hz]
 * @param {ArrayLike<number>} mags - 線形振幅 |H(f)|（正値）
 * @param {object} options
 * @returns {Array<{freq: number, bandwidth: number, ampDb: number, index: number, formantNumber: number, isShoulder?: boolean}|null>}
 */
export function extractFormants(freqs, mags, options = {}) {
  const {
    maxFormants = 4,
    minFreqHz = 150,
    maxFreqHz = 4800,
    minProminenceDb = 0.6,
    minSpacingHz = 120,
    voiceType = 'male',
    prevFormants = null,
    detectShoulders = true,
  } = options;

  const n = freqs.length;
  if (n < 5) return [];
  const df = freqs[1] - freqs[0];
  if (!(df > 0)) return [];

  const db = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    db[i] = 20 * Math.log10(Math.max(mags[i], 1e-12));
  }

  const rawPeaks = [];

  for (let i = 1; i < n - 1; i++) {
    const f = freqs[i];
    if (f < minFreqHz || f > maxFreqHz) continue;

    // 厳密な局所極大（平坦ピークの左端も許容）
    const isPeak = (mags[i] > mags[i - 1] && mags[i] >= mags[i + 1]) &&
                   (mags[i] > mags[i + 1] || (i + 2 < n && mags[i] > mags[i + 2]));
    if (!isPeak) continue;

    // 局所プロミネンス評価（左右 280 Hz 程度内の最小谷との差）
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
      const dbDenom = db[i - 1] - 2 * db[i] + db[i + 1];
      if (dbDenom < -1e-12) {
        delta = Math.max(-0.5, Math.min(0.5, 0.5 * (db[i - 1] - db[i + 1]) / dbDenom));
      }
    }

    const peakFreq = f + delta * df;
    if (peakFreq < minFreqHz || peakFreq > maxFreqHz) continue;

    const dbDenom = db[i - 1] - 2 * db[i] + db[i + 1];
    const peakDb = dbDenom < -1e-12
      ? db[i] - 0.25 * (db[i - 1] - db[i + 1]) * delta
      : db[i];

    rawPeaks.push({
      freq: peakFreq,
      bandwidth,
      ampDb: peakDb,
      prominence,
      index: i,
      isShoulder: false,
    });
  }

  // 極めて近接した重複ピークを統合（振幅が大きい方を残す）
  const peaks = [];
  for (const cand of rawPeaks) {
    const prev = peaks[peaks.length - 1];
    if (prev && cand.freq - prev.freq < minSpacingHz) {
      if (cand.ampDb > prev.ampDb) {
        peaks[peaks.length - 1] = cand;
      }
    } else {
      peaks.push(cand);
    }
  }

  // 肩フォルマント（極大にならず裾に埋もれた共振）の補完検出
  const candidates = [...peaks];
  const scale = voiceType === 'female' ? 1.15 : 1.0;

  if (detectShoulders && peaks.length >= 1) {
    // 1. F1 と次のピークの間が大きく空いている場合（F2 が肩になった疑い）
    if (peaks[0].freq < 950 * scale && (peaks.length === 1 || peaks[1].freq > 1550 * scale)) {
      const lo = peaks[0].freq + minSpacingHz;
      const hi = peaks.length >= 2 ? peaks[1].freq - minSpacingHz : Math.min(maxFreqHz, 2800 * scale);
      const shoulder = findBestShoulderInRange(freqs, db, df, lo, hi, candidates, minSpacingHz);
      if (shoulder) {
        candidates.push(shoulder);
      }
    }

    // 2. prevFormants が与えられており、対応ピークが見当たらない帯域がある場合
    if (Array.isArray(prevFormants)) {
      for (let k = 0; k < Math.min(maxFormants, prevFormants.length); k++) {
        const pf = prevFormants[k];
        if (!pf || !Number.isFinite(pf.freq)) continue;
        const hasNearby = candidates.some((c) => Math.abs(c.freq - pf.freq) < 300);
        if (!hasNearby) {
          const lo = Math.max(minFreqHz, pf.freq - 320);
          const hi = Math.min(maxFreqHz, pf.freq + 320);
          const shoulder = findBestShoulderInRange(freqs, db, df, lo, hi, candidates, minSpacingHz);
          if (shoulder) {
            candidates.push(shoulder);
          }
        }
      }
    }

    candidates.sort((a, b) => a.freq - b.freq);
  }

  const bounds = getSlotBounds(maxFormants, minFreqHz, maxFreqHz, voiceType);
  const validPrevCount = Array.isArray(prevFormants)
    ? prevFormants.filter((f) => f && Number.isFinite(f.freq)).length
    : 0;

  if (validPrevCount >= 2) {
    return assignWithContinuity(candidates, prevFormants, bounds, maxFormants, voiceType);
  }
  return assignStateless(candidates, bounds, maxFormants);
}
