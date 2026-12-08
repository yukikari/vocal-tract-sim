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

test('声種切替・唇の突き出し・喉頭の高さで声道長が適切に変化し、男声最大長は 19.5 cm 程度に収まる', () => {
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

  const maxMale = computeVocalTract({ larynxHeight: -1, lipProtrusion: 1 }, 'male');
  assert.ok(
    maxMale.totalLengthCm <= 19.6 && maxMale.totalLengthCm >= 18.8,
    `男声最大声道長 ${maxMale.totalLengthCm.toFixed(2)} cm が 19.5 cm 付近に収まること`
  );
});

test('舌・顎・唇開き・喉頭管を動かしても声道長が変わらない', () => {
  for (const voiceType of ['male', 'female']) {
    const base = computeVocalTract(createNeutralParams(), voiceType);
    const variants = [
      { jawOpen: 1 },
      { jawOpen: -1 },
      { tongueFrontBack: 1, tongueHeight: 1 },
      { tongueFrontBack: -1, tongueHeight: 1 },
      { tongueFrontBack: -1, tongueHeight: -1, jawOpen: 1 },
      { tongueTipHeight: 1, lipOpen: -1, epilarynxNarrow: 1 },
      { jawOpen: 0.7, tongueFrontBack: -0.8, tongueHeight: -0.8, tongueTipHeight: -0.5, lipOpen: 0.6, epilarynxNarrow: -0.7 },
    ];
    for (const v of variants) {
      const t = computeVocalTract(v, voiceType);
      assert.ok(
        Math.abs(t.totalLengthCm - base.totalLengthCm) < 1e-9,
        `声道長が変化した (${voiceType}): ${t.totalLengthCm} vs ${base.totalLengthCm}`
      );
    }
  }
});

test('奥舌の狭め（tongueFrontBack=-1, tongueHeight=+1）で最狭断面積が約 0.3 cm² まで狭まる', () => {
  const tract = computeVocalTract({ tongueFrontBack: -1, tongueHeight: 1 }, 'male');
  assert.ok(
    tract.minAreaCm2 <= 0.38 && tract.minAreaCm2 >= 0.15,
    `奥舌最狭断面積 ${tract.minAreaCm2.toFixed(3)} cm² が約 0.3 cm² であること`
  );
  const minSec = tract.sections.reduce((a, b) => (b.areaCm2 < a.areaCm2 ? b : a));
  assert.ok(
    minSec.u >= 0.33 && minSec.u <= 0.47,
    `最狭位置 u=${minSec.u.toFixed(2)} が奥舌・上咽頭付近（u≈0.40）であること`
  );
});

test('喉頭管の中立断面積は約 1 cm²、長さは 2.5〜3 cm 相当である', () => {
  const neutral = computeVocalTract(createNeutralParams(), 'male');
  const epiSecs = neutral.sections.filter((s) => s.u <= 0.13);
  assert.ok(epiSecs.length >= 5);
  for (const s of epiSecs) {
    assert.ok(
      Math.abs(s.areaCm2 - 1.0) < 0.05,
      `喉頭管中立断面積 ${s.areaCm2.toFixed(3)} cm² が約 1.0 cm² であること`
    );
  }
  const epiLenCm = epiSecs.reduce((sum, s) => sum + s.lengthCm, 0);
  assert.ok(
    epiLenCm >= 2.4 && epiLenCm <= 3.0,
    `喉頭管長 ${epiLenCm.toFixed(2)} cm が 2.5〜3 cm 相当であること`
  );
});

test('舌尖の操作で唇面積が変わらない', () => {
  for (const voiceType of ['male', 'female']) {
    const tLow = computeVocalTract({ tongueTipHeight: -1 }, voiceType);
    const tZero = computeVocalTract({ tongueTipHeight: 0 }, voiceType);
    const tHigh = computeVocalTract({ tongueTipHeight: 1 }, voiceType);
    assert.ok(Math.abs(tLow.lipAreaCm2 - tZero.lipAreaCm2) < 1e-12);
    assert.ok(Math.abs(tHigh.lipAreaCm2 - tZero.lipAreaCm2) < 1e-12);
  }
});
