/**
 * 声道の正中矢状断図（横顔輪郭・前歯・舌・喉頭付き）＋断面積帯グラフ Canvas レンダラ（高DPI対応）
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
    headFill: get('--tract-head', '#f1ece7'),
    profileStroke: get('--tract-profile', '#94a3b8'),
    palateFill: get('--tract-palate', '#e7d5d1'),
    wallStroke: get('--tract-wall', '#334155'),
    airFill: get('--tract-air-bright', '#e0f2fe'),
    tongueFill: get('--tract-tongue', '#f4a6b4'),
    tongueShade: get('--tract-tongue-shade', '#e58396'),
    tongueStroke: get('--tract-tongue-stroke', '#be185d'),
    lipFill: get('--tract-lip', '#eab0b8'),
    toothFill: get('--tract-tooth', '#fffdf8'),
    toothStroke: get('--tract-tooth-stroke', '#94a3b8'),
    accent: get('--accent', '#2563eb'),
    warnFill: get('--warn-fill', 'rgba(220, 38, 38, 0.30)'),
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

  const areaPanelH = Math.max(60, Math.min(82, Math.round(h * 0.24)));
  const tractH = h - areaPanelH;

  // --- 上部: 横顔輪郭つきの正中矢状断図 ---
  // 座標範囲（男声基準 cm, 左向き顔面）
  const xMin = -12.0;
  const xMax = 2.4;
  const yMin = -2.1;
  const yMax = 12.6;

  const padX = 8;
  const padTop = 22;
  const padBot = 6;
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
  const p = tract.params || {};
  const lScale = tract.voiceType === 'female' ? 14.5 / 17.5 : 1.0;

  // 主要ランドマーク座標（cm）
  const glot = secs[0];
  const last = secs[n - 1];
  const alvIdx = 34; // u ≈ 0.87（歯茎・前歯位置）
  const alv = secs[alvIdx];
  const rootIdx = 8; // u ≈ 0.205（舌根開始位置）
  const root = secs[rootIdx];

  const jawOpen = Number(p.jawOpen) || 0;
  const upperLipX = last.outerX;
  const upperLipY = last.outerY;
  const lowerLipX = last.innerX;
  const lowerLipY = last.innerY;

  const neutralLipX = -9.2 * lScale;
  const neutralGlotY = 0;

  // 顎・喉の輪郭座標（顎の開きと喉頭の上下に連動）
  const noseBaseX = -9.05 * lScale;
  const noseBaseY = upperLipY + 1.15 * lScale;
  const noseTipX = -11.15 * lScale;
  const noseTipY = upperLipY + 1.65 * lScale;
  const foreheadX = -9.65 * lScale;
  const foreheadY = Math.min(yMax - 0.15, upperLipY + 3.55 * lScale);

  const chinX = (-8.55 + 0.45 * jawOpen) * lScale;
  const chinY = Math.min(lowerLipY - 1.45 * lScale, (5.55 - 1.15 * jawOpen) * lScale);
  const neckFrontX = -4.25 * lScale;
  const submentalY = Math.min(chinY - 0.45 * lScale, 3.95 * lScale);
  const larynxBumpY = glot.outerY + 0.75 * lScale;
  const neckBotY = Math.max(yMin + 0.15, glot.outerY - 1.05 * lScale);
  const backHeadX = 1.65 * lScale;

  // 1. 横顔の輪郭シルエット（鼻・上唇・下唇・顎・喉・後頭部）を薄く描く
  ctx.save();
  ctx.beginPath();
  // 額 → 鼻筋 → 鼻先 → 鼻下 → 上唇外縁
  ctx.moveTo(toX(foreheadX), toY(foreheadY));
  ctx.quadraticCurveTo(toX(foreheadX - 0.25 * lScale), toY(noseTipY + 0.9 * lScale), toX(noseTipX), toY(noseTipY));
  ctx.quadraticCurveTo(toX(noseTipX + 0.35 * lScale), toY(noseBaseY + 0.05 * lScale), toX(noseBaseX), toY(noseBaseY));
  ctx.quadraticCurveTo(
    toX(upperLipX - 0.18 * lScale),
    toY(upperLipY + 0.78 * lScale),
    toX(upperLipX - 0.28 * lScale),
    toY(upperLipY + 0.32 * lScale)
  );
  // 上唇の口端（開いた口の切れ込みへ入る）
  ctx.quadraticCurveTo(toX(upperLipX - 0.22 * lScale), toY(upperLipY), toX(upperLipX), toY(upperLipY));
  // 唇開口をまたいで下唇端へ
  ctx.lineTo(toX(lowerLipX), toY(lowerLipY));
  ctx.quadraticCurveTo(
    toX(lowerLipX - 0.28 * lScale),
    toY(lowerLipY - 0.05 * lScale),
    toX(lowerLipX - 0.30 * lScale),
    toY(lowerLipY - 0.42 * lScale)
  );
  // 下唇下のくぼみ → 顎先（オトガイ）
  ctx.quadraticCurveTo(
    toX(Math.max(lowerLipX + 0.2 * lScale, chinX + 0.45 * lScale)),
    toY(0.5 * (lowerLipY + chinY)),
    toX(chinX),
    toY(chinY)
  );
  // 顎下 → 喉前面（喉頭の上下に合わせて喉仏のふくらみも移動）
  ctx.quadraticCurveTo(
    toX(chinX + 0.3 * lScale),
    toY(chinY - 0.75 * lScale),
    toX(neckFrontX - 0.55 * lScale),
    toY(submentalY)
  );
  ctx.quadraticCurveTo(
    toX(neckFrontX),
    toY(submentalY - 0.25 * lScale),
    toX(neckFrontX),
    toY(Math.min(submentalY - 0.4 * lScale, larynxBumpY + 0.75 * lScale))
  );
  ctx.quadraticCurveTo(
    toX(neckFrontX - 0.38 * lScale),
    toY(larynxBumpY),
    toX(neckFrontX + 0.05 * lScale),
    toY(Math.max(neckBotY + 0.15 * lScale, larynxBumpY - 0.85 * lScale))
  );
  ctx.lineTo(toX(neckFrontX + 0.1 * lScale), toY(neckBotY));
  // 首下端 → 後頭部へ閉じる
  ctx.lineTo(toX(backHeadX), toY(neckBotY));
  ctx.lineTo(toX(backHeadX), toY(foreheadY));
  ctx.closePath();

  ctx.fillStyle = colors.headFill;
  ctx.fill();
  ctx.strokeStyle = colors.profileStroke;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();

  // 2. 口蓋（硬口蓋〜軟口蓋）の薄い組織アーチ
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(toX(secs[17].outerX), toY(secs[17].outerY));
  for (let i = 18; i <= alvIdx; i++) {
    ctx.lineTo(toX(secs[i].outerX), toY(secs[i].outerY));
  }
  ctx.lineTo(toX(alv.outerX), toY(alv.outerY + 0.72 * lScale));
  ctx.quadraticCurveTo(
    toX(secs[25].outerX),
    toY(secs[25].outerY + 0.95 * lScale),
    toX(secs[17].outerX + 0.55 * lScale),
    toY(secs[17].outerY + 0.35 * lScale)
  );
  ctx.closePath();
  ctx.fillStyle = colors.palateFill;
  ctx.fill();
  ctx.restore();

  // 3. 声道（空気の通り道）を明るい色で塗りつぶす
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

  // 4. 閉鎖警告区間の強調表示（d_min 付近）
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

  // 5. 舌本体（舌根〜舌背〜舌尖を舌らしい形で描き、下唇や喉と分離する）
  ctx.save();
  const tip = secs[alvIdx];
  const sublingualX = tip.innerX + 0.95 * lScale;
  const sublingualY = Math.min(tip.innerY - 0.62 * lScale, chinY + 1.35 * lScale);
  const hyoidX = Math.max(neckFrontX + 0.55 * lScale, root.innerX - 2.15 * lScale);
  const hyoidY = Math.min(root.innerY - 0.15 * lScale, sublingualY - 0.8 * lScale);

  ctx.beginPath();
  ctx.moveTo(toX(root.innerX), toY(root.innerY));
  for (let i = rootIdx + 1; i <= alvIdx; i++) {
    ctx.lineTo(toX(secs[i].innerX), toY(secs[i].innerY));
  }
  // 舌先の丸み → 口腔底（舌小帯側） → 舌骨・舌根基部へ閉じる
  ctx.quadraticCurveTo(
    toX(tip.innerX + 0.12 * lScale),
    toY(tip.innerY - 0.52 * lScale),
    toX(sublingualX),
    toY(sublingualY)
  );
  ctx.quadraticCurveTo(
    toX(0.5 * (sublingualX + hyoidX) - 0.35 * lScale),
    toY(Math.min(sublingualY, hyoidY) - 0.25 * lScale),
    toX(hyoidX),
    toY(hyoidY)
  );
  ctx.quadraticCurveTo(
    toX(0.5 * (hyoidX + root.innerX)),
    toY(hyoidY - 0.15 * lScale),
    toX(root.innerX),
    toY(root.innerY)
  );
  ctx.closePath();
  ctx.fillStyle = colors.tongueFill;
  ctx.fill();

  // 舌内部の柔らかい筋繊維ライン（立体感の目安）
  ctx.strokeStyle = colors.tongueShade;
  ctx.lineWidth = 1.2;
  ctx.globalAlpha = 0.65;
  ctx.beginPath();
  const midBack = secs[22];
  ctx.moveTo(toX(hyoidX + 0.45 * lScale), toY(hyoidY + 0.45 * lScale));
  ctx.quadraticCurveTo(
    toX(0.5 * (hyoidX + midBack.innerX) - 0.2 * lScale),
    toY(0.5 * (hyoidY + midBack.innerY) - 0.1 * lScale),
    toX(sublingualX + 0.35 * lScale),
    toY(sublingualY + 0.35 * lScale)
  );
  ctx.stroke();
  ctx.restore();

  // 6. 上唇・下唇の厚みパッド（唇の突き出しと開きを見やすくする）
  ctx.save();
  ctx.fillStyle = colors.lipFill;
  ctx.globalAlpha = 0.72;
  // 上唇
  ctx.beginPath();
  ctx.moveTo(toX(alv.outerX), toY(alv.outerY));
  ctx.lineTo(toX(upperLipX), toY(upperLipY));
  ctx.quadraticCurveTo(
    toX(upperLipX - 0.24 * lScale),
    toY(upperLipY + 0.34 * lScale),
    toX(upperLipX + 0.15 * lScale),
    toY(upperLipY + 0.56 * lScale)
  );
  ctx.lineTo(toX(alv.outerX), toY(alv.outerY + 0.52 * lScale));
  ctx.closePath();
  ctx.fill();

  // 下唇
  ctx.beginPath();
  ctx.moveTo(toX(secs[alvIdx + 1].innerX), toY(secs[alvIdx + 1].innerY));
  for (let i = alvIdx + 2; i < n; i++) {
    ctx.lineTo(toX(secs[i].innerX), toY(secs[i].innerY));
  }
  ctx.quadraticCurveTo(
    toX(lowerLipX - 0.26 * lScale),
    toY(lowerLipY - 0.38 * lScale),
    toX(lowerLipX + 0.22 * lScale),
    toY(lowerLipY - 0.58 * lScale)
  );
  ctx.lineTo(toX(secs[alvIdx + 1].innerX), toY(secs[alvIdx + 1].innerY - 0.52 * lScale));
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 7. 上下の前歯の目安（口腔と唇の境界を直感的に示す）
  ctx.save();
  const toothW = 0.38 * lScale;
  const toothH = 0.62 * lScale;
  ctx.fillStyle = colors.toothFill;
  ctx.strokeStyle = colors.toothStroke;
  ctx.lineWidth = 1.1;

  // 上前歯（歯茎に固定）
  const upToothX = alv.outerX - 0.32 * lScale;
  const upToothY = alv.outerY + 0.08 * lScale;
  roundRectPath(ctx, toX(upToothX), toY(upToothY), toothW * scale, toothH * scale, 2.5);
  ctx.fill();
  ctx.stroke();

  // 下前歯（顎の開きに連動して下降）
  const loToothTopY = Math.min(alv.outerY - 0.72 * lScale, lowerLipY + 0.22 * lScale, tip.innerY + 0.12 * lScale);
  const loToothX = alv.outerX - 0.42 * lScale + 0.16 * jawOpen * lScale;
  roundRectPath(ctx, toX(loToothX), toY(loToothTopY), toothW * scale, toothH * scale, 2.5);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // 8. 計測グリッド線（外壁に垂直、3本おきに薄く）
  ctx.save();
  ctx.lineWidth = 0.9;
  for (let i = 0; i < n; i += 3) {
    const s = secs[i];
    ctx.strokeStyle = s.isNearClosure ? colors.warnStroke : colors.grid;
    ctx.globalAlpha = s.isNearClosure ? 0.9 : 0.6;
    ctx.beginPath();
    ctx.moveTo(toX(s.outerX), toY(s.outerY));
    ctx.lineTo(toX(s.innerX), toY(s.innerY));
    ctx.stroke();
  }
  ctx.restore();

  // 9. 中立基準の目印（唇の突き出し・喉頭の上下が変化した量を見やすくする）
  ctx.save();
  ctx.strokeStyle = colors.muted;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 2]);
  // 唇中立位置の縦基準線
  ctx.beginPath();
  ctx.moveTo(toX(neutralLipX), toY(upperLipY + 0.85 * lScale));
  ctx.lineTo(toX(neutralLipX), toY(upperLipY + 0.05 * lScale));
  ctx.stroke();
  // 声門中立高さの横基準線
  ctx.beginPath();
  ctx.moveTo(toX(0.15 * lScale), toY(neutralGlotY));
  ctx.lineTo(toX(1.05 * lScale), toY(neutralGlotY));
  ctx.stroke();
  ctx.restore();

  // 10. A/B 比較の重ね表示（舌側輪郭＋唇端）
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

  // 11. 外壁（咽頭後壁〜口蓋〜上唇）の線
  ctx.save();
  ctx.strokeStyle = colors.wallStroke;
  ctx.lineWidth = 2.3;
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

  // 12. 舌・内壁輪郭の線（警告区間は赤、舌背は濃いローズ、喉頭管・下唇は外壁寄り）
  ctx.save();
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < n - 1; i++) {
    const isWarn = secs[i].isNearClosure || secs[i + 1].isNearClosure;
    const isTongue = i >= rootIdx && i < alvIdx;
    ctx.strokeStyle = isWarn
      ? colors.warnStroke
      : isTongue
        ? colors.tongueStroke
        : colors.wallStroke;
    ctx.beginPath();
    ctx.moveTo(toX(secs[i].innerX), toY(secs[i].innerY));
    ctx.lineTo(toX(secs[i + 1].innerX), toY(secs[i + 1].innerY));
    ctx.stroke();
  }
  ctx.restore();

  // 13. 声門（声帯マーク）と唇開口線
  ctx.save();
  // 声門の対向三角（喉頭上下が視認しやすい）
  const gx0 = toX(glot.outerX);
  const gx1 = toX(glot.innerX);
  const gy = toY(glot.outerY);
  ctx.strokeStyle = colors.accent;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(gx0, gy);
  ctx.lineTo(gx1, gy);
  ctx.stroke();

  // 唇開口ライン
  ctx.strokeStyle = colors.accent;
  ctx.lineWidth = 2;
  ctx.setLineDash([3, 2]);
  ctx.beginPath();
  ctx.moveTo(toX(last.outerX), toY(last.outerY));
  ctx.lineTo(toX(last.innerX), toY(last.innerY));
  ctx.stroke();
  ctx.restore();

  // 14. 部位ラベルとステータス表示
  ctx.save();
  ctx.font = '10.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillStyle = colors.muted;
  ctx.textBaseline = 'middle';

  ctx.textAlign = 'right';
  ctx.fillText('唇', toX(Math.min(upperLipX, lowerLipX) - 0.45 * lScale), toY(0.5 * (upperLipY + lowerLipY)));

  ctx.textAlign = 'center';
  const pal = secs[Math.round(n * 0.74)];
  ctx.fillText('硬口蓋', toX(pal.outerX), toY(pal.outerY + 1.15 * lScale));
  const vel = secs[Math.round(n * 0.50)];
  ctx.fillText('軟口蓋', toX(vel.outerX + 1.0 * lScale), toY(vel.outerY + 0.9 * lScale));

  // 舌ラベル（舌本体の中央付近）
  ctx.fillStyle = colors.tongueStroke;
  ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillText('舌', toX(0.5 * (sublingualX + hyoidX) + 0.1 * lScale), toY(0.5 * (sublingualY + hyoidY) + 0.55 * lScale));

  ctx.fillStyle = colors.muted;
  ctx.font = '10.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.textAlign = 'left';
  const phx = secs[Math.round(n * 0.28)];
  ctx.fillText('咽頭', toX(phx.outerX + 0.35 * lScale), toY(phx.outerY));
  const epi = secs[Math.round(n * 0.08)];
  ctx.fillText('喉頭管', toX(epi.outerX + 0.35 * lScale), toY(epi.outerY));
  ctx.fillText('声門', toX(glot.outerX + 0.35 * lScale), toY(glot.outerY - 0.55 * lScale));

  // ヘッダ情報（声道長・唇面積）
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = colors.text;
  ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillText(
    `声道長 ${tract.totalLengthCm.toFixed(1)} cm / 唇開口 ${tract.lipAreaCm2.toFixed(2)} cm²`,
    8,
    5
  );

  // 狭め下限警告バッジ
  if (tract.hasConstrictionWarning) {
    const warnText = '閉鎖警告';
    ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
    const tw = ctx.measureText(warnText).width + 10;
    const bx = w - tw - 6;
    const by = 4;
    ctx.fillStyle = colors.warnFill;
    ctx.strokeStyle = colors.warnStroke;
    ctx.lineWidth = 1;
    roundRectPath(ctx, bx, by, tw, 17, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = colors.warnStroke;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(warnText, bx + tw / 2, by + 8.5);
  }
  ctx.restore();

  // --- 下部: 断面積の帯グラフ（声門 → 唇） ---
  const gTop = tractH + 15;
  const gBot = h - 15;
  const gLeft = 30;
  const gRight = w - 8;
  const gW = Math.max(40, gRight - gLeft);
  const gH = Math.max(20, gBot - gTop);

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

  ctx.font = '9.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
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
  ctx.fillText('断面積 (cm²)', 8, tractH + 3);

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

  ctx.fillStyle = colors.muted;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText('声門 (0)', gLeft, gBot + 2);
  ctx.textAlign = 'center';
  ctx.fillText('咽頭・口蓋', gLeft + gW * 0.5, gBot + 2);
  ctx.textAlign = 'right';
  ctx.fillText(`唇 (${tract.totalLengthCm.toFixed(1)}cm)`, gRight, gBot + 2);
  ctx.restore();
}
