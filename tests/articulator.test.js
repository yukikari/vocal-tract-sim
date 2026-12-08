import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NUM_SECTIONS,
  D_MIN_CM,
  A_MIN_CM2,
  PARAM_KEYS,
  VOICE_TYPES,
  createNeutralParams,
  computeVocalTract,
} from '../js/articulator.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('どのパラメータ組み合わせでも距離 d_i >= D_MIN_CM、断面積 A_i >= A_MIN_CM2 が保証される', () => {
  const rand = mulberry32(20250101);
  const cases = [];

  // 極端な端点（全 -1、全 +1、交互、極端な閉鎖誘発）
  const allMinus = {};
  const allPlus = {};
  for (const k of PARAM_KEYS) {
    allMinus[k] = -1;
    allPlus[k] = 1;
  }
  cases.push(createNeutralParams(), allMinus, allPlus);
  cases.push({ jawOpen: -1, tongueFrontBack: 1, tongueHeight: 1, tongueTipHeight: 1, lipOpen: -1, lipProtrusion: 1, larynxHeight: 1, epilarynxNarrow: 1 });
  cases.push({ jawOpen: -1, tongueFrontBack: -1, tongueHeight: -1, tongueTipHeight: 1, lipOpen: -1, lipProtrusion: -1, larynxHeight: -1, epilarynxNarrow: 1 });

  // 範囲外入力のクランプ検証も含める
  cases.push({ jawOpen: -5, tongueHeight: 99, lipOpen: -10, epilarynxNarrow: 5 });

  // 300組のランダムパラメータ
  for (let c = 0; c < 300; c++) {
    const p = {};
    for (const k of PARAM_KEYS) {
      p[k] = rand() * 2 - 1;
    }
    cases.push(p);
  }

  for (const voiceType of ['male', 'female']) {
    for (const params of cases) {
      const tract = computeVocalTract(params, voiceType);
      assert.equal(tract.sections.length, NUM_SECTIONS);
      assert.ok(Number.isFinite(tract.totalLengthCm) && tract.totalLengthCm > 10);

      for (const s of tract.sections) {
        assert.ok(Number.isFinite(s.distanceCm), 'distanceCm は有限値');
        assert.ok(Number.isFinite(s.areaCm2), 'areaCm2 は有限値');
        assert.ok(Number.isFinite(s.lengthCm) && s.lengthCm > 0, 'lengthCm は正の有限値');
        assert.ok(Number.isFinite(s.innerX) && Number.isFinite(s.innerY), '内側座標は有限値');
        assert.ok(
          s.distanceCm >= D_MIN_CM - 1e-12,
          `d_i=${s.distanceCm} が下限 ${D_MIN_CM} を下回った (${voiceType})`
        );
        assert.ok(
          s.areaCm2 >= A_MIN_CM2 - 1e-12,
          `A_i=${s.areaCm2} が下限 ${A_MIN_CM2} を下回った (${voiceType})`
        );
      }
    }
  }
});

test('極端な狭めでは閉鎖警告フラグが立ち、中立では立たない', () => {
  const neutral = computeVocalTract(createNeutralParams(), 'male');
  assert.equal(neutral.hasConstrictionWarning, false);

  const closedLip = computeVocalTract({ jawOpen: -1, lipOpen: -1 }, 'male');
  assert.equal(closedLip.hasConstrictionWarning, true);
  assert.ok(closedLip.sections.some((s) => s.isNearClosure));
});

test('声種切替・唇の突き出し・喉頭の高さで声道長が適切に変化する', () => {
  const maleNeutral = computeVocalTract(createNeutralParams(), 'male');
  const femaleNeutral = computeVocalTract(createNeutralParams(), 'female');

  assert.ok(Math.abs(maleNeutral.totalLengthCm - VOICE_TYPES.male.baseLengthCm) < 0.05);
  assert.ok(Math.abs(femaleNeutral.totalLengthCm - VOICE_TYPES.female.baseLengthCm) < 0.05);
  assert.ok(femaleNeutral.totalLengthCm < maleNeutral.totalLengthCm);

  const lipProtruded = computeVocalTract({ lipProtrusion: 1 }, 'male');
  const lipRetracted = computeVocalTract({ lipProtrusion: -1 }, 'male');
  assert.ok(lipProtruded.totalLengthCm > maleNeutral.totalLengthCm + 0.5);
  assert.ok(lipRetracted.totalLengthCm < maleNeutral.totalLengthCm - 0.2);

  const lowLarynx = computeVocalTract({ larynxHeight: -1 }, 'male');
  const highLarynx = computeVocalTract({ larynxHeight: 1 }, 'male');
  assert.ok(lowLarynx.totalLengthCm > maleNeutral.totalLengthCm + 0.5);
  assert.ok(highLarynx.totalLengthCm < maleNeutral.totalLengthCm - 0.5);
});
