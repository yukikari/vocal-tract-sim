/**
 * 声道図の直接操作（つまみ）モジュール
 *
 * ジオメトリ計算・ヒット判定・ドラッグ逆写像・ダブルタップリセットの純粋関数と、
 * Pointer Events + requestAnimationFrame バッチ更新を行う Canvas インタラクション制御を提供する。
 */

import { D_MIN_CM, VOICE_TYPES, clamp } from './articulator.js';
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

const LIP_D0_MALE = Math.pow(3.0 / 1.8, 1 / 1.5);
const LIP_X_SPAN_POS_MALE = 1.12; // 突き出し (+0.90) + 下唇膨らみ (+0.22)
const LIP_X_SPAN_NEG_MALE = 0.57; // 引き (-0.50) + 下唇膨らみ (-0.07)
const LIP_Y_SPAN_POS_MALE = 0.95; // lipOpen >= 0
const LIP_Y_SPAN_NEG_MALE = 1.15; // lipOpen < 0

export const KEY_STEP = 0.05;

export const DRAG_SPANS_MALE = Object.freeze({
  tongueX: TONGUE_PAD_MALE.spanX,
  tongueY: TONGUE_PAD_MALE.spanY,
  tipY: 0.95,
  lipX: LIP_X_SPAN_POS_MALE,
  lipXPos: LIP_X_SPAN_POS_MALE,
  lipXNeg: LIP_X_SPAN_NEG_MALE,
  lipY: LIP_Y_SPAN_POS_MALE,
  lipYPos: LIP_Y_SPAN_POS_MALE,
  lipYNeg: LIP_Y_SPAN_NEG_MALE,
  larynxY: 0.95,
});

/**
 * 実際の唇つまみ座標（cm）を lipOpen・lipProtrusion・jawOpen・voiceType から厳密計算する。
 */
export function computeLipHandleCm(lipOpen, lipProtrusion, jawOpen = 0, voiceType = 'male') {
  const voice = VOICE_TYPES[voiceType] || VOICE_TYPES.male;
  const lScale = voice.lengthScale;
  const wScale = voice.widthScale;
  const q = clamp(Number(lipOpen) || 0, -1, 1);
  const p = clamp(Number(lipProtrusion) || 0, -1, 1);
  const j = clamp(Number(jawOpen) || 0, -1, 1);

  const dLip = q >= 0 ? LIP_Y_SPAN_POS_MALE * q : LIP_Y_SPAN_NEG_MALE * q;
  const distCm = clamp((LIP_D0_MALE + 0.75 * j + dLip) * wScale, D_MIN_CM, 3.0 * lScale);
  const y = 8.73 * lScale - distCm;

  const purse = Math.max(0, -q);
  const xBase = (-9.44 - 0.06 * purse) * lScale;
  const x = xBase - (p >= 0 ? LIP_X_SPAN_POS_MALE * p : LIP_X_SPAN_NEG_MALE * p) * lScale;
  return { x, y };
}

/**
 * 近接するつまみ同士の当たり判定が重ならないよう、中心間距離の半分以下に半径を縮める。
 */
function resolveNonOverlappingHitRadii(handles) {
  const radii = handles.map((h) => h.hitRadiusPx);
  for (let i = 0; i < handles.length; i++) {
    for (let j = i + 1; j < handles.length; j++) {
      const dist = Math.hypot(handles[i].px - handles[j].px, handles[i].py - handles[j].py);
      if (dist < radii[i] + radii[j]) {
        const half = dist * 0.5;
        radii[i] = Math.min(radii[i], half);
        radii[j] = Math.min(radii[j], half);
      }
    }
  }
  return radii;
}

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

  // 1. 顎（おとがい、anatomy の実際の回転中心 meta.tmj を中心とする円弧）
  const jawCenterCm = { x: meta.tmj.x, y: meta.tmj.y };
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

  // 4. 唇（上下＝開き、前後＝突き出し 2D。実際の可動域でガイド枠を算出）
  const lipPos = {
    x: meta.lipHandle.x,
    y: meta.lipHandle.y,
  };
  const lipVoice = tract.voiceType || (lScale < 0.9 ? 'female' : 'male');
  const jawCur = clamp(p.jawOpen || 0, -1, 1);
  const lipOpenCur = clamp(p.lipOpen || 0, -1, 1);
  const lipProtrCur = clamp(p.lipProtrusion || 0, -1, 1);
  const lipLeftCm = computeLipHandleCm(lipOpenCur, 1, jawCur, lipVoice).x;
  const lipRightCm = computeLipHandleCm(lipOpenCur, -1, jawCur, lipVoice).x;
  const lipBotCm = computeLipHandleCm(1, lipProtrCur, jawCur, lipVoice).y;
  const lipTopCm = computeLipHandleCm(-1, lipProtrCur, jawCur, lipVoice).y;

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
        lowLabel: '閉じる',
        highLabel: '開く',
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
        xLeftCm: lipLeftCm,
        xRightCm: lipRightCm,
        yBotCm: lipBotCm,
        yTopCm: lipTopCm,
        leftLabel: '突',
        rightLabel: '引',
        topLabel: 'すぼめる',
        bottomLabel: '開く',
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

  const handles = HANDLE_SPECS.map((spec) => {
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

  const resolvedRadii = resolveNonOverlappingHitRadii(handles);
  for (let i = 0; i < handles.length; i++) {
    handles[i].hitRadiusPx = resolvedRadii[i];
  }
  return handles;
}

/**
 * ポインタ座標 (px, py) に最も近い当たり判定内のつまみを返す。
 */
export function hitTestHandles(handles, px, py) {
  const radii = resolveNonOverlappingHitRadii(handles);
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < handles.length; i++) {
    const h = handles[i];
    const d = Math.hypot(px - h.px, py - h.py);
    if (d <= radii[i] && d < bestDist) {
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
    const cy = meta.tmj.y;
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
    const voiceType = anatomy.voiceType || (lScale < 0.9 ? 'female' : 'male');
    const voice = VOICE_TYPES[voiceType] || VOICE_TYPES.male;
    const wScale = voice.widthScale;
    const jawCur = clamp(sp.jawOpen || 0, -1, 1);
    const startHandle = computeLipHandleCm(sp.lipOpen || 0, sp.lipProtrusion || 0, jawCur, voiceType);
    const targetX = startHandle.x + dx;
    const targetY = startHandle.y + dy;

    const targetDistCm = 8.73 * lScale - targetY;
    const dLip = targetDistCm / wScale - (LIP_D0_MALE + 0.75 * jawCur);
    const nextLipOpen = clamp(
      dLip >= 0 ? dLip / LIP_Y_SPAN_POS_MALE : dLip / LIP_Y_SPAN_NEG_MALE,
      -1,
      1
    );

    const purse = Math.max(0, -nextLipOpen);
    const xBase = (-9.44 - 0.06 * purse) * lScale;
    const xDelta = (xBase - targetX) / lScale;
    const nextLipProtrusion = clamp(
      xDelta >= 0 ? xDelta / LIP_X_SPAN_POS_MALE : xDelta / LIP_X_SPAN_NEG_MALE,
      -1,
      1
    );

    return {
      lipProtrusion: nextLipProtrusion,
      lipOpen: nextLipOpen,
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
 * キーボード矢印キーによる ±0.05 ステップ更新パッチを算出する（純粋関数）。
 */
export function applyHandleKeyStep(handleId, key, params = {}, step = KEY_STEP) {
  const stepVal = (cur, delta) => Math.round(clamp((Number(cur) || 0) + delta, -1, 1) * 1000) / 1000;

  if (handleId === 'jaw') {
    if (key === 'ArrowDown' || key === 'ArrowRight') {
      return { jawOpen: stepVal(params.jawOpen, step) };
    }
    if (key === 'ArrowUp' || key === 'ArrowLeft') {
      return { jawOpen: stepVal(params.jawOpen, -step) };
    }
    return null;
  }

  if (handleId === 'tongue') {
    if (key === 'ArrowLeft') return { tongueFrontBack: stepVal(params.tongueFrontBack, step) };
    if (key === 'ArrowRight') return { tongueFrontBack: stepVal(params.tongueFrontBack, -step) };
    if (key === 'ArrowUp') return { tongueHeight: stepVal(params.tongueHeight, step) };
    if (key === 'ArrowDown') return { tongueHeight: stepVal(params.tongueHeight, -step) };
    return null;
  }

  if (handleId === 'tip') {
    if (key === 'ArrowUp') return { tongueTipHeight: stepVal(params.tongueTipHeight, step) };
    if (key === 'ArrowDown') return { tongueTipHeight: stepVal(params.tongueTipHeight, -step) };
    return null;
  }

  if (handleId === 'lip') {
    if (key === 'ArrowLeft') return { lipProtrusion: stepVal(params.lipProtrusion, step) };
    if (key === 'ArrowRight') return { lipProtrusion: stepVal(params.lipProtrusion, -step) };
    if (key === 'ArrowDown') return { lipOpen: stepVal(params.lipOpen, step) };
    if (key === 'ArrowUp') return { lipOpen: stepVal(params.lipOpen, -step) };
    return null;
  }

  if (handleId === 'larynx') {
    if (key === 'ArrowUp') return { larynxHeight: stepVal(params.larynxHeight, step) };
    if (key === 'ArrowDown') return { larynxHeight: stepVal(params.larynxHeight, -step) };
    return null;
  }

  return null;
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
  let activePointerType = null;
  let activeHandleId = null;
  let activeTouchId = null;
  let focusedHandleId = null;
  let dragStart = null;
  let maxMovePx = 0;
  let lastPointerDownAt = 0;

  let lastTapId = null;
  let lastTapMs = 0;

  let rafId = null;
  let pendingPatch = null;

  const getLocalPxFromClient = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    return {
      px: clientX - rect.left,
      py: clientY - rect.top,
    };
  };

  const getLocalPx = (ev) => getLocalPxFromClient(ev.clientX, ev.clientY);

  const setFocusedHandle = (nextId) => {
    if (focusedHandleId === nextId) return;
    focusedHandleId = nextId;
    if (typeof callbacks.onFocusChange === 'function') {
      callbacks.onFocusChange(focusedHandleId);
    }
  };

  const flushDragFrame = () => {
    rafId = null;
    if (!pendingPatch || !activeHandleId) return;
    const patch = pendingPatch;
    pendingPatch = null;
    callbacks.onDragFrame(patch, activeHandleId);
  };

  // スマホでつまみ以外の場所ではページスクロール（pan-y）を妨げないため、
  // つまみに当たったタッチだけ preventDefault する。
  // pointerdown が touchstart より先に発火するブラウザでも確実に防ぐため activeTouchId で管理する。
  const onTouchStart = (ev) => {
    if (activeTouchId !== null) return;
    if (activePointerId !== null && activePointerType !== 'touch') return;
    const touch = ev.changedTouches && ev.changedTouches[0];
    if (!touch) return;
    const ctxData = callbacks.getContext();
    if (!ctxData || !ctxData.handles) return;

    const { px, py } = getLocalPxFromClient(touch.clientX, touch.clientY);
    const hit = hitTestHandles(ctxData.handles, px, py);
    if (!hit) return;

    ev.preventDefault();
    activeTouchId = touch.identifier;
  };

  const onTouchMove = (ev) => {
    if (activeTouchId === null && activePointerId === null) return;
    ev.preventDefault();
  };

  const onTouchEndOrCancel = (ev) => {
    if (activeTouchId === null) return;
    const changed = ev.changedTouches;
    if (!changed) {
      activeTouchId = null;
      return;
    }
    for (let i = 0; i < changed.length; i++) {
      if (changed[i].identifier === activeTouchId) {
        activeTouchId = null;
        break;
      }
    }
  };

  const onPointerDown = (ev) => {
    if (activePointerId !== null) return;
    if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
    lastPointerDownAt = performance.now();

    const ctxData = callbacks.getContext();
    if (!ctxData || !ctxData.handles || !ctxData.viewport || !ctxData.anatomy) return;

    const { px, py } = getLocalPx(ev);
    const hit = hitTestHandles(ctxData.handles, px, py);
    if (!hit) return;

    ev.preventDefault();
    activePointerId = ev.pointerId;
    activePointerType = ev.pointerType || null;
    activeHandleId = hit.id;
    maxMovePx = 0;

    const ptrCm = ctxData.viewport.fromPx(px, py);
    const meta = ctxData.anatomy.handlesMeta;

    dragStart = {
      startPx: px,
      startPy: py,
      startPointerCm: ptrCm,
      startPointerAngle: Math.atan2(ptrCm.y - meta.tmj.y, ptrCm.x - meta.tmj.x),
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

    const pointerId = ev.pointerId;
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

    // lostpointercapture の再入を防ぐため、releasePointerCapture より前に状態を解放する
    activePointerId = null;
    activePointerType = null;
    activeHandleId = null;
    activeTouchId = null;
    dragStart = null;
    canvas.style.cursor = 'default';

    try {
      if (canvas.hasPointerCapture && canvas.hasPointerCapture(pointerId)) {
        canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // noop
    }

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
  const onLostPointerCapture = (ev) => finishDrag(ev, true);
  const onPointerLeave = () => {
    if (activePointerId === null) {
      canvas.style.cursor = 'default';
    }
  };

  const onFocus = () => {
    if (performance.now() - lastPointerDownAt > 200 && focusedHandleId === null) {
      setFocusedHandle(HANDLE_SPECS[0].id);
    }
  };

  const onBlur = () => {
    setFocusedHandle(null);
  };

  const onKeyDown = (ev) => {
    if (ev.key === 'Tab') {
      if (focusedHandleId === null) {
        ev.preventDefault();
        setFocusedHandle(ev.shiftKey ? HANDLE_SPECS[HANDLE_SPECS.length - 1].id : HANDLE_SPECS[0].id);
        return;
      }
      const idx = HANDLE_SPECS.findIndex((s) => s.id === focusedHandleId);
      const nextIdx = ev.shiftKey ? idx - 1 : idx + 1;
      if (nextIdx >= 0 && nextIdx < HANDLE_SPECS.length) {
        ev.preventDefault();
        setFocusedHandle(HANDLE_SPECS[nextIdx].id);
      }
      return;
    }

    if (ev.key === 'Enter') {
      ev.preventDefault();
      const targetId = focusedHandleId || HANDLE_SPECS[0].id;
      if (focusedHandleId === null) setFocusedHandle(targetId);
      callbacks.onResetHandle(getHandleResetPatch(targetId), targetId);
      return;
    }

    if (
      ev.key === 'ArrowLeft' ||
      ev.key === 'ArrowRight' ||
      ev.key === 'ArrowUp' ||
      ev.key === 'ArrowDown'
    ) {
      ev.preventDefault();
      const targetId = focusedHandleId || HANDLE_SPECS[0].id;
      if (focusedHandleId === null) setFocusedHandle(targetId);
      const ctxData = callbacks.getContext();
      if (!ctxData) return;
      const patch = applyHandleKeyStep(targetId, ev.key, ctxData.params, KEY_STEP);
      if (!patch) return;
      if (typeof callbacks.onKeyStep === 'function') {
        callbacks.onKeyStep(patch, targetId);
      } else {
        callbacks.onDragFrame(patch, targetId);
        callbacks.onDragEnd(targetId);
      }
    }
  };

  canvas.addEventListener('touchstart', onTouchStart, { passive: false });
  canvas.addEventListener('touchmove', onTouchMove, { passive: false });
  canvas.addEventListener('touchend', onTouchEndOrCancel);
  canvas.addEventListener('touchcancel', onTouchEndOrCancel);
  canvas.addEventListener('pointerdown', onPointerDown, { passive: false });
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('lostpointercapture', onLostPointerCapture);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('focus', onFocus);
  canvas.addEventListener('blur', onBlur);
  canvas.addEventListener('keydown', onKeyDown);

  return {
    destroy() {
      if (rafId !== null) cancelAnimationFrame(rafId);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEndOrCancel);
      canvas.removeEventListener('touchcancel', onTouchEndOrCancel);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('lostpointercapture', onLostPointerCapture);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('focus', onFocus);
      canvas.removeEventListener('blur', onBlur);
      canvas.removeEventListener('keydown', onKeyDown);
    },
  };
}
