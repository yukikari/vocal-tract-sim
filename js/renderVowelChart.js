/**
 * F1–F2 母音図 Canvas レンダラ（高DPI対応）
 *
 * IPA母音図と同じ向き:
 *   - 横軸: F2（右ほど小さい: 左が前舌・高F2、右が後舌・低F2）
 *   - 縦軸: F1（下ほど大きい: 上が狭母音・低F1、下が広母音・高F1）
 *   - 軸スケール: Bark（既定）または 対数（Log）
 *
 * 描画要素:
 *   - 日本語5母音・合唱IPA母音の公表基準点（タップ判定用座標配列を返す）
 *   - 録音・読込音声のフォルマント軌跡（薄い点列）と代表点
 *   - 現在の (F1, F2) 点と最近傍母音
 *   - 目標母音への矢印
 *   - 各スライダーの感度矢印（色分け＋衝突回避つき外側ラベル）
 *   - A/B 比較点と A→B 矢印
 */

import { hzToBark } from './vowelData.js';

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
    text: get('--text-primary', '#1e293b'),
    muted: get('--text-muted', '#64748b'),
    grid: get('--canvas-grid', '#e2e8f0'),
    accent: get('--accent', '#2563eb'),
    colorA: get('--color-a', '#d97706'),
    colorB: get('--color-b', '#059669'),
    targetColor: get('--target-color', '#dc2626'),
    voiceColor: get('--voice-color', '#9333ea'),
    voiceTrail: get('--voice-trail', 'rgba(147, 51, 234, 0.30)'),
    jaBadgeBg: get('--ja-badge-bg', 'rgba(37, 99, 235, 0.14)'),
    jaBadgeStroke: get('--ja-badge-stroke', '#2563eb'),
    ipaBadgeBg: get('--ipa-badge-bg', 'rgba(100, 116, 139, 0.13)'),
    ipaBadgeStroke: get('--ipa-badge-stroke', '#475569'),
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
    axisScale = 'bark', // 'bark' | 'log'
    currentF1 = null,
    currentF2 = null,
    targetVowel = null,
    sensitivities = [],
    showSensitivities = true,
    formantsA = null,
    formantsB = null,
    showAB = false,
    voiceTrajectory = null,
    voiceRepresentative = null,
  } = state;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, w, h);

  const padL = 38;
  const padR = 14;
  const padT = 32;
  const padB = 26;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(40, h - padT - padB);

  // 声種に合わせた見やすい軸範囲
  const f1Min = 200;
  const f1Max = voiceType === 'female' ? 1050 : 920;
  const f2Min = 550;
  const f2Max = voiceType === 'female' ? 3050 : 2650;

  const mapVal = (f) => (axisScale === 'log' ? Math.log2(Math.max(100, f)) : hzToBark(f));
  const v1Min = mapVal(f1Min);
  const v1Max = mapVal(f1Max);
  const v2Min = mapVal(f2Min);
  const v2Max = mapVal(f2Max);

  // IPA向き: F2 は左が大きく右が小さい、F1 は上が小さく下が大きい
  const toX = (f2) => {
    const t = (v2Max - mapVal(f2)) / (v2Max - v2Min);
    return padL + Math.max(-0.04, Math.min(1.04, t)) * plotW;
  };
  const toY = (f1) => {
    const t = (mapVal(f1) - v1Min) / (v1Max - v1Min);
    return padT + Math.max(-0.04, Math.min(1.04, t)) * plotH;
  };

  // グリッド線
  ctx.save();
  ctx.font = '10px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
  ctx.strokeStyle = colors.grid;
  ctx.fillStyle = colors.muted;
  ctx.lineWidth = 1;

  const f1Ticks = voiceType === 'female'
    ? [250, 350, 500, 700, 900]
    : [250, 350, 500, 700, 850];
  for (const f1 of f1Ticks) {
    const y = toY(f1);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${f1}`, padL - 5, y);
  }

  const f2Ticks = voiceType === 'female'
    ? [2800, 2200, 1600, 1100, 700]
    : [2400, 1900, 1400, 1000, 700];
  for (const f2 of f2Ticks) {
    const x = toX(f2);
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${f2}`, x, padT - 4);
  }

  // 枠線
  ctx.strokeRect(padL, padT, plotW, plotH);

  // 軸説明
  ctx.fillStyle = colors.muted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(
    `← 前舌 (F2 高)   F2 [${axisScale === 'bark' ? 'Bark' : '対数'}]   後舌 (F2 低) →`,
    padL + plotW * 0.5,
    padT + plotH + 7
  );

  // 縦軸タイトル（左上）
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('F1↓', 4, padT);
  ctx.restore();

  // 基本母音（参考系列: Catford 1988 p.161）を小さな灰色記号で表示（タップ対象外・最適化目標外）
  if (showCardinal && Array.isArray(cardinalVowels) && cardinalVowels.length > 0) {
    ctx.save();
    for (const cv of cardinalVowels) {
      const x = toX(cv.f2);
      const y = toY(cv.f1);
      ctx.strokeStyle = colors.muted;
      ctx.fillStyle = colors.bg;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = colors.muted;
      ctx.globalAlpha = 0.72;
      ctx.font = '500 9.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cv.symbol, x, y + 0.5);
    }
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = colors.muted;
    ctx.font = '9.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText('小灰丸: 基本母音参考 (Catford 1988 男声域)', padL + plotW - 4, padT + 4);
    ctx.restore();
  }

  // 母音記号のプロット（公表基準値があるもののみ）
  const hitTargets = [];
  const softObstacles = [];
  ctx.save();
  for (const v of vowels) {
    const ref = v.formants[voiceType];
    if (!ref) continue;
    const x = toX(ref.f2);
    const y = toY(ref.f1);
    const isTarget = targetVowel && targetVowel.id === v.id;
    const isJa = v.group === 'japanese';
    const r = isTarget ? 14 : 11.5;

    if (isJa) {
      roundRectPath(ctx, x - r, y - r * 0.85, r * 2, r * 1.7, 5);
    } else {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fillStyle = isJa ? colors.jaBadgeBg : colors.ipaBadgeBg;
    ctx.fill();
    ctx.lineWidth = isTarget ? 2.4 : 1.2;
    ctx.strokeStyle = isTarget
      ? colors.targetColor
      : isJa
        ? colors.jaBadgeStroke
        : colors.ipaBadgeStroke;
    ctx.stroke();

    ctx.fillStyle = isTarget ? colors.targetColor : colors.text;
    ctx.font = `${isTarget ? '700' : '600'} ${isJa ? 11.5 : 12.5}px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(v.symbol, x, y + 0.5);

    hitTargets.push({ vowel: v, x, y, r: Math.max(16, r + 4) });
    softObstacles.push({ x0: x - r, y0: y - r, x1: x + r, y1: y + r });
  }
  ctx.restore();

  // 録音・読込音声のフォルマント軌跡（薄い点列）と代表点
  if (Array.isArray(voiceTrajectory) && voiceTrajectory.length > 0) {
    ctx.save();
    // 軌跡線（時間順）
    ctx.strokeStyle = colors.voiceTrail;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    let started = false;
    for (const pt of voiceTrajectory) {
      if (!pt || !Number.isFinite(pt.f1) || !Number.isFinite(pt.f2)) continue;
      const px = toX(pt.f2);
      const py = toY(pt.f1);
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();

    // 軌跡の薄い点列（安定区間フレームをわずかに濃く表示）
    for (const pt of voiceTrajectory) {
      if (!pt || !Number.isFinite(pt.f1) || !Number.isFinite(pt.f2)) continue;
      const px = toX(pt.f2);
      const py = toY(pt.f1);
      ctx.fillStyle = colors.voiceColor;
      ctx.globalAlpha = pt.isStable ? 0.34 : 0.16;
      ctx.beginPath();
      ctx.arc(px, py, pt.isStable ? 2.7 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  if (
    voiceRepresentative &&
    Number.isFinite(voiceRepresentative.f1) &&
    Number.isFinite(voiceRepresentative.f2)
  ) {
    const rx = toX(voiceRepresentative.f2);
    const ry = toY(voiceRepresentative.f1);
    const lowConf = Boolean(voiceRepresentative.lowConfidence);
    ctx.save();
    // 目立つひし形マーカー
    const sz = 8.5;
    ctx.fillStyle = colors.voiceColor;
    ctx.strokeStyle = colors.bg;
    ctx.lineWidth = 2.2;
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
      ctx.lineWidth = 1.4;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.arc(rx, ry, sz + 3.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 代表点ラベル
    const repLabel = lowConf ? '録音(低信頼)' : '録音';
    ctx.font = '700 9.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';
    const rtw = ctx.measureText(repLabel).width + 6;
    const rth = 13;
    const rlx = Math.max(padL + rtw * 0.5 + 2, Math.min(padL + plotW - rtw * 0.5 - 2, rx));
    const rly = ry - sz - 9 >= padT + rth * 0.5 + 2 ? ry - sz - 9 : ry + sz + 9;
    ctx.fillStyle = colors.bg;
    ctx.globalAlpha = 0.88;
    ctx.fillRect(rlx - rtw * 0.5, rly - rth * 0.5, rtw, rth);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colors.voiceColor;
    ctx.lineWidth = 0.9;
    ctx.strokeRect(rlx - rtw * 0.5, rly - rth * 0.5, rtw, rth);
    ctx.fillStyle = colors.voiceColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(repLabel, rlx, rly + 0.5);

    softObstacles.push({ x0: rlx - rtw * 0.5, y0: rly - rth * 0.5, x1: rlx + rtw * 0.5, y1: rly + rth * 0.5 });
    ctx.restore();
  }

  // A/B 比較マーカーと A→B 矢印
  if (showAB) {
    const hasA = formantsA && Number.isFinite(formantsA.f1) && Number.isFinite(formantsA.f2);
    const hasB = formantsB && Number.isFinite(formantsB.f1) && Number.isFinite(formantsB.f2);
    if (hasA && hasB) {
      drawArrow(
        ctx,
        toX(formantsA.f2),
        toY(formantsA.f1),
        toX(formantsB.f2),
        toY(formantsB.f1),
        colors.colorB,
        1.8,
        7,
        [4, 3]
      );
    }
    const drawABDot = (fm, label, color) => {
      const x = toX(fm.f2);
      const y = toY(fm.f1);
      ctx.save();
      ctx.fillStyle = color;
      ctx.strokeStyle = colors.bg;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 10px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y + 0.5);
      ctx.restore();
      softObstacles.push({ x0: x - 9, y0: y - 9, x1: x + 9, y1: y + 9 });
    };
    if (hasA) drawABDot(formantsA, 'A', colors.colorA);
    if (hasB) drawABDot(formantsB, 'B', colors.colorB);
  }

  // 現在点と感度矢印・目標矢印
  const hasCur = Number.isFinite(currentF1) && Number.isFinite(currentF2);
  if (hasCur) {
    const cx = toX(currentF2);
    const cy = toY(currentF1);

    // 1. スライダー感度矢印（+方向へ少し動かしたときの移動方向）と外側ラベル（衝突回避つき）
    if (showSensitivities && Array.isArray(sensitivities) && sensitivities.length > 0) {
      const stepDelta = 0.28; // +0.28 動かしたときの見た目ベクトル

      // 影響の大きい順に描画してラベル優先度を確保
      const sortedSens = [...sensitivities]
        .filter((s) => s.magBark >= 0.08)
        .sort((a, b) => b.magBark - a.magBark);

      ctx.save();
      ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif';

      // まず矢印ジオメトリを計算し、全矢印を描画＋矢印先端を障害物登録する
      const arrowItems = [];
      const tipObstacles = [
        { x0: cx - 11, y0: cy - 11, x1: cx + 11, y1: cy + 11 },
      ];

      for (const s of sortedSens) {
        const nf1 = Math.max(120, currentF1 + s.df1PerUnit * stepDelta);
        const nf2 = Math.max(300, currentF2 + s.df2PerUnit * stepDelta);
        const rawTx = toX(nf2);
        const rawTy = toY(nf1);

        const dx = rawTx - cx;
        const dy = rawTy - cy;
        const rawLen = Math.hypot(dx, dy);
        if (rawLen < 7) continue;

        const ux = dx / rawLen;
        const uy = dy / rawLen;
        const clampedLen = Math.max(18, Math.min(50, rawLen));
        const tx = cx + ux * clampedLen;
        const ty = cy + uy * clampedLen;

        drawArrow(ctx, cx, cy, tx, ty, s.color, 1.8, 6);

        const lbl = `+${s.shortLabel}`;
        const tw = ctx.measureText(lbl).width + 6;
        const th = 13;

        arrowItems.push({ s, lbl, tw, th, tx, ty, ux, uy, angle: Math.atan2(uy, ux) });
        tipObstacles.push({ x0: tx - 5, y0: ty - 5, x1: tx + 5, y1: ty + 5 });
      }

      // 各ラベルを矢印の先の外側に置き、重なる場合は角度振り・外側押し出しで回避
      const placedLabelRects = [];
      const angleOffsets = [0, 0.32, -0.32, 0.65, -0.65, 1.0, -1.0, 1.38, -1.38];
      const radialExtras = [0, 10, 20, 32];

      for (const item of arrowItems) {
        const { s, lbl, tw, th, tx, ty, ux, uy, angle } = item;
        const hw = tw * 0.5;
        const hh = th * 0.5;
        const minX = padL + hw + 2;
        const maxX = padL + plotW - hw - 2;
        const minY = padT + hh + 2;
        const maxY = padT + plotH - hh - 2;

        // 矢印先端のすぐ外側の理想位置
        const idealX = tx + ux * (hw + 5);
        const idealY = ty + uy * (hh + 5);

        let best = null;
        let bestCost = Infinity;

        for (const ext of radialExtras) {
          for (const dAng of angleOffsets) {
            const ang = angle + dAng;
            const ax = Math.cos(ang);
            const ay = Math.sin(ang);
            const rawLx = tx + ax * (hw + 5 + ext);
            const rawLy = ty + ay * (hh + 5 + ext);
            const lx = Math.max(minX, Math.min(maxX, rawLx));
            const ly = Math.max(minY, Math.min(maxY, rawLy));
            const rect = { x0: lx - hw, y0: ly - hh, x1: lx + hw, y1: ly + hh };

            let labelOverlap = 0;
            for (const pr of placedLabelRects) {
              labelOverlap += rectOverlapArea(rect, pr, 2.5);
            }
            let tipOverlap = 0;
            for (const tr of tipObstacles) {
              tipOverlap += rectOverlapArea(rect, tr, 1.5);
            }
            let softOverlap = 0;
            for (const sr of softObstacles) {
              softOverlap += rectOverlapArea(rect, sr, 1);
            }

            // 現在点より内側に回り込みすぎないよう軽くペナルティ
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
              if (labelOverlap === 0 && tipOverlap === 0 && softOverlap === 0 && ext === 0 && dAng === 0) {
                break;
              }
            }
          }
          if (best && bestCost < 4) break;
        }

        if (best) {
          placedLabelRects.push(best.rect);

          // 衝突回避で矢印先端から大きくずれた場合のみ薄い引き出し線で対応を明示
          if (Math.hypot(best.lx - idealX, best.ly - idealY) > 12) {
            const edgeX = Math.max(best.rect.x0, Math.min(best.rect.x1, tx));
            const edgeY = Math.max(best.rect.y0, Math.min(best.rect.y1, ty));
            ctx.strokeStyle = s.color;
            ctx.globalAlpha = 0.45;
            ctx.lineWidth = 0.9;
            ctx.setLineDash([2, 2]);
            ctx.beginPath();
            ctx.moveTo(tx, ty);
            ctx.lineTo(edgeX, edgeY);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.globalAlpha = 1;
          }

          ctx.fillStyle = colors.bg;
          ctx.globalAlpha = 0.88;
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

    // 2. 目標母音への矢印
    if (targetVowel && targetVowel.formants[voiceType]) {
      const tref = targetVowel.formants[voiceType];
      const tx = toX(tref.f2);
      const ty = toY(tref.f1);
      if (Math.hypot(tx - cx, ty - cy) > 8) {
        drawArrow(ctx, cx, cy, tx, ty, colors.targetColor, 2.8, 10, [6, 4]);
      }
    }

    // 3. 現在点マーカー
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
  }

  return hitTargets;
}
