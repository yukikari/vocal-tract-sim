import test from 'node:test';
import assert from 'node:assert/strict';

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
} from '../js/anatomy.js';
import {
  HANDLE_SPECS,
  applyHandleDrag,
  computeHandles,
  computeTractViewport,
  getHandleResetPatch,
  hitTestHandles,
} from '../js/tractInteraction.js';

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
  assert.equal(handles.length, 5);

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

  // 舌尖：上へドラッグ → tongueTipHeight 増加
  const tipPatch = applyHandleDrag(
    'tip',
    { startParams: neutral, startPointerCm: { x: byId.tip.cmX, y: byId.tip.cmY } },
    { x: byId.tip.cmX, y: byId.tip.cmY + 0.5 },
    anatomy
  );
  assert.ok(tipPatch.tongueTipHeight > 0.3);

  // 唇：下へドラッグ → lipOpen 増加、左（前）へ → lipProtrusion 増加
  const lipPatch = applyHandleDrag(
    'lip',
    { startParams: neutral, startPointerCm: { x: byId.lip.cmX, y: byId.lip.cmY } },
    { x: byId.lip.cmX - 0.45, y: byId.lip.cmY - 0.55 },
    anatomy
  );
  assert.ok(lipPatch.lipProtrusion > 0.3);
  assert.ok(lipPatch.lipOpen > 0.3);

  // 喉頭：上へドラッグ → larynxHeight 増加
  const larynxPatch = applyHandleDrag(
    'larynx',
    { startParams: neutral, startPointerCm: { x: byId.larynx.cmX, y: byId.larynx.cmY } },
    { x: byId.larynx.cmX, y: byId.larynx.cmY + 0.5 },
    anatomy
  );
  assert.ok(larynxPatch.larynxHeight > 0.3);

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
  assert.deepEqual(getHandleResetPatch('lip'), { lipOpen: 0, lipProtrusion: 0 });
  assert.deepEqual(getHandleResetPatch('jaw'), { jawOpen: 0 });
  assert.deepEqual(getHandleResetPatch('tip'), { tongueTipHeight: 0 });
  assert.deepEqual(getHandleResetPatch('larynx'), { larynxHeight: 0 });
});
