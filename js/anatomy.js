/**
 * 頭部正中矢状断の解剖幾何モジュール（DOM非依存の純粋モジュール）
 *
 * articulator.js の外壁座標系（男声基準 cm、左向き顔面: +x 後方, +y 上方）と
 * 厳密に整合する手設計ベジェ曲線データ、および調音パラメータに応じた剛体下顎回転・
 * 唇・喉頭・舌（外壁・前歯への非交差保証付き）の幾何座標を算出する。
 */

import { clamp } from './articulator.js';

export const VIEW_BOX_MALE = Object.freeze({
  xMin: -12.0,
  xMax: 2.7,
  yMin: -1.9,
  yMax: 12.6,
});

export const TMJ_MALE = Object.freeze({
  x: -1.60,
  y: 8.65,
});

export const JAW_ANGLE_PER_UNIT = 0.115; // jawOpen = -1 → 0 rad, 0 → 0.115 rad, +1 → 0.23 rad (約 13.2°)

// articulator.js の主要セクションインデックス（NUM_SECTIONS = 40 前提）
export const TRACT_INDICES = Object.freeze({
  glottis: 0,
  epilarynxMid: 3,
  epilarynxTop: 5,
  lowerPharynx: 6,
  tongueRoot: 8,   // u ≈ 0.205
  pharynxMid: 12,  // u ≈ 0.308
  velumStart: 17,  // u ≈ 0.436
  velumMid: 20,    // u ≈ 0.513
  palateBack: 25,  // u ≈ 0.641 (硬口蓋後端: x = -3.0, y = 10.2)
  palateMid: 29,   // u ≈ 0.744
  tongueTip: 33,   // u ≈ 0.846 (歯茎裏・舌尖終端: x ≈ -6.60)
  alveolar: 34,    // u ≈ 0.872 (歯槽: x ≈ -7.06)
});

/**
 * 声種に応じた表示ビューボックスを返す。
 * 女声は実際の短さ（14.5/17.5）を自然に感じさせつつ、画面上で小さくなりすぎない倍率に調整する。
 */
export function getTractViewBox(voiceType = 'male') {
  const s = voiceType === 'female' ? 0.88 : 1.0;
  return {
    xMin: VIEW_BOX_MALE.xMin * s,
    xMax: VIEW_BOX_MALE.xMax * s,
    yMin: VIEW_BOX_MALE.yMin * s,
    yMax: VIEW_BOX_MALE.yMax * s,
  };
}

export function getLengthScale(voiceType = 'male') {
  return voiceType === 'female' ? 14.5 / 17.5 : 1.0;
}

export function computeJawAngle(jawOpen = 0) {
  return (clamp(Number(jawOpen) || 0, -1, 1) + 1) * JAW_ANGLE_PER_UNIT;
}

/**
 * 男声基準座標の点（またはスケール済み点）を顎関節（TMJ）中心に回転する。
 */
export function rotateAroundTmj(x, y, jawAngle, lScale = 1.0) {
  const cx = TMJ_MALE.x * lScale;
  const cy = TMJ_MALE.y * lScale;
  const dx = x - cx;
  const dy = y - cy;
  const c = Math.cos(jawAngle);
  const s = Math.sin(jawAngle);
  return {
    x: cx + dx * c - dy * s,
    y: cy + dx * s + dy * c,
  };
}

/**
 * ベジェコマンド列上の点を等間隔パラメータでサンプリングする。
 */
export function samplePathPoints(cmds, stepsPerCurve = 16) {
  const pts = [];
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  for (const c of cmds) {
    if (c.op === 'M') {
      curX = c.x;
      curY = c.y;
      startX = c.x;
      startY = c.y;
      pts.push({ x: curX, y: curY });
    } else if (c.op === 'L') {
      for (let k = 1; k <= stepsPerCurve; k++) {
        const t = k / stepsPerCurve;
        pts.push({
          x: curX + (c.x - curX) * t,
          y: curY + (c.y - curY) * t,
        });
      }
      curX = c.x;
      curY = c.y;
    } else if (c.op === 'Q') {
      for (let k = 1; k <= stepsPerCurve; k++) {
        const t = k / stepsPerCurve;
        const mt = 1 - t;
        pts.push({
          x: mt * mt * curX + 2 * mt * t * c.cx + t * t * c.x,
          y: mt * mt * curY + 2 * mt * t * c.cy + t * t * c.y,
        });
      }
      curX = c.x;
      curY = c.y;
    } else if (c.op === 'C') {
      for (let k = 1; k <= stepsPerCurve; k++) {
        const t = k / stepsPerCurve;
        const mt = 1 - t;
        const mt2 = mt * mt;
        const t2 = t * t;
        pts.push({
          x: mt2 * mt * curX + 3 * mt2 * t * c.c1x + 3 * mt * t2 * c.c2x + t2 * t * c.x,
          y: mt2 * mt * curY + 3 * mt2 * t * c.c1y + 3 * mt * t2 * c.c2y + t2 * t * c.y,
        });
      }
      curX = c.x;
      curY = c.y;
    } else if (c.op === 'Z') {
      if (curX !== startX || curY !== startY) {
        pts.push({ x: startX, y: startY });
      }
      curX = startX;
      curY = startY;
    }
  }
  return pts;
}

/**
 * 口腔〜唇部の innerWallPts から、指定 x 座標における下側の壁の高さ y を線形補間する。
 */
export function interpolateLowerWallY(innerWallPts, x, startIdx = TRACT_INDICES.palateBack) {
  const n = innerWallPts.length;
  const from = Math.max(0, Math.min(n - 2, startIdx));
  let minY = Infinity;
  for (let i = from; i < n - 1; i++) {
    const a = innerWallPts[i];
    const b = innerWallPts[i + 1];
    if ((a.x <= x && x <= b.x) || (b.x <= x && x <= a.x)) {
      const dx = b.x - a.x;
      const t = Math.abs(dx) < 1e-12 ? 0.5 : (x - a.x) / dx;
      const y = a.y + t * (b.y - a.y);
      if (y < minY) minY = y;
    }
  }
  if (minY < Infinity) return minY;

  let bestY = innerWallPts[n - 1].y;
  let bestDx = Infinity;
  for (let i = from; i < n; i++) {
    const d = Math.abs(innerWallPts[i].x - x);
    if (d < bestDx) {
      bestDx = d;
      bestY = innerWallPts[i].y;
    }
  }
  return bestY;
}

/**
 * renderTract.js の traceSmoothSpline と同じ中点2次ベジェ曲線をサンプリングする。
 */
function sampleLowerWallSplinePts(innerWallPts, startIdx = TRACT_INDICES.palateBack, subSteps = 6) {
  const n = innerWallPts.length;
  const from = Math.max(1, Math.min(n - 2, startIdx));
  const out = [];
  for (let i = from; i < n - 1; i++) {
    const prev = innerWallPts[i - 1];
    const cur = innerWallPts[i];
    const next = innerWallPts[i + 1];
    const m0x = 0.5 * (prev.x + cur.x);
    const m0y = 0.5 * (prev.y + cur.y);
    const m1x = 0.5 * (cur.x + next.x);
    const m1y = 0.5 * (cur.y + next.y);
    if (i === from) out.push({ x: m0x, y: m0y });
    for (let k = 1; k <= subSteps; k++) {
      const t = k / subSteps;
      const mt = 1 - t;
      out.push({
        x: mt * mt * m0x + 2 * mt * t * cur.x + t * t * m1x,
        y: mt * mt * m0y + 2 * mt * t * cur.y + t * t * m1y,
      });
    }
  }
  out.push({ x: innerWallPts[n - 1].x, y: innerWallPts[n - 1].y });
  return out;
}

/**
 * ベジェコマンド配列の全制御点・端点に座標変換関数を適用する。
 * コマンド形式:
 *   { op: 'M', x, y }
 *   { op: 'L', x, y }
 *   { op: 'Q', cx, cy, x, y }
 *   { op: 'C', c1x, c1y, c2x, c2y, x, y }
 *   { op: 'Z' }
 */
export function transformPathCommands(cmds, mapPoint) {
  return cmds.map((cmd) => {
    if (cmd.op === 'Z') return { op: 'Z' };
    if (cmd.op === 'M' || cmd.op === 'L') {
      const p = mapPoint(cmd.x, cmd.y);
      return { op: cmd.op, x: p.x, y: p.y };
    }
    if (cmd.op === 'Q') {
      const c = mapPoint(cmd.cx, cmd.cy);
      const p = mapPoint(cmd.x, cmd.y);
      return { op: 'Q', cx: c.x, cy: c.y, x: p.x, y: p.y };
    }
    if (cmd.op === 'C') {
      const c1 = mapPoint(cmd.c1x, cmd.c1y);
      const c2 = mapPoint(cmd.c2x, cmd.c2y);
      const p = mapPoint(cmd.x, cmd.y);
      return {
        op: 'C',
        c1x: c1.x,
        c1y: c1.y,
        c2x: c2.x,
        c2y: c2.y,
        x: p.x,
        y: p.y,
      };
    }
    return cmd;
  });
}

/**
 * 静的解剖部品の手設計ベジェ曲線データ（すべて男声基準 cm, lScale = 1.0）。
 *
 * 座標整合の基準（articulator.js sampleOuterWall, 中立）:
 *   - 咽頭後壁: x = 0.0, y = 0.0 .. 7.2
 *   - 軟口蓋円弧: 中心 (-3.0, 7.2), 半径 3.0 → 天頂 (-3.0, 10.2)
 *   - 硬口蓋〜歯槽: (-3.0, 10.2) → (-7.2, 8.85)
 *   - 上唇内面: y = 8.85, x = -7.2 .. -9.2 (突き出し時 -10.1, 引き時 -8.7)
 */
export const STATIC_ANATOMY_MALE = Object.freeze({
  // 額〜眉間〜鼻根〜鼻背〜鼻先〜鼻下（控えめな鼻・C1連続な横顔）
  upperFaceProfile: Object.freeze([
    { op: 'M', x: -9.32, y: 12.62 },
    // 額 → 眉間 (-9.56, 12.16)
    { op: 'C', c1x: -9.48, c1y: 12.44, c2x: -9.58, c2y: 12.28, x: -9.56, y: 12.16 },
    // 眉間 → 鼻根 (-9.40, 11.78)
    { op: 'C', c1x: -9.54, c1y: 12.04, c2x: -9.38, c2y: 11.90, x: -9.40, y: 11.78 },
    // 鼻根 → 鼻背 → 鼻先 (-10.50, 10.32)
    { op: 'C', c1x: -9.54, c1y: 11.54, c2x: -10.34, c2y: 10.72, x: -10.50, y: 10.32 },
    // 鼻先の丸み → 鼻柱・鼻下 (-9.18, 9.96)
    { op: 'C', c1x: -10.64, c1y: 9.96, c2x: -9.76, c2y: 9.92, x: -9.18, y: 9.96 },
  ]),

  // 鼻腔（硬口蓋の上、滑らかな医学書模式図シルエット）
  nasalCavity: Object.freeze([
    { op: 'M', x: -8.62, y: 10.02 },
    // 前鼻孔上部 → 鼻腔天井前部
    { op: 'C', c1x: -9.32, c1y: 10.32, c2x: -8.45, c2y: 11.52, x: -6.95, y: 11.86 },
    // 鼻腔天井中央〜後部
    { op: 'C', c1x: -5.50, c1y: 12.18, c2x: -3.20, c2y: 12.08, x: -1.65, y: 11.52 },
    // 上咽頭天井へ緩やかに下降
    { op: 'C', c1x: -0.78, c1y: 11.20, c2x: -0.32, c2y: 10.62, x: -0.36, y: 10.12 },
    // 後鼻孔から軟口蓋上面へ回り込み、硬口蓋上面（鼻腔底）へ
    { op: 'C', c1x: -0.42, c1y: 9.75, c2x: -1.10, c2y: 10.18, x: -2.25, y: 10.68 },
    { op: 'C', c1x: -3.55, c1y: 10.82, c2x: -5.45, c2y: 10.56, x: -7.25, y: 10.22 },
    { op: 'C', c1x: -7.92, c1y: 10.10, c2x: -8.32, c2y: 9.94, x: -8.62, y: 10.02 },
    { op: 'Z' },
  ]),

  // 鼻甲介を示唆するごく繊細な補助線（2本）
  nasalConchae: Object.freeze([
    Object.freeze([
      { op: 'M', x: -7.35, y: 11.10 },
      { op: 'C', c1x: -6.10, c1y: 11.42, c2x: -4.25, c2y: 11.45, x: -2.75, y: 11.12 },
    ]),
    Object.freeze([
      { op: 'M', x: -7.50, y: 10.58 },
      { op: 'C', c1x: -6.15, c1y: 10.88, c2x: -4.20, c2y: 10.92, x: -2.55, y: 10.66 },
    ]),
  ]),

  // 硬口蓋骨＋上顎歯槽突起（外壁 (-3.0, 10.2) .. (-7.2, 8.85) のすぐ上に整合）
  hardPalateMaxilla: Object.freeze([
    { op: 'M', x: -3.00, y: 10.28 },
    // 硬口蓋下面（articulator.js の smoothstep アーチと平行に 0.08..0.12 cm 上）
    { op: 'C', c1x: -4.40, c1y: 10.24, c2x: -5.80, c2y: 9.10, x: -7.12, y: 8.95 },
    // 上前歯の歯槽骨（前上方へ滑らかに立ち上がり前鼻棘へ）
    { op: 'C', c1x: -7.45, c1y: 8.92, c2x: -7.76, c2y: 9.04, x: -7.82, y: 9.35 },
    { op: 'C', c1x: -7.90, c1y: 9.72, c2x: -8.08, c2y: 9.90, x: -7.72, y: 10.04 },
    // 鼻腔底に沿う硬口蓋上面
    { op: 'C', c1x: -6.40, c1y: 10.30, c2x: -4.55, c2y: 10.62, x: -3.05, y: 10.62 },
    { op: 'C', c1x: -2.84, c1y: 10.62, c2x: -2.82, c2y: 10.32, x: -3.00, y: 10.28 },
    { op: 'Z' },
  ]),

  // 上の前歯（x in [-7.74, -7.28], y in [8.14, 9.20] — 舌尖 x >= -6.60 に干渉しない）
  upperIncisor: Object.freeze([
    { op: 'M', x: -7.62, y: 9.16 }, // 歯根前上
    { op: 'C', c1x: -7.72, c1y: 8.82, c2x: -7.74, c2y: 8.42, x: -7.62, y: 8.18 }, // 唇側歯冠
    { op: 'C', c1x: -7.56, c1y: 8.12, c2x: -7.44, c2y: 8.13, x: -7.38, y: 8.22 }, // 切縁
    { op: 'C', c1x: -7.28, c1y: 8.44, c2x: -7.28, c2y: 8.78, x: -7.32, y: 9.10 }, // 口蓋側
    { op: 'C', c1x: -7.36, c1y: 9.24, c2x: -7.56, c2y: 9.26, x: -7.62, y: 9.16 }, // 歯根先端
    { op: 'Z' },
  ]),

  // 下顎骨 L 字一続き（閉口基準 jawOpen = -1: 顎関節→下顎枝→下顎角→下顎体→おとがい→歯槽→筋突起）
  mandibleRef: Object.freeze([
    { op: 'M', x: -1.60, y: 8.92 }, // 下顎頭上縁（TMJ）
    { op: 'C', c1x: -1.32, c1y: 8.92, c2x: -1.22, c2y: 8.66, x: -1.28, y: 8.36 }, // 下顎頭後縁
    { op: 'C', c1x: -1.34, c1y: 7.75, c2x: -1.42, c2y: 6.72, x: -1.68, y: 5.95 }, // 下顎枝後縁
    { op: 'C', c1x: -1.82, c1y: 5.56, c2x: -2.18, c2y: 5.40, x: -2.75, y: 5.38 }, // 下顎角（ゴニオン）
    { op: 'C', c1x: -4.20, c1y: 5.34, c2x: -6.15, c2y: 5.36, x: -7.55, y: 5.52 }, // 下顎体下縁
    { op: 'C', c1x: -8.06, c1y: 5.60, c2x: -8.28, c2y: 5.92, x: -8.18, y: 6.32 }, // 丸いおとがい骨前面
    { op: 'C', c1x: -8.08, c1y: 6.72, c2x: -7.82, c2y: 7.18, x: -7.62, y: 7.52 }, // 下顎歯槽前縁
    { op: 'C', c1x: -7.50, c1y: 7.62, c2x: -7.24, c2y: 7.60, x: -7.14, y: 7.46 }, // 歯槽頂
    { op: 'C', c1x: -7.02, c1y: 7.12, c2x: -6.96, c2y: 6.62, x: -6.72, y: 6.38 }, // オトガイ内面（舌付着部）
    { op: 'C', c1x: -5.95, c1y: 6.22, c2x: -4.25, c2y: 6.26, x: -3.05, y: 6.50 }, // 下顎体上縁
    { op: 'C', c1x: -2.70, c1y: 6.62, c2x: -2.58, c2y: 7.35, x: -2.42, y: 8.24 }, // 筋突起前縁
    { op: 'C', c1x: -2.38, c1y: 8.44, c2x: -2.26, c2y: 8.42, x: -2.16, y: 8.24 }, // 筋突起頂点
    { op: 'C', c1x: -2.02, c1y: 8.05, c2x: -1.86, c2y: 8.15, x: -1.82, y: 8.58 }, // 下顎切痕
    { op: 'C', c1x: -1.80, c1y: 8.80, c2x: -1.72, c2y: 8.92, x: -1.60, y: 8.92 }, // 下顎頭へ閉じる
    { op: 'Z' },
  ]),

  // 下の前歯（閉口基準 jawOpen = -1: 切縁 (-7.42, 8.06) で上前歯 (-7.52, 8.12) のすぐ後ろ下に自然な咬合）
  lowerIncisorRef: Object.freeze([
    { op: 'M', x: -7.54, y: 7.38 }, // 歯根前下
    { op: 'C', c1x: -7.58, c1y: 7.66, c2x: -7.56, c2y: 7.90, x: -7.46, y: 8.06 }, // 唇側面
    { op: 'C', c1x: -7.40, c1y: 8.11, c2x: -7.30, c2y: 8.10, x: -7.24, y: 8.02 }, // 切縁
    { op: 'C', c1x: -7.16, c1y: 7.86, c2x: -7.16, c2y: 7.58, x: -7.22, y: 7.36 }, // 舌側面
    { op: 'C', c1x: -7.28, c1y: 7.26, c2x: -7.48, c2y: 7.26, x: -7.54, y: 7.38 }, // 歯根先端
    { op: 'Z' },
  ]),

  // おとがい皮膚の基準ランドマーク（閉口基準 jawOpen = -1）
  chinRef: Object.freeze({
    mentolabial: Object.freeze({ x: -8.46, y: 6.76 }), // オトガイ唇溝
    pogonion: Object.freeze({ x: -8.78, y: 6.02 }),    // おとがい最前点（丸い）
    menton: Object.freeze({ x: -7.98, y: 5.20 }),      // おとがい下端
    submental: Object.freeze({ x: -5.65, y: 4.88 }),   // 顎下
    genial: Object.freeze({ x: -6.88, y: 6.42 }),      // 下顎内面・舌付着点
    handle: Object.freeze({ x: -8.32, y: 5.56 }),      // 顎操作つまみ基準点
  }),
});

/**
 * 鼓型の角丸頸椎1個分のベジェパスを生成する（目立たない控えめな輪郭）。
 */
function buildVertebraPath(xLeft, xRight, yTop, yBot) {
  const w = xRight - xLeft;
  const h = yTop - yBot;
  const yMid = 0.5 * (yTop + yBot);
  const pinch = w * 0.09; // 側面のごく緩やかなくびれ
  const rx = w * 0.22;
  const ry = h * 0.18;

  return [
    { op: 'M', x: xLeft + rx, y: yTop },
    { op: 'C', c1x: xLeft + w * 0.35, c1y: yTop + ry * 0.25, c2x: xRight - w * 0.35, c2y: yTop + ry * 0.25, x: xRight - rx, y: yTop },
    { op: 'C', c1x: xRight - rx * 0.1, c1y: yTop, c2x: xRight, c2y: yTop - ry * 0.4, x: xRight, y: yTop - ry },
    { op: 'C', c1x: xRight - pinch, c1y: yMid + h * 0.12, c2x: xRight - pinch, c2y: yMid - h * 0.12, x: xRight, y: yBot + ry },
    { op: 'C', c1x: xRight, c1y: yBot + ry * 0.4, c2x: xRight - rx * 0.1, c2y: yBot, x: xRight - rx, y: yBot },
    { op: 'C', c1x: xRight - w * 0.35, c1y: yBot - ry * 0.25, c2x: xLeft + w * 0.35, c2y: yBot - ry * 0.25, x: xLeft + rx, y: yBot },
    { op: 'C', c1x: xLeft + rx * 0.1, c1y: yBot, c2x: xLeft, c2y: yBot + ry * 0.4, x: xLeft, y: yBot + ry },
    { op: 'C', c1x: xLeft + pinch, c1y: yMid - h * 0.12, c2x: xLeft + pinch, c2y: yMid + h * 0.12, x: xLeft, y: yTop - ry },
    { op: 'C', c1x: xLeft, c1y: yTop - ry * 0.4, c2x: xLeft + rx * 0.1, c2y: yTop, x: xLeft + rx, y: yTop },
    { op: 'Z' },
  ];
}

/**
 * 調音計算結果 tract から正中矢状断のすべての解剖ジオメトリを cm 座標で算出する。
 */
export function buildAnatomyGeometry(tract) {
  const secs = tract.sections;
  const n = secs.length;
  const p = tract.params || {};
  const lScale = getLengthScale(tract.voiceType);
  const viewBox = getTractViewBox(tract.voiceType);

  const jawOpen = clamp(Number(p.jawOpen) || 0, -1, 1);
  const lipOpen = clamp(Number(p.lipOpen) || 0, -1, 1);
  const lipProtrusion = clamp(Number(p.lipProtrusion) || 0, -1, 1);
  const epilarynxNarrow = clamp(Number(p.epilarynxNarrow) || 0, -1, 1);

  const jawAngle = computeJawAngle(jawOpen);
  const tmj = { x: TMJ_MALE.x * lScale, y: TMJ_MALE.y * lScale };
  const scalePt = (x, y) => ({ x: x * lScale, y: y * lScale });
  const rotMandPt = (x, y) => rotateAroundTmj(x * lScale, y * lScale, jawAngle, lScale);

  // 主要セクション
  const glot = secs[TRACT_INDICES.glottis];
  const epiMid = secs[TRACT_INDICES.epilarynxMid];
  const epiTop = secs[TRACT_INDICES.epilarynxTop];
  const lphx = secs[TRACT_INDICES.lowerPharynx];
  const rootSec = secs[TRACT_INDICES.tongueRoot];
  const phxMid = secs[TRACT_INDICES.pharynxMid];
  const velStart = secs[TRACT_INDICES.velumStart];
  const velMid = secs[TRACT_INDICES.velumMid];
  const palBack = secs[TRACT_INDICES.palateBack];
  const palMid = secs[TRACT_INDICES.palateMid];
  const tipSec = secs[TRACT_INDICES.tongueTip];
  const alvSec = secs[TRACT_INDICES.alveolar];
  const last = secs[n - 1];

  // --- 唇のランドマーク（lipOpen / lipProtrusion に追従、ふっくらした丸み） ---
  const upperLip = { x: last.outerX, y: last.outerY };
  const lowerLip = { x: last.innerX, y: last.innerY };

  const protrPos = Math.max(0, lipProtrusion);
  const protrNeg = Math.max(0, -lipProtrusion);
  const lipPurse = Math.max(0, -lipOpen);

  const uLipBulge = (0.34 + 0.22 * protrPos + 0.06 * lipPurse - 0.07 * protrNeg) * lScale;
  const lLipBulge = (0.36 + 0.22 * protrPos + 0.06 * lipPurse - 0.07 * protrNeg) * lScale;
  const lipThick = (0.42 + 0.09 * protrPos + 0.05 * lipPurse - 0.04 * protrNeg) * lScale;

  const uLipTip = { x: upperLip.x - uLipBulge, y: upperLip.y + lipThick * 0.72 };
  const lLipTip = { x: lowerLip.x - lLipBulge, y: lowerLip.y - lipThick * 0.74 };

  // --- 剛体回転したおとがい・下顎ランドマーク ---
  const rawMentolabial = rotMandPt(STATIC_ANATOMY_MALE.chinRef.mentolabial.x, STATIC_ANATOMY_MALE.chinRef.mentolabial.y);
  const rawPogonion = rotMandPt(STATIC_ANATOMY_MALE.chinRef.pogonion.x, STATIC_ANATOMY_MALE.chinRef.pogonion.y);
  const rawMenton = rotMandPt(STATIC_ANATOMY_MALE.chinRef.menton.x, STATIC_ANATOMY_MALE.chinRef.menton.y);
  const rawSubmental = rotMandPt(STATIC_ANATOMY_MALE.chinRef.submental.x, STATIC_ANATOMY_MALE.chinRef.submental.y);
  const rawGenial = rotMandPt(STATIC_ANATOMY_MALE.chinRef.genial.x, STATIC_ANATOMY_MALE.chinRef.genial.y);
  const rawJawHandle = rotMandPt(STATIC_ANATOMY_MALE.chinRef.handle.x, STATIC_ANATOMY_MALE.chinRef.handle.y);

  // 極端な唇開き時も下唇とおとがいが反転しないよう緩やかに下方向へ逃がす
  const maxMentolabialY = lLipTip.y - 0.30 * lScale;
  const chinShiftY = Math.min(0, maxMentolabialY - rawMentolabial.y);

  const mentolabial = {
    x: Math.max(lLipTip.x + 0.36 * lScale, rawMentolabial.x),
    y: rawMentolabial.y + chinShiftY,
  };
  const pogonion = { x: rawPogonion.x, y: rawPogonion.y + chinShiftY };
  const menton = { x: rawMenton.x, y: rawMenton.y + chinShiftY };
  const submental = { x: rawSubmental.x, y: rawSubmental.y + chinShiftY };
  const jawHandle = { x: rawJawHandle.x, y: rawJawHandle.y + chinShiftY };

  // --- 首前面・喉仏・背面（喉頭高さに追従） ---
  const neckFrontX = -3.88 * lScale;
  const neckTopY = Math.min(menton.y - 0.32 * lScale, 4.10 * lScale);
  const adamsAppleY = glot.outerY + 0.68 * lScale;
  const neckBotY = viewBox.yMin - 0.15 * lScale;
  const crownTopY = viewBox.yMax + 0.15 * lScale;
  const backHeadX = 2.08 * lScale;
  const backNeckX = 1.92 * lScale;

  // --- 1. 頭部・首の横顔輪郭（上部・下部プロファイル + 背景閉ループ） ---
  const upperFaceCmds = transformPathCommands(STATIC_ANATOMY_MALE.upperFaceProfile, scalePt);
  const noseBase = upperFaceCmds[upperFaceCmds.length - 1]; // (-9.18, 9.96) * lScale

  // 人中 → 上唇外縁 → 上唇内面（upperLip）
  const philtrumAndUpperLip = [
    {
      op: 'C',
      c1x: noseBase.x + 0.08 * lScale,
      c1y: noseBase.y - 0.34 * lScale,
      c2x: uLipTip.x + 0.24 * lScale,
      c2y: uLipTip.y + 0.34 * lScale,
      x: uLipTip.x,
      y: uLipTip.y,
    },
    {
      op: 'C',
      c1x: uLipTip.x - 0.12 * lScale,
      c1y: upperLip.y + 0.08 * lScale,
      c2x: upperLip.x - 0.20 * lScale,
      c2y: upperLip.y - 0.02 * lScale,
      x: upperLip.x,
      y: upperLip.y,
    },
  ];

  // 下唇内面（lowerLip）→ 下唇外縁 → オトガイ唇溝 → 丸いおとがい → 顎下 → 喉仏 → 首下端
  const bumpTopY = Math.min(neckTopY - 0.18 * lScale, adamsAppleY + 0.72 * lScale);
  const bumpBotY = Math.max(neckBotY + 0.18 * lScale, adamsAppleY - 0.74 * lScale);
  const bumpProj = (tract.voiceType === 'female' ? 0.16 : 0.30) * lScale;
  const subMidX = 0.5 * (menton.x + neckFrontX);
  const subMidY = Math.min(menton.y - 0.08 * lScale, submental.y);

  const lowerProfileCmds = [
    { op: 'M', x: lowerLip.x, y: lowerLip.y },
    // 下唇のふっくらした丸み
    {
      op: 'C',
      c1x: lowerLip.x - 0.20 * lScale,
      c1y: lowerLip.y + 0.02 * lScale,
      c2x: lLipTip.x - 0.12 * lScale,
      c2y: lowerLip.y - 0.08 * lScale,
      x: lLipTip.x,
      y: lLipTip.y,
    },
    // オトガイ唇溝（滑らかな凹み）
    {
      op: 'C',
      c1x: lLipTip.x + 0.16 * lScale,
      c1y: lLipTip.y - 0.34 * lScale,
      c2x: mentolabial.x - 0.06 * lScale,
      c2y: mentolabial.y + 0.20 * lScale,
      x: mentolabial.x,
      y: mentolabial.y,
    },
    // 丸いおとがい前面
    {
      op: 'C',
      c1x: mentolabial.x - 0.22 * lScale,
      c1y: mentolabial.y - 0.22 * lScale,
      c2x: pogonion.x - 0.08 * lScale,
      c2y: pogonion.y + 0.28 * lScale,
      x: pogonion.x,
      y: pogonion.y,
    },
    // おとがい下面の丸み
    {
      op: 'C',
      c1x: pogonion.x + 0.06 * lScale,
      c1y: pogonion.y - 0.42 * lScale,
      c2x: menton.x - 0.42 * lScale,
      c2y: menton.y - 0.02 * lScale,
      x: menton.x,
      y: menton.y,
    },
    // 顎下（頤下）→ 頸部前面
    {
      op: 'C',
      c1x: subMidX - 0.48 * lScale,
      c1y: subMidY - 0.04 * lScale,
      c2x: neckFrontX - 0.72 * lScale,
      c2y: neckTopY + 0.22 * lScale,
      x: neckFrontX - 0.12 * lScale,
      y: neckTopY,
    },
    // 喉上部 → 喉仏上部
    {
      op: 'C',
      c1x: neckFrontX + 0.06 * lScale,
      c1y: 0.5 * (neckTopY + bumpTopY),
      c2x: neckFrontX + 0.02 * lScale,
      c2y: bumpTopY + 0.14 * lScale,
      x: neckFrontX,
      y: bumpTopY,
    },
    // 喉仏（甲状軟骨の穏やかなふくらみ）
    {
      op: 'C',
      c1x: neckFrontX - bumpProj,
      c1y: adamsAppleY + 0.22 * lScale,
      c2x: neckFrontX - bumpProj,
      c2y: adamsAppleY - 0.22 * lScale,
      x: neckFrontX + 0.04 * lScale,
      y: bumpBotY,
    },
    // 喉仏下 → 首下端
    {
      op: 'C',
      c1x: neckFrontX + 0.06 * lScale,
      c1y: 0.5 * (bumpBotY + neckBotY),
      c2x: neckFrontX + 0.02 * lScale,
      c2y: neckBotY + 0.20 * lScale,
      x: neckFrontX - 0.02 * lScale,
      y: neckBotY,
    },
  ];

  const upperProfileCmds = [...upperFaceCmds, ...philtrumAndUpperLip];

  // 背景塗り用の閉じた頭部シルエット（額上端から前面→口開口→首下端→後頸部→後頭部→頭頂）
  const headFillCmds = [
    { op: 'M', x: backHeadX, y: crownTopY },
    { op: 'L', x: upperProfileCmds[0].x, y: crownTopY },
    { op: 'L', x: upperProfileCmds[0].x, y: upperProfileCmds[0].y },
    ...upperProfileCmds.slice(1),
    { op: 'L', x: lowerLip.x, y: lowerLip.y },
    ...lowerProfileCmds.slice(1),
    { op: 'L', x: backNeckX, y: neckBotY },
    {
      op: 'C',
      c1x: backNeckX + 0.10 * lScale,
      c1y: 4.0 * lScale,
      c2x: backHeadX + 0.12 * lScale,
      c2y: 9.0 * lScale,
      x: backHeadX,
      y: crownTopY,
    },
    { op: 'Z' },
  ];

  // --- 2. 静的解剖部品（鼻腔・硬口蓋骨・上の前歯・頸椎） ---
  const nasalCavity = transformPathCommands(STATIC_ANATOMY_MALE.nasalCavity, scalePt);
  const nasalConchae = STATIC_ANATOMY_MALE.nasalConchae.map((c) => transformPathCommands(c, scalePt));
  const hardPalateMaxilla = transformPathCommands(STATIC_ANATOMY_MALE.hardPalateMaxilla, scalePt);
  const upperIncisor = transformPathCommands(STATIC_ANATOMY_MALE.upperIncisor, scalePt);

  // 頸椎（咽頭後壁 x=0 の後方 x=0.52..1.56 に5椎体を淡く配置）
  const cervicalVertebrae = [];
  const vertStartY = 6.95 * lScale;
  const vertStep = 1.62 * lScale;
  const vertH = 1.24 * lScale;
  for (let i = 0; i < 5; i++) {
    const yTop = vertStartY - i * vertStep;
    const yBot = yTop - vertH;
    if (yTop < viewBox.yMin) break;
    cervicalVertebrae.push(buildVertebraPath(0.54 * lScale, 1.56 * lScale, yTop, yBot));
  }

  // --- 3. 軟口蓋（velum: secs[17..25] の外壁に滑らかに沿う） ---
  const softPalate = [
    { op: 'M', x: palBack.outerX, y: palBack.outerY },
    ...secs.slice(TRACT_INDICES.velumStart, TRACT_INDICES.palateBack).reverse().map((s) => ({
      op: 'L',
      x: s.outerX,
      y: s.outerY,
    })),
    // 口蓋垂の丸みから鼻咽腔側上面へ滑らかに戻る
    {
      op: 'C',
      c1x: velStart.outerX + 0.34 * lScale,
      c1y: velStart.outerY - 0.12 * lScale,
      c2x: velStart.outerX + 0.56 * lScale,
      c2y: velStart.outerY + 0.56 * lScale,
      x: secs[21].outerX + 0.48 * lScale,
      y: secs[21].outerY + 0.56 * lScale,
    },
    {
      op: 'Q',
      cx: secs[23].outerX + 0.24 * lScale,
      cy: secs[23].outerY + 0.52 * lScale,
      x: palBack.outerX,
      y: palBack.outerY + 0.44 * lScale,
    },
    { op: 'Z' },
  ];

  // --- 4. 声道壁点列と剛体回転する下顎骨（L字一続き）・下歯肉・下の前歯 ---
  const outerWallPts = secs.map((s) => ({ x: s.outerX, y: s.outerY }));
  const innerWallPts = secs.map((s) => ({ x: s.innerX, y: s.innerY }));
  const lowerWallSplinePts = sampleLowerWallSplinePts(innerWallPts, TRACT_INDICES.palateBack, 6);

  const mandible = transformPathCommands(STATIC_ANATOMY_MALE.mandibleRef, rotMandPt);
  const rawLowerIncisor = transformPathCommands(STATIC_ANATOMY_MALE.lowerIncisorRef, rotMandPt);

  // 前歯の上端が声道の下側の壁（innerWallPts / 中点スプライン）より上に出て空気内へ浮かないよう下げる
  const rawLowerIncisorPts = samplePathPoints(rawLowerIncisor, 16);
  const toothClearance = 0.015 * lScale;
  let lowerIncisorDrop = 0;
  for (const pt of rawLowerIncisorPts) {
    const linearWallY = interpolateLowerWallY(innerWallPts, pt.x, TRACT_INDICES.palateBack);
    const splineWallY = interpolateLowerWallY(lowerWallSplinePts, pt.x, 0);
    const wallY = Math.min(linearWallY, splineWallY);
    const excess = pt.y - (wallY - toothClearance);
    if (excess > lowerIncisorDrop) lowerIncisorDrop = excess;
  }
  const lowerIncisor = lowerIncisorDrop > 0
    ? transformPathCommands(rawLowerIncisor, (x, y) => ({ x, y: y - lowerIncisorDrop }))
    : rawLowerIncisor;

  // 下顎の歯槽頂から下側の壁 sec33-36 までを歯肉色で塗る多角形（空気より後・前歯より前に描画）
  const p32 = innerWallPts[TRACT_INDICES.tongueTip - 1];
  const p33 = innerWallPts[TRACT_INDICES.tongueTip];
  const p34 = innerWallPts[TRACT_INDICES.alveolar];
  const p35 = innerWallPts[TRACT_INDICES.alveolar + 1];
  const p36 = innerWallPts[TRACT_INDICES.alveolar + 2];
  const p37 = innerWallPts[TRACT_INDICES.alveolar + 3];
  const midPt = (a, b) => ({ x: 0.5 * (a.x + b.x), y: 0.5 * (a.y + b.y) });
  const m33_34 = midPt(p33, p34);
  const m34_35 = midPt(p34, p35);
  const m35_36 = midPt(p35, p36);
  const s33 = {
    x: 0.125 * p32.x + 0.75 * p33.x + 0.125 * p34.x,
    y: 0.125 * p32.y + 0.75 * p33.y + 0.125 * p34.y,
  };
  const c33 = midPt(p33, m33_34);
  const s36 = {
    x: 0.125 * p35.x + 0.75 * p36.x + 0.125 * p37.x,
    y: 0.125 * p35.y + 0.75 * p36.y + 0.125 * p37.y,
  };
  const c36 = midPt(m35_36, p36);

  const alvFront = rotMandPt(-7.62, 7.52);
  const alvBack = rotMandPt(-7.14, 7.46);
  const gumFrontY = Math.min(
    alvFront.y - 0.18 * lScale - lowerIncisorDrop * 0.5,
    s36.y - 0.08 * lScale,
    p35.y - 0.08 * lScale
  );
  const gumBackY = Math.min(
    alvBack.y - 0.18 * lScale - lowerIncisorDrop * 0.5,
    s33.y - 0.08 * lScale,
    p34.y - 0.08 * lScale
  );
  const lowerGum = [
    { op: 'M', x: s33.x, y: s33.y },
    { op: 'Q', cx: c33.x, cy: c33.y, x: m33_34.x, y: m33_34.y },
    { op: 'Q', cx: p34.x, cy: p34.y, x: m34_35.x, y: m34_35.y },
    { op: 'Q', cx: p35.x, cy: p35.y, x: m35_36.x, y: m35_36.y },
    { op: 'Q', cx: c36.x, cy: c36.y, x: s36.x, y: s36.y },
    { op: 'L', x: alvFront.x, y: gumFrontY },
    { op: 'L', x: alvBack.x, y: gumBackY },
    { op: 'Z' },
  ];

  // --- 5. 喉頭（舌骨・甲状軟骨・喉頭蓋・声帯・気管） ---
  const hyoid = {
    x: (-2.72 + 0.14 * jawOpen) * lScale,
    y: Math.min(menton.y - 0.35 * lScale, glot.outerY + 2.38 * lScale),
    rx: 0.28 * lScale,
    ry: 0.18 * lScale,
  };

  const thyFrontX = Math.max(neckFrontX + 0.18 * lScale, glot.innerX - 1.18 * lScale);
  const thyBackX = glot.innerX - 0.16 * lScale;
  const thyTopY = glot.outerY + 1.48 * lScale;
  const thyBotY = glot.outerY - 0.32 * lScale;
  const thyroidCartilage = [
    { op: 'M', x: thyFrontX + 0.10 * lScale, y: thyTopY },
    {
      op: 'C',
      c1x: thyFrontX - 0.08 * lScale,
      c1y: adamsAppleY + 0.30 * lScale,
      c2x: thyFrontX - 0.08 * lScale,
      c2y: adamsAppleY - 0.30 * lScale,
      x: thyFrontX + 0.14 * lScale,
      y: thyBotY,
    },
    {
      op: 'Q',
      cx: 0.5 * (thyFrontX + thyBackX),
      cy: thyBotY - 0.04 * lScale,
      x: thyBackX,
      y: thyBotY + 0.12 * lScale,
    },
    {
      op: 'Q',
      cx: thyBackX - 0.04 * lScale,
      cy: 0.5 * (thyTopY + thyBotY),
      x: thyBackX - 0.04 * lScale,
      y: thyTopY - 0.18 * lScale,
    },
    {
      op: 'Q',
      cx: 0.5 * (thyFrontX + thyBackX),
      cy: thyTopY + 0.06 * lScale,
      x: thyFrontX + 0.10 * lScale,
      y: thyTopY,
    },
    { op: 'Z' },
  ];

  // 喉頭蓋（舌根の後ろ・喉頭の入口で立ち上がる葉状軟骨。epilarynxNarrow でやや後方へ傾く）
  const epiRootX = epiMid.innerX - 0.18 * lScale;
  const epiRootY = glot.outerY + 1.05 * lScale;
  const epiPosteriorLimit = epiTop.outerX - 0.12 * lScale;
  const epiLean = Math.max(0, epilarynxNarrow) * 0.14 * lScale;
  const epiTipX = Math.min(epiPosteriorLimit, epiTop.innerX - 0.12 * lScale + epiLean);
  const epiTipY = lphx.outerY + 0.36 * lScale;

  const epiglottis = [
    { op: 'M', x: epiRootX, y: epiRootY },
    {
      op: 'C',
      c1x: epiRootX - 0.24 * lScale,
      c1y: epiRootY + 0.65 * lScale,
      c2x: epiTipX - 0.28 * lScale,
      c2y: epiTipY - 0.25 * lScale,
      x: epiTipX - 0.04 * lScale,
      y: epiTipY + 0.10 * lScale,
    },
    {
      op: 'C',
      c1x: epiTipX + 0.10 * lScale,
      c1y: epiTipY + 0.18 * lScale,
      c2x: epiTipX + 0.22 * lScale,
      c2y: epiTipY - 0.12 * lScale,
      x: Math.min(epiPosteriorLimit, epiTop.innerX - 0.02 * lScale),
      y: epiTop.outerY,
    },
    {
      op: 'C',
      c1x: epiMid.innerX - 0.02 * lScale,
      c1y: epiMid.outerY + 0.25 * lScale,
      c2x: epiRootX + 0.16 * lScale,
      c2y: epiRootY + 0.12 * lScale,
      x: epiRootX,
      y: epiRootY,
    },
    { op: 'Z' },
  ];

  // 声帯（声門位置 glot の内部）
  const vocalFolds = {
    anteriorX: glot.innerX,
    posteriorX: glot.outerX,
    midX: 0.5 * (glot.innerX + glot.outerX),
    y: glot.outerY,
    halfHeight: 0.25 * lScale,
  };

  // --- 6. 舌の表面点列（secs[tongueRoot .. tongueTip]） ---
  const tongueSurfacePts = [];
  for (let i = TRACT_INDICES.tongueRoot; i <= TRACT_INDICES.tongueTip; i++) {
    const s = secs[i];
    tongueSurfacePts.push({ x: s.innerX, y: s.innerY });
  }

  const tipSurf = tongueSurfacePts[tongueSurfacePts.length - 1];
  const rootSurf = tongueSurfacePts[0];

  // 舌下面〜口腔底〜舌骨上〜舌根（滑らかな一続きの輪郭）
  const genialX = Math.max(rawGenial.x + 0.16 * lScale, tipSurf.x - 0.30 * lScale);
  const genialY = Math.min(rawGenial.y, tipSurf.y - 0.24 * lScale);
  const sublingualX = Math.max(genialX + 0.18 * lScale, tipSurf.x + 0.30 * lScale);
  const sublingualY = Math.min(
    tipSurf.y - 0.38 * lScale,
    Math.max(genialY + 0.12 * lScale, tipSurf.y - 0.62 * lScale)
  );
  const tongueBaseX = Math.max(hyoid.x + 0.08 * lScale, rootSurf.x - 1.85 * lScale);
  const tongueBaseY = Math.min(rootSurf.y - 0.18 * lScale, hyoid.y + 0.22 * lScale);

  const tongueReturnCmds = [
    {
      op: 'C',
      c1x: tipSurf.x - 0.22 * lScale,
      c1y: tipSurf.y - 0.22 * lScale,
      c2x: sublingualX - 0.32 * lScale,
      c2y: sublingualY + 0.16 * lScale,
      x: genialX,
      y: genialY,
    },
    {
      op: 'C',
      c1x: 0.65 * genialX + 0.35 * tongueBaseX,
      c1y: Math.min(genialY, tongueBaseY) - 0.24 * lScale,
      c2x: 0.30 * genialX + 0.70 * tongueBaseX,
      c2y: tongueBaseY - 0.16 * lScale,
      x: tongueBaseX,
      y: tongueBaseY,
    },
    {
      op: 'C',
      c1x: 0.5 * (tongueBaseX + rootSurf.x),
      c1y: tongueBaseY - 0.06 * lScale,
      c2x: rootSurf.x - 0.42 * lScale,
      c2y: rootSurf.y - 0.30 * lScale,
      x: rootSurf.x,
      y: rootSurf.y,
    },
  ];

  // --- 7. 上唇・下唇パッド（ふっくらした丸い断面） ---
  const uLipBaseX = Math.max(upperLip.x + 1.15 * lScale, -7.62 * lScale);
  const upperLipPad = [
    { op: 'M', x: uLipBaseX, y: upperLip.y },
    { op: 'L', x: upperLip.x, y: upperLip.y },
    {
      op: 'C',
      c1x: upperLip.x - 0.18 * lScale,
      c1y: upperLip.y - 0.02 * lScale,
      c2x: uLipTip.x - 0.12 * lScale,
      c2y: upperLip.y + 0.08 * lScale,
      x: uLipTip.x,
      y: uLipTip.y,
    },
    {
      op: 'C',
      c1x: uLipTip.x + 0.12 * lScale,
      c1y: upperLip.y + lipThick * 1.38,
      c2x: upperLip.x + 0.34 * lScale,
      c2y: upperLip.y + lipThick * 1.32,
      x: uLipBaseX,
      y: upperLip.y + 0.42 * lScale,
    },
    { op: 'Z' },
  ];

  const loLipAnchor = rotMandPt(-7.56, 7.56);
  const lLipBaseX = Math.max(lowerLip.x + 1.15 * lScale, loLipAnchor.x);
  const lLipBaseY = secs[TRACT_INDICES.alveolar + 1].innerY;
  const lowerLipPad = [
    { op: 'M', x: lLipBaseX, y: lLipBaseY },
    ...secs.slice(TRACT_INDICES.alveolar + 2).map((s) => ({
      op: 'L',
      x: s.innerX,
      y: s.innerY,
    })),
    {
      op: 'C',
      c1x: lowerLip.x - 0.18 * lScale,
      c1y: lowerLip.y + 0.02 * lScale,
      c2x: lLipTip.x - 0.12 * lScale,
      c2y: lowerLip.y - 0.08 * lScale,
      x: lLipTip.x,
      y: lLipTip.y,
    },
    {
      op: 'C',
      c1x: lLipTip.x + 0.16 * lScale,
      c1y: lowerLip.y - lipThick * 1.44,
      c2x: lowerLip.x + 0.46 * lScale,
      c2y: lowerLip.y - lipThick * 1.32,
      x: lLipBaseX,
      y: lLipBaseY - 0.46 * lScale,
    },
    { op: 'Z' },
  ];

  // --- 8. 部位ラベルの正確なターゲット座標（喉頭蓋＝舌根後ろ・喉頭入口、声帯＝喉頭内） ---
  const labelAnchors = {
    lip: { x: Math.min(uLipTip.x, lLipTip.x) - 0.04 * lScale, y: 0.5 * (upperLip.y + lowerLip.y) },
    teeth: { x: -7.52 * lScale, y: 8.54 * lScale },
    hardPalate: { x: palMid.outerX, y: palMid.outerY },
    softPalate: { x: velMid.outerX, y: velMid.outerY },
    pharynx: { x: phxMid.outerX, y: phxMid.outerY },
    epiglottis: { x: epiTipX, y: epiTipY },
    vocalFolds: { x: vocalFolds.midX, y: vocalFolds.y },
    tongueCenter: {
      x: 0.45 * (genialX + tongueBaseX) + 0.30 * lScale,
      y: 0.45 * (genialY + tongueBaseY) + 0.65 * lScale,
    },
  };

  // --- 9. 直接操作つまみ用の基準ランドマーク ---
  const handlesMeta = {
    tmj,
    jawAngle,
    jawHandle,
    jawRefHandleMale: STATIC_ANATOMY_MALE.chinRef.handle,
    jawShiftY: chinShiftY,
    tongueTip: tipSurf,
    lipHandle: { x: lLipTip.x + 0.12 * lScale, y: lowerLip.y - 0.12 * lScale },
    larynxHandle: { x: neckFrontX - 0.04 * lScale, y: adamsAppleY },
    neckFrontX,
    adamsAppleY,
    lScale,
  };

  return {
    voiceType: tract.voiceType,
    lScale,
    viewBox,
    tmj,
    jawAngle,
    headFillCmds,
    upperProfileCmds,
    lowerProfileCmds,
    nasalCavity,
    nasalConchae,
    hardPalateMaxilla,
    softPalate,
    cervicalVertebrae,
    mandible,
    lowerGum,
    upperIncisor,
    lowerIncisor,
    lowerIncisorDrop,
    hyoid,
    thyroidCartilage,
    epiglottis,
    vocalFolds,
    outerWallPts,
    innerWallPts,
    tongueSurfacePts,
    tongueReturnCmds,
    upperLipPad,
    lowerLipPad,
    upperLip,
    lowerLip,
    uLipTip,
    lLipTip,
    neckBotY,
    backHeadX,
    genial: { x: genialX, y: genialY },
    tongueBase: { x: tongueBaseX, y: tongueBaseY },
    labelAnchors,
    handlesMeta,
  };
}
