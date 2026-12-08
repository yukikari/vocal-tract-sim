import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeTransferFunction,
  computeRadiationImpedance,
  pistonRadiationFactors,
  createUniformTube,
} from '../js/acoustics.js';
import { extractFormants } from '../js/formants.js';
import { computeVocalTract, createNeutralParams } from '../js/articulator.js';

test('均一管（17.5 cm・損失なし・放射なし）の共振が 500/1500/2500 Hz 誤差1%以内になる', () => {
  const sections = createUniformTube(17.5, 3.0, 40);
  const tf = computeTransferFunction(sections, {
    includeLosses: false,
    includeRadiation: false,
    fMin: 0,
    fMax: 4500,
    df: 5,
  });

  const formants = extractFormants(tf.freqs, tf.huMag, { maxFormants: 4 });
  assert.ok(formants.length >= 3, `少なくとも3つのフォルマントが必要（検出数: ${formants.length}）`);

  const expected = [500, 1500, 2500];
  for (let i = 0; i < expected.length; i++) {
    const relErr = Math.abs(formants[i].freq - expected[i]) / expected[i];
    assert.ok(
      relErr < 0.01,
      `F${i + 1}=${formants[i].freq.toFixed(2)} Hz が理論値 ${expected[i]} Hz と1%超乖離（誤差 ${(relErr * 100).toFixed(2)}%）`
    );
  }
});

test('放射インピーダンスの有無で伝達関数とフォルマント周波数が変化する', () => {
  const tract = computeVocalTract(createNeutralParams(), 'male');

  // 体積速度比のみで放射インピーダンス ON/OFF を比較
  const tfNoRadZ = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiationImpedance: false,
    includeRadiationFilter: false,
    fMin: 0,
    fMax: 5000,
    df: 10,
  });
  const tfWithRadZ = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiationImpedance: true,
    includeRadiationFilter: false,
    radiationModel: 'piston',
    fMin: 0,
    fMax: 5000,
    df: 10,
  });

  const fmNoRad = extractFormants(tfNoRadZ.freqs, tfNoRadZ.huMag, { maxFormants: 3 });
  const fmWithRad = extractFormants(tfWithRadZ.freqs, tfWithRadZ.huMag, { maxFormants: 3 });

  assert.ok(fmNoRad.length >= 3 && fmWithRad.length >= 3);
  // 放射質量（端補正）により共振周波数が低下する
  assert.ok(
    fmWithRad[0].freq < fmNoRad[0].freq,
    `放射インピーダンスありの F1 (${fmWithRad[0].freq.toFixed(1)}) がなし (${fmNoRad[0].freq.toFixed(1)}) より低いこと`
  );
  assert.ok(
    fmWithRad[1].freq < fmNoRad[1].freq,
    `放射インピーダンスありの F2 (${fmWithRad[1].freq.toFixed(1)}) がなし (${fmNoRad[1].freq.toFixed(1)}) より低いこと`
  );

  // 放射フィルタ（音圧/体積速度）を含めると高域が +6 dB/oct 持ち上がる
  const tfWithRadFilter = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: true,
    radiationModel: 'piston',
    fMin: 0,
    fMax: 5000,
    df: 10,
  });
  // 2000 Hz と 1000 Hz の dB 差を比較（放射フィルタ分 +6.02 dB）
  const idx1000 = 100;
  const idx2000 = 200;
  const diffNoFilter = tfWithRadZ.displayDb[idx2000] - tfWithRadZ.displayDb[idx1000];
  const diffWithFilter = tfWithRadFilter.displayDb[idx2000] - tfWithRadFilter.displayDb[idx1000];
  assert.ok(
    Math.abs((diffWithFilter - diffNoFilter) - 6.0206) < 0.1,
    `放射フィルタのオクターブ傾斜が約+6 dBであること（実測差: ${(diffWithFilter - diffNoFilter).toFixed(2)} dB）`
  );
});

test('唇開口が小さいほど放射インピーダンスが変化し伝達関数に反映される', () => {
  const omega = 2 * Math.PI * 1000;
  const zWide = computeRadiationImpedance(omega, 5.0e-4, 'piston');
  const zNarrow = computeRadiationImpedance(omega, 0.5e-4, 'piston');

  // 開口面積が小さいほど放射イナータンス (Im Z_rad ∝ 1/a) が大きい
  assert.ok(zNarrow.im > zWide.im * 2.5);

  const zSphere = computeRadiationImpedance(omega, 2.0e-4, 'sphere');
  const zPiston = computeRadiationImpedance(omega, 2.0e-4, 'piston');
  assert.ok(zSphere.re > 0 && zSphere.im > 0);
  assert.ok(zSphere.im < zPiston.im, '球バッフル近似は無限バッフルより端補正が小さいこと');
});

test('円形ピストン放射係数 R1(x), X1(x) が解析値と一致する', () => {
  // x = 2 における既知値: R1(2) = 1 - J1(2) ≈ 0.423275, X1(2) = H1(2) ≈ 0.646764
  const { r1, x1 } = pistonRadiationFactors(2.0);
  assert.ok(Math.abs(r1 - 0.423275) < 1e-4, `R1(2)=${r1}`);
  assert.ok(Math.abs(x1 - 0.646764) < 1e-4, `X1(2)=${x1}`);
});

test('損失付き伝達関数は全周波数で有限値になり NaN/Infinity を出さない', () => {
  const tract = computeVocalTract({
    jawOpen: 0.8,
    tongueFrontBack: -0.7,
    tongueHeight: -0.8,
    epilarynxNarrow: 0.9,
  }, 'male');
  const tf = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: true,
    fMin: 0,
    fMax: 5000,
    df: 10,
  });
  for (let i = 0; i < tf.freqs.length; i++) {
    assert.ok(Number.isFinite(tf.displayDb[i]), `displayDb[${i}] が有限値であること`);
    assert.ok(Number.isFinite(tf.huMag[i]) && tf.huMag[i] > 0, `huMag[${i}] が正の有限値であること`);
  }
});
