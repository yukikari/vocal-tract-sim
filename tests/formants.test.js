import test from 'node:test';
import assert from 'node:assert/strict';

import { extractFormants } from '../js/formants.js';
import { computeVocalTract } from '../js/articulator.js';
import { computeTransferFunction } from '../js/acoustics.js';
import { FALLBACK_PRESETS } from '../js/presets.js';
import { computeFormantSensitivities, recommendAdjustments } from '../js/sensitivity.js';
import { rosenbergPulse, computeGlottalHarmonics, freqToNoteLabel } from '../js/glottalSource.js';

function synthesizeAllPoleSpectrum(poles, df = 10, fMax = 5000) {
  const count = Math.floor(fMax / df) + 1;
  const freqs = new Float64Array(count);
  const mags = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const f = i * df;
    freqs[i] = f;
    let mag = 1;
    for (const p of poles) {
      const dr = p.f * p.f - f * f;
      const di = f * p.bw;
      mag *= (p.f * p.f) / Math.hypot(dr, di);
    }
    mags[i] = mag;
  }
  return { freqs, mags };
}

test('合成マルチ極スペクトルから放物線補間で F1〜F4 と帯域幅を高精度に抽出できる', () => {
  const trueFormants = [
    { f: 503.7, bw: 55 },
    { f: 1486.2, bw: 80 },
    { f: 2512.8, bw: 110 },
    { f: 3494.4, bw: 130 },
  ];

  const { freqs, mags } = synthesizeAllPoleSpectrum(trueFormants, 10, 5000);
  const detected = extractFormants(freqs, mags, { maxFormants: 4 });
  assert.equal(detected.length, 4);

  for (let i = 0; i < 4; i++) {
    const errHz = Math.abs(detected[i].freq - trueFormants[i].f);
    assert.ok(
      errHz < trueFormants[i].f * 0.01,
      `F${i + 1}: 検出 ${detected[i].freq.toFixed(2)} Hz vs 真値 ${trueFormants[i].f} Hz (誤差 ${errHz.toFixed(2)} Hz)`
    );
    assert.ok(
      detected[i].bandwidth > 20 && detected[i].bandwidth < 250,
      `F${i + 1} の帯域幅推定が妥当範囲であること (${detected[i].bandwidth.toFixed(1)} Hz)`
    );
  }
});

test('F2 が肩になっても肩検出により F3 が F2 に繰り上がらず、150 Hz 未満の偽ピークも F1 にならない', () => {
  // F1=350 (BW 60), F2=650 (BW 180: F1の裾で極大にならず肩になる), F3=2400, F4=3400
  const poles = [
    { f: 350, bw: 60 },
    { f: 650, bw: 180 },
    { f: 2400, bw: 100 },
    { f: 3400, bw: 120 },
  ];
  const { freqs, mags } = synthesizeAllPoleSpectrum(poles, 10, 5000);
  // 80 Hz に偽の低周波ピークを追加（F1下限 150 Hz で除外されること）
  mags[8] *= 2.5;

  const detected = extractFormants(freqs, mags, { maxFormants: 4 });
  assert.ok(detected[0] && detected[1] && detected[2], 'F1/F2/F3 がスロット順に得られること');
  assert.ok(detected[0].freq >= 150 && Math.abs(detected[0].freq - 350) < 35, `F1=${detected[0].freq}`);
  assert.ok(Math.abs(detected[1].freq - 650) < 90, `肩F2=${detected[1].freq} が 650 Hz 付近であること`);
  assert.equal(detected[1].isShoulder, true);
  assert.ok(Math.abs(detected[2].freq - 2400) < 60, `F3=${detected[2].freq} が 2400 Hz のまま維持されること`);
});

test('前回値との連続性チェックにより F2 欠損時でも F3/F4 の番号がずれない', () => {
  const { freqs, mags } = synthesizeAllPoleSpectrum([
    { f: 350, bw: 60 },
    { f: 2400, bw: 100 },
    { f: 3400, bw: 120 },
  ], 10, 5000);

  const prev = [
    { freq: 350 },
    { freq: 750 },
    { freq: 2400 },
    { freq: 3400 },
  ];
  const detected = extractFormants(freqs, mags, { maxFormants: 4, prevFormants: prev });
  assert.ok(detected[0] && Math.abs(detected[0].freq - 350) < 20);
  assert.equal(detected[1], null, 'F2 欠損時は null のまま繰り上げないこと');
  assert.ok(detected[2] && Math.abs(detected[2].freq - 2400) < 40, 'F3 がスロット2に留まること');
  assert.ok(detected[3] && Math.abs(detected[3].freq - 3400) < 50, 'F4 がスロット3に留まること');
});

test('母音プリセット [i] / [a] / [u] のフォルマント配置が音声学的に正しい順序になる', () => {
  const getFM = (id) => {
    const tract = computeVocalTract(FALLBACK_PRESETS.male[id], 'male');
    const tf = computeTransferFunction(tract.sections, {
      includeLosses: true,
      includeRadiation: true,
      fMin: 0,
      fMax: 5000,
      df: 10,
    });
    const fm = extractFormants(tf.freqs, tf.huMag, { maxFormants: 3, voiceType: 'male' });
    assert.ok(fm[0] && fm[1], `${id} で F1/F2 が検出されること`);
    return { f1: fm[0].freq, f2: fm[1].freq };
  };

  const fmI = getFM('ipa_i');
  const fmA = getFM('ipa_aa');
  const fmU = getFM('ipa_u');

  // F1: [a/ɑ] > [i], [a/ɑ] > [u]
  assert.ok(fmA.f1 > fmI.f1 + 200, `[ɑ] F1(${fmA.f1}) > [i] F1(${fmI.f1})`);
  assert.ok(fmA.f1 > fmU.f1 + 200, `[ɑ] F1(${fmA.f1}) > [u] F1(${fmU.f1})`);

  // F2: [i] > [ɑ] > [u]（または [i] >> [u]）
  assert.ok(fmI.f2 > fmA.f2 + 500, `[i] F2(${fmI.f2}) > [ɑ] F2(${fmA.f2})`);
  assert.ok(fmI.f2 > fmU.f2 + 800, `[i] F2(${fmI.f2}) > [u] F2(${fmU.f2})`);
});

test('感度計算は基準値と摂動値で同じ df を使い、目標母音への調整提案が上位2件を返す', () => {
  const params = { ...FALLBACK_PRESETS.male.ja_a, jawOpen: 1 }; // 片側差分境界も含めて検証
  const tract = computeVocalTract(params, 'male');
  const tf = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: true,
    fMin: 0,
    fMax: 4000,
    df: 10,
  });
  const fm = extractFormants(tf.freqs, tf.huMag, { maxFormants: 3, voiceType: 'male' });
  assert.ok(fm[0] && fm[1]);

  const cur = { f1: fm[0].freq, f2: fm[1].freq };
  const sensWithBase = computeFormantSensitivities(params, 'male', cur, { df: 10, baseDf: 10 });
  const sensAutoBase = computeFormantSensitivities(params, 'male', null, { df: 10 });
  assert.equal(sensWithBase.length, 4);
  assert.equal(sensAutoBase.length, 4);
  assert.deepEqual(
    sensWithBase.map((s) => s.key),
    ['jawOpen', 'tongueFrontBack', 'tongueHeight', 'lipRound']
  );

  // 同じ df=10 なので境界パラメータでも基準値再利用と内部計算が一致する
  const jawA = sensWithBase.find((s) => s.key === 'jawOpen');
  const jawB = sensAutoBase.find((s) => s.key === 'jawOpen');
  assert.ok(Math.abs(jawA.df1PerUnit - jawB.df1PerUnit) < 1e-6);
  assert.ok(Math.abs(jawA.df2PerUnit - jawB.df2PerUnit) < 1e-6);

  // [i] を目標にした場合、上位2件の提案が返る
  const rec = recommendAdjustments(cur, { f1: 263, f2: 2171 }, sensWithBase);
  assert.equal(rec.isClose, false);
  assert.equal(rec.suggestions.length, 2);
  for (const s of rec.suggestions) {
    assert.ok(typeof s.instruction === 'string' && s.instruction.length > 0);
  }

  // 許容楕円内のときは isClose = true
  const recInside = recommendAdjustments(cur, cur, sensWithBase, { radiusF1Bark: 0.35, radiusF2Bark: 0.35 });
  assert.equal(recInside.isClose, true);
});

test('声門音源 Rosenberg パルスと音名表記の基本検証', () => {
  assert.equal(rosenbergPulse(0, 0.6), 0);
  assert.equal(rosenbergPulse(0.8, 0.6), 0);
  assert.ok(rosenbergPulse(0.39, 0.6) > 0.9);

  const h = computeGlottalHarmonics(10, { openQuotient: 0.6, spectralTiltDbPerOct: 0 });
  const mag1 = Math.hypot(h.real[1], h.imag[1]);
  const mag10 = Math.hypot(h.real[10], h.imag[10]);
  assert.ok(mag1 > mag10, '基本波振幅が高次倍音より大きいこと');

  assert.equal(freqToNoteLabel(440), 'A4');
  assert.equal(freqToNoteLabel(261.63), 'C4');
});
