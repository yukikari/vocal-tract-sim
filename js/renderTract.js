/**
 * 声道の正中矢状断図（滑らかな横顔・剛体下顎・歯・舌・喉頭解剖図）＋断面積帯グラフ Canvas レンダラ（高DPI対応）
 *
 * 見た目の解剖学レイヤ（皮膚・頭蓋/上顎/下顎骨・頸椎・軟骨・前歯・丸い唇・喉頭蓋・声帯）は
 * 描画専用の層として構成し、音響計算に使う断面積・d_min クランプには干渉しない。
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
    text: get('--text-primary', '#172033'),
    muted: get('--text-muted', '#5a677d'),
    grid: get('--canvas-grid', '#e2e8f0'),
    headFill: get('--tract-head', '#f5e6d8'),
    skinShade: get('--tract-skin-shade', '#e8d2bf'),
    profileStroke: get('--tract-profile', '#8d7f74'),
    boneFill: get('--tract-bone', '#fbf6ec'),
    boneStroke: get('--tract-bone-stroke', '#b5a692'),
    cartilageFill: get('--tract-cartilage', '#dbe7ee'),
    cartilageStroke: get('--tract-cartilage-stroke', '#6e8898'),
    nasalFill: get('--tract-nasal', '#e4eef6'),
    palateFill: get('--tract-palate', '#eab8be'),
    wallStroke: get('--tract-wall', '#334155'),
    airFill: get('--tract-air-bright', '#e0f2fe'),
    tongueFill: get('--tract-tongue', '#ee96a5'),
    tongueShade: get('--tract-tongue-shade', '#d56c82'),
    tongueStroke: get('--tract-tongue-stroke', '#b82552'),
    lipFill: get('--tract-lip', '#e495a1'),
    lipStroke: get('--tract-lip-stroke', '#a64a5b'),
    toothFill: get('--tract-tooth', '#fffefa'),
    toothStroke: get('--tract-tooth-stroke', '#8d99a6'),
    vocalFold: get('--tract-vocalfold', '#d9486b'),
    accent: get('--accent', '#2563eb'),
    warnFill: get('--warn-fill', 'rgba(220, 38, 38, 0.28)'),
    warnStroke: get('--warn', '#dc2626'),
    colorA: get('--color-a', '#d97706'),
    colorB: get('--color-b', '#059669'),
    barFill: get('--accent-soft', 'rgba(37, 99, 235, 0.55)'),
  };
}

/**
 * 点列を中点2次ベジェスプラインで滑らかにトレースする（凸包性により外壁への突き抜けを防ぐ）。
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

/**
 * 2次ベジェ曲線で閉じた滑らかな輪郭を描く。
 */
function traceClosedSmoothLoop(ctx, pts) {
  const m = pts.length;
  if (m < 3) return;
  const startX = 0.5 * (pts[m - 1].px + pts[0].px);
  const startY = 0.5 * (pts[m - 1].py + pts[0].py);
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  for (let i = 0; i < m; i++) {
    const cur = pts[i];
    const nxt = pts[(i + 1) % m];
    ctx.quadraticCurveTo(cur.px, cur.py, 0.5 * (cur.px + nxt.px), 0.5 * (cur.py + nxt.py));
  }
  ctx.closePath();
}

/**
 * 縦並びの部位名ラベルが互いに重ならないよう y 座標を調整する。
 */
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
 * 声道図と下部の断面積帯グラフを描画する。
 */
export function renderVocalTract(canvas, tract, options = {}) {
  if (!canvas || !tract) return;
  const setup = setupHiDpiCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;
  const colors = getColors();
  const {
    tractA = null,
    tractB = null,
    showAB = false,
    showLabels = true,
  } = options;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, w, h);

  const areaPanelH = Math.max(58, Math.min(80, Math.round(h * 0.24)));
  const tractH = h - areaPanelH;

  // --- 上部: 正中矢状断の頭部断面図 ---
  // 座標範囲（男声基準 cm, 左向き顔面: +x 後方, +y 上方）
  const xMin = -12.6;
  const xMax = 3.6;
  const yMin = -2.25;
  const yMax = 13.15;

  const padX = 6;
  const padTop = 21;
  const padBot = 4;
  const availW = Math.max(40, w - padX * 2);
  const availH = Math.max(40, tractH - padTop - padBot);
  const scale = Math.min(availW / (xMax - xMin), availH / (yMax - yMin));
  const usedW = (xMax - xMin) * scale;
  const usedH = (yMax - yMin) * scale;
  const originX = padX + (availW - usedW) * 0.5;
  const originY = padTop + (availH - usedH) * 0.5;

  const toX = (cmX) => originX + (cmX - xMin) * scale;
  const toY = (cmY) => originY + (yMax - cmY) * scale;
  const toPt = (cmX, cmY) => ({ px: toX(cmX), py: toY(cmY) });

  const secs = tract.sections;
  const n = secs.length;
  const p = tract.params || {};
  const lScale = tract.voiceType === 'female' ? 14.5 / 17.5 : 1.0;

  // パラメータ取得
  const jawOpen = Number(p.jawOpen) || 0;
  const lipOpen = Number(p.lipOpen) || 0;
  const lipProtrusion = Number(p.lipProtrusion) || 0;
  const epilarynxNarrow = Number(p.epilarynxNarrow) || 0;

  // 主要セクション参照
  const glot = secs[0];
  const epiMid = secs[3];
  const epiTop = secs[5];
  const lphxSec = secs[6];
  const rootIdx = 8;  // u ≈ 0.205（舌根）
  const tipIdx = 33;  // u ≈ 0.846（歯茎裏・舌尖終端：前歯に突き抜けない）
  const alvIdx = 34;  // u ≈ 0.872（歯槽）
  const last = secs[n - 1];
  const alv = secs[alvIdx];
  const tipSec = secs[tipIdx];
  const rootSec = secs[rootIdx];

  // --- 下顎の剛体回転（顎関節 TMJ を回転中心に回転） ---
  // jawOpen = -1 で 0 rad（上下前歯がほぼ咬合）、jawOpen = +1 で +0.22 rad（約 12.6° 開口）
  const tmjX = -1.45 * lScale;
  const tmjY = 8.85 * lScale;
  const jawAngle = (jawOpen + 1) * 0.11;
  const cosJ = Math.cos(jawAngle);
  const sinJ = Math.sin(jawAngle);
  const rotJaw = (x, y) => {
    const dx = x - tmjX;
    const dy = y - tmjY;
    return {
      x: tmjX + dx * cosJ - dy * sinJ,
      y: tmjY + dx * sinJ + dy * cosJ,
    };
  };

  // 上唇・下唇の音響端座標
  const upperLipX = last.outerX;
  const upperLipY = last.outerY;
  const lowerLipX = last.innerX;
  const lowerLipY = last.innerY;

  // 唇の突き出しと丸め量（唇をすぼめる・突き出すと丸みが増す）
  const protrPos = Math.max(0, lipProtrusion);
  const protrNeg = Math.max(0, -lipProtrusion);
  const lipPurse = Math.max(0, -lipOpen);
  const upperLipBulge = (0.38 + 0.26 * protrPos + 0.06 * lipPurse - 0.08 * protrNeg) * lScale;
  const lowerLipBulge = (0.40 + 0.26 * protrPos + 0.06 * lipPurse - 0.08 * protrNeg) * lScale;
  const lipRoundH = (0.44 + 0.10 * protrPos + 0.05 * lipPurse - 0.04 * protrNeg) * lScale;

  // 固定顔面上部ランドマーク（額・鼻・鼻下）
  const crownTopY = Math.min(yMax - 0.15, upperLipY + 4.15 * lScale);
  const foreheadTopX = -7.65 * lScale;
  const glabellaX = -9.62 * lScale;
  const glabellaY = upperLipY + 3.20 * lScale;
  const nasionX = -9.38 * lScale;
  const nasionY = upperLipY + 2.65 * lScale;
  const noseTipX = -11.30 * lScale;
  const noseTipY = upperLipY + 1.52 * lScale;
  const noseBaseX = -9.12 * lScale;
  const noseBaseY = upperLipY + 1.16 * lScale;

  // 剛体下顎に連動するおとがい（顎先）・下顎底
  const rawChinTop = rotJaw(-8.45 * lScale, 6.85 * lScale);
  const rawChinFront = rotJaw(-8.78 * lScale, 6.12 * lScale);
  const rawChinBot = rotJaw(-8.05 * lScale, 5.42 * lScale);
  const rawSubmental = rotJaw(-5.95 * lScale, 5.05 * lScale);
  const rawGenial = rotJaw(-7.22 * lScale, 6.62 * lScale);

  // 極端な唇開き時も下唇とおとがいが反転しないよう緩やかに追従
  const mentoY = Math.min(rawChinTop.y, lowerLipY - 0.56 * lScale);
  const chinShiftY = Math.min(0, mentoY - rawChinTop.y);
  const chinFrontX = rawChinFront.x;
  const chinFrontY = rawChinFront.y + chinShiftY;
  const chinBotX = rawChinBot.x;
  const chinBotY = rawChinBot.y + chinShiftY;

  // 首前面・喉仏（喉頭の上下に連動）
  const neckFrontX = -4.15 * lScale;
  const neckTopY = Math.min(chinBotY - 0.30 * lScale, 4.30 * lScale);
  const adamsAppleY = glot.outerY + 0.72 * lScale;
  const neckBotY = Math.max(yMin + 0.05, glot.outerY - 1.25 * lScale);
  const backHeadX = 2.05 * lScale;
  const backNeckX = 1.85 * lScale;

  // 舌骨（喉頭の高さと下顎に連動）
  const hyoidX = -2.95 * lScale + 0.18 * jawOpen * lScale;
  const hyoidY = Math.min(chinBotY - 0.25 * lScale, glot.outerY + 2.45 * lScale);

  // =========================================================================
  // 1. 横顔の皮膚・軟組織シルエット（滑らかな3次ベジェ曲線）
  // =========================================================================
  ctx.save();
  ctx.beginPath();
  // 頭頂〜額〜眉間〜鼻根〜鼻先〜鼻下〜人中〜上唇外縁
  ctx.moveTo(toX(backHeadX), toY(crownTopY));
  ctx.bezierCurveTo(
    toX(-3.0 * lScale), toY(crownTopY + 0.15 * lScale),
    toX(foreheadTopX + 0.8 * lScale), toY(crownTopY + 0.05 * lScale),
    toX(foreheadTopX), toY(crownTopY)
  );
  ctx.bezierCurveTo(
    toX(-8.85 * lScale), toY(crownTopY - 0.15 * lScale),
    toX(glabellaX + 0.08 * lScale), toY(glabellaY + 0.55 * lScale),
    toX(glabellaX), toY(glabellaY)
  );
  ctx.bezierCurveTo(
    toX(glabellaX - 0.06 * lScale), toY(glabellaY - 0.30 * lScale),
    toX(nasionX - 0.04 * lScale), toY(nasionY + 0.22 * lScale),
    toX(nasionX), toY(nasionY)
  );
  // 鼻筋〜鼻先
  ctx.bezierCurveTo(
    toX(nasionX - 0.65 * lScale), toY(nasionY - 0.42 * lScale),
    toX(noseTipX + 0.15 * lScale), toY(noseTipY + 0.42 * lScale),
    toX(noseTipX), toY(noseTipY)
  );
  // 鼻先の丸み〜鼻下（鼻柱）
  ctx.bezierCurveTo(
    toX(noseTipX - 0.12 * lScale), toY(noseTipY - 0.34 * lScale),
    toX(noseBaseX - 0.85 * lScale), toY(noseBaseY - 0.05 * lScale),
    toX(noseBaseX), toY(noseBaseY)
  );
  // 人中（滑らかな凹み）〜上唇赤唇縁
  const uLipTipX = upperLipX - upperLipBulge;
  const uLipTipY = upperLipY + lipRoundH * 0.72;
  ctx.bezierCurveTo(
    toX(noseBaseX + 0.06 * lScale), toY(noseBaseY - 0.35 * lScale),
    toX(uLipTipX + 0.28 * lScale), toY(uLipTipY + 0.34 * lScale),
    toX(uLipTipX), toY(uLipTipY)
  );
  // 上唇の丸み〜口腔上縁
  ctx.bezierCurveTo(
    toX(uLipTipX - 0.14 * lScale), toY(upperLipY + 0.06 * lScale),
    toX(upperLipX - 0.22 * lScale), toY(upperLipY - 0.02 * lScale),
    toX(upperLipX), toY(upperLipY)
  );
  // 口腔開口部を内側へ抜けて下唇へ（背景塗り閉じ用・枠線は別で描く）
  ctx.lineTo(toX(lowerLipX), toY(lowerLipY));

  // 下唇の丸み〜オトガイ唇溝〜おとがい
  const lLipTipX = lowerLipX - lowerLipBulge;
  const lLipTipY = lowerLipY - lipRoundH * 0.75;
  ctx.bezierCurveTo(
    toX(lowerLipX - 0.22 * lScale), toY(lowerLipY + 0.02 * lScale),
    toX(lLipTipX - 0.14 * lScale), toY(lowerLipY - 0.08 * lScale),
    toX(lLipTipX), toY(lLipTipY)
  );
  const mentoX = Math.max(lLipTipX + 0.45 * lScale, rawChinTop.x + 0.15 * lScale);
  ctx.bezierCurveTo(
    toX(lLipTipX + 0.18 * lScale), toY(lLipTipY - 0.36 * lScale),
    toX(mentoX - 0.10 * lScale), toY(mentoY + 0.22 * lScale),
    toX(mentoX), toY(mentoY)
  );
  // おとがいの丸み〜顎下
  ctx.bezierCurveTo(
    toX(chinFrontX - 0.08 * lScale), toY(mentoY - 0.28 * lScale),
    toX(chinFrontX - 0.06 * lScale), toY(chinFrontY + 0.22 * lScale),
    toX(chinFrontX), toY(chinFrontY)
  );
  ctx.bezierCurveTo(
    toX(chinFrontX + 0.08 * lScale), toY(chinBotY + 0.08 * lScale),
    toX(chinBotX - 0.38 * lScale), toY(chinBotY - 0.04 * lScale),
    toX(chinBotX), toY(chinBotY)
  );
  // 顎下（頤下）〜頸部前面
  const subMentoMidX = 0.5 * (chinBotX + neckFrontX);
  const subMentoMidY = Math.min(chinBotY - 0.12 * lScale, rawSubmental.y + chinShiftY);
  ctx.bezierCurveTo(
    toX(subMentoMidX - 0.55 * lScale), toY(subMentoMidY - 0.05 * lScale),
    toX(neckFrontX - 0.75 * lScale), toY(neckTopY + 0.18 * lScale),
    toX(neckFrontX - 0.15 * lScale), toY(neckTopY)
  );
  // 喉前面〜喉仏（甲状軟骨のふくらみ）〜首下端
  const bumpTopY = Math.min(neckTopY - 0.18 * lScale, adamsAppleY + 0.78 * lScale);
  const bumpBotY = Math.max(neckBotY + 0.20 * lScale, adamsAppleY - 0.82 * lScale);
  const bumpProj = (tract.voiceType === 'female' ? 0.20 : 0.36) * lScale;
  ctx.bezierCurveTo(
    toX(neckFrontX + 0.05 * lScale), toY(0.5 * (neckTopY + bumpTopY)),
    toX(neckFrontX + 0.02 * lScale), toY(bumpTopY + 0.15 * lScale),
    toX(neckFrontX), toY(bumpTopY)
  );
  ctx.bezierCurveTo(
    toX(neckFrontX - bumpProj), toY(adamsAppleY + 0.24 * lScale),
    toX(neckFrontX - bumpProj), toY(adamsAppleY - 0.24 * lScale),
    toX(neckFrontX + 0.05 * lScale), toY(bumpBotY)
  );
  ctx.bezierCurveTo(
    toX(neckFrontX + 0.08 * lScale), toY(0.5 * (bumpBotY + neckBotY)),
    toX(neckFrontX + 0.02 * lScale), toY(neckBotY + 0.18 * lScale),
    toX(neckFrontX - 0.04 * lScale), toY(neckBotY)
  );
  // 首下端〜後頭部
  ctx.lineTo(toX(backNeckX), toY(neckBotY));
  ctx.bezierCurveTo(
    toX(backNeckX + 0.10 * lScale), toY(4.5 * lScale),
    toX(backHeadX + 0.12 * lScale), toY(9.2 * lScale),
    toX(backHeadX), toY(crownTopY)
  );
  ctx.closePath();

  ctx.fillStyle = colors.headFill;
  ctx.fill();
  ctx.restore();

  // =========================================================================
  // 2. 鼻腔のシルエット（硬口蓋の上、人の頭部断面であることを明快にする）
  // =========================================================================
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(toX(-8.85 * lScale), toY(upperLipY + 1.18 * lScale));
  ctx.bezierCurveTo(
    toX(-9.55 * lScale), toY(upperLipY + 1.85 * lScale),
    toX(-7.80 * lScale), toY(upperLipY + 3.05 * lScale),
    toX(-4.60 * lScale), toY(upperLipY + 3.00 * lScale)
  );
  ctx.bezierCurveTo(
    toX(-2.20 * lScale), toY(upperLipY + 2.95 * lScale),
    toX(-0.75 * lScale), toY(upperLipY + 1.95 * lScale),
    toX(-0.55 * lScale), toY(10.05 * lScale)
  );
  ctx.bezierCurveTo(
    toX(-1.35 * lScale), toY(10.55 * lScale),
    toX(-2.60 * lScale), toY(10.75 * lScale),
    toX(-3.35 * lScale), toY(10.62 * lScale)
  );
  ctx.bezierCurveTo(
    toX(-5.20 * lScale), toY(10.30 * lScale),
    toX(-7.10 * lScale), toY(9.62 * lScale),
    toX(-8.85 * lScale), toY(upperLipY + 1.18 * lScale)
  );
  ctx.closePath();
  ctx.fillStyle = colors.nasalFill;
  ctx.fill();
  ctx.strokeStyle = colors.skinShade;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 3. 固定骨構造（上顎骨・硬口蓋骨・頸椎）
  // =========================================================================
  ctx.save();
  ctx.fillStyle = colors.boneFill;
  ctx.strokeStyle = colors.boneStroke;
  ctx.lineWidth = 1.1;

  // 硬口蓋骨＋上顎歯槽突起（固定：u = 0.64..0.88 の外壁直上）
  ctx.beginPath();
  const palStart = secs[25]; // u ≈ 0.64（硬口蓋後端）
  ctx.moveTo(toX(palStart.outerX), toY(palStart.outerY + 0.08 * lScale));
  for (let i = 26; i <= alvIdx; i++) {
    ctx.lineTo(toX(secs[i].outerX), toY(secs[i].outerY + 0.08 * lScale));
  }
  // 上顎前歯の歯槽骨（前上方へふくらむ）
  ctx.bezierCurveTo(
    toX(-7.55 * lScale), toY(8.88 * lScale),
    toX(-7.95 * lScale), toY(9.25 * lScale),
    toX(-7.88 * lScale), toY(9.88 * lScale)
  );
  ctx.bezierCurveTo(
    toX(-7.45 * lScale), toY(10.02 * lScale),
    toX(-5.40 * lScale), toY(10.35 * lScale),
    toX(palStart.outerX + 0.15 * lScale), toY(palStart.outerY + 0.56 * lScale)
  );
  ctx.quadraticCurveTo(
    toX(palStart.outerX + 0.30 * lScale), toY(palStart.outerY + 0.28 * lScale),
    toX(palStart.outerX), toY(palStart.outerY + 0.08 * lScale)
  );
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 頸椎（咽頭後壁の後ろに並ぶ 5 椎体・固定）
  const spineX = 0.55 * lScale;
  const spineW = 1.05 * lScale;
  const vertStartY = 6.95 * lScale;
  const vertStep = 1.62 * lScale;
  for (let v = 0; v < 5; v++) {
    const vyTop = vertStartY - v * vertStep;
    const vyBot = vyTop - 1.28 * lScale;
    if (vyBot < neckBotY + 0.15 * lScale) break;
    roundRectPath(
      ctx,
      toX(spineX),
      toY(vyTop),
      spineW * scale,
      (vyTop - vyBot) * scale,
      Math.max(2.5, 0.22 * scale)
    );
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();

  // =========================================================================
  // 4. 声道（空気の通り道）＋気管（声門下）
  // =========================================================================
  ctx.save();
  // 気管（声門下の空気柱）
  const trachBotY = neckBotY;
  ctx.beginPath();
  ctx.moveTo(toX(glot.outerX), toY(glot.outerY));
  ctx.lineTo(toX(glot.outerX), toY(trachBotY));
  ctx.lineTo(toX(glot.innerX - 0.10 * lScale), toY(trachBotY));
  ctx.lineTo(toX(glot.innerX), toY(glot.outerY));
  ctx.closePath();
  ctx.fillStyle = colors.airFill;
  ctx.globalAlpha = 0.72;
  ctx.fill();
  ctx.globalAlpha = 1;

  // 気管軟骨リングの目安
  ctx.strokeStyle = colors.cartilageStroke;
  ctx.lineWidth = 1.2;
  ctx.globalAlpha = 0.45;
  for (let r = 1; r <= 3; r++) {
    const ry = glot.outerY - r * 0.40 * lScale;
    if (ry <= trachBotY + 0.08 * lScale) break;
    ctx.beginPath();
    ctx.moveTo(toX(glot.innerX - 0.04 * lScale), toY(ry));
    ctx.lineTo(toX(glot.outerX - 0.04 * lScale), toY(ry));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // 声道本体の空気領域（厳密な計算上の外・内輪郭＋滑らかな中点スプライン）
  const outerPts = secs.map((s) => toPt(s.outerX, s.outerY));
  const innerPts = secs.map((s) => toPt(s.innerX, s.innerY));

  ctx.beginPath();
  traceSmoothSpline(ctx, outerPts, true);
  // 唇の開口（外気側へ自然な丸み）
  ctx.lineTo(toX(last.innerX), toY(last.innerY));
  traceSmoothSpline(ctx, [...innerPts].reverse(), false);
  ctx.closePath();
  ctx.fillStyle = colors.airFill;
  ctx.fill();
  ctx.restore();

  // 閉鎖警告区間の強調表示（d_min 付近）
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

  // =========================================================================
  // 5. 軟口蓋（口蓋垂へ向かう滑らかな粘膜アーチ）
  // =========================================================================
  ctx.save();
  const velStartIdx = 17; // u ≈ 0.436
  const velEndIdx = 25;   // u ≈ 0.641
  ctx.beginPath();
  ctx.moveTo(toX(secs[velEndIdx].outerX), toY(secs[velEndIdx].outerY));
  for (let i = velEndIdx - 1; i >= velStartIdx; i--) {
    ctx.lineTo(toX(secs[i].outerX), toY(secs[i].outerY));
  }
  const velTip = secs[velStartIdx];
  ctx.bezierCurveTo(
    toX(velTip.outerX + 0.35 * lScale), toY(velTip.outerY - 0.15 * lScale),
    toX(velTip.outerX + 0.55 * lScale), toY(velTip.outerY + 0.55 * lScale),
    toX(secs[21].outerX + 0.52 * lScale), toY(secs[21].outerY + 0.62 * lScale)
  );
  ctx.quadraticCurveTo(
    toX(secs[23].outerX + 0.25 * lScale), toY(secs[23].outerY + 0.60 * lScale),
    toX(secs[velEndIdx].outerX), toY(secs[velEndIdx].outerY + 0.52 * lScale)
  );
  ctx.closePath();
  ctx.fillStyle = colors.palateFill;
  ctx.fill();
  ctx.strokeStyle = colors.profileStroke;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 6. 剛体下顎骨（顎関節・下顎枝・下顎体・オトガイ断面＋下の前歯）
  // =========================================================================
  ctx.save();
  // 下顎骨のアウトライン（顎関節の右側投影＝下顎枝＋下顎体・半透明で骨格感を出す）
  const mandOutlineRef = [
    [-1.45, 8.95], // 下顎頭（顎関節）
    [-1.12, 8.55],
    [-1.35, 7.15], // 下顎枝後縁
    [-1.78, 5.85], // 下顎角（ゴニオン）
    [-2.55, 5.45],
    [-5.10, 5.28], // 下顎体下縁
    [-7.65, 5.52], // オトガイ下部
    [-8.18, 6.08], // オトガイ前面
    [-7.88, 6.85], // 下顎歯槽前縁
    [-7.45, 7.55], // 下前歯歯槽頂
    [-7.02, 7.45], // 歯槽裏
    [-6.65, 6.45], // オトガイ内面（オトガイ棘・舌の付け根）
    [-4.95, 6.22], // 下顎体上縁
    [-2.85, 6.58],
    [-2.38, 7.82], // 筋突起寄り
    [-1.95, 8.55], // 下顎切痕
  ];
  const mandPts = mandOutlineRef.map(([rx, ry]) => {
    const r = rotJaw(rx * lScale, ry * lScale);
    return toPt(r.x, r.y);
  });

  ctx.fillStyle = colors.boneFill;
  ctx.strokeStyle = colors.boneStroke;
  ctx.lineWidth = 1.1;
  ctx.globalAlpha = 0.58;
  traceClosedSmoothLoop(ctx, mandPts);
  ctx.fill();
  ctx.stroke();

  // 正中矢状断での下顎結合（オトガイ骨断面：はっきりした骨断面として強調）
  const symphRef = [
    [-7.55, 7.52], // 歯槽前上
    [-7.92, 6.82],
    [-8.18, 6.08], // オトガイ骨前面
    [-7.80, 5.54], // オトガイ骨底
    [-7.25, 5.72],
    [-7.08, 6.45], // 内面（舌の付け根＝オトガイ舌筋起始）
    [-7.15, 7.45], // 歯槽後上
  ];
  const symphPts = symphRef.map(([rx, ry]) => {
    const r = rotJaw(rx * lScale, ry * lScale);
    return toPt(r.x, r.y);
  });
  ctx.globalAlpha = 0.96;
  traceClosedSmoothLoop(ctx, symphPts);
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // 顎関節（TMJ）の小さな回転中心マーク
  ctx.globalAlpha = 0.7;
  ctx.fillStyle = colors.boneFill;
  ctx.strokeStyle = colors.boneStroke;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.arc(toX(tmjX), toY(tmjY), Math.max(2.6, 0.24 * lScale * scale), 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 7. 舌骨・甲状軟骨・喉頭蓋・声帯（喉頭の解剖構造）
  // =========================================================================
  ctx.save();
  // 舌骨（小骨断面）
  ctx.fillStyle = colors.boneFill;
  ctx.strokeStyle = colors.boneStroke;
  ctx.lineWidth = 1.05;
  ctx.beginPath();
  ctx.ellipse(
    toX(hyoidX),
    toY(hyoidY),
    Math.max(2.6, 0.30 * lScale * scale),
    Math.max(1.9, 0.20 * lScale * scale),
    -0.25,
    0,
    Math.PI * 2
  );
  ctx.fill();
  ctx.stroke();

  // 甲状軟骨（喉仏の内部軟骨・喉頭の上下に連動）
  const thyFrontX = Math.max(neckFrontX + 0.16 * lScale, glot.innerX - 1.15 * lScale);
  const thyBackX = glot.innerX - 0.18 * lScale;
  const thyTopY = glot.outerY + 1.55 * lScale;
  const thyBotY = glot.outerY - 0.35 * lScale;
  const thyPts = [
    toPt(thyFrontX + 0.10 * lScale, thyTopY),
    toPt(thyFrontX - 0.08 * lScale, adamsAppleY),
    toPt(thyFrontX + 0.15 * lScale, thyBotY),
    toPt(thyBackX, thyBotY + 0.08 * lScale),
    toPt(thyBackX - 0.05 * lScale, thyTopY - 0.22 * lScale),
  ];
  ctx.fillStyle = colors.cartilageFill;
  ctx.strokeStyle = colors.cartilageStroke;
  ctx.lineWidth = 1.05;
  traceClosedSmoothLoop(ctx, thyPts);
  ctx.fill();
  ctx.stroke();

  // 喉頭蓋（喉頭管入口の前上方に立ち上がる葉状軟骨。喉頭管狭めで後方へやや傾く）
  const epiRootX = epiMid.innerX - 0.22 * lScale;
  const epiRootY = glot.outerY + 1.05 * lScale;
  const epiTipMaxX = Math.min(epiTop.innerX - 0.04 * lScale, -0.18 * lScale);
  const epiTipX = Math.min(
    epiTipMaxX,
    epiTop.innerX - (0.14 - 0.10 * Math.max(0, epilarynxNarrow)) * lScale
  );
  const epiTipY = lphxSec.outerY + 0.32 * lScale;
  const epiLeafPts = [
    toPt(epiRootX, epiRootY),
    toPt(epiRootX - 0.24 * lScale, epiRootY + 0.55 * lScale),
    toPt(epiTipX - 0.26 * lScale, epiTipY - 0.12 * lScale),
    toPt(epiTipX, epiTipY + 0.12 * lScale),
    toPt(epiTipX + 0.14 * lScale, epiTipY - 0.18 * lScale),
    toPt(epiTop.innerX - 0.04 * lScale, epiTop.outerY),
    toPt(epiRootX + 0.14 * lScale, epiRootY + 0.12 * lScale),
  ];
  ctx.fillStyle = colors.cartilageFill;
  ctx.strokeStyle = colors.cartilageStroke;
  ctx.lineWidth = 1.15;
  traceClosedSmoothLoop(ctx, epiLeafPts);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 8. 舌（舌根〜舌背〜舌尖〜口腔底〜下顎内面の一続きの滑らかな輪郭）
  // =========================================================================
  ctx.save();
  // 舌の表面点列（secs[rootIdx .. tipIdx]：外壁への非交差保証＋前歯後方）
  const tongueSurfPts = [];
  for (let i = rootIdx; i <= tipIdx; i++) {
    tongueSurfPts.push(toPt(secs[i].innerX, secs[i].innerY));
  }

  // 下顎内面（オトガイ棘）の舌付着点（極端な低舌尖時も自己交差しないよう保護）
  const genialX = Math.max(rawGenial.x + 0.18 * lScale, tipSec.innerX - 0.35 * lScale);
  const genialY = Math.min(rawGenial.y, tipSec.innerY - 0.26 * lScale);
  const sublingualX = Math.max(genialX + 0.20 * lScale, tipSec.innerX + 0.32 * lScale);
  const sublingualY = Math.min(tipSec.innerY - 0.42 * lScale, Math.max(genialY + 0.15 * lScale, tipSec.innerY - 0.65 * lScale));
  const tongueBaseX = Math.max(hyoidX + 0.10 * lScale, rootSec.innerX - 1.95 * lScale);
  const tongueBaseY = Math.min(rootSec.innerY - 0.18 * lScale, hyoidY + 0.22 * lScale);

  const buildTonguePath = () => {
    ctx.beginPath();
    traceSmoothSpline(ctx, tongueSurfPts, true);
    // 舌尖の丸み → 舌下面 → 下顎内面の付け根 → 口腔底 → 舌骨上 → 舌根（喉頭蓋谷）
    ctx.bezierCurveTo(
      toX(tipSec.innerX - 0.24 * lScale), toY(tipSec.innerY - 0.22 * lScale),
      toX(sublingualX - 0.35 * lScale), toY(sublingualY + 0.18 * lScale),
      toX(genialX), toY(genialY)
    );
    ctx.bezierCurveTo(
      toX(0.65 * genialX + 0.35 * tongueBaseX), toY(Math.min(genialY, tongueBaseY) - 0.25 * lScale),
      toX(0.30 * genialX + 0.70 * tongueBaseX), toY(tongueBaseY - 0.18 * lScale),
      toX(tongueBaseX), toY(tongueBaseY)
    );
    ctx.bezierCurveTo(
      toX(0.5 * (tongueBaseX + rootSec.innerX)), toY(tongueBaseY - 0.05 * lScale),
      toX(rootSec.innerX - 0.45 * lScale), toY(rootSec.innerY - 0.32 * lScale),
      toX(rootSec.innerX), toY(rootSec.innerY)
    );
    ctx.closePath();
  };

  buildTonguePath();
  ctx.fillStyle = colors.tongueFill;
  ctx.fill();

  // 舌内部のオトガイ舌筋（genioglossus）放射状筋線維ライン（クリップ内で描画）
  ctx.save();
  buildTonguePath();
  ctx.clip();
  ctx.strokeStyle = colors.tongueShade;
  ctx.lineWidth = 1.15;
  ctx.globalAlpha = 0.55;
  const fanIndices = [12, 17, 22, 27];
  const fanOriginX = genialX + 0.25 * lScale;
  const fanOriginY = genialY - 0.10 * lScale;
  for (const idx of fanIndices) {
    const target = secs[idx];
    const endX = fanOriginX + 0.78 * (target.innerX - fanOriginX);
    const endY = fanOriginY + 0.78 * (target.innerY - fanOriginY);
    const ctrlX = 0.5 * (fanOriginX + endX) - 0.22 * lScale;
    const ctrlY = 0.5 * (fanOriginY + endY) + 0.18 * lScale;
    ctx.beginPath();
    ctx.moveTo(toX(fanOriginX), toY(fanOriginY));
    ctx.quadraticCurveTo(toX(ctrlX), toY(ctrlY), toX(endX), toY(endY));
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();

  // =========================================================================
  // 9. 上下の前歯（上前歯は上顎に固定、下前歯は剛体下顎と連動して回転）
  // =========================================================================
  ctx.save();
  ctx.fillStyle = colors.toothFill;
  ctx.strokeStyle = colors.toothStroke;
  ctx.lineWidth = 1.15;

  // 上前歯（固定：歯茎のすぐ前方、舌尖終端 x=-6.6 より前方の x=-7.6..-7.25）
  const upToothPts = [
    toPt(-7.56 * lScale, 9.02 * lScale), // 歯根前
    toPt(-7.62 * lScale, 8.38 * lScale), // 切縁前
    toPt(-7.42 * lScale, 8.33 * lScale), // 切縁先
    toPt(-7.26 * lScale, 8.44 * lScale), // 切縁裏
    toPt(-7.22 * lScale, 8.96 * lScale), // 歯根裏
  ];
  traceClosedSmoothLoop(ctx, upToothPts);
  ctx.fill();
  ctx.stroke();

  // 下前歯（剛体下顎と一緒に回転：jawOpen=-1 でも上前歯と重ならない咬合配置）
  const loToothRef = [
    [-7.48, 7.52], // 歯根前
    [-7.52, 8.16], // 切縁前
    [-7.36, 8.23], // 切縁先
    [-7.22, 8.14], // 切縁裏
    [-7.18, 7.48], // 歯根裏
  ];
  const loToothPts = loToothRef.map(([rx, ry]) => {
    const r = rotJaw(rx * lScale, ry * lScale);
    return toPt(r.x, r.y);
  });
  traceClosedSmoothLoop(ctx, loToothPts);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 10. 丸みのある上唇・下唇（唇の開き・突き出し・丸めを視覚化）
  // =========================================================================
  ctx.save();
  ctx.fillStyle = colors.lipFill;
  ctx.strokeStyle = colors.lipStroke;
  ctx.lineWidth = 1.1;

  // 上唇パッド（丸い断面）
  const uLipBaseX = Math.max(upperLipX + 1.15 * lScale, -7.65 * lScale);
  ctx.beginPath();
  ctx.moveTo(toX(uLipBaseX), toY(upperLipY));
  ctx.lineTo(toX(upperLipX), toY(upperLipY));
  ctx.bezierCurveTo(
    toX(upperLipX - 0.20 * lScale), toY(upperLipY - 0.02 * lScale),
    toX(uLipTipX - 0.14 * lScale), toY(upperLipY + 0.08 * lScale),
    toX(uLipTipX), toY(uLipTipY)
  );
  ctx.bezierCurveTo(
    toX(uLipTipX + 0.12 * lScale), toY(upperLipY + lipRoundH * 1.42),
    toX(upperLipX + 0.35 * lScale), toY(upperLipY + lipRoundH * 1.38),
    toX(uLipBaseX), toY(upperLipY + 0.42 * lScale)
  );
  ctx.closePath();
  ctx.globalAlpha = 0.85;
  ctx.fill();
  ctx.globalAlpha = 0.72;
  ctx.stroke();

  // 下唇パッド（下顎・唇開き・突き出しに追従する丸い断面）
  const loLipAnchor = rotJaw(-7.58 * lScale, 7.62 * lScale);
  const lLipBaseX = Math.max(lowerLipX + 1.15 * lScale, loLipAnchor.x);
  const lLipBaseY = secs[alvIdx + 1].innerY;
  ctx.beginPath();
  ctx.moveTo(toX(lLipBaseX), toY(lLipBaseY));
  for (let i = alvIdx + 2; i < n; i++) {
    ctx.lineTo(toX(secs[i].innerX), toY(secs[i].innerY));
  }
  ctx.bezierCurveTo(
    toX(lowerLipX - 0.20 * lScale), toY(lowerLipY + 0.02 * lScale),
    toX(lLipTipX - 0.14 * lScale), toY(lowerLipY - 0.10 * lScale),
    toX(lLipTipX), toY(lLipTipY)
  );
  ctx.bezierCurveTo(
    toX(lLipTipX + 0.18 * lScale), toY(lowerLipY - lipRoundH * 1.48),
    toX(lowerLipX + 0.48 * lScale), toY(lowerLipY - lipRoundH * 1.36),
    toX(lLipBaseX), toY(lLipBaseY - 0.48 * lScale)
  );
  ctx.closePath();
  ctx.globalAlpha = 0.85;
  ctx.fill();
  ctx.globalAlpha = 0.72;
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 11. 声門（声帯の対向クッション）
  // =========================================================================
  ctx.save();
  const gxPost = toX(glot.outerX);
  const gxAnt = toX(glot.innerX);
  const gy = toY(glot.outerY);
  const gMidX = 0.5 * (gxPost + gxAnt);
  const foldH = Math.max(3.2, 0.28 * lScale * scale);
  ctx.fillStyle = colors.vocalFold;
  ctx.strokeStyle = colors.wallStroke;
  ctx.lineWidth = 0.9;

  // 前側声帯ひだ
  ctx.beginPath();
  ctx.moveTo(gxAnt, gy - foldH);
  ctx.quadraticCurveTo(gMidX - 1.2, gy - foldH * 0.2, gMidX - 1.2, gy);
  ctx.quadraticCurveTo(gMidX - 1.2, gy + foldH * 0.2, gxAnt, gy + foldH);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 後側声帯ひだ（披裂軟骨側）
  ctx.beginPath();
  ctx.moveTo(gxPost, gy - foldH);
  ctx.quadraticCurveTo(gMidX + 1.2, gy - foldH * 0.2, gMidX + 1.2, gy);
  ctx.quadraticCurveTo(gMidX + 1.2, gy + foldH * 0.2, gxPost, gy + foldH);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 12. 薄い計測グリッド線＋中立基準の目印
  // =========================================================================
  ctx.save();
  ctx.lineWidth = 0.85;
  for (let i = 0; i < n; i += 4) {
    const s = secs[i];
    ctx.strokeStyle = s.isNearClosure ? colors.warnStroke : colors.grid;
    ctx.globalAlpha = s.isNearClosure ? 0.85 : 0.45;
    ctx.beginPath();
    ctx.moveTo(toX(s.outerX), toY(s.outerY));
    ctx.lineTo(toX(s.innerX), toY(s.innerY));
    ctx.stroke();
  }

  // 中立基準（唇位置・声門高さ）
  const neutralLipX = -9.2 * lScale;
  ctx.strokeStyle = colors.muted;
  ctx.globalAlpha = 0.42;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 2]);
  ctx.beginPath();
  ctx.moveTo(toX(neutralLipX), toY(upperLipY + 0.92 * lScale));
  ctx.lineTo(toX(neutralLipX), toY(upperLipY + 0.10 * lScale));
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(toX(0.10 * lScale), toY(0));
  ctx.lineTo(toX(0.95 * lScale), toY(0));
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 13. A/B 比較の重ね表示（舌側輪郭＋唇端）
  // =========================================================================
  const drawOverlayContour = (overlayTract, strokeColor, dash) => {
    if (!overlayTract) return;
    const os = overlayTract.sections;
    const oPts = os.map((s) => toPt(s.innerX, s.innerY));
    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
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
  // 14. 横顔の外縁輪郭線（口を開けたまま滑らかに描く）＋声道壁・舌輪郭線
  // =========================================================================
  ctx.save();
  ctx.strokeStyle = colors.profileStroke;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 上部プロファイル（額〜鼻〜上唇）
  ctx.beginPath();
  ctx.moveTo(toX(foreheadTopX), toY(crownTopY));
  ctx.bezierCurveTo(
    toX(-8.85 * lScale), toY(crownTopY - 0.15 * lScale),
    toX(glabellaX + 0.08 * lScale), toY(glabellaY + 0.55 * lScale),
    toX(glabellaX), toY(glabellaY)
  );
  ctx.bezierCurveTo(
    toX(glabellaX - 0.06 * lScale), toY(glabellaY - 0.30 * lScale),
    toX(nasionX - 0.04 * lScale), toY(nasionY + 0.22 * lScale),
    toX(nasionX), toY(nasionY)
  );
  ctx.bezierCurveTo(
    toX(nasionX - 0.65 * lScale), toY(nasionY - 0.42 * lScale),
    toX(noseTipX + 0.15 * lScale), toY(noseTipY + 0.42 * lScale),
    toX(noseTipX), toY(noseTipY)
  );
  ctx.bezierCurveTo(
    toX(noseTipX - 0.12 * lScale), toY(noseTipY - 0.34 * lScale),
    toX(noseBaseX - 0.85 * lScale), toY(noseBaseY - 0.05 * lScale),
    toX(noseBaseX), toY(noseBaseY)
  );
  ctx.bezierCurveTo(
    toX(noseBaseX + 0.06 * lScale), toY(noseBaseY - 0.35 * lScale),
    toX(uLipTipX + 0.28 * lScale), toY(uLipTipY + 0.34 * lScale),
    toX(uLipTipX), toY(uLipTipY)
  );
  ctx.bezierCurveTo(
    toX(uLipTipX - 0.14 * lScale), toY(upperLipY + 0.06 * lScale),
    toX(upperLipX - 0.22 * lScale), toY(upperLipY - 0.02 * lScale),
    toX(upperLipX), toY(upperLipY)
  );
  ctx.stroke();

  // 下部プロファイル（下唇〜おとがい〜顎下〜喉仏〜首）
  ctx.beginPath();
  ctx.moveTo(toX(lowerLipX), toY(lowerLipY));
  ctx.bezierCurveTo(
    toX(lowerLipX - 0.22 * lScale), toY(lowerLipY + 0.02 * lScale),
    toX(lLipTipX - 0.14 * lScale), toY(lowerLipY - 0.08 * lScale),
    toX(lLipTipX), toY(lLipTipY)
  );
  ctx.bezierCurveTo(
    toX(lLipTipX + 0.18 * lScale), toY(lLipTipY - 0.36 * lScale),
    toX(mentoX - 0.10 * lScale), toY(mentoY + 0.22 * lScale),
    toX(mentoX), toY(mentoY)
  );
  ctx.bezierCurveTo(
    toX(chinFrontX - 0.08 * lScale), toY(mentoY - 0.28 * lScale),
    toX(chinFrontX - 0.06 * lScale), toY(chinFrontY + 0.22 * lScale),
    toX(chinFrontX), toY(chinFrontY)
  );
  ctx.bezierCurveTo(
    toX(chinFrontX + 0.08 * lScale), toY(chinBotY + 0.08 * lScale),
    toX(chinBotX - 0.38 * lScale), toY(chinBotY - 0.04 * lScale),
    toX(chinBotX), toY(chinBotY)
  );
  ctx.bezierCurveTo(
    toX(subMentoMidX - 0.55 * lScale), toY(subMentoMidY - 0.05 * lScale),
    toX(neckFrontX - 0.75 * lScale), toY(neckTopY + 0.18 * lScale),
    toX(neckFrontX - 0.15 * lScale), toY(neckTopY)
  );
  ctx.bezierCurveTo(
    toX(neckFrontX + 0.05 * lScale), toY(0.5 * (neckTopY + bumpTopY)),
    toX(neckFrontX + 0.02 * lScale), toY(bumpTopY + 0.15 * lScale),
    toX(neckFrontX), toY(bumpTopY)
  );
  ctx.bezierCurveTo(
    toX(neckFrontX - bumpProj), toY(adamsAppleY + 0.24 * lScale),
    toX(neckFrontX - bumpProj), toY(adamsAppleY - 0.24 * lScale),
    toX(neckFrontX + 0.05 * lScale), toY(bumpBotY)
  );
  ctx.bezierCurveTo(
    toX(neckFrontX + 0.08 * lScale), toY(0.5 * (bumpBotY + neckBotY)),
    toX(neckFrontX + 0.02 * lScale), toY(neckBotY + 0.18 * lScale),
    toX(neckFrontX - 0.04 * lScale), toY(neckBotY)
  );
  ctx.stroke();

  // 外壁（咽頭後壁〜軟口蓋〜硬口蓋〜上唇内面）
  ctx.strokeStyle = colors.wallStroke;
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  traceSmoothSpline(ctx, outerPts, true);
  ctx.stroke();

  // 内壁：喉頭管・下咽頭（i = 0..rootIdx）と下唇（tipIdx..n-1）
  ctx.strokeStyle = colors.wallStroke;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  traceSmoothSpline(ctx, innerPts.slice(0, rootIdx + 1), true);
  ctx.stroke();

  ctx.beginPath();
  traceSmoothSpline(ctx, innerPts.slice(alvIdx + 1), true);
  ctx.stroke();

  // 舌の表面輪郭（滑らかな一続きのスプライン、閉鎖警告区間は赤強調）
  ctx.strokeStyle = colors.tongueStroke;
  ctx.lineWidth = 2.3;
  ctx.beginPath();
  traceSmoothSpline(ctx, tongueSurfPts, true);
  ctx.stroke();

  for (let i = 0; i < n - 1; i++) {
    if (secs[i].isNearClosure || secs[i + 1].isNearClosure) {
      ctx.strokeStyle = colors.warnStroke;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(toX(secs[i].innerX), toY(secs[i].innerY));
      ctx.lineTo(toX(secs[i + 1].innerX), toY(secs[i + 1].innerY));
      ctx.stroke();
    }
  }

  // 唇開口ライン（アクセント破線）
  ctx.strokeStyle = colors.accent;
  ctx.lineWidth = 1.8;
  ctx.setLineDash([3, 2]);
  ctx.beginPath();
  ctx.moveTo(toX(last.outerX), toY(last.outerY));
  ctx.lineTo(toX(last.innerX), toY(last.innerY));
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // 15. 解剖部位ラベル（唇・歯・硬口蓋・軟口蓋・舌・咽頭・喉頭蓋・声帯）＋重なり回避
  // =========================================================================
  ctx.save();
  const compact = w < 330 || tractH < 165;
  const fontSize = compact ? 9.5 : 10.5;
  ctx.font = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif`;

  if (showLabels) {
    const drawLeaderLabel = (text, lx, ly, tx, ty, align, color = colors.muted) => {
      // 引き出し線＋小さなターゲット点
      ctx.save();
      ctx.strokeStyle = colors.muted;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      const elbowX = align === 'right' ? lx + 3 : align === 'left' ? lx - 3 : lx;
      ctx.moveTo(elbowX, ly);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(tx, ty, 2.0, 0, Math.PI * 2);
      ctx.fill();

      // 可読性用背景ピル
      const tw = ctx.measureText(text).width;
      const bgX = align === 'right' ? lx - tw - 2 : align === 'left' ? lx - 2 : lx - tw * 0.5 - 2;
      ctx.fillStyle = colors.bg;
      ctx.globalAlpha = 0.82;
      ctx.fillRect(bgX, ly - fontSize * 0.62, tw + 4, fontSize * 1.24);

      ctx.globalAlpha = 1;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillText(text, lx, ly);
      ctx.restore();
    };

    const minLabelY = padTop + 8;
    const maxLabelY = tractH - 9;
    const minGap = fontSize + 4;

    // 左列ラベル（唇・歯・喉頭蓋）
    const upperToothMid = toPt(-7.45 * lScale, 8.62 * lScale);
    const epiTarget = toPt(epiTipX, epiTipY - 0.08 * lScale);
    const lipMidY = toY(0.5 * (upperLipY + lowerLipY));
    const lipFrontEdgeX = Math.min(uLipTipX, lLipTipX);

    const leftStack = [
      {
        text: '唇',
        ly: lipMidY,
        lx: Math.max(24, toX(lipFrontEdgeX - 0.65 * lScale)),
        tx: toX(lipFrontEdgeX - 0.05 * lScale),
        ty: lipMidY,
      },
      {
        text: '歯',
        ly: Math.max(lipMidY + minGap + 2, toY(6.45 * lScale)),
        lx: Math.max(24, toX(lipFrontEdgeX - 0.65 * lScale)),
        tx: upperToothMid.px,
        ty: upperToothMid.py,
      },
      {
        text: '喉頭蓋',
        ly: epiTarget.py,
        lx: Math.max(38, Math.min(toX(neckFrontX - 1.15 * lScale), toX(lipFrontEdgeX + 2.2 * lScale))),
        tx: epiTarget.px,
        ty: epiTarget.py,
      },
    ];
    resolveLabelStack(leftStack, minGap, minLabelY + 12, maxLabelY);
    for (const item of leftStack) {
      drawLeaderLabel(item.text, item.lx, item.ly, item.tx, item.ty, 'right');
    }

    // 右列ラベル（軟口蓋・咽頭・声帯）
    const velTarget = toPt(secs[20].outerX, secs[20].outerY);
    const phxTarget = toPt(secs[11].outerX, secs[11].outerY);
    const glotTarget = toPt(glot.outerX, glot.outerY);

    const rightStack = [
      {
        text: '軟口蓋',
        ly: toY(10.05 * lScale),
        tx: velTarget.px,
        ty: velTarget.py,
      },
      {
        text: '咽頭',
        ly: phxTarget.py,
        tx: phxTarget.px,
        ty: phxTarget.py,
      },
      {
        text: '声帯',
        ly: glotTarget.py,
        tx: glotTarget.px,
        ty: glotTarget.py,
      },
    ];
    resolveLabelStack(rightStack, minGap, minLabelY + 4, maxLabelY);
    const rightTextX = Math.min(w - 38, toX(backHeadX + 0.35 * lScale));
    for (const item of rightStack) {
      drawLeaderLabel(item.text, rightTextX, item.ly, item.tx, item.ty, 'left');
    }

    // 上部中央ラベル（硬口蓋）
    const palTarget = toPt(secs[29].outerX, secs[29].outerY);
    const palLabelY = Math.max(minLabelY + 2, toY(12.25 * lScale));
    drawLeaderLabel('硬口蓋', toX(-4.85 * lScale), palLabelY, palTarget.px, palTarget.py, 'center');

    // 舌本体中央ラベル
    const tongueLabelX = 0.45 * (genialX + tongueBaseX) + 0.35 * lScale;
    const tongueLabelY = 0.45 * (genialY + tongueBaseY) + 0.72 * lScale;
    ctx.fillStyle = colors.tongueStroke;
    ctx.font = `700 ${fontSize + 0.5}px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('舌', toX(tongueLabelX), toY(tongueLabelY));
  }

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

  // =========================================================================
  // 下部: 断面積の帯グラフ（声門 → 唇）
  // =========================================================================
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
