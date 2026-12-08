/**
 * 声道の正中矢状断図＋断面積帯グラフ Canvas レンダラ（高DPI対応）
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

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function getColors() {
  const cs = getComputedStyle(document.documentElement);
  const get = (name, fb) => (cs.getPropertyValue(name).trim() || fb);
  return {
    bg: get('--canvas-bg', '#ffffff'),
    text: get('--text-primary', '#1e293b'),
    muted: get('--text-muted', '#64748b'),
    grid: get('--canvas-grid', '#e2e8f0'),
    wallStroke: get('--tract-wall', '#334155'),
    tissueFill: get('--tract-tissue', '#e2e8f0'),
    tongueFill: get('--tract-tongue', '#fecdd3'),
    tongueStroke: get('--accent', '#2563eb'),
    airFill: get('--tract-air', 'rgba(37, 99, 235, 0.14)'),
    warnFill: get('--warn-fill', 'rgba(220, 38, 38, 0.35)'),
    warnStroke: get('--warn', '#dc2626'),
    colorA: get('--color-a', '#d97706'),
    colorB: get('--color-b', '#059669'),
    barFill: get('--accent-soft', 'rgba(37, 99, 235, 0.55)'),
  };
}

/**
 * 声道図と下部の断面積帯グラフを描画する。
 */
export function renderVocalTract(canvas, tract, options = {}) {
  if (!canvas || !tract) return;
  const setup = setupHiDpiCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;
  const colors = getColors();
  const { tractA = null, tractB = null, showAB = false } = options;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, w, h);

  const areaPanelH = Math.max(72, Math.min(96, Math.round(h * 0.27)));
  const tractH = h - areaPanelH;

  // --- 上部: 正中矢状断図 ---
  // 座標範囲（男声基準 cm, 左向き）
  const xMin = -11.4;
  const xMax = 2.0;
  const yMin = -2.2;
  const yMax = 11.4;

  const padX = 12;
  const padTop = 26;
  const padBot = 10;
  const availW = Math.max(40, w - padX * 2);
  const availH = Math.max(40, tractH - padTop - padBot);
  const scale = Math.min(availW / (xMax - xMin), availH / (yMax - yMin));
  const usedW = (xMax - xMin) * scale;
  const usedH = (yMax - yMin) * scale;
  const originX = padX + (availW - usedW) * 0.5;
  const originY = padTop + (availH - usedH) * 0.5;

  const toX = (cmX) => originX + (cmX - xMin) * scale;
  const toY = (cmY) => originY + (yMax - cmY) * scale;

  const secs = tract.sections;
  const n = secs.length;

  // 1. 外壁後方の組織シルエット（視覚的な見やすさのため）
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(toX(secs[0].outerX + 1.0), toY(secs[0].outerY));
  for (let i = 0; i < n; i++) {
    ctx.lineTo(toX(secs[i].outerX), toY(secs[i].outerY));
  }
  const last = secs[n - 1];
  ctx.lineTo(toX(last.outerX), toY(last.outerY + 0.9));
  ctx.lineTo(toX(last.outerX + 3.2), toY(yMax - 0.3));
  ctx.lineTo(toX(1.0), toY(yMax - 0.3));
  ctx.lineTo(toX(1.0), toY(secs[0].outerY));
  ctx.closePath();
  ctx.fillStyle = colors.tissueFill;
  ctx.fill();
  ctx.restore();

  // 2. 気道（声道内腔）の塗りつぶし
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(toX(secs[0].outerX), toY(secs[0].outerY));
  for (let i = 1; i < n; i++) {
    ctx.lineTo(toX(secs[i].outerX), toY(secs[i].outerY));
  }
  for (let i = n - 1; i >= 0; i--) {
    ctx.lineTo(toX(secs[i].innerX), toY(secs[i].innerY));
  }
  ctx.closePath();
  ctx.fillStyle = colors.airFill;
  ctx.fill();
  ctx.restore();

  // 3. 閉鎖警告区間の強調表示（狭めが下限に近い区間）
  for (let i = 0; i < n - 1; i++) {
    if (secs[i].isNearClosure || secs[i + 1].isNearClosure) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(toX(secs[i].outerX), toY(secs[i].outerY));
      ctx.lineTo(toX(secs[i + 1].outerX), toY(secs[i + 1].outerY));
      ctx.lineTo(toX(secs[i + 1].innerX), toY(secs[i + 1].innerY));
      ctx.lineTo(toX(secs[i].innerX), toY(secs[i].innerY));
      ctx.closePath();
      ctx.fillStyle = colors.warnFill;
      ctx.fill();
      ctx.restore();
    }
  }

  // 4. 舌・下顎側の本体塗り（正中矢状断の内側領域）
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(toX(secs[0].innerX), toY(secs[0].innerY));
  for (let i = 1; i < n; i++) {
    ctx.lineTo(toX(secs[i].innerX), toY(secs[i].innerY));
  }
  const lipIn = secs[n - 1];
  const glotIn = secs[0];
  ctx.lineTo(toX(lipIn.innerX), toY(lipIn.innerY - 1.2));
  ctx.quadraticCurveTo(
    toX(lipIn.innerX + 1.5),
    toY(glotIn.innerY + 0.5),
    toX(glotIn.innerX - 0.8),
    toY(glotIn.innerY)
  );
  ctx.closePath();
  ctx.fillStyle = colors.tongueFill;
  ctx.fill();
  ctx.restore();

  // 5. グリッド線（外壁に垂直な計測線、2本おきに薄く描画）
  ctx.save();
  ctx.lineWidth = 1;
  for (let i = 0; i < n; i += 2) {
    const s = secs[i];
    ctx.strokeStyle = s.isNearClosure ? colors.warnStroke : colors.grid;
    ctx.beginPath();
    ctx.moveTo(toX(s.outerX), toY(s.outerY));
    ctx.lineTo(toX(s.innerX), toY(s.innerY));
    ctx.stroke();
  }
  ctx.restore();

  // 6. A/B 比較の重ね表示（舌側輪郭＋唇端）
  const drawOverlayContour = (overlayTract, strokeColor, dash) => {
    if (!overlayTract) return;
    const os = overlayTract.sections;
    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (let i = 0; i < os.length; i++) {
      const px = toX(os[i].innerX);
      const py = toY(os[i].innerY);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // 唇端のマーカー
    const oLip = os[os.length - 1];
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(toX(oLip.outerX), toY(oLip.outerY));
    ctx.lineTo(toX(oLip.innerX), toY(oLip.innerY));
    ctx.stroke();
    ctx.restore();
  };

  if (showAB) {
    drawOverlayContour(tractA, colors.colorA, [6, 4]);
    drawOverlayContour(tractB, colors.colorB, [3, 3]);
  }

  // 7. 外壁（咽頭後壁〜口蓋〜上唇）の線
  ctx.save();
  ctx.strokeStyle = colors.wallStroke;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const px = toX(secs[i].outerX);
    const py = toY(secs[i].outerY);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();

  // 8. 舌・下顎側輪郭の線（警告区間は赤で強調）
  ctx.save();
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < n - 1; i++) {
    ctx.strokeStyle = (secs[i].isNearClosure || secs[i + 1].isNearClosure)
      ? colors.warnStroke
      : colors.tongueStroke;
    ctx.beginPath();
    ctx.moveTo(toX(secs[i].innerX), toY(secs[i].innerY));
    ctx.lineTo(toX(secs[i + 1].innerX), toY(secs[i + 1].innerY));
    ctx.stroke();
  }
  ctx.restore();

  // 9. 声門線・唇開口線
  ctx.save();
  ctx.strokeStyle = colors.muted;
  ctx.lineWidth = 2;
  ctx.setLineDash([3, 2]);
  ctx.beginPath();
  ctx.moveTo(toX(secs[0].outerX), toY(secs[0].outerY));
  ctx.lineTo(toX(secs[0].innerX), toY(secs[0].innerY));
  ctx.stroke();

  ctx.strokeStyle = colors.tongueStroke;
  ctx.beginPath();
  ctx.moveTo(toX(last.outerX), toY(last.outerY));
  ctx.lineTo(toX(last.innerX), toY(last.innerY));
  ctx.stroke();
  ctx.restore();

  // 10. 部位ラベルとステータス表示
  ctx.save();
  ctx.font = '11px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillStyle = colors.muted;
  ctx.textBaseline = 'middle';

  ctx.textAlign = 'right';
  ctx.fillText('唇', toX(last.outerX) - 4, toY(0.5 * (last.outerY + last.innerY)));
  ctx.textAlign = 'center';
  const pal = secs[Math.round(n * 0.74)];
  ctx.fillText('硬口蓋', toX(pal.outerX), toY(pal.outerY) - 10);
  const vel = secs[Math.round(n * 0.52)];
  ctx.fillText('軟口蓋', toX(vel.outerX) + 16, toY(vel.outerY) - 10);
  const phx = secs[Math.round(n * 0.28)];
  ctx.textAlign = 'left';
  ctx.fillText('咽頭', toX(phx.outerX) + 5, toY(phx.outerY));
  const epi = secs[Math.round(n * 0.08)];
  ctx.fillText('喉頭管', toX(epi.outerX) + 5, toY(epi.outerY));
  ctx.fillText('声門', toX(secs[0].outerX) + 5, toY(secs[0].outerY) + 10);

  // ヘッダ情報（声道長・唇面積）
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = colors.text;
  ctx.font = '600 11.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillText(
    `声道長 ${tract.totalLengthCm.toFixed(1)} cm / 唇開口 ${tract.lipAreaCm2.toFixed(2)} cm²`,
    10,
    7
  );

  // 狭め下限警告バッジ
  if (tract.hasConstrictionWarning) {
    const warnText = '狭め下限付近（閉鎖警告）';
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
    const tw = ctx.measureText(warnText).width + 12;
    const bx = w - tw - 8;
    const by = 5;
    ctx.fillStyle = colors.warnFill;
    ctx.strokeStyle = colors.warnStroke;
    ctx.lineWidth = 1;
    roundRectPath(ctx, bx, by, tw, 18, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = colors.warnStroke;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(warnText, bx + tw / 2, by + 9);
  }
  ctx.restore();

  // --- 下部: 断面積の帯グラフ（声門 → 唇） ---
  const gTop = tractH + 16;
  const gBot = h - 18;
  const gLeft = 34;
  const gRight = w - 10;
  const gW = Math.max(40, gRight - gLeft);
  const gH = Math.max(24, gBot - gTop);

  // 区切り線
  ctx.save();
  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(8, tractH + 1);
  ctx.lineTo(w - 8, tractH + 1);
  ctx.stroke();

  let maxArea = 8.0;
  for (let i = 0; i < n; i++) {
    if (secs[i].areaCm2 > maxArea) maxArea = secs[i].areaCm2;
  }
  maxArea = Math.ceil(maxArea / 2) * 2;

  // 背景グリッド
  ctx.font = '10px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillStyle = colors.muted;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const frac of [0, 0.5, 1]) {
    const y = gBot - frac * gH;
    ctx.strokeStyle = colors.grid;
    ctx.beginPath();
    ctx.moveTo(gLeft, y);
    ctx.lineTo(gRight, y);
    ctx.stroke();
    ctx.fillText(`${(frac * maxArea).toFixed(0)}`, gLeft - 4, y);
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('断面積 (cm²)', 8, tractH + 4);

  // バー描画（区間長に応じた幅）
  let accLen = 0;
  for (let i = 0; i < n; i++) {
    const s = secs[i];
    const x0 = gLeft + (accLen / tract.totalLengthCm) * gW;
    accLen += s.lengthCm;
    const x1 = gLeft + (accLen / tract.totalLengthCm) * gW;
    const barH = (s.areaCm2 / maxArea) * gH;
    ctx.fillStyle = s.isNearClosure ? colors.warnStroke : colors.barFill;
    ctx.fillRect(x0, gBot - barH, Math.max(1, x1 - x0 - 0.5), barH);
  }

  // A/B 断面積オーバーレイ線
  const drawAreaLine = (overlayTract, color, dash) => {
    if (!overlayTract) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.setLineDash(dash);
    ctx.beginPath();
    let acc = 0;
    for (let i = 0; i < overlayTract.sections.length; i++) {
      const s = overlayTract.sections[i];
      const xm = gLeft + ((acc + 0.5 * s.lengthCm) / overlayTract.totalLengthCm) * gW;
      acc += s.lengthCm;
      const ym = gBot - Math.min(1, s.areaCm2 / maxArea) * gH;
      if (i === 0) ctx.moveTo(xm, ym);
      else ctx.lineTo(xm, ym);
    }
    ctx.stroke();
    ctx.restore();
  };
  if (showAB) {
    drawAreaLine(tractA, colors.colorA, [5, 3]);
    drawAreaLine(tractB, colors.colorB, [3, 2]);
  }

  // X軸ラベル
  ctx.fillStyle = colors.muted;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText('声門 (0)', gLeft, gBot + 3);
  ctx.textAlign = 'center';
  ctx.fillText('咽頭・口蓋', gLeft + gW * 0.5, gBot + 3);
  ctx.textAlign = 'right';
  ctx.fillText(`唇 (${tract.totalLengthCm.toFixed(1)}cm)`, gRight, gBot + 3);
  ctx.restore();
}
