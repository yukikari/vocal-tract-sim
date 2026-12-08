import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ACOUSTIC_CONSTANTS,
  computeTransferFunction,
  evaluateTransferAtFreq,
  computeRadiationImpedance,
  pistonRadiationFactors,
  createUniformTube,
} from '../js/acoustics.js';
import { extractFormants } from '../js/formants.js';
import { computeVocalTract, createNeutralParams } from '../js/articulator.js';
import { FALLBACK_PRESETS } from '../js/presets.js';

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

test('放射モデルにかかわらず基準周波数 500 Hz で表示正規化が |display| = |H_U| となる', () => {
  const tract = computeVocalTract(createNeutralParams(), 'male');
  for (const radiationModel of ['piston', 'sphere']) {
    const res = evaluateTransferAtFreq(tract.sections, ACOUSTIC_CONSTANTS.refFreqHz, {
      includeLosses: true,
      includeRadiation: true,
      radiationModel,
    });
    const rel = Math.abs(res.displayMag - res.huMag) / Math.max(1e-12, res.huMag);
    assert.ok(rel < 1e-12, `${radiationModel}: refFreqHz で |display| (${res.displayMag}) = |H_U| (${res.huMag})`);
  }
});

test('唇開口が小さいほど放射インピーダンスが変化し、球バッフル近似は高域で ρc/A に漸近する', () => {
  const omega = 2 * Math.PI * 1000;
  const zWide = computeRadiationImpedance(omega, 5.0e-4, 'piston');
  const zNarrow = computeRadiationImpedance(omega, 0.5e-4, 'piston');

  // 開口面積が小さいほど放射イナータンス (Im Z_rad ∝ 1/a) が大きい
  assert.ok(zNarrow.im > zWide.im * 2.5);

  const areaM2 = 2.0e-4;
  const zSphere = computeRadiationImpedance(omega, areaM2, 'sphere');
  const zPiston = computeRadiationImpedance(omega, areaM2, 'piston');
  assert.ok(zSphere.re > 0 && zSphere.im > 0);
  assert.ok(zSphere.im < zPiston.im, '球バッフル近似は無限バッフルより端補正が小さいこと');

  // 高域（ka = 30 相当）で球バッフル並列 R-L の実部が ρc/A に漸近すること
  const a = Math.sqrt(areaM2 / Math.PI);
  const omegaHigh = (30 * ACOUSTIC_CONSTANTS.c) / a;
  const z0 = (ACOUSTIC_CONSTANTS.rho * ACOUSTIC_CONSTANTS.c) / areaM2;
  const zSphereHigh = computeRadiationImpedance(omegaHigh, areaM2, 'sphere');
  assert.ok(
    Math.abs(zSphereHigh.re - z0) / z0 < 0.01,
    `高域実部 ${zSphereHigh.re} が ρc/A (${z0}) に 1% 以内で漸近すること`
  );
});

test('円形ピストン放射係数 R1(x), X1(x) が解析値と一致する', () => {
  // x = 2 における既知値: R1(2) = 1 - J1(2) ≈ 0.423275, X1(2) = H1(2) ≈ 0.646764
  const { r1, x1 } = pistonRadiationFactors(2.0);
  assert.ok(Math.abs(r1 - 0.423275) < 1e-4, `R1(2)=${r1}`);
  assert.ok(Math.abs(x1 - 0.646764) < 1e-4, `X1(2)=${x1}`);
});

test('[ɑ] で epilarynxNarrow を 0→+1 にすると F1/F2 変化は ±5% 以内で歌唱フォルマント帯が強化される', () => {
  const aaBase = { ...FALLBACK_PRESETS.male.ipa_aa, epilarynxNarrow: 0 };
  const aaNarrow = { ...FALLBACK_PRESETS.male.ipa_aa, epilarynxNarrow: 1 };

  const evalCase = (params) => {
    const tract = computeVocalTract(params, 'male');
    const tf = computeTransferFunction(tract.sections, {
      includeLosses: true,
      includeRadiation: true,
      fMin: 0,
      fMax: 5000,
      df: 10,
    });
    const formants = extractFormants(tf.freqs, tf.huMag, { maxFormants: 5, voiceType: 'male' });

    // 2.5〜3.5 kHz 帯の平均パワー（線形振幅二乗平均）
    let energySum = 0;
    let energyCount = 0;
    for (let i = 0; i < tf.freqs.length; i++) {
      if (tf.freqs[i] >= 2500 && tf.freqs[i] <= 3500) {
        energySum += tf.displayMag[i] * tf.displayMag[i];
        energyCount++;
      }
    }
    const bandEnergy = energySum / Math.max(1, energyCount);

    // 2〜4 kHz 帯の隣接ピーク間隔の最小値
    const hiPeaks = formants.filter((f) => f && f.freq >= 2000 && f.freq <= 4000);
    let minSpacing = Infinity;
    for (let i = 0; i < hiPeaks.length - 1; i++) {
      const gap = hiPeaks[i + 1].freq - hiPeaks[i].freq;
      if (gap < minSpacing) minSpacing = gap;
    }

    return { formants, bandEnergy, minSpacing };
  };

  const base = evalCase(aaBase);
  const narrow = evalCase(aaNarrow);

  assert.ok(base.formants[0] && base.formants[1], '基準 [ɑ] で F1/F2 が検出されること');
  assert.ok(narrow.formants[0] && narrow.formants[1], '喉頭管狭め [ɑ] で F1/F2 が検出されること');

  const relF1 = Math.abs(narrow.formants[0].freq - base.formants[0].freq) / base.formants[0].freq;
  const relF2 = Math.abs(narrow.formants[1].freq - base.formants[1].freq) / base.formants[1].freq;
  assert.ok(
    relF1 <= 0.05,
    `F1 変化率 ${(relF1 * 100).toFixed(2)}% が ±5% 以内であること (${base.formants[0].freq.toFixed(1)} → ${narrow.formants[0].freq.toFixed(1)} Hz)`
  );
  assert.ok(
    relF2 <= 0.05,
    `F2 変化率 ${(relF2 * 100).toFixed(2)}% が ±5% 以内であること (${base.formants[1].freq.toFixed(1)} → ${narrow.formants[1].freq.toFixed(1)} Hz)`
  );

  const spacingShrunk = Number.isFinite(base.minSpacing) && Number.isFinite(narrow.minSpacing)
    && narrow.minSpacing < base.minSpacing;
  const energyIncreased = narrow.bandEnergy > base.bandEnergy * 1.25;
  assert.ok(
    spacingShrunk || energyIncreased,
    `2-4 kHz 帯ピーク間隔縮小 (${base.minSpacing.toFixed(0)} → ${narrow.minSpacing.toFixed(0)} Hz) または 2.5-3.5 kHz エネルギー増 (${base.bandEnergy.toFixed(2)} → ${narrow.bandEnergy.toFixed(2)}) があること`
  );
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
