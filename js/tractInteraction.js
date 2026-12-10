/**
 * 声道図の直接操作（つまみ）モジュール
 *
 * ジオメトリ計算・ヒット判定・ドラッグ逆写像・ダブルタップリセットの純粋関数と、
 * Pointer Events + requestAnimationFrame バッチ更新を行う Canvas インタラクション制御を提供する。
 */

import { clamp } from './articulator.js';
import {
  JAW_ANGLE_PER_UNIT,
  computeJawAngle,
  getLengthScale,
} from './anatomy.js';

export const HANDLE_SPECS = Object.freeze([
  { id: 'jaw', label: '顎', params: ['jawOpen'], radiusPx: 8, hitRadiusPx: 24 },
  { id: 'tongue', label: '舌', params: ['tongueFrontBack', 'tongueHeight'], radiusPx: 8.5, hitRadiusPx: 25 },
  { id: 'tip', label: '舌尖', params: ['tongueTipHeight'], radiusPx: 7, hitRadiusPx: 22 },
  { id: 'lip', label: '唇', params: ['lipOpen', 'lipProtrusion'], radiusPx: 8, hitRadiusPx: 24 },
  { id: 'larynx', label: '喉頭', params: ['larynxHeight'], radiusPx: 8, hitRadiusPx: 24 },
]);

export const TONGUE_PAD_MALE = Object.freeze({
  centerX: -3.75,
  centerY: 7.05,
  spanX: 1.45,
  spanY: 1.25,
});

export const DRAG_SPANS_MALE = Object.freeze({
  tongueX: TONGUE_PAD_MALE.spanX,
  tongueY: TONGUE_PAD_MALE.spanY,
  tipY: 0.95,
  lipX: 0.85,
  lipY: 1.05,
  larynxY: 0.95,
});

const DOUBLE_TAP_MS = 340;
const TAP_MOVE_LIMIT_PX = 8;

/**
 * Canvas 寸法と viewBox から cm ⇔ px 変換ビューポートを構築する（renderTract.js と共有）。
 */
export function computeTractViewport(width, height, viewBox, padding = {}) {
  const padL = padding.left ?? 8;
  const padR = padding.right ?? 8;
  const padT = padding.top ?? 8;
  const padB = padding.bottom ?? 8;

  const availW = Math.max(40, width - padL - padR);
  const availH = Math.max(40, height - padT - padB);
  const spanX = viewBox.xMax - viewBox.xMin;
  const spanY = viewBox.yMax - viewBox.yMin;
  const scale = Math.min(availW / spanX, availH / spanY);

  const usedW = spanX * scale;
  const usedH = spanY * scale;
  const originX = padL + (availW - usedW) * 0.5;
  const originY = padT + (availH - usedH) * 0.5;

  const toX = (cmX) => originX + (cmX - viewBox.xMin) * scale;
  const toY = (cmY) => originY + (viewBox.yMax - cmY) * scale;
  const toPt = (cmX, cmY) => ({ px: toX(cmX), py: toY(cmY) });
  const fromPx = (px, py) => ({
    x: viewBox.xMin + (px - originX) / scale,
    y: viewBox.yMax - (py - originY) / scale,
  });

  return {
    width,
    height,
    viewBox,
    scale,
    originX,
    originY,
    usedW,
    usedH,
    toX,
    toY,
    toPt,
    fromPx,
  };
}

function wrapAngleRad(a) {
  let r = a;
  while (r > Math.PI) r -= 2 * Math.PI;
  while (r < -Math.PI) r += 2 * Math.PI;
  return r;
}

function fmtSignedShort(v) {
  const r = Math.abs(v) < 0.005 ? 0 : v;
  return `${r > 0 ? '+' : ''}${r.toFixed(2)}`;
}

/**
 * ドラッグ中につまみ近傍へ小さく表示するパラメータ名・値のテキストを返す。
 */
export function formatHandleReadout(handleId, params = {}) {
  switch (handleId) {
    case 'jaw':
      return `顎 ${fmtSignedShort(params.jawOpen || 0)}`;
    case 'tongue':
      return `舌 前後 ${fmtSignedShort(params.tongueFrontBack || 0)} / 高さ ${fmtSignedShort(params.tongueHeight || 0)}`;
    case 'tip':
      return `舌尖 ${fmtSignedShort(params.tongueTipHeight || 0)}`;
    case 'lip':
      return `唇 開き ${fmtSignedShort(params.lipOpen || 0)} / 突出し ${fmtSignedShort(params.lipProtrusion || 0)}`;
    case 'larynx':
      return `喉頭 ${fmtSignedShort(params.larynxHeight || 0)}`;
    default:
      return '';
  }
}

/**
 * 現在の声道・解剖ジオメトリ・ビューポートから全5つまみの位置とガイド幾何を算出する。
 */
export function computeHandles(tract, anatomy, viewport) {
  const p = tract.params || {};
  const lScale = anatomy.lScale || getLengthScale(tract.voiceType);
  const meta = anatomy.handlesMeta;
  const { toX, toY } = viewport;

  // 1. 顎（おとがい、TMJ 中心の円弧上）
  const jawCenterCm = {
    x: meta.tmj.x,
    y: meta.tmj.y + (meta.jawShiftY || 0),
  };
  const jawPos = meta.jawHandle;
  const jawRadiusCm = Math.hypot(jawPos.x - jawCenterCm.x, jawPos.y - jawCenterCm.y);
  const jawBaseAngle = Math.atan2(
    meta.jawRefHandleMale.y * lScale - meta.tmj.y,
    meta.jawRefHandleMale.x * lScale - meta.tmj.x
  );
  const jawMinAngle = jawBaseAngle;
  const jawMaxAngle = jawBaseAngle + 2 * JAW_ANGLE_PER_UNIT;

  // 2. 舌背（前後・上下 2D）
  const tongueCenterX = TONGUE_PAD_MALE.centerX * lScale;
  const tongueCenterY = TONGUE_PAD_MALE.centerY * lScale;
  const tongueSpanX = TONGUE_PAD_MALE.spanX * lScale;
  const tongueSpanY = TONGUE_PAD_MALE.spanY * lScale;
  const tonguePos = {
    x: tongueCenterX - (p.tongueFrontBack || 0) * tongueSpanX,
    y: tongueCenterY + (p.tongueHeight || 0) * tongueSpanY,
  };

  // 3. 舌尖（上下 1D）
  const tipPos = {
    x: meta.tongueTip.x,
    y: meta.tongueTip.y,
  };
  const tipSpanY = DRAG_SPANS_MALE.tipY * lScale;
  const tipCurVal = clamp(p.tongueTipHeight || 0, -1, 1);
  const tipMinY = tipPos.y - (tipCurVal + 1) * tipSpanY;
  const tipMaxY = tipPos.y + (1 - tipCurVal) * tipSpanY;

  // 4. 唇（上下＝開き、前後＝突き出し 2D）
  const lipPos = {
    x: meta.lipHandle.x,
    y: meta.lipHandle.y,
  };
  const lipSpanX = DRAG_SPANS_MALE.lipX * lScale;
  const lipSpanY = DRAG_SPANS_MALE.lipY * lScale;

  // 5. 喉頭（上下 1D）
  const larynxPos = {
    x: meta.larynxHandle.x,
    y: meta.larynxHandle.y,
  };
  const larynxMinY = (-1.0 + 0.68) * lScale;
  const larynxMaxY = (0.9 + 0.68) * lScale;

  const byId = {
    jaw: {
      cmX: jawPos.x,
      cmY: jawPos.y,
      guide: {
        type: 'arc',
        centerCm: jawCenterCm,
        radiusCm: jawRadiusCm,
        angleStart: jawMinAngle,
        angleEnd: jawMaxAngle,
        lowLabel: '閉',
        highLabel: '開',
      },
    },
    tongue: {
      cmX: tonguePos.x,
      cmY: tonguePos.y,
      guide: {
        type: 'cross2d',
        xLeftCm: tongueCenterX - tongueSpanX,
        xRightCm: tongueCenterX + tongueSpanX,
        yBotCm: tongueCenterY - tongueSpanY,
        yTopCm: tongueCenterY + tongueSpanY,
        leftLabel: '前',
        rightLabel: '奥',
        topLabel: '高',
        bottomLabel: '低',
      },
    },
    tip: {
      cmX: tipPos.x,
      cmY: tipPos.y,
      guide: {
        type: 'line1d',
        x0Cm: tipPos.x,
        y0Cm: tipMinY,
        x1Cm: tipPos.x,
        y1Cm: tipMaxY,
        startLabel: '低',
        endLabel: '高',
      },
    },
    lip: {
      cmX: lipPos.x,
      cmY: lipPos.y,
      guide: {
        type: 'cross2d',
        xLeftCm: lipPos.x - (1 - clamp(p.lipProtrusion || 0, -1, 1)) * lipSpanX,
        xRightCm: lipPos.x + (1 + clamp(p.lipProtrusion || 0, -1, 1)) * lipSpanX,
        yBotCm: lipPos.y - (1 - clamp(p.lipOpen || 0, -1, 1)) * lipSpanY,
        yTopCm: lipPos.y + (1 + clamp(p.lipOpen || 0, -1, 1)) * lipSpanY,
        leftLabel: '突',
        rightLabel: '引',
        topLabel: 'すぼめ',
        bottomLabel: '開',
      },
    },
    larynx: {
      cmX: larynxPos.x,
      cmY: larynxPos.y,
      guide: {
        type: 'line1d',
        x0Cm: larynxPos.x,
        y0Cm: larynxMinY,
        x1Cm: larynxPos.x,
        y1Cm: larynxMaxY,
        startLabel: '低',
        endLabel: '高',
      },
    },
  };

  return HANDLE_SPECS.map((spec) => {
    const geom = byId[spec.id];
    return {
      ...spec,
      cmX: geom.cmX,
      cmY: geom.cmY,
      px: toX(geom.cmX),
      py: toY(geom.cmY),
      guide: geom.guide,
      readout: formatHandleReadout(spec.id, p),
    };
  });
}

/**
 * ポインタ座標 (px, py) に最も近い当たり判定内のつまみを返す。
 */
export function hitTestHandles(handles, px, py) {
  let best = null;
  let bestDist = Infinity;
  for (const h of handles) {
    const d = Math.hypot(px - h.px, py - h.py);
    if (d <= h.hitRadiusPx && d < bestDist) {
      bestDist = d;
      best = h;
    }
  }
  return best;
}

/**
 * ドラッグ移動から調音パラメータ更新パッチを算出する（純粋関数）。
 */
export function applyHandleDrag(handleId, dragStart, pointerCm, anatomy) {
  const lScale = anatomy.lScale || 1.0;
  const sp = dragStart.startParams;

  if (handleId === 'jaw') {
    const meta = anatomy.handlesMeta;
    const cx = meta.tmj.x;
    const cy = meta.tmj.y + (dragStart.startJawShiftY || 0);
    const curAngle = Math.atan2(pointerCm.y - cy, pointerCm.x - cx);
    const deltaAngle = wrapAngleRad(curAngle - dragStart.startPointerAngle);
    const baseAngle = computeJawAngle(sp.jawOpen || 0);
    const nextAngle = baseAngle + deltaAngle;
    return {
      jawOpen: clamp(nextAngle / JAW_ANGLE_PER_UNIT - 1, -1, 1),
    };
  }

  const dx = pointerCm.x - dragStart.startPointerCm.x;
  const dy = pointerCm.y - dragStart.startPointerCm.y;

  if (handleId === 'tongue') {
    return {
      tongueFrontBack: clamp((sp.tongueFrontBack || 0) - dx / (DRAG_SPANS_MALE.tongueX * lScale), -1, 1),
      tongueHeight: clamp((sp.tongueHeight || 0) + dy / (DRAG_SPANS_MALE.tongueY * lScale), -1, 1),
    };
  }

  if (handleId === 'tip') {
    return {
      tongueTipHeight: clamp((sp.tongueTipHeight || 0) + dy / (DRAG_SPANS_MALE.tipY * lScale), -1, 1),
    };
  }

  if (handleId === 'lip') {
    return {
      lipProtrusion: clamp((sp.lipProtrusion || 0) - dx / (DRAG_SPANS_MALE.lipX * lScale), -1, 1),
      lipOpen: clamp((sp.lipOpen || 0) - dy / (DRAG_SPANS_MALE.lipY * lScale), -1, 1),
    };
  }

  if (handleId === 'larynx') {
    return {
      larynxHeight: clamp((sp.larynxHeight || 0) + dy / (DRAG_SPANS_MALE.larynxY * lScale), -1, 1),
    };
  }

  return {};
}

/**
 * ダブルタップ時に該当つまみのパラメータだけを中立 (0) に戻すパッチを返す。
 */
export function getHandleResetPatch(handleId) {
  const spec = HANDLE_SPECS.find((h) => h.id === handleId);
  if (!spec) return {};
  const patch = {};
  for (const key of spec.params) {
    patch[key] = 0;
  }
  return patch;
}

/**
 * 声道 Canvas に Pointer Events ベースの直接操作コントローラを取り付ける。
 * ドラッグ中の更新は requestAnimationFrame でまとめる。
 *
 * @param {HTMLCanvasElement} canvas
 * @param {object} callbacks
 * @param {() => { handles: Array, anatomy: object, viewport: object, params: object } | null} callbacks.getContext
 * @param {(activeId: string | null) => void} callbacks.onActiveChange
 * @param {(patch: object, handleId: string) => void} callbacks.onDragFrame
 * @param {(handleId: string) => void} callbacks.onDragEnd
 * @param {(patch: object, handleId: string) => void} callbacks.onResetHandle
 */
export function attachTractInteraction(canvas, callbacks) {
  if (!canvas) return { destroy() {} };

  let activePointerId = null;
  let activeHandleId = null;
  let dragStart = null;
  let maxMovePx = 0;

  let lastTapId = null;
  let lastTapMs = 0;

  let rafId = null;
  let pendingPatch = null;

  const getLocalPx = (ev) => {
    const rect = canvas.getBoundingClientRect();
    return {
      px: ev.clientX - rect.left,
      py: ev.clientY - rect.top,
    };
  };

  const flushDragFrame = () => {
    rafId = null;
    if (!pendingPatch || !activeHandleId) return;
    const patch = pendingPatch;
    pendingPatch = null;
    callbacks.onDragFrame(patch, activeHandleId);
  };

  const onPointerDown = (ev) => {
    if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
    const ctxData = callbacks.getContext();
    if (!ctxData || !ctxData.handles || !ctxData.viewport || !ctxData.anatomy) return;

    const { px, py } = getLocalPx(ev);
    const hit = hitTestHandles(ctxData.handles, px, py);
    if (!hit) return;

    ev.preventDefault();
    activePointerId = ev.pointerId;
    activeHandleId = hit.id;
    maxMovePx = 0;

    const ptrCm = ctxData.viewport.fromPx(px, py);
    const meta = ctxData.anatomy.handlesMeta;
    const jawCy = meta.tmj.y + (meta.jawShiftY || 0);

    dragStart = {
      startPx: px,
      startPy: py,
      startPointerCm: ptrCm,
      startPointerAngle: Math.atan2(ptrCm.y - jawCy, ptrCm.x - meta.tmj.x),
      startJawShiftY: meta.jawShiftY || 0,
      startParams: { ...ctxData.params },
      anatomy: ctxData.anatomy,
      viewport: ctxData.viewport,
    };

    try {
      canvas.setPointerCapture(ev.pointerId);
    } catch {
      // 一部環境で失敗しても続行
    }
    canvas.style.cursor = 'grabbing';
    callbacks.onActiveChange(activeHandleId);
  };

  const onPointerMove = (ev) => {
    if (activePointerId === null || ev.pointerId !== activePointerId) {
      // ホバー時のカーソル表示（マウス）
      if (ev.pointerType === 'mouse') {
        const ctxData = callbacks.getContext();
        if (ctxData && ctxData.handles) {
          const { px, py } = getLocalPx(ev);
          const hit = hitTestHandles(ctxData.handles, px, py);
          canvas.style.cursor = hit ? 'grab' : 'default';
        }
      }
      return;
    }

    ev.preventDefault();
    const { px, py } = getLocalPx(ev);
    const dist = Math.hypot(px - dragStart.startPx, py - dragStart.startPy);
    if (dist > maxMovePx) maxMovePx = dist;

    // タップ判定のブレを防ぐ微小デッドゾーン（3px 未満は動かさない）
    if (maxMovePx < 3) return;

    const ptrCm = dragStart.viewport.fromPx(px, py);
    pendingPatch = applyHandleDrag(activeHandleId, dragStart, ptrCm, dragStart.anatomy);
    if (rafId === null) {
      rafId = requestAnimationFrame(flushDragFrame);
    }
  };

  const finishDrag = (ev, cancelled = false) => {
    if (activePointerId === null || ev.pointerId !== activePointerId) return;

    const finishedHandleId = activeHandleId;
    const wasTap = !cancelled && maxMovePx <= TAP_MOVE_LIMIT_PX;

    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (pendingPatch && !cancelled) {
      const patch = pendingPatch;
      pendingPatch = null;
      callbacks.onDragFrame(patch, finishedHandleId);
    } else {
      pendingPatch = null;
    }

    try {
      if (canvas.hasPointerCapture && canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
    } catch {
      // noop
    }

    activePointerId = null;
    activeHandleId = null;
    dragStart = null;
    canvas.style.cursor = 'default';
    callbacks.onActiveChange(null);

    if (wasTap) {
      const now = performance.now();
      if (lastTapId === finishedHandleId && now - lastTapMs <= DOUBLE_TAP_MS) {
        lastTapId = null;
        lastTapMs = 0;
        const resetPatch = getHandleResetPatch(finishedHandleId);
        callbacks.onResetHandle(resetPatch, finishedHandleId);
        return;
      }
      lastTapId = finishedHandleId;
      lastTapMs = now;
      return;
    }

    lastTapId = null;
    lastTapMs = 0;
    callbacks.onDragEnd(finishedHandleId);
  };

  const onPointerUp = (ev) => finishDrag(ev, false);
  const onPointerCancel = (ev) => finishDrag(ev, true);
  const onPointerLeave = () => {
    if (activePointerId === null) {
      canvas.style.cursor = 'default';
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerLeave);

  return {
    destroy() {
      if (rafId !== null) cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('pointerleave', onPointerLeave);
    },
  };
}
