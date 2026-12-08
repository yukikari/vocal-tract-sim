/**
 * 伝達関数（dB）とフォルマント F1〜F4 表示 Canvas レンダラ（高DPI対応）
 */

function setupHiDpiCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return null;
  const w = Math.round(rect.width);
  const h = Math.round(rect.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const bw = Math.round(w * dpr);
  const bh = Math.round(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function getColors() {
  const cs = getComputedStyle(document.documentElement);
  const get = (name, fb) => (cs.getPropertyValue(name).trim() || fb);
  return {
    bg: get('--canvas-bg', '#ffffff'),
    text: get('--text-primary', '#1e293b'),
    muted: get('--text-muted', '#64748b'),
    grid: get('--canvas-grid', '#e2e8f0'),
    accent: get('--accent', '#2563eb'),
    accentFill: get('--tract-air', 'rgba(37, 99, 235, 0.12)'),
    colorA: get('--color-a', '#d97706'),
    colorB: get('--color-b', '#059669'),
    sfBand: get('--sf-band', 'rgba(219, 39, 119, 0.08)'),
    sfText: get('--sf-text', '#be185d'),
    peakColor: get('--peak-color', '#e11d48'),
  };
}

function sampleDbAtFreq(freqs, dbArr, freqHz) {
  if (!freqs.length) return 0;
  const df = freqs[1] - freqs[0];
  const idx = (freqHz - freqs[0]) / df;
  const i0 = Math.max(0, Math.min(freqs.length - 1, Math.floor(idx)));
  const i1 = Math.min(freqs.length - 1, i0 + 1);
  const frac = Math.max(0, Math.min(1, idx - i0));
  return dbArr[i0] * (1 - frac) + dbArr[i1] * frac;
}

export function renderSpectrum(canvas, tf, formants, options = {}) {
  if (!canvas || !tf) return;
  const setup = setupHiDpiCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;
  const colors = getColors();
  const {
    tfA = null,
    tfB = null,
    showAB = false,
    includeRadiation = true,
  } = options;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, w, h);

  const padL = 40;
  const padR = 12;
  const padT = 26;
  const padB = 30;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(40, h - padT - padB);

  const fMin = 0;
  const fMax = 5000;
  const dbMin = -35;
  const dbMax = 40;

  const toX = (f) => padL + ((f - fMin) / (fMax - fMin)) * plotW;
  const toY = (db) => {
    const clamped = Math.max(dbMin, Math.min(dbMax, db));
    return padT + ((dbMax - clamped) / (dbMax - dbMin)) * plotH;
  };

  // 歌唱フォルマント帯域（2500〜3500 Hz）の背景ハイライト
  const sfX0 = toX(2500);
  const sfX1 = toX(3500);
  ctx.fillStyle = colors.sfBand;
  ctx.fillRect(sfX0, padT, sfX1 - sfX0, plotH);
  ctx.save();
  ctx.font = '10px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillStyle = colors.sfText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('歌唱F帯', 0.5 * (sfX0 + sfX1), padT + 4);
  ctx.restore();

  // グリッド線（周波数・dB）
  ctx.save();
  ctx.font = '10.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.strokeStyle = colors.grid;
  ctx.fillStyle = colors.muted;
  ctx.lineWidth = 1;

  for (let f = 0; f <= 5000; f += 1000) {
    const x = toX(f);
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(f === 0 ? '0' : `${f / 1000}k`, x, padT + plotH + 5);
  }
  // 500 Hz 補助線
  ctx.globalAlpha = 0.5;
  for (let f = 500; f < 5000; f += 1000) {
    const x = toX(f);
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  for (let db = -30; db <= 40; db += 10) {
    const y = toY(db);
    ctx.strokeStyle = db === 0 ? colors.muted : colors.grid;
    ctx.globalAlpha = db === 0 ? 0.55 : 1;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${db}`, padL - 5, y);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('周波数 (Hz)', padL + plotW * 0.5, h - 2);
  ctx.restore();

  // 曲線描画ヘルパ
  const drawCurve = (specTf, color, lineWidth, dash = [], fillUnder = false) => {
    if (!specTf) return;
    const { freqs, displayDb } = specTf;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(dash);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < freqs.length; i++) {
      const f = freqs[i];
      if (includeRadiation && f === 0) continue; // DC は放射フィルタで -inf dB
      const x = toX(f);
      const y = toY(displayDb[i]);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();

    if (fillUnder && started) {
      ctx.setLineDash([]);
      ctx.lineTo(toX(freqs[freqs.length - 1]), padT + plotH);
      ctx.lineTo(toX(includeRadiation ? freqs[1] : freqs[0]), padT + plotH);
      ctx.closePath();
      ctx.fillStyle = colors.accentFill;
      ctx.fill();
    }
    ctx.restore();
  };

  if (showAB) {
    drawCurve(tfA, colors.colorA, 1.8, [6, 4], false);
    drawCurve(tfB, colors.colorB, 1.8, [3, 3], false);
  }
  drawCurve(tf, colors.accent, 2.2, [], true);

  // フォルマント F1〜F4 ピークマーカーとラベル
  if (Array.isArray(formants)) {
    ctx.save();
    ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
    let lastLabelRight = -1e9;
    let stagger = false;

    for (let i = 0; i < Math.min(4, formants.length); i++) {
      const fm = formants[i];
      if (!fm || !Number.isFinite(fm.freq)) continue;
      const x = toX(fm.freq);
      const dbVal = sampleDbAtFreq(tf.freqs, tf.displayDb, fm.freq);
      const y = toY(dbVal);

      // 垂直ドロップライン
      ctx.strokeStyle = colors.peakColor;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      // ピーク点
      ctx.fillStyle = colors.peakColor;
      ctx.beginPath();
      ctx.arc(x, y, 3.8, 0, Math.PI * 2);
      ctx.fill();

      // ラベル（重なり回避）
      const fNum = fm.formantNumber || (i + 1);
      const text = `F${fNum} ${Math.round(fm.freq)}`;
      const tw = ctx.measureText(text).width;
      const lx = Math.max(padL + tw * 0.5 + 2, Math.min(padL + plotW - tw * 0.5 - 2, x));
      let ly = Math.max(padT + 12, y - 10);
      if (lx - tw * 0.5 < lastLabelRight + 4) {
        stagger = !stagger;
        if (stagger) ly = Math.min(padT + plotH - 18, y + 16);
      } else {
        stagger = false;
      }
      lastLabelRight = lx + tw * 0.5;

      ctx.fillStyle = colors.bg;
      ctx.globalAlpha = 0.82;
      ctx.fillRect(lx - tw * 0.5 - 2, ly - 7, tw + 4, 14);
      ctx.globalAlpha = 1;

      ctx.fillStyle = colors.peakColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, lx, ly);
    }
    ctx.restore();
  }

  // タイトル・単位表示
  ctx.save();
  ctx.font = '600 11.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillStyle = colors.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const modeStr = includeRadiation
    ? '音圧／声門体積速度（放射込み・dB）'
    : '唇／声門 体積速度比（放射なし・dB）';
  ctx.fillText(modeStr, 10, 7);
  ctx.restore();
}
