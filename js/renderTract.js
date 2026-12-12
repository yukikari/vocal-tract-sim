/**
 * 声道の正中矢状断図 Canvas レンダラ（高DPI対応・直接操作つまみ統合）
 *
 * js/anatomy.js の手設計ベジェ曲線データと js/tractInteraction.js のビューポートを共有し、
 * 医学書の正中矢状断模式図のように滑らかな横顔・L字下顎骨・前歯・舌・喉頭を描画する。
 */

import { TRACT_INDICES, buildAnatomyGeometry } from './anatomy.js';
import { computeHandles, computeTractViewport } from './tractInteraction.js';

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
    surface: get('--surface', '#ffffff'),
    text: get('--text-primary', '#162032'),
    muted: get('--text-muted', '#5c6a80'),
    border: get('--border', '#dde3ec'),
    accent: get('--accent', '#2563eb'),
    accentSoft: get('--accent-soft', 'rgba(37, 99, 235, 0.18)'),
    colorA: get('--color-a', '#d97706'),
    colorB: get('--color-b', '#059669'),
    warn: get('--warn', '#dc2626'),
    warnFill: get('--warn-fill', 'rgba(220, 38, 38, 0.20)'),

    headFill: get('--tract-head', '#f4e7db'),
    skinShade: get('--tract-skin-shade', '#e5d1c0'),
    profileStroke: get('--tract-profile', '#8a7c71'),
    boneFill: get('--tract-bone', '#fbf7ee'),
    boneStroke: get('--tract-bone-stroke', '#b9aa96'),
    cartilageFill: get('--tract-cartilage', '#dde9f0'),
    cartilageStroke: get('--tract-cartilage-stroke', '#718b9c'),
    nasalFill: get('--tract-nasal', '#eef4fa'),
    palateFill: get('--tract-palate', '#ecc0c6'),
    wallStroke: get('--tract-wall', '#334155'),
    airFill: get('--tract-air-bright', '#e5f3ff'),
    tongueFill: get('--tract-tongue', '#ec9ba8'),
    tongueShade: get('--tract-tongue-shade', '#d26e83'),
    tongueStroke: get('--tract-tongue-stroke', '#b33358'),
    lipFill: get('--tract-lip', '#e59aa5'),
    lipStroke: get('--tract-lip-stroke', '#a65061'),
    gumFill: get('--tract-gum', '#e9b1ba'),
    toothFill: get('--tract-tooth', '#fffefb'),
    toothStroke: get('--tract-tooth-stroke', '#939fae'),
    vocalFold: get('--tract-vocalfold', '#d85070'),
  };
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

/**
 * anatomy.js のベジェコマンド配列を Canvas パスへ展開する。
 */
function traceCommands(ctx, cmds, vp, startNewPath = true) {
  if (startNewPath) ctx.beginPath();
  const { toX, toY } = vp;
  for (const c of cmds) {
    if (c.op === 'M') {
      ctx.moveTo(toX(c.x), toY(c.y));
    } else if (c.op === 'L') {
      ctx.lineTo(toX(c.x), toY(c.y));
    } else if (c.op === 'Q') {
      ctx.quadraticCurveTo(toX(c.cx), toY(c.cy), toX(c.x), toY(c.y));
    } else if (c.op === 'C') {
      ctx.bezierCurveTo(
        toX(c.c1x), toY(c.c1y),
        toX(c.c2x), toY(c.c2y),
        toX(c.x), toY(c.y)
      );
    } else if (c.op === 'Z') {
      ctx.closePath();
    }
  }
}

/**
 * 点列を中点2次ベジェスプラインで滑らかにトレースする（凸包性により外壁突き抜けを防止）。
 */
function traceSmoothSpline(ctx, pts, moveToFirst = true) {
  if (!pts.length) return;
  if (moveToFirst) {
    ctx.moveTo(pts[0].px, pts[0].py);
  } else {
    ctx.lineTo(pts[0].px, pts[0].py);
  }
  if (pts.length === 1) return;
  if (pts.length === 2) {
    ctx.lineTo(pts[1].px, pts[1].py);
    return;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = 0.5 * (pts[i].px + pts[i + 1].px);
    const my = 0.5 * (pts[i].py + pts[i + 1].py);
    ctx.quadraticCurveTo(pts[i].px, pts[i].py, mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.px, last.py);
}

function drawArrowHead(ctx, tipX, tipY, angleRad, size, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX - size * Math.cos(angleRad - Math.PI / 6), tipY - size * Math.sin(angleRad - Math.PI / 6));
  ctx.lineTo(tipX - size * Math.cos(angleRad + Math.PI / 6), tipY - size * Math.sin(angleRad + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function resolveLabelStack(labels, minGapPx, minY, maxY) {
  if (labels.length <= 1) return;
  labels.sort((a, b) => a.ly - b.ly);
  for (let i = 0; i < labels.length; i++) {
    labels[i].ly = Math.max(minY, Math.min(maxY, labels[i].ly));
  }
  for (let i = 1; i < labels.length; i++) {
    if (labels[i].ly - labels[i - 1].ly < minGapPx) {
      labels[i].ly = labels[i - 1].ly + minGapPx;
    }
  }
  const overflow = labels[labels.length - 1].ly - maxY;
  if (overflow > 0) {
    for (let i = labels.length - 1; i >= 0; i--) {
      labels[i].ly -= overflow;
      if (i > 0 && labels[i].ly - labels[i - 1].ly < minGapPx) {
        labels[i - 1].ly = labels[i].ly - minGapPx;
      }
    }
  }
  for (let i = 0; i < labels.length; i++) {
    labels[i].ly = Math.max(minY, Math.min(maxY, labels[i].ly));
  }
}

/**
 * ガイド矢印の先に小さな方向ラベルを描く。
 */
function drawGuideLabel(ctx, text, cx, cy, colors, w, h) {
  if (!text) return null;
  ctx.save();
  ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  const tw = ctx.measureText(text).width;
  const boxW = tw + 8;
  const boxH = 15;
  const bx = Math.max(boxW * 0.5 + 4, Math.min(w - boxW * 0.5 - 4, cx));
  const by = Math.max(boxH * 0.5 + 4, Math.min(h - boxH * 0.5 - 4, cy));

  roundRectPath(ctx, bx - boxW * 0.5, by - boxH * 0.5, boxW, boxH, 4);
  ctx.fillStyle = colors.bg;
  ctx.globalAlpha = 0.88;
  ctx.fill();
  ctx.globalAlpha = 0.95;
  ctx.fillStyle = colors.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx, by + 0.5);
  ctx.restore();
  return { x0: bx - boxW * 0.5, y0: by - boxH * 0.5, x1: bx + boxW * 0.5, y1: by + boxH * 0.5 };
}

/**
 * アクティブなつまみの可動方向ガイド（薄い弧・矢印・方向ラベル）と値ピルを描画する。
 */
function drawActiveGuideAndReadout(ctx, handle, vp, colors, w, h) {
  const g = handle.guide;
  if (!g) return;

  ctx.save();
  const guideStroke = colors.accent;
  const { toX, toY } = vp;
  const guideLabelRects = [];

  if (g.type === 'arc') {
    const steps = 18;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = g.angleStart + ((g.angleEnd - g.angleStart) * i) / steps;
      const cmX = g.centerCm.x + g.radiusCm * Math.cos(a);
      const cmY = g.centerCm.y + g.radiusCm * Math.sin(a);
      pts.push({ px: toX(cmX), py: toY(cmY) });
    }
    ctx.strokeStyle = guideStroke;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(pts[i].px, pts[i].py);
      else ctx.lineTo(pts[i].px, pts[i].py);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // 両端に小さな矢印と方向ラベル
    const p0 = pts[0];
    const p1 = pts[1];
    const pLast = pts[pts.length - 1];
    const pPrev = pts[pts.length - 2];
    const angStart = Math.atan2(p0.py - p1.py, p0.px - p1.px);
    const angEnd = Math.atan2(pLast.py - pPrev.py, pLast.px - pPrev.px);
    ctx.globalAlpha = 0.65;
    drawArrowHead(ctx, p0.px, p0.py, angStart, 6.5, guideStroke);
    drawArrowHead(ctx, pLast.px, pLast.py, angEnd, 6.5, guideStroke);

    if (g.lowLabel) {
      const r = drawGuideLabel(
        ctx,
        g.lowLabel,
        p0.px + Math.cos(angStart) * 14,
        p0.py + Math.sin(angStart) * 14,
        colors,
        w,
        h
      );
      if (r) guideLabelRects.push(r);
    }
    if (g.highLabel) {
      const r = drawGuideLabel(
        ctx,
        g.highLabel,
        pLast.px + Math.cos(angEnd) * 14,
        pLast.py + Math.sin(angEnd) * 14,
        colors,
        w,
        h
      );
      if (r) guideLabelRects.push(r);
    }

    // 顎関節からのごく薄い半径線
    ctx.globalAlpha = 0.18;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(toX(g.centerCm.x), toY(g.centerCm.y));
    ctx.lineTo(handle.px, handle.py);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (g.type === 'cross2d') {
    const xL = Math.min(toX(g.xLeftCm), toX(g.xRightCm));
    const xR = Math.max(toX(g.xLeftCm), toX(g.xRightCm));
    const yT = Math.min(toY(g.yTopCm), toY(g.yBotCm));
    const yB = Math.max(toY(g.yTopCm), toY(g.yBotCm));

    // 淡い可動範囲枠
    ctx.strokeStyle = guideStroke;
    ctx.fillStyle = colors.accentSoft;
    ctx.globalAlpha = 0.24;
    ctx.lineWidth = 1;
    roundRectPath(ctx, xL, yT, Math.max(2, xR - xL), Math.max(2, yB - yT), 8);
    ctx.fill();
    ctx.globalAlpha = 0.35;
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 現在位置を通る十字ガイド矢印
    ctx.globalAlpha = 0.50;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(xL, handle.py);
    ctx.lineTo(xR, handle.py);
    ctx.moveTo(handle.px, yT);
    ctx.lineTo(handle.px, yB);
    ctx.stroke();

    ctx.globalAlpha = 0.70;
    if (handle.px - xL > 10) drawArrowHead(ctx, xL, handle.py, Math.PI, 6, guideStroke);
    if (xR - handle.px > 10) drawArrowHead(ctx, xR, handle.py, 0, 6, guideStroke);
    if (handle.py - yT > 10) drawArrowHead(ctx, handle.px, yT, -Math.PI / 2, 6, guideStroke);
    if (yB - handle.py > 10) drawArrowHead(ctx, handle.px, yB, Math.PI / 2, 6, guideStroke);

    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
    if (g.leftLabel) {
      const lw = ctx.measureText(g.leftLabel).width + 8;
      const r = drawGuideLabel(ctx, g.leftLabel, xL - lw * 0.5 - 4, handle.py, colors, w, h);
      if (r) guideLabelRects.push(r);
    }
    if (g.rightLabel) {
      const rw = ctx.measureText(g.rightLabel).width + 8;
      const r = drawGuideLabel(ctx, g.rightLabel, xR + rw * 0.5 + 4, handle.py, colors, w, h);
      if (r) guideLabelRects.push(r);
    }
    if (g.topLabel) {
      const r = drawGuideLabel(ctx, g.topLabel, handle.px, yT - 11, colors, w, h);
      if (r) guideLabelRects.push(r);
    }
    if (g.bottomLabel) {
      const r = drawGuideLabel(ctx, g.bottomLabel, handle.px, yB + 11, colors, w, h);
      if (r) guideLabelRects.push(r);
    }
  } else if (g.type === 'line1d') {
    const x0 = toX(g.x0Cm);
    const y0 = toY(g.y0Cm);
    const x1 = toX(g.x1Cm);
    const y1 = toY(g.y1Cm);

    ctx.strokeStyle = guideStroke;
    ctx.globalAlpha = 0.48;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.globalAlpha = 0.70;
    const ang01 = Math.atan2(y1 - y0, x1 - x0);
    drawArrowHead(ctx, x1, y1, ang01, 6.5, guideStroke);
    drawArrowHead(ctx, x0, y0, ang01 + Math.PI, 6.5, guideStroke);

    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
    if (g.endLabel) {
      const ew = ctx.measureText(g.endLabel).width + 8;
      const offX = Math.cos(ang01) * (ew * 0.42 + 8);
      const offY = Math.sin(ang01) * 14;
      const r = drawGuideLabel(
        ctx,
        g.endLabel,
        x1 + offX,
        y1 + offY,
        colors,
        w,
        h
      );
      if (r) guideLabelRects.push(r);
    }
    if (g.startLabel) {
      const sw = ctx.measureText(g.startLabel).width + 8;
      const offX = Math.cos(ang01) * (sw * 0.42 + 8);
      const offY = Math.sin(ang01) * 14;
      const r = drawGuideLabel(
        ctx,
        g.startLabel,
        x0 - offX,
        y0 - offY,
        colors,
        w,
        h
      );
      if (r) guideLabelRects.push(r);
    }
  }

  // パラメータ名・値の小さなピル（指や方向ラベルと重ならない位置へ配置）
  if (handle.readout) {
    ctx.globalAlpha = 1;
    ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
    const textW = ctx.measureText(handle.readout).width;
    const pillW = textW + 16;
    const pillH = 24;
    let cx = Math.max(pillW * 0.5 + 8, Math.min(w - pillW * 0.5 - 8, handle.px));
    let cy = handle.py - 34;

    const overlapsGuideLabel = (testCy) => {
      const rx0 = cx - pillW * 0.5 - 2;
      const rx1 = cx + pillW * 0.5 + 2;
      const ry0 = testCy - pillH * 0.5 - 2;
      const ry1 = testCy + pillH * 0.5 + 2;
      return guideLabelRects.some((r) => !(rx1 < r.x0 || rx0 > r.x1 || ry1 < r.y0 || ry0 > r.y1));
    };

    if (overlapsGuideLabel(cy)) {
      const minTop = guideLabelRects.reduce((m, r) => Math.min(m, r.y0), cy);
      if (minTop - pillH * 0.5 - 4 >= 6) {
        cy = minTop - pillH * 0.5 - 4;
      } else {
        cy = handle.py + 34;
      }
    }
    if (cy - pillH * 0.5 < 6) {
      cy = handle.py + 34;
    }
    cy = Math.max(pillH * 0.5 + 6, Math.min(h - pillH * 0.5 - 6, cy));

    roundRectPath(ctx, cx - pillW * 0.5, cy - pillH * 0.5, pillW, pillH, 12);
    ctx.fillStyle = colors.text;
    ctx.globalAlpha = 0.90;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = colors.bg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(handle.readout, cx, cy + 0.5);
  }
  ctx.restore();
}

/**
 * 正中矢状断の声道図＋直接操作つまみを描画し、インタラクション用の
 * { anatomy, viewport, handles } を返す。
 */
export function renderVocalTract(canvas, tract, options = {}) {
  if (!canvas || !tract) return null;
  const setup = setupHiDpiCanvas(canvas);
  if (!setup) return null;
  const { ctx, w, h } = setup;
  const colors = getColors();

  const {
    tractA = null,
    tractB = null,
    showAB = false,
    showLabels = false,
    activeHandleId = null,
    focusedHandleId = null,
    showHandles = true,
  } = options;

  const anatomy = buildAnatomyGeometry(tract);
  // 部位名表示時のみ左右にわずかな余白を確保し、通常時は最大限大きく描画
  const pad = showLabels
    ? { left: Math.min(34, w * 0.09), right: Math.min(46, w * 0.13), top: 10, bottom: 8 }
    : { left: 8, right: 8, top: 6, bottom: 6 };
  const vp = computeTractViewport(w, h, anatomy.viewBox, pad);
  const { toX, toY, toPt, scale } = vp;

  const secs = tract.sections;
  const n = secs.length;
  const lScale = anatomy.lScale;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, w, h);

  // =========================================================================
  // 1. 頭部・首の横顔シルエット（滑らかな軟組織）
  // =========================================================================
  ctx.save();
  traceCommands(ctx, anatomy.headFillCmds, vp, true);
  ctx.fillStyle = colors.headFill;
  ctx.fill();
  ctx.restore();

  // =========================================================================
  // 2. 鼻腔（硬口蓋の上、淡く滑らかな腔＋控えめな鼻甲介ライン）
  // =========================================================================
  ctx.save();
  traceCommands(ctx, anatomy.nasalCavity, vp, true);
  ctx.fillStyle = colors.nasalFill;
  ctx.fill();
  ctx.strokeStyle = colors.skinShade;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.strokeStyle = colors.profileStroke;
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = 1;
  for (const concha of anatomy.nasalConchae) {
    traceCommands(ctx, concha, vp, true);
    ctx.stroke();
  }
  ctx.restore();

  // =========================================================================
  // 3. 頸椎（角丸・鼓型の淡い形で目立たせない）
  // =========================================================================
  ctx.save();
  ctx.fillStyle = colors.boneFill;
  ctx.strokeStyle = colors.boneStroke;
  ctx.lineWidth = 0.85;
  for (const vert of anatomy.cervicalVertebrae) {
    traceCommands(ctx, vert, vp, true);
    ctx.globalAlpha = 0.36;
    ctx.fill();
    ctx.globalAlpha = 0.26;
    ctx.stroke();
  }
  ctx.restore();

  // =========================================================================
  // 4. 硬口蓋骨＋上顎歯槽骨
  // =========================================================================
  ctx.save();
  traceCommands(ctx, anatomy.hardPalateMaxilla, vp, true);
  ctx.fillStyle = colors.boneFill;
  ctx.strokeStyle = colors.boneStroke;
  ctx.lineWidth = 1.05;
  ctx.globalAlpha = 0.85;
  ctx.fill();
  ctx.globalAlpha = 0.72;
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 5. 声道（空気）＋気管（声門下）を明るく塗る
  // =========================================================================
  const glot = secs[TRACT_INDICES.glottis];
  const outerPts = anatomy.outerWallPts.map((pt) => toPt(pt.x, pt.y));
  const innerPts = anatomy.innerWallPts.map((pt) => toPt(pt.x, pt.y));

  ctx.save();
  // 声門下の気管
  ctx.beginPath();
  ctx.moveTo(toX(glot.outerX), toY(glot.outerY));
  ctx.lineTo(toX(glot.outerX), toY(anatomy.neckBotY));
  ctx.lineTo(toX(glot.innerX - 0.08 * lScale), toY(anatomy.neckBotY));
  ctx.lineTo(toX(glot.innerX), toY(glot.outerY));
  ctx.closePath();
  ctx.fillStyle = colors.airFill;
  ctx.globalAlpha = 0.70;
  ctx.fill();

  // 気管軟骨リングの淡い目安
  ctx.strokeStyle = colors.cartilageStroke;
  ctx.lineWidth = 1.0;
  ctx.globalAlpha = 0.30;
  for (let r = 1; r <= 3; r++) {
    const ry = glot.outerY - r * 0.42 * lScale;
    if (ry <= anatomy.neckBotY + 0.1 * lScale) break;
    ctx.beginPath();
    ctx.moveTo(toX(glot.innerX - 0.03 * lScale), toY(ry));
    ctx.lineTo(toX(glot.outerX - 0.03 * lScale), toY(ry));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // 声道本体の空気領域（計算上の外壁と舌側輪郭の間を明るく塗る）
  ctx.beginPath();
  traceSmoothSpline(ctx, outerPts, true);
  ctx.lineTo(innerPts[n - 1].px, innerPts[n - 1].py);
  traceSmoothSpline(ctx, [...innerPts].reverse(), false);
  ctx.closePath();
  ctx.fillStyle = colors.airFill;
  ctx.fill();

  // 閉鎖警告区間の強調
  for (let i = 0; i < n - 1; i++) {
    if (secs[i].isNearClosure || secs[i + 1].isNearClosure) {
      ctx.beginPath();
      ctx.moveTo(outerPts[i].px, outerPts[i].py);
      ctx.lineTo(outerPts[i + 1].px, outerPts[i + 1].py);
      ctx.lineTo(innerPts[i + 1].px, innerPts[i + 1].py);
      ctx.lineTo(innerPts[i].px, innerPts[i].py);
      ctx.closePath();
      ctx.fillStyle = colors.warnFill;
      ctx.fill();
    }
  }
  ctx.restore();

  // =========================================================================
  // 6. 軟口蓋
  // =========================================================================
  ctx.save();
  traceCommands(ctx, anatomy.softPalate, vp, true);
  ctx.fillStyle = colors.palateFill;
  ctx.fill();
  ctx.strokeStyle = colors.profileStroke;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 7. 下顎骨（顎関節→下顎枝→下顎角→下顎体→おとがい の一続きの L 字）
  // =========================================================================
  ctx.save();
  traceCommands(ctx, anatomy.mandible, vp, true);
  ctx.fillStyle = colors.boneFill;
  ctx.strokeStyle = colors.boneStroke;
  ctx.lineWidth = 1.15;
  ctx.globalAlpha = 0.72;
  ctx.fill();
  ctx.globalAlpha = 0.68;
  ctx.stroke();

  // 顎関節（TMJ）の控えめな回転支点マーク
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = colors.boneFill;
  ctx.strokeStyle = colors.boneStroke;
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.arc(toX(anatomy.tmj.x), toY(anatomy.tmj.y), Math.max(2.4, 0.20 * lScale * scale), 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 7.5. 下歯肉（下顎歯槽頂〜下側の壁 sec33-36。空気より後・前歯より前に描画）
  // =========================================================================
  if (anatomy.lowerGum) {
    ctx.save();
    traceCommands(ctx, anatomy.lowerGum, vp, true);
    ctx.fillStyle = colors.gumFill;
    ctx.fill();
    ctx.restore();
  }

  // =========================================================================
  // 8. 舌骨・甲状軟骨・喉頭蓋（喉頭の解剖構造）
  // =========================================================================
  ctx.save();
  // 舌骨
  ctx.fillStyle = colors.boneFill;
  ctx.strokeStyle = colors.boneStroke;
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.ellipse(
    toX(anatomy.hyoid.x),
    toY(anatomy.hyoid.y),
    Math.max(2.5, anatomy.hyoid.rx * scale),
    Math.max(1.8, anatomy.hyoid.ry * scale),
    -0.22,
    0,
    Math.PI * 2
  );
  ctx.fill();
  ctx.stroke();

  // 甲状軟骨
  traceCommands(ctx, anatomy.thyroidCartilage, vp, true);
  ctx.fillStyle = colors.cartilageFill;
  ctx.strokeStyle = colors.cartilageStroke;
  ctx.lineWidth = 1.0;
  ctx.fill();
  ctx.stroke();

  // 喉頭蓋（舌根の後ろ・喉頭入口）
  traceCommands(ctx, anatomy.epiglottis, vp, true);
  ctx.fillStyle = colors.cartilageFill;
  ctx.strokeStyle = colors.cartilageStroke;
  ctx.lineWidth = 1.1;
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 9. 舌（滑らかな一続きの輪郭・口蓋/歯/咽頭壁を突き抜けない）
  // =========================================================================
  const tongueSurfPx = anatomy.tongueSurfacePts.map((pt) => toPt(pt.x, pt.y));
  const buildTonguePath = () => {
    ctx.beginPath();
    traceSmoothSpline(ctx, tongueSurfPx, true);
    traceCommands(ctx, anatomy.tongueReturnCmds, vp, false);
    ctx.closePath();
  };

  ctx.save();
  buildTonguePath();
  ctx.fillStyle = colors.tongueFill;
  ctx.fill();

  // 舌内部のオトガイ舌筋カーブ（ごく控えめ）
  ctx.save();
  buildTonguePath();
  ctx.clip();
  ctx.strokeStyle = colors.tongueShade;
  ctx.lineWidth = 1.05;
  ctx.globalAlpha = 0.36;
  const fanOriginX = anatomy.genial.x + 0.22 * lScale;
  const fanOriginY = anatomy.genial.y - 0.08 * lScale;
  for (const idx of [13, 19, 25]) {
    const tSec = secs[idx];
    const endX = fanOriginX + 0.74 * (tSec.innerX - fanOriginX);
    const endY = fanOriginY + 0.74 * (tSec.innerY - fanOriginY);
    const ctrlX = 0.5 * (fanOriginX + endX) - 0.18 * lScale;
    const ctrlY = 0.5 * (fanOriginY + endY) + 0.16 * lScale;
    ctx.beginPath();
    ctx.moveTo(toX(fanOriginX), toY(fanOriginY));
    ctx.quadraticCurveTo(toX(ctrlX), toY(ctrlY), toX(endX), toY(endY));
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();

  // =========================================================================
  // 10. 上下の前歯
  // =========================================================================
  ctx.save();
  ctx.fillStyle = colors.toothFill;
  ctx.strokeStyle = colors.toothStroke;
  ctx.lineWidth = 1.05;

  traceCommands(ctx, anatomy.upperIncisor, vp, true);
  ctx.fill();
  ctx.stroke();

  traceCommands(ctx, anatomy.lowerIncisor, vp, true);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 11. 上唇・下唇のふっくらした丸み
  // =========================================================================
  ctx.save();
  ctx.fillStyle = colors.lipFill;
  ctx.strokeStyle = colors.lipStroke;
  ctx.lineWidth = 1.0;

  traceCommands(ctx, anatomy.upperLipPad, vp, true);
  ctx.globalAlpha = 0.80;
  ctx.fill();
  ctx.globalAlpha = 0.58;
  ctx.stroke();

  traceCommands(ctx, anatomy.lowerLipPad, vp, true);
  ctx.globalAlpha = 0.80;
  ctx.fill();
  ctx.globalAlpha = 0.58;
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 12. 声帯（喉頭の内部）
  // =========================================================================
  ctx.save();
  const vf = anatomy.vocalFolds;
  const gxAnt = toX(vf.anteriorX);
  const gxPost = toX(vf.posteriorX);
  const gy = toY(vf.y);
  const gMidX = toX(vf.midX);
  const foldH = Math.max(3.0, vf.halfHeight * scale);

  ctx.fillStyle = colors.vocalFold;
  ctx.strokeStyle = colors.wallStroke;
  ctx.lineWidth = 0.85;

  ctx.beginPath();
  ctx.moveTo(gxAnt, gy - foldH);
  ctx.quadraticCurveTo(gMidX - 1.1, gy - foldH * 0.2, gMidX - 1.1, gy);
  ctx.quadraticCurveTo(gMidX - 1.1, gy + foldH * 0.2, gxAnt, gy + foldH);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(gxPost, gy - foldH);
  ctx.quadraticCurveTo(gMidX + 1.1, gy - foldH * 0.2, gMidX + 1.1, gy);
  ctx.quadraticCurveTo(gMidX + 1.1, gy + foldH * 0.2, gxPost, gy + foldH);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 13. A/B 比較の重ね表示（舌側輪郭＋唇開口）
  // =========================================================================
  const drawOverlayContour = (overlayTract, strokeColor, dash) => {
    if (!overlayTract) return;
    const os = overlayTract.sections;
    const oPts = os.map((s) => toPt(s.innerX, s.innerY));
    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2.2;
    ctx.setLineDash(dash);
    ctx.beginPath();
    traceSmoothSpline(ctx, oPts, true);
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

  // =========================================================================
  // 14. 横顔プロファイル線・声道壁線・舌輪郭線
  // =========================================================================
  ctx.save();
  ctx.strokeStyle = colors.profileStroke;
  ctx.lineWidth = 1.45;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  traceCommands(ctx, anatomy.upperProfileCmds, vp, true);
  ctx.stroke();

  traceCommands(ctx, anatomy.lowerProfileCmds, vp, true);
  ctx.stroke();

  // 声道外壁（咽頭後壁〜軟口蓋〜硬口蓋〜上唇内面）
  ctx.strokeStyle = colors.wallStroke;
  ctx.lineWidth = 1.85;
  ctx.beginPath();
  traceSmoothSpline(ctx, outerPts, true);
  ctx.stroke();

  // 喉頭管・下咽頭前壁と下唇内面
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  traceSmoothSpline(ctx, innerPts.slice(0, TRACT_INDICES.tongueRoot + 1), true);
  ctx.stroke();

  ctx.beginPath();
  traceSmoothSpline(ctx, innerPts.slice(TRACT_INDICES.alveolar + 1), true);
  ctx.stroke();

  // 舌の表面輪郭（滑らかな一続き）
  ctx.strokeStyle = colors.tongueStroke;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  traceSmoothSpline(ctx, tongueSurfPx, true);
  ctx.stroke();

  // 閉鎖警告区間の内壁を赤強調
  for (let i = 0; i < n - 1; i++) {
    if (secs[i].isNearClosure || secs[i + 1].isNearClosure) {
      ctx.strokeStyle = colors.warn;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(innerPts[i].px, innerPts[i].py);
      ctx.lineTo(innerPts[i + 1].px, innerPts[i + 1].py);
      ctx.stroke();
    }
  }
  ctx.restore();

  // =========================================================================
  // 15. 部位ラベル（既定オフ、「部位名」切替で表示）
  // =========================================================================
  if (showLabels) {
    ctx.save();
    const fontSize = w < 340 ? 10 : 11;
    ctx.font = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif`;

    const drawLeader = (text, lx, ly, tx, ty, align, color = colors.muted) => {
      ctx.save();
      ctx.strokeStyle = colors.muted;
      ctx.globalAlpha = 0.50;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      const elbowX = align === 'right' ? lx + 3 : align === 'left' ? lx - 3 : lx;
      ctx.moveTo(elbowX, ly);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(tx, ty, 2.2, 0, Math.PI * 2);
      ctx.fill();

      const tw = ctx.measureText(text).width;
      const bgX = align === 'right' ? lx - tw - 3 : align === 'left' ? lx - 3 : lx - tw * 0.5 - 3;
      ctx.fillStyle = colors.bg;
      ctx.globalAlpha = 0.86;
      roundRectPath(ctx, bgX, ly - fontSize * 0.65, tw + 6, fontSize * 1.30, 3);
      ctx.fill();

      ctx.globalAlpha = 1;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillText(text, lx, ly + 0.5);
      ctx.restore();
    };

    const a = anatomy.labelAnchors;
    const minY = 14;
    const maxY = h - 12;
    const minGap = fontSize + 5;

    // 右列（軟口蓋 → 咽頭 → 喉頭蓋 → 声帯：上から順に交差ゼロ）
    const rightTextX = Math.min(w - 42, toX(anatomy.backHeadX + 0.20 * lScale));
    const rightStack = [
      { text: '軟口蓋', ly: toY(a.softPalate.y), tx: toX(a.softPalate.x), ty: toY(a.softPalate.y) },
      { text: '咽頭', ly: toY(a.pharynx.y), tx: toX(a.pharynx.x), ty: toY(a.pharynx.y) },
      { text: '喉頭蓋', ly: toY(a.epiglottis.y), tx: toX(a.epiglottis.x), ty: toY(a.epiglottis.y) },
      { text: '声帯', ly: toY(a.vocalFolds.y), tx: toX(a.vocalFolds.x), ty: toY(a.vocalFolds.y) },
    ];
    resolveLabelStack(rightStack, minGap, minY + 12, maxY);
    for (const item of rightStack) {
      drawLeader(item.text, rightTextX, item.ly, item.tx, item.ty, 'left');
    }

    // 左列（歯 → 唇：ターゲットの高さ順に並べて引き出し線の交差を防ぐ）
    const leftTextX = Math.max(24, toX(a.lip.x - 0.55 * lScale));
    const leftStack = [
      { text: '歯', ly: toY(a.teeth.y) - 8, tx: toX(a.teeth.x), ty: toY(a.teeth.y) },
      { text: '唇', ly: toY(a.lip.y) + 8, tx: toX(a.lip.x), ty: toY(a.lip.y) },
    ];
    resolveLabelStack(leftStack, minGap, minY + 18, maxY - 24);
    for (const item of leftStack) {
      drawLeader(item.text, leftTextX, item.ly, item.tx, item.ty, 'right');
    }

    // 上部中央（硬口蓋）
    const palX = toX(a.hardPalate.x);
    const palY = toY(a.hardPalate.y);
    drawLeader('硬口蓋', palX, Math.max(minY, toY(11.8 * lScale)), palX, palY, 'center');

    // 舌本体中央
    ctx.fillStyle = colors.tongueStroke;
    ctx.font = `700 ${fontSize + 1}px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('舌', toX(a.tongueCenter.x), toY(a.tongueCenter.y));
    ctx.restore();
  }

  // =========================================================================
  // 16. A/B 重ね表示時の控えめな凡例（左下）
  // =========================================================================
  if (showAB && (tractA || tractB)) {
    ctx.save();
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let lx = 10;
    const ly = h - 14;
    const drawLegendItem = (label, color, dash) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + 14, ly);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = colors.muted;
      ctx.fillText(label, lx + 18, ly + 0.5);
      lx += 18 + ctx.measureText(label).width + 12;
    };
    if (tractA) drawLegendItem('A 今', colors.colorA, [5, 3]);
    if (tractB) drawLegendItem('B 目標', colors.colorB, [3, 2]);
    ctx.restore();
  }

  // =========================================================================
  // 17. 直接操作つまみ＋アクティブ時のガイド線・値ピル
  // =========================================================================
  const handles = computeHandles(tract, anatomy, vp);

  if (showHandles) {
    const guideHandleId = activeHandleId || focusedHandleId;
    const guideHandle = guideHandleId ? handles.find((item) => item.id === guideHandleId) : null;
    if (guideHandle) {
      drawActiveGuideAndReadout(ctx, guideHandle, vp, colors, w, h);
    }

    for (const item of handles) {
      const isActive = item.id === activeHandleId;
      const isFocused = item.id === focusedHandleId;
      const r = isActive ? item.radiusPx + 2 : isFocused ? item.radiusPx + 1 : item.radiusPx;

      ctx.save();
      if (isActive) {
        // アクティブ時の外輪ハロー
        ctx.fillStyle = colors.accentSoft;
        ctx.beginPath();
        ctx.arc(item.px, item.py, r + 6, 0, Math.PI * 2);
        ctx.fill();
      } else if (isFocused) {
        // キーボード選択中のフォーカスリング
        ctx.fillStyle = colors.accentSoft;
        ctx.beginPath();
        ctx.arc(item.px, item.py, r + 5.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = colors.text;
        ctx.lineWidth = 2;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.arc(item.px, item.py, r + 5.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 控えめなドロップシャドウ付き丸つまみ（見た目 14〜18px、当たり判定 44px+）
      ctx.shadowColor = 'rgba(15, 23, 42, 0.20)';
      ctx.shadowBlur = isActive ? 7 : 4;
      ctx.shadowOffsetY = 1;

      ctx.fillStyle = isActive ? colors.accent : colors.surface;
      ctx.strokeStyle = isActive ? colors.surface : colors.accent;
      ctx.lineWidth = isActive ? 2.4 : isFocused ? 2.6 : 2.2;
      ctx.beginPath();
      ctx.arc(item.px, item.py, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.stroke();

      // 中心点
      ctx.fillStyle = isActive ? colors.surface : colors.accent;
      ctx.beginPath();
      ctx.arc(item.px, item.py, isActive ? 2.6 : 2.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  return { anatomy, viewport: vp, handles };
}
