/**
 * 伝達関数（dB）とフォルマント F1〜F4 表示 Canvas レンダラ（高DPI対応）
 *
 * 「詳細」折りたたみ内で使用する。F1〜F4 ラベル・ピーク点・「歌唱F帯」が
 * 互いに重ならないよう矩形衝突判定つきで配置する。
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
    text: get('--text-primary', '#162032'),
    muted: get('--text-muted', '#5c6a80'),
    grid: get('--canvas-grid', '#e6ebf2'),
    accent: get('--accent', '#2563eb'),
    accentFill: get('--accent-soft', 'rgba(37, 99, 235, 0.12)'),
    colorA: get('--color-a', '#d97706'),
    colorB: get('--color-b', '#059669'),
    sfBand: get('--sf-band', 'rgba(37, 99, 235, 0.07)'),
    sfText: get('--accent', '#2563eb'),
    peakColor: get('--accent', '#2563eb'),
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

function rectOverlapArea(a, b, pad = 2) {
  const x0 = Math.max(a.x0 - pad, b.x0);
  const y0 = Math.max(a.y0 - pad, b.y0);
  const x1 = Math.min(a.x1 + pad, b.x1);
  const y1 = Math.min(a.y1 + pad, b.y1);
  if (x1 <= x0 || y1 <= y0) return 0;
  return (x1 - x0) * (y1 - y0);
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

  const padL = 38;
  const padR = 12;
  const padT = 24;
  const padB = 28;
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

  // 歌唱フォルマント帯域（2500〜3500 Hz）
  const sfX0 = toX(2500);
  const sfX1 = toX(3500);
  ctx.fillStyle = colors.sfBand;
  ctx.fillRect(sfX0, padT, sfX1 - sfX0, plotH);

  const sfLabelText = '歌唱F帯';
  ctx.save();
  ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  const sfTw = ctx.measureText(sfLabelText).width + 6;
  const sfTh = 13;
  const sfCx = 0.5 * (sfX0 + sfX1);
  const sfCy = padT + plotH - 9;
  const sfRect = {
    x0: sfCx - sfTw * 0.5,
    y0: sfCy - sfTh * 0.5,
    x1: sfCx + sfTw * 0.5,
    y1: sfCy + sfTh * 0.5,
  };
  ctx.fillStyle = colors.bg;
  ctx.globalAlpha = 0.80;
  ctx.fillRect(sfRect.x0, sfRect.y0, sfTw, sfTh);
  ctx.globalAlpha = 1;
  ctx.fillStyle = colors.sfText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sfLabelText, sfCx, sfCy);
  ctx.restore();

  // グリッド線
  ctx.save();
  ctx.font = '10px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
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
    ctx.fillText(f === 0 ? '0' : `${f / 1000}k`, x, padT + plotH + 4);
  }

  for (let db = -30; db <= 40; db += 10) {
    const y = toY(db);
    ctx.strokeStyle = db === 0 ? colors.muted : colors.grid;
    ctx.globalAlpha = db === 0 ? 0.45 : 1;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (db % 20 === 0 || db === -30) {
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${db}`, padL - 5, y);
    }
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('周波数 (Hz)', padL + plotW * 0.5, h - 2);
  ctx.restore();

  // 曲線描画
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
      if (includeRadiation && f === 0) continue;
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
  drawCurve(tf, colors.accent, 2.1, [], true);

  // フォルマント F1〜F4 ピークと衝突回避ラベル
  if (Array.isArray(formants)) {
    ctx.save();
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';

    const peaks = [];
    for (let i = 0; i < Math.min(4, formants.length); i++) {
      const fm = formants[i];
      if (!fm || !Number.isFinite(fm.freq)) continue;
      const x = toX(fm.freq);
      const dbVal = sampleDbAtFreq(tf.freqs, tf.displayDb, fm.freq);
      const y = toY(dbVal);
      const fNum = fm.formantNumber || (i + 1);
      const text = `F${fNum} ${Math.round(fm.freq)}`;
      const tw = ctx.measureText(text).width + 6;
      const th = 14;
      peaks.push({ x, y, fNum, text, tw, th });
    }

    const obstacles = [sfRect];
    for (const pk of peaks) {
      ctx.strokeStyle = colors.peakColor;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(pk.x, pk.y);
      ctx.lineTo(pk.x, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      ctx.fillStyle = colors.peakColor;
      ctx.beginPath();
      ctx.arc(pk.x, pk.y, 3.5, 0, Math.PI * 2);
      ctx.fill();

      obstacles.push({ x0: pk.x - 6, y0: pk.y - 6, x1: pk.x + 6, y1: pk.y + 6 });
    }

    const placedLabels = [];
    for (const pk of peaks) {
      const hw = pk.tw * 0.5;
      const hh = pk.th * 0.5;
      const minX = padL + hw + 2;
      const maxX = padL + plotW - hw - 2;
      const minY = padT + hh + 2;
      const maxY = padT + plotH - hh - 2;

      const candidates = [
        { dx: 0, dy: -16 },
        { dx: 12, dy: -16 },
        { dx: -12, dy: -16 },
        { dx: 0, dy: 18 },
        { dx: 0, dy: -31 },
        { dx: 18, dy: 18 },
        { dx: -18, dy: 18 },
        { dx: hw + 10, dy: 0 },
        { dx: -(hw + 10), dy: 0 },
        { dx: 0, dy: 34 },
      ];

      let best = null;
      let bestCost = Infinity;
      for (const c of candidates) {
        const lx = Math.max(minX, Math.min(maxX, pk.x + c.dx));
        const ly = Math.max(minY, Math.min(maxY, pk.y + c.dy));
        const rect = { x0: lx - hw, y0: ly - hh, x1: lx + hw, y1: ly + hh };

        let overlap = 0;
        for (const obs of obstacles) overlap += rectOverlapArea(rect, obs, 2);
        for (const pl of placedLabels) overlap += rectOverlapArea(rect, pl, 3) * 1.5;

        const dist = Math.hypot(lx - pk.x, ly - pk.y);
        const cost = overlap * 500 + dist + (ly > pk.y ? 4 : 0);
        if (cost < bestCost) {
          bestCost = cost;
          best = { lx, ly, rect };
          if (overlap === 0 && dist <= 18) break;
        }
      }

      if (best) {
        placedLabels.push(best.rect);
        if (Math.hypot(best.lx - pk.x, best.ly - pk.y) > 20) {
          ctx.strokeStyle = colors.peakColor;
          ctx.globalAlpha = 0.45;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(pk.x, pk.y);
          ctx.lineTo(best.lx, best.ly);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.fillStyle = colors.bg;
        ctx.globalAlpha = 0.90;
        ctx.fillRect(best.rect.x0, best.rect.y0, pk.tw, pk.th);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = colors.peakColor;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 0.8;
        ctx.strokeRect(best.rect.x0, best.rect.y0, pk.tw, pk.th);
        ctx.globalAlpha = 1;
        ctx.fillStyle = colors.peakColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pk.text, best.lx, best.ly + 0.5);
      }
    }
    ctx.restore();
  }

  // タイトル
  ctx.save();
  ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillStyle = colors.muted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(includeRadiation ? '伝達関数（放射込み・dB）' : '伝達関数（放射なし・dB）', 10, 6);
  ctx.restore();
}
