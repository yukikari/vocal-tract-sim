import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  PARAM_KEYS,
  computeVocalTract,
  createNeutralParams,
} from '../js/articulator.js';
import {
  TRACT_INDICES,
  buildAnatomyGeometry,
  computeJawAngle,
  getTractViewBox,
  interpolateLowerWallY,
  samplePathPoints,
} from '../js/anatomy.js';
import {
  HANDLE_SPECS,
  applyHandleDrag,
  applyHandleKeyStep,
  attachTractInteraction,
  computeHandles,
  computeLipHandleForRoundCm,
  computeTractViewport,
  getHandleResetPatch,
  hitTestHandles,
} from '../js/tractInteraction.js';
import { FALLBACK_PRESETS } from '../js/presets.js';

const PRESETS_JSON = JSON.parse(
  readFileSync(new URL('../js/presets.json', import.meta.url), 'utf8')
);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertCommandsFinite(cmds, name) {
  assert.ok(Array.isArray(cmds) && cmds.length > 0, `${name} は空でないコマンド列`);
  for (const c of cmds) {
    for (const k of ['x', 'y', 'cx', 'cy', 'c1x', 'c1y', 'c2x', 'c2y']) {
      if (k in c) {
        assert.ok(Number.isFinite(c[k]), `${name} の ${k} が有限値であること`);
      }
    }
  }
}

test('解剖ジオメトリは全パラメータ範囲で有限かつ舌が外壁・前歯を突き抜けない', () => {
  const rand = mulberry32(20260401);
  const cases = [createNeutralParams()];

  const allMin = {};
  const allMax = {};
  for (const k of PARAM_KEYS) {
    allMin[k] = -1;
    allMax[k] = 1;
  }
  cases.push(allMin, allMax);
  cases.push({ jawOpen: -1, tongueFrontBack: 1, tongueHeight: 1, tongueTipHeight: 1, lipOpen: -1, lipProtrusion: 1, larynxHeight: 1, epilarynxNarrow: 1 });
  cases.push({ jawOpen: 1, tongueFrontBack: -1, tongueHeight: -1, tongueTipHeight: -1, lipOpen: 1, lipProtrusion: -1, larynxHeight: -1, epilarynxNarrow: -1 });

  for (let i = 0; i < 200; i++) {
    const p = {};
    for (const k of PARAM_KEYS) p[k] = rand() * 2 - 1;
    cases.push(p);
  }

  for (const voiceType of ['male', 'female']) {
    for (const p of cases) {
      const tract = computeVocalTract(p, voiceType);
      const geom = buildAnatomyGeometry(tract);

      assertCommandsFinite(geom.headFillCmds, 'headFillCmds');
      assertCommandsFinite(geom.upperProfileCmds, 'upperProfileCmds');
      assertCommandsFinite(geom.lowerProfileCmds, 'lowerProfileCmds');
      assertCommandsFinite(geom.nasalCavity, 'nasalCavity');
      assertCommandsFinite(geom.hardPalateMaxilla, 'hardPalateMaxilla');
      assertCommandsFinite(geom.mandible, 'mandible');
      assertCommandsFinite(geom.lowerGum, 'lowerGum');
      assertCommandsFinite(geom.upperIncisor, 'upperIncisor');
      assertCommandsFinite(geom.lowerIncisor, 'lowerIncisor');
      assertCommandsFinite(geom.epiglottis, 'epiglottis');

      // 舌表面は外壁の内側（>= 0.04 cm）かつ上前歯背面より後方にあること
      const upperToothBackX = -7.26 * geom.lScale;
      for (let i = 0; i < geom.tongueSurfacePts.length; i++) {
        const sec = tract.sections[TRACT_INDICES.tongueRoot + i];
        const pt = geom.tongueSurfacePts[i];
        assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y));
        assert.ok(
          pt.x > upperToothBackX - 1e-6,
          `舌点 x=${pt.x} が上前歯背面 ${upperToothBackX} より前方へ突き抜けた (${voiceType})`
        );
        // 咽頭後壁区間 (u <= 0.40) では x < 0（外壁の内側）
        if (sec.u <= 0.40) {
          assert.ok(pt.x <= sec.outerX - 0.04 + 1e-6, `舌点が咽頭後壁を突き抜けた: x=${pt.x}`);
        }
        // 硬口蓋区間 (0.64 <= u <= 0.88) では外壁より下側
        if (sec.u >= 0.64 && sec.u <= 0.88) {
          assert.ok(pt.y <= sec.outerY + 1e-6, `舌点が硬口蓋を突き抜けた: y=${pt.y} vs ${sec.outerY}`);
        }
      }
    }
  }
});

test('部位ラベルアンカーで喉頭蓋は舌根の後ろ・喉頭入口、声帯は喉頭内部を指す', () => {
  for (const voiceType of ['male', 'female']) {
    for (const larynxHeight of [-1, 0, 1]) {
      const tract = computeVocalTract({ larynxHeight, epilarynxNarrow: 0.6 }, voiceType);
      const geom = buildAnatomyGeometry(tract);
      const glot = tract.sections[TRACT_INDICES.glottis];
      const epiTop = tract.sections[TRACT_INDICES.epilarynxTop];
      const rootSec = tract.sections[TRACT_INDICES.tongueRoot];

      // 声帯は声門の中（outerY に一致、前壁と後壁の中間）
      assert.ok(Math.abs(geom.labelAnchors.vocalFolds.y - glot.outerY) < 1e-6);
      assert.ok(
        geom.labelAnchors.vocalFolds.x > glot.innerX &&
        geom.labelAnchors.vocalFolds.x < glot.outerX
      );

      // 喉頭蓋は喉頭管入口より上・舌根付近の高さで咽頭後壁の内側にある（顎付近ではない）
      assert.ok(geom.labelAnchors.epiglottis.y > epiTop.outerY);
      assert.ok(geom.labelAnchors.epiglottis.y < rootSec.outerY + 0.5 * geom.lScale);
      assert.ok(geom.labelAnchors.epiglottis.x > -3.0 * geom.lScale && geom.labelAnchors.epiglottis.x < 0);
    }
  }
});

test('下顎は顎関節（TMJ）を中心に jawOpen で下方へ剛体回転する', () => {
  const tClosed = computeVocalTract({ jawOpen: -1 }, 'male');
  const tOpen = computeVocalTract({ jawOpen: 1 }, 'male');
  const gClosed = buildAnatomyGeometry(tClosed);
  const gOpen = buildAnatomyGeometry(tOpen);

  assert.ok(computeJawAngle(1) > computeJawAngle(-1));
  assert.ok(gOpen.handlesMeta.jawHandle.y < gClosed.handlesMeta.jawHandle.y - 0.8);

  const rClosed = Math.hypot(
    gClosed.handlesMeta.jawHandle.x - gClosed.tmj.x,
    gClosed.handlesMeta.jawHandle.y - gClosed.tmj.y
  );
  const rOpen = Math.hypot(
    gOpen.handlesMeta.jawHandle.x - gOpen.tmj.x,
    gOpen.handlesMeta.jawHandle.y - gOpen.tmj.y
  );
  assert.ok(Math.abs(rClosed - rOpen) < 0.05, `剛体回転半径が一致すること: ${rClosed} vs ${rOpen}`);
});

test('つまみは見た目 14〜18px・当たり判定 44px 以上で、ドラッグ方向が直感と一致する', () => {
  for (const spec of HANDLE_SPECS) {
    const diam = spec.radiusPx * 2;
    const hitDiam = spec.hitRadiusPx * 2;
    assert.ok(diam >= 14 && diam <= 18, `${spec.id} の見た目直径 ${diam}px が 14〜18px であること`);
    assert.ok(hitDiam >= 44, `${spec.id} の当たり判定直径 ${hitDiam}px が 44px 以上であること`);
  }

  const neutral = createNeutralParams();
  const tract = computeVocalTract(neutral, 'male');
  const anatomy = buildAnatomyGeometry(tract);
  const vp = computeTractViewport(390, 360, getTractViewBox('male'));
  const handles = computeHandles(tract, anatomy, vp);
  assert.equal(handles.length, 3);
  assert.deepEqual(handles.map((h) => h.id), ['jaw', 'tongue', 'lip']);

  const byId = Object.fromEntries(handles.map((h) => [h.id, h]));

  // ヒットテスト
  assert.equal(hitTestHandles(handles, byId.tongue.px + 10, byId.tongue.py - 8)?.id, 'tongue');

  // 舌：左（前 -x）へドラッグ → tongueFrontBack 増加、上（+y）へ → tongueHeight 増加
  const tonguePatch = applyHandleDrag(
    'tongue',
    { startParams: neutral, startPointerCm: { x: byId.tongue.cmX, y: byId.tongue.cmY } },
    { x: byId.tongue.cmX - 0.8, y: byId.tongue.cmY + 0.6 },
    anatomy
  );
  assert.ok(tonguePatch.tongueFrontBack > 0.3);
  assert.ok(tonguePatch.tongueHeight > 0.3);

  // 唇：左・上（丸める方向）へドラッグ → lipRound > 0、lipOpen = -lipRound、lipProtrusion = +lipRound
  const lipRoundPatch = applyHandleDrag(
    'lip',
    { startParams: neutral, startPointerCm: { x: byId.lip.cmX, y: byId.lip.cmY } },
    { x: byId.lip.cmX - 0.6, y: byId.lip.cmY + 0.6 },
    anatomy
  );
  assert.ok(lipRoundPatch.lipRound > 0.3);
  assert.ok(Math.abs(lipRoundPatch.lipOpen + lipRoundPatch.lipRound) < 1e-12);
  assert.ok(Math.abs(lipRoundPatch.lipProtrusion - lipRoundPatch.lipRound) < 1e-12);

  // 唇：右・下（横に引く方向）へドラッグ → lipRound < 0
  const lipSpreadPatch = applyHandleDrag(
    'lip',
    { startParams: neutral, startPointerCm: { x: byId.lip.cmX, y: byId.lip.cmY } },
    { x: byId.lip.cmX + 0.4, y: byId.lip.cmY - 0.5 },
    anatomy
  );
  assert.ok(lipSpreadPatch.lipRound < -0.3);
  assert.ok(Math.abs(lipSpreadPatch.lipOpen + lipSpreadPatch.lipRound) < 1e-12);
  assert.ok(Math.abs(lipSpreadPatch.lipProtrusion - lipSpreadPatch.lipRound) < 1e-12);

  // 顎：下方向（弧に沿って）へドラッグ → jawOpen 増加
  const jawStartAng = Math.atan2(byId.jaw.cmY - anatomy.tmj.y, byId.jaw.cmX - anatomy.tmj.x);
  const jawPatch = applyHandleDrag(
    'jaw',
    {
      startParams: neutral,
      startPointerCm: { x: byId.jaw.cmX, y: byId.jaw.cmY },
      startPointerAngle: jawStartAng,
      startJawShiftY: 0,
    },
    { x: byId.jaw.cmX + 0.3, y: byId.jaw.cmY - 0.8 },
    anatomy
  );
  assert.ok(jawPatch.jawOpen > 0.3, `顎を下に動かすと jawOpen が増加すること: ${jawPatch.jawOpen}`);

  // ダブルタップリセットが該当つまみのパラメータのみ返すこと
  assert.deepEqual(getHandleResetPatch('tongue'), { tongueFrontBack: 0, tongueHeight: 0 });
  assert.deepEqual(getHandleResetPatch('lip'), { lipRound: 0, lipOpen: 0, lipProtrusion: 0 });
  assert.deepEqual(getHandleResetPatch('jaw'), { jawOpen: 0 });
});

test('初期表示（ja_a）および顎閉を含む各状態で下の前歯の上端が声道の下側の壁より上に出ない', () => {
  const cases = [
    { label: 'male ja_a (presets.json)', voiceType: 'male', params: PRESETS_JSON.male.ja_a },
    { label: 'female ja_a (presets.json)', voiceType: 'female', params: PRESETS_JSON.female.ja_a },
    { label: 'male ja_a (fallback)', voiceType: 'male', params: FALLBACK_PRESETS.male.ja_a },
    { label: 'female ja_a (fallback)', voiceType: 'female', params: FALLBACK_PRESETS.female.ja_a },
    { label: 'male jawClosed neutral', voiceType: 'male', params: { jawOpen: -1 } },
    { label: 'female jawClosed neutral', voiceType: 'female', params: { jawOpen: -1 } },
    { label: 'male jawClosed lipOpen+1', voiceType: 'male', params: { jawOpen: -1, lipOpen: 1 } },
    { label: 'female jawClosed lipOpen+1', voiceType: 'female', params: { jawOpen: -1, lipOpen: 1 } },
    { label: 'male jawClosed lipOpen-1 tip+1', voiceType: 'male', params: { jawOpen: -1, lipOpen: -1, tongueTipHeight: 1 } },
    { label: 'male jawClosed tip-1 lipOpen+1', voiceType: 'male', params: { jawOpen: -1, tongueTipHeight: -1, lipOpen: 1 } },
    { label: 'male jawOpen+1 lipOpen+1', voiceType: 'male', params: { jawOpen: 1, lipOpen: 1, tongueHeight: -1 } },
  ];

  for (const voiceType of ['male', 'female']) {
    for (const [id, params] of Object.entries(PRESETS_JSON[voiceType])) {
      cases.push({ label: `${voiceType} ${id}`, voiceType, params });
    }
  }

  for (const c of cases) {
    const tract = computeVocalTract(c.params, c.voiceType);
    const geom = buildAnatomyGeometry(tract);
    const incisorPts = samplePathPoints(geom.lowerIncisor, 16);
    assert.ok(incisorPts.length >= 33, `${c.label}: 下の前歯輪郭がサンプリングできること`);
    for (const pt of incisorPts) {
      const wallY = interpolateLowerWallY(geom.innerWallPts, pt.x);
      assert.ok(
        pt.y <= wallY + 1e-6,
        `${c.label}: 下の前歯の点 (${pt.x.toFixed(3)}, ${pt.y.toFixed(3)}) が下側の壁 y=${wallY.toFixed(3)} より上に出た`
      );
    }
    assertCommandsFinite(geom.lowerGum, `${c.label} lowerGum`);
  }
});

test('近接つまみの当たり半径縮小・唇ドラッグ逆算・顎回転中心統一・キーボード操作が正しく動く', () => {
  // 1. 中心間 16px の2つまみは当たり半径が半分（8px）に縮み重ならない
  const closePair = [
    { id: 'tongue', px: 100, py: 100, hitRadiusPx: 25 },
    { id: 'tip', px: 116, py: 100, hitRadiusPx: 22 },
  ];
  assert.equal(hitTestHandles(closePair, 107, 100)?.id, 'tongue');
  assert.equal(hitTestHandles(closePair, 109, 100)?.id, 'tip');
  assert.equal(hitTestHandles(closePair, 100, 110), null);

  // 実ジオメトリ（小画面＋前高舌）でも全ペアの当たり半径和 <= 中心間距離
  const tightTract = computeVocalTract({ tongueFrontBack: 1, tongueHeight: 1, tongueTipHeight: 0 }, 'female');
  const tightGeom = buildAnatomyGeometry(tightTract);
  const tightVp = computeTractViewport(260, 240, getTractViewBox('female'));
  const tightHandles = computeHandles(tightTract, tightGeom, tightVp);
  for (let i = 0; i < tightHandles.length; i++) {
    for (let j = i + 1; j < tightHandles.length; j++) {
      const dist = Math.hypot(tightHandles[i].px - tightHandles[j].px, tightHandles[i].py - tightHandles[j].py);
      assert.ok(
        tightHandles[i].hitRadiusPx + tightHandles[j].hitRadiusPx <= dist + 1e-9,
        `${tightHandles[i].id} と ${tightHandles[j].id} の当たり判定が重なっている`
      );
    }
  }

  // 2. 唇つまみは1方向（lipRound: 横に引く -1 ↔ 丸める +1）のガイド線とドラッグ逆算が一致する
  const neutral = createNeutralParams();
  const baseTract = computeVocalTract(neutral, 'male');
  const baseGeom = buildAnatomyGeometry(baseTract);
  const vp = computeTractViewport(390, 360, getTractViewBox('male'));
  const baseHandles = computeHandles(baseTract, baseGeom, vp);
  const lipH = baseHandles.find((h) => h.id === 'lip');

  assert.equal(lipH.guide.type, 'line1d');
  assert.equal(lipH.guide.startLabel, '横に引く');
  assert.equal(lipH.guide.endLabel, '丸める');

  const lipNegEnd = computeLipHandleForRoundCm(-1, 0, 'male');
  const lipPosEnd = computeLipHandleForRoundCm(1, 0, 'male');
  assert.ok(Math.abs(lipH.guide.x0Cm - lipNegEnd.x) < 1e-6);
  assert.ok(Math.abs(lipH.guide.y0Cm - lipNegEnd.y) < 1e-6);
  assert.ok(Math.abs(lipH.guide.x1Cm - lipPosEnd.x) < 1e-6);
  assert.ok(Math.abs(lipH.guide.y1Cm - lipPosEnd.y) < 1e-6);

  const posPatch = applyHandleDrag(
    'lip',
    { startParams: neutral, startPointerCm: { x: lipH.cmX, y: lipH.cmY } },
    { x: lipPosEnd.x, y: lipPosEnd.y },
    baseGeom
  );
  assert.ok(Math.abs(posPatch.lipRound - 1) < 1e-6);

  const negPatch = applyHandleDrag(
    'lip',
    { startParams: neutral, startPointerCm: { x: lipH.cmX, y: lipH.cmY } },
    { x: lipNegEnd.x, y: lipNegEnd.y },
    baseGeom
  );
  assert.ok(Math.abs(negPatch.lipRound + 1) < 1e-6);

  // 3. 顎ガイド円弧の回転中心は chinShiftY が発生しても anatomy.tmj に一致する
  const shiftedTract = computeVocalTract({ jawOpen: -1, lipOpen: 1 }, 'male');
  const shiftedGeom = buildAnatomyGeometry(shiftedTract);
  const shiftedHandles = computeHandles(shiftedTract, shiftedGeom, vp);
  const jawH = shiftedHandles.find((h) => h.id === 'jaw');
  assert.equal(jawH.guide.centerCm.x, shiftedGeom.tmj.x);
  assert.equal(jawH.guide.centerCm.y, shiftedGeom.tmj.y);

  // 4. キーボード操作ステップ（±0.05・[-1, 1] クランプ）
  assert.deepEqual(applyHandleKeyStep('tongue', 'ArrowLeft', neutral), { tongueFrontBack: 0.05 });
  assert.deepEqual(applyHandleKeyStep('tongue', 'ArrowDown', neutral), { tongueHeight: -0.05 });
  assert.deepEqual(applyHandleKeyStep('jaw', 'ArrowDown', { jawOpen: 0.98 }), { jawOpen: 1 });
  assert.deepEqual(applyHandleKeyStep('lip', 'ArrowLeft', neutral), { lipRound: 0.05, lipOpen: -0.05, lipProtrusion: 0.05 });
  assert.deepEqual(applyHandleKeyStep('lip', 'ArrowRight', neutral), { lipRound: -0.05, lipOpen: 0.05, lipProtrusion: -0.05 });
});

test('つまみの微小ドラッグ（3〜8 px）はタップ扱いにせず onDragEnd を呼ぶ（H2）', () => {
  const listeners = new Map();
  const mockCanvas = {
    style: { cursor: 'default' },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 360 }),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    setPointerCapture: () => {},
    hasPointerCapture: () => false,
    releasePointerCapture: () => {},
  };
  const emit = (type, ev) => {
    for (const fn of listeners.get(type) || []) {
      fn({ preventDefault() {}, ...ev });
    }
  };

  const params = createNeutralParams();
  const tract = computeVocalTract(params, 'male');
  const anatomy = buildAnatomyGeometry(tract);
  const viewport = computeTractViewport(390, 360, getTractViewBox('male'));
  const handles = computeHandles(tract, anatomy, viewport);
  const tongue = handles.find((h) => h.id === 'tongue');

  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  let nextRafId = 1;
  globalThis.requestAnimationFrame = () => nextRafId++;
  globalThis.cancelAnimationFrame = () => {};

  const events = { frames: 0, ends: 0, resets: 0 };
  const ctrl = attachTractInteraction(mockCanvas, {
    getContext: () => ({ handles, anatomy, viewport, params }),
    onActiveChange: () => {},
    onDragFrame: () => { events.frames++; },
    onDragEnd: () => { events.ends++; },
    onResetHandle: () => { events.resets++; },
  });

  try {
    // 1. 5 px だけ動かして離す（3 px 以上 8 px 以下）→ ドラッグ扱いになり onDragFrame と onDragEnd が呼ばれる
    emit('pointerdown', { pointerId: 1, button: 0, pointerType: 'touch', clientX: tongue.px, clientY: tongue.py });
    emit('pointermove', { pointerId: 1, pointerType: 'touch', clientX: tongue.px + 5, clientY: tongue.py });
    emit('pointerup', { pointerId: 1, pointerType: 'touch', clientX: tongue.px + 5, clientY: tongue.py });
    assert.equal(events.frames, 1, '5 px 移動で pendingPatch が反映されること');
    assert.equal(events.ends, 1, '5 px 移動後に onDragEnd が呼ばれること');
    assert.equal(events.resets, 0, 'タップ扱いにならないこと');

    // 直後に1回タップしてもダブルタップリセットにならない（前回がドラッグのため）
    emit('pointerdown', { pointerId: 2, button: 0, pointerType: 'touch', clientX: tongue.px, clientY: tongue.py });
    emit('pointermove', { pointerId: 2, pointerType: 'touch', clientX: tongue.px + 1.5, clientY: tongue.py });
    emit('pointerup', { pointerId: 2, pointerType: 'touch', clientX: tongue.px + 1.5, clientY: tongue.py });
    assert.equal(events.frames, 1, '1.5 px 移動はデッドゾーン内で動かさないこと');
    assert.equal(events.ends, 1, 'タップでは onDragEnd を呼ばないこと');
    assert.equal(events.resets, 0, 'ドラッグ直後の1回タップでリセットされないこと');

    // 2回目のタップでダブルタップリセットが発火する
    emit('pointerdown', { pointerId: 3, button: 0, pointerType: 'touch', clientX: tongue.px, clientY: tongue.py });
    emit('pointerup', { pointerId: 3, pointerType: 'touch', clientX: tongue.px, clientY: tongue.py });
    assert.equal(events.resets, 1, '連続2回タップで onResetHandle が呼ばれること');
  } finally {
    ctrl.destroy();
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
  }
});
