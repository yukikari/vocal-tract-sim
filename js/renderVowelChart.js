/**
 * F1–F2 母音図 Canvas レンダラ（高DPI対応）
 *
 * IPA母音図と同じ向き:
 *   - 横軸: F2（左が前舌・高F2、右が後舌・低F2）
 *   - 縦軸: F1（上が狭母音・低F1、下が広母音・高F1）
 *   - 軸スケール: Bark（既定）または 対数（Log）
 *
 * 描画要素:
 *   - 日本語5母音・合唱IPA母音の公表基準点（タップ判定用座標配列を返す）
 *   - 録音・読込音声のフォルマント軌跡と代表点
 *   - 現在の (F1, F2) 点（アクセント色）と目標点・目標矢印（B色）
 *   - 任意表示: 感度矢印（既定オフ）、基本母音（Catford 1988 参考系列）
 *   - A/B 比較点と A→B 矢印
 */

import { hzToBark, barkToHz } from './vowelData.js';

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

function rectOverlapArea(a, b, pad = 2) {
  const x0 = Math.max(a.x0 - pad, b.x0);
  const y0 = Math.max(a.y0 - pad, b.y0);
  const x1 = Math.min(a.x1 + pad, b.x1);
  const y1 = Math.min(a.y1 + pad, b.y1);
  if (x1 <= x0 || y1 <= y0) return 0;
  return (x1 - x0) * (y1 - y0);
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
    colorA: get('--color-a', '#d97706'),
    colorB: get('--color-b', '#059669'),
    targetColor: get('--color-b', '#059669'),
    voiceColor: get('--color-a', '#d97706'),
    voiceTrail: get('--voice-trail', 'rgba(217, 119, 6, 0.28)'),
    jaBadgeBg: get('--ja-badge-bg', 'rgba(37, 99, 235, 0.10)'),
    jaBadgeStroke: get('--ja-badge-stroke', '#2563eb'),
    ipaBadgeBg: get('--ipa-badge-bg', 'rgba(100, 116, 139, 0.09)'),
    ipaBadgeStroke: get('--ipa-badge-stroke', '#64748b'),
  };
}

function drawArrow(ctx, x0, y0, x1, y1, color, lineWidth = 2, headLen = 8, dash = []) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 3) return;

  const angle = Math.atan2(dy, dx);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.setLineDash(dash);

  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1 - Math.cos(angle) * (headLen * 0.6), y1 - Math.sin(angle) * (headLen * 0.6));
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(
    x1 - headLen * Math.cos(angle - Math.PI / 6),
    y1 - headLen * Math.sin(angle - Math.PI / 6)
  );
  ctx.lineTo(
    x1 - headLen * Math.cos(angle + Math.PI / 6),
    y1 - headLen * Math.sin(angle + Math.PI / 6)
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * 母音図を描画し、タップ判定用のヒットターゲット一覧を返す。
 */
export function renderVowelChart(canvas, state) {
  if (!canvas) return [];
  const setup = setupHiDpiCanvas(canvas);
  if (!setup) return [];
  const { ctx, w, h } = setup;
  const colors = getColors();

  const {
    vowels = [],
    cardinalVowels = [],
    showCardinal = false,
    voiceType = 'male',
    axisScale = 'bark',
    currentF1 = null,
    currentF2 = null,
    targetVowel = null,
    activeTarget = null,
    isInsideTarget = false,
    sensitivities = [],
    showSensitivities = false,
    formantsA = null,
    formantsB = null,
    showAB = false,
    voiceTrajectory = null,
    voiceRepresentative = null,
  } = state;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, w, h);

  const compact = w < 300 || h < 240;
  const padL = compact ? 28 : 34;
  const padR = 12;
  const padT = compact ? 22 : 26;
  const padB = compact ? 22 : 24;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(40, h - padT - padB);

  const f1Min = 200;
  const baseF1Max = voiceType === 'female' ? 1050 : 920;
  const activeTargetF1 = activeTarget && Number.isFinite(activeTarget.f1) ? activeTarget.f1 : null;
  const f1Max = activeTargetF1 && activeTargetF1 > baseF1Max - 60
    ? Math.min(1380, Math.ceil((activeTargetF1 + 110) / 50) * 50)
    : baseF1Max;
  const f2Min = 550;
  const f2Max = voiceType === 'female' ? 3050 : 2650;

  const mapVal = (f) => (axisScale === 'log' ? Math.log2(Math.max(100, f)) : hzToBark(f));
  const v1Min = mapVal(f1Min);
  const v1Max = mapVal(f1Max);
  const v2Min = mapVal(f2Min);
  const v2Max = mapVal(f2Max);

  const rawTx = (f2) => (v2Max - mapVal(f2)) / (v2Max - v2Min);
  const rawTy = (f1) => (mapVal(f1) - v1Min) / (v1Max - v1Min);
  const toX = (f2) => padL + Math.max(0, Math.min(1, rawTx(f2))) * plotW;
  const toY = (f1) => padT + Math.max(0, Math.min(1, rawTy(f1))) * plotH;

  const projectPlotPoint = (f1, f2, radiusPx) => {
    const tx = rawTx(f2);
    const ty = rawTy(f1);
    const outLeft = tx < 0;
    const outRight = tx > 1;
    const outTop = ty < 0;
    const outBottom = ty > 1;
    const isOutOfRange = outLeft || outRight || outTop || outBottom;

    const rawX = padL + tx * plotW;
    const rawY = padT + ty * plotH;
    const edgePadX = Math.min(radiusPx + (outLeft || outRight ? 6 : 0), plotW * 0.45);
    const edgePadY = Math.min(radiusPx + (outTop || outBottom ? 6 : 0), plotH * 0.45);
    const x = Math.max(padL + edgePadX, Math.min(padL + plotW - edgePadX, rawX));
    const y = Math.max(padT + edgePadY, Math.min(padT + plotH - edgePadY, rawY));

    return { x, y, rawX, rawY, isOutOfRange, outLeft, outRight, outTop, outBottom };
  };

  // 静かなグリッド線と簡潔な方向ラベル
  ctx.save();
  ctx.font = '10px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.strokeStyle = colors.grid;
  ctx.fillStyle = colors.muted;
  ctx.lineWidth = 1;

  const f1Ticks = voiceType === 'female' ? [300, 500, 750, 950] : [250, 450, 650, 850];
  for (const f1 of f1Ticks) {
    const y = toY(f1);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
  }

  const f2Ticks = voiceType === 'female' ? [2600, 1900, 1300, 800] : [2300, 1700, 1200, 800];
  for (const f2 of f2Ticks) {
    const x = toX(f2);
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
  }

  // 外枠
  ctx.strokeRect(padL, padT, plotW, plotH);

  // 日本語の直感的な方向ガイド（英語略語の羅列を避ける）
  ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.fillStyle = colors.muted;
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.fillText('← 前舌', padL + 2, padT - 5);
  ctx.textAlign = 'right';
  ctx.fillText('後舌 →', padL + plotW - 2, padT - 5);

  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText('狭', padL - 5, padT + 2);
  ctx.textBaseline = 'bottom';
  ctx.fillText('広', padL - 5, padT + plotH - 2);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(axisScale === 'bark' ? 'Bark 尺度' : '対数尺度', padL + plotW * 0.5, padT + plotH + 6);
  ctx.restore();

  // 基本母音（参考系列: Catford 1988）
  if (showCardinal && Array.isArray(cardinalVowels) && cardinalVowels.length > 0) {
    ctx.save();
    for (const cv of cardinalVowels) {
      const x = Math.max(padL + 7, Math.min(padL + plotW - 7, toX(cv.f2)));
      const y = Math.max(padT + 7, Math.min(padT + plotH - 7, toY(cv.f1)));
      ctx.strokeStyle = colors.muted;
      ctx.fillStyle = colors.bg;
      ctx.globalAlpha = 0.50;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = colors.muted;
      ctx.globalAlpha = 0.70;
      ctx.font = '500 9px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cv.symbol, x, y + 0.5);
    }
    ctx.restore();
  }

  // 母音記号のプロット
  const hitTargets = [];
  const softObstacles = [];
  const placedOutBadges = [];

  const drawOutOfRangeIndicator = (proj, color, radiusPx) => {
    if (!proj || !proj.isOutOfRange) return;
    const edgeX = proj.outLeft ? padL + 1 : proj.outRight ? padL + plotW - 1 : proj.x;
    const edgeY = proj.outTop ? padT + 1 : proj.outBottom ? padT + plotH - 1 : proj.y;
    const dirAng = Math.atan2(edgeY - proj.y, edgeX - proj.x);

    ctx.save();
    // 端に小さな三角（範囲外方向を指す）
    const triLen = 5.5;
    const triHalfW = 3.6;
    const baseCx = edgeX - Math.cos(dirAng) * triLen;
    const baseCy = edgeY - Math.sin(dirAng) * triLen;
    const perpX = -Math.sin(dirAng);
    const perpY = Math.cos(dirAng);

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(edgeX, edgeY);
    ctx.lineTo(baseCx + perpX * triHalfW, baseCy + perpY * triHalfW);
    ctx.lineTo(baseCx - perpX * triHalfW, baseCy - perpY * triHalfW);
    ctx.closePath();
    ctx.fill();

    // 範囲外テキストバッジ（プロット内側に収める）
    const tag = '範囲外';
    ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
    const tw = ctx.measureText(tag).width + 8;
    const th = 14;
    const hw = tw * 0.5;
    const hh = th * 0.5;
    const minBx = padL + hw + 3;
    const maxBx = padL + plotW - hw - 3;
    const minBy = padT + hh + 3;
    const maxBy = padT + plotH - hh - 3;

    let bx = proj.x;
    let by = proj.y;
    if (proj.outTop) by = proj.y + radiusPx + hh + 4;
    else if (proj.outBottom) by = proj.y - radiusPx - hh - 4;
    else if (proj.outLeft) bx = proj.x + radiusPx + hw + 4;
    else if (proj.outRight) bx = proj.x - radiusPx - hw - 4;

    bx = Math.max(minBx, Math.min(maxBx, bx));
    by = Math.max(minBy, Math.min(maxBy, by));

    let rect = { x0: bx - hw, y0: by - hh, x1: bx + hw, y1: by + hh };
    for (let attempt = 0; attempt < 4; attempt++) {
      const collides = placedOutBadges.some((b) => rectOverlapArea(rect, b, 2) > 0);
      if (!collides) break;
      by = proj.outBottom ? by - (th + 3) : by + (th + 3);
      by = Math.max(minBy, Math.min(maxBy, by));
      rect = { x0: bx - hw, y0: by - hh, x1: bx + hw, y1: by + hh };
    }
    placedOutBadges.push(rect);
    softObstacles.push(rect);

    roundRectPath(ctx, rect.x0, rect.y0, tw, th, 4);
    ctx.fillStyle = colors.bg;
    ctx.globalAlpha = 0.92;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, bx, by + 0.5);
    ctx.restore();
  };

  // 目標の許容楕円（Bark 空間で半径 radiusF1Bark × radiusF2Bark の楕円を描画）
  if (activeTarget && Number.isFinite(activeTarget.f1) && Number.isFinite(activeTarget.f2)) {
    const r1 = Number.isFinite(activeTarget.radiusF1Bark) ? activeTarget.radiusF1Bark : 0.35;
    const r2 = Number.isFinite(activeTarget.radiusF2Bark) ? activeTarget.radiusF2Bark : 0.35;
    const b1c = hzToBark(activeTarget.f1);
    const b2c = hzToBark(activeTarget.f2);

    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    ctx.beginPath();
    const segs = 48;
    for (let i = 0; i <= segs; i++) {
      const th = (2 * Math.PI * i) / segs;
      const ef1 = barkToHz(b1c + r1 * Math.sin(th));
      const ef2 = barkToHz(b2c + r2 * Math.cos(th));
      const ex = padL + rawTx(ef2) * plotW;
      const ey = padT + rawTy(ef1) * plotH;
      if (i === 0) ctx.moveTo(ex, ey);
      else ctx.lineTo(ex, ey);
    }
    ctx.closePath();
    ctx.fillStyle = colors.targetColor;
    ctx.globalAlpha = isInsideTarget ? 0.22 : 0.13;
    ctx.fill();
    ctx.globalAlpha = isInsideTarget ? 0.92 : 0.72;
    ctx.strokeStyle = colors.targetColor;
    ctx.lineWidth = isInsideTarget ? 2.2 : 1.6;
    ctx.setLineDash(isInsideTarget ? [] : [4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 音高調整で目標 F1 が基準から上がった場合（母音図上では下方向へ移動）、基準点→調整後目標の移動を控えめな点線で結ぶ
    if (
      activeTarget.pitchAdjusted &&
      Number.isFinite(activeTarget.f1Base) &&
      Number.isFinite(activeTarget.f2Base)
    ) {
      const bx = padL + rawTx(activeTarget.f2Base) * plotW;
      const by = padT + rawTy(activeTarget.f1Base) * plotH;
      const tx = padL + rawTx(activeTarget.f2) * plotW;
      const ty = padT + rawTy(activeTarget.f1) * plotH;
      ctx.strokeStyle = colors.targetColor;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.setLineDash([]);

      // 調整後の目標中心マーカー
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = colors.targetColor;
      ctx.beginPath();
      ctx.arc(tx, ty, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  ctx.save();
  const activeTargetId = activeTarget ? activeTarget.id : (targetVowel ? targetVowel.id : null);
  for (const v of vowels) {
    const vf1 = Number.isFinite(v.f1Base)
      ? v.f1Base
      : Number.isFinite(v.f1)
        ? v.f1
        : (v.formants && v.formants[voiceType] ? v.formants[voiceType].f1 : null);
    const vf2 = Number.isFinite(v.f2Base)
      ? v.f2Base
      : Number.isFinite(v.f2)
        ? v.f2
        : (v.formants && v.formants[voiceType] ? v.formants[voiceType].f2 : null);
    if (!Number.isFinite(vf1) || !Number.isFinite(vf2)) continue;

    const isTarget = activeTargetId === v.id;
    const isJa = v.group === 'japanese';
    const baseR = compact ? 10 : 11;
    const r = isTarget ? baseR + 2.5 : baseR;
    const x = Math.max(padL + r + 1, Math.min(padL + plotW - r - 1, toX(vf2)));
    const y = Math.max(padT + r + 1, Math.min(padT + plotH - r - 1, toY(vf1)));

    if (isJa) {
      roundRectPath(ctx, x - r, y - r * 0.85, r * 2, r * 1.7, 5);
    } else {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fillStyle = isTarget
      ? colors.bg
      : isJa
        ? colors.jaBadgeBg
        : colors.ipaBadgeBg;
    ctx.fill();
    ctx.lineWidth = isTarget ? 2.4 : 1.1;
    ctx.strokeStyle = isTarget
      ? colors.targetColor
      : isJa
        ? colors.jaBadgeStroke
        : colors.ipaBadgeStroke;
    ctx.stroke();

    ctx.fillStyle = isTarget ? colors.targetColor : colors.text;
    ctx.font = `${isTarget ? '700' : '600'} ${compact ? 11 : 12}px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(v.symbol, x, y + 0.5);

    hitTargets.push({ vowel: v.vowel || v, targetId: v.id, x, y, r: Math.max(22, r + 10) });
    softObstacles.push({ x0: x - r, y0: y - r, x1: x + r, y1: y + r });
  }
  ctx.restore();

  // 録音・読込音声の軌跡（プロット枠内へクリップして軸ラベルとの重なりを防止）と代表点
  if (Array.isArray(voiceTrajectory) && voiceTrajectory.length > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    ctx.strokeStyle = colors.voiceTrail;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    let started = false;
    for (const pt of voiceTrajectory) {
      if (!pt || !Number.isFinite(pt.f1) || !Number.isFinite(pt.f2)) continue;
      const px = padL + rawTx(pt.f2) * plotW;
      const py = padT + rawTy(pt.f1) * plotH;
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();

    for (const pt of voiceTrajectory) {
      if (!pt || !Number.isFinite(pt.f1) || !Number.isFinite(pt.f2)) continue;
      const px = padL + rawTx(pt.f2) * plotW;
      const py = padT + rawTy(pt.f1) * plotH;
      ctx.fillStyle = colors.voiceColor;
      ctx.globalAlpha = pt.isStable ? 0.36 : 0.15;
      ctx.beginPath();
      ctx.arc(px, py, pt.isStable ? 2.5 : 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  if (
    voiceRepresentative &&
    Number.isFinite(voiceRepresentative.f1) &&
    Number.isFinite(voiceRepresentative.f2)
  ) {
    const lowConf = Boolean(voiceRepresentative.lowConfidence);
    const sz = 8;
    const repRadius = lowConf ? sz + 4.5 : sz + 2;
    const repProj = projectPlotPoint(voiceRepresentative.f1, voiceRepresentative.f2, repRadius);
    const rx = repProj.x;
    const ry = repProj.y;

    ctx.save();
    ctx.fillStyle = colors.voiceColor;
    ctx.strokeStyle = colors.bg;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(rx, ry - sz);
    ctx.lineTo(rx + sz, ry);
    ctx.lineTo(rx, ry + sz);
    ctx.lineTo(rx - sz, ry);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    if (lowConf) {
      ctx.strokeStyle = colors.voiceColor;
      ctx.lineWidth = 1.3;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.arc(rx, ry, sz + 3.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const repLabel = lowConf ? '声(不安定)' : '声';
    ctx.font = '700 10px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
    const rtw = ctx.measureText(repLabel).width + 8;
    const rth = 15;
    const rlx = Math.max(padL + rtw * 0.5 + 3, Math.min(padL + plotW - rtw * 0.5 - 3, rx));
    const rly = ry - repRadius - rth * 0.5 - 3 >= padT + 3
      ? ry - repRadius - rth * 0.5 - 3
      : Math.min(padT + plotH - rth * 0.5 - 3, ry + repRadius + rth * 0.5 + 3);
    roundRectPath(ctx, rlx - rtw * 0.5, rly - rth * 0.5, rtw, rth, 4);
    ctx.fillStyle = colors.bg;
    ctx.globalAlpha = 0.90;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colors.voiceColor;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = colors.voiceColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(repLabel, rlx, rly + 0.5);

    const repRect = { x0: rlx - rtw * 0.5, y0: rly - rth * 0.5, x1: rlx + rtw * 0.5, y1: rly + rth * 0.5 };
    softObstacles.push(repRect);
    placedOutBadges.push(repRect);
    ctx.restore();

    drawOutOfRangeIndicator(repProj, colors.voiceColor, repRadius);
  }

  // A/B 比較マーカーと A→B 矢印
  if (showAB) {
    const hasA = formantsA && Number.isFinite(formantsA.f1) && Number.isFinite(formantsA.f2);
    const hasB = formantsB && Number.isFinite(formantsB.f1) && Number.isFinite(formantsB.f2);
    const abRadius = 9.5;
    const projA = hasA ? projectPlotPoint(formantsA.f1, formantsA.f2, abRadius) : null;
    const projB = hasB ? projectPlotPoint(formantsB.f1, formantsB.f2, abRadius) : null;

    if (projA && projB) {
      drawArrow(
        ctx,
        projA.x,
        projA.y,
        projB.x,
        projB.y,
        colors.colorB,
        1.8,
        7,
        [4, 3]
      );
    }
    const drawABDot = (proj, label, color) => {
      const { x, y } = proj;
      ctx.save();
      ctx.fillStyle = color;
      ctx.strokeStyle = colors.bg;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 9.5px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y + 0.5);
      ctx.restore();
      softObstacles.push({ x0: x - 9, y0: y - 9, x1: x + 9, y1: y + 9 });
      drawOutOfRangeIndicator(proj, color, abRadius);
    };
    if (projA) drawABDot(projA, 'A', colors.colorA);
    if (projB) drawABDot(projB, 'B', colors.colorB);
  }

  // 現在点と感度矢印・目標矢印
  const hasCur = Number.isFinite(currentF1) && Number.isFinite(currentF2);
  if (hasCur) {
    const curRadius = 11;
    const curProj = projectPlotPoint(currentF1, currentF2, curRadius);
    const cx = curProj.x;
    const cy = curProj.y;

    // 感度矢印（詳細設定でオンにしたときのみ表示）
    if (showSensitivities && Array.isArray(sensitivities) && sensitivities.length > 0) {
      const stepDelta = 0.28;
      const sortedSens = [...sensitivities]
        .filter((s) => s.magBark >= 0.08)
        .sort((a, b) => b.magBark - a.magBark);

      ctx.save();
      ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
      const arrowItems = [];
      const tipObstacles = [{ x0: cx - 11, y0: cy - 11, x1: cx + 11, y1: cy + 11 }];

      for (const s of sortedSens) {
        const nf1 = Math.max(120, currentF1 + s.df1PerUnit * stepDelta);
        const nf2 = Math.max(300, currentF2 + s.df2PerUnit * stepDelta);
        const rawTxPx = padL + rawTx(nf2) * plotW;
        const rawTyPx = padT + rawTy(nf1) * plotH;

        const dx = rawTxPx - curProj.rawX;
        const dy = rawTyPx - curProj.rawY;
        const rawLen = Math.hypot(dx, dy);
        if (rawLen < 7) continue;

        const ux = dx / rawLen;
        const uy = dy / rawLen;
        const clampedLen = Math.max(18, Math.min(46, rawLen));
        const tx = Math.max(padL + 4, Math.min(padL + plotW - 4, cx + ux * clampedLen));
        const ty = Math.max(padT + 4, Math.min(padT + plotH - 4, cy + uy * clampedLen));

        drawArrow(ctx, cx, cy, tx, ty, s.color, 1.7, 6);

        const lbl = `+${s.shortLabel}`;
        const tw = ctx.measureText(lbl).width + 6;
        const th = 13;
        arrowItems.push({ s, lbl, tw, th, tx, ty, ux, uy, angle: Math.atan2(uy, ux) });
        tipObstacles.push({ x0: tx - 5, y0: ty - 5, x1: tx + 5, y1: ty + 5 });
      }

      const placedLabelRects = [];
      const angleOffsets = [0, 0.35, -0.35, 0.70, -0.70, 1.05, -1.05];
      const radialExtras = [0, 10, 22];

      for (const item of arrowItems) {
        const { s, lbl, tw, th, tx, ty, ux, uy, angle } = item;
        const hw = tw * 0.5;
        const hh = th * 0.5;
        const minX = padL + hw + 2;
        const maxX = padL + plotW - hw - 2;
        const minY = padT + hh + 2;
        const maxY = padT + plotH - hh - 2;

        const idealX = tx + ux * (hw + 5);
        const idealY = ty + uy * (hh + 5);
        let best = null;
        let bestCost = Infinity;

        for (const ext of radialExtras) {
          for (const dAng of angleOffsets) {
            const ang = angle + dAng;
            const rawLx = tx + Math.cos(ang) * (hw + 5 + ext);
            const rawLy = ty + Math.sin(ang) * (hh + 5 + ext);
            const lx = Math.max(minX, Math.min(maxX, rawLx));
            const ly = Math.max(minY, Math.min(maxY, rawLy));
            const rect = { x0: lx - hw, y0: ly - hh, x1: lx + hw, y1: ly + hh };

            let labelOverlap = 0;
            for (const pr of placedLabelRects) labelOverlap += rectOverlapArea(rect, pr, 2.5);
            let tipOverlap = 0;
            for (const tr of tipObstacles) tipOverlap += rectOverlapArea(rect, tr, 1.5);
            let softOverlap = 0;
            for (const sr of softObstacles) softOverlap += rectOverlapArea(rect, sr, 1);

            const inwardPenalty = ((lx - cx) * ux + (ly - cy) * uy) < 8 ? 35 : 0;
            const clampPenalty = Math.hypot(lx - rawLx, ly - rawLy) * 1.4;
            const distFromIdeal = Math.hypot(lx - idealX, ly - idealY);
            const cost =
              labelOverlap * 800 +
              tipOverlap * 180 +
              softOverlap * 12 +
              inwardPenalty +
              clampPenalty +
              distFromIdeal * 0.9 +
              Math.abs(dAng) * 4;

            if (cost < bestCost) {
              bestCost = cost;
              best = { lx, ly, rect };
              if (labelOverlap === 0 && tipOverlap === 0 && softOverlap === 0 && ext === 0 && dAng === 0) break;
            }
          }
          if (best && bestCost < 4) break;
        }

        if (best) {
          placedLabelRects.push(best.rect);
          ctx.fillStyle = colors.bg;
          ctx.globalAlpha = 0.90;
          roundRectPath(ctx, best.rect.x0, best.rect.y0, tw, th, 3);
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = s.color;
          ctx.globalAlpha = 0.35;
          ctx.lineWidth = 0.8;
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.fillStyle = s.color;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(lbl, best.lx, best.ly + 0.5);
        }
      }
      ctx.restore();
    }

    // 目標母音への矢印（許容楕円の外にあるときのみ表示）
    const arrowTarget = (activeTarget && Number.isFinite(activeTarget.f1) && Number.isFinite(activeTarget.f2))
      ? activeTarget
      : (targetVowel && targetVowel.formants && targetVowel.formants[voiceType]
        ? targetVowel.formants[voiceType]
        : null);
    if (arrowTarget && !isInsideTarget) {
      const tx = toX(arrowTarget.f2);
      const ty = toY(arrowTarget.f1);
      if (Math.hypot(tx - cx, ty - cy) > 10) {
        drawArrow(ctx, cx, cy, tx, ty, colors.targetColor, 2.4, 9, [5, 4]);
      }
    }

    // 現在点マーカー（アクセント色）
    ctx.save();
    ctx.fillStyle = colors.accent;
    ctx.strokeStyle = colors.bg;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 9.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    drawOutOfRangeIndicator(curProj, colors.accent, curRadius);
  }

  return hitTargets;
}
