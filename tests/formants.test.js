import test from 'node:test';
import assert from 'node:assert/strict';

import { extractFormants } from '../js/formants.js';
import { computeVocalTract } from '../js/articulator.js';
import { computeTransferFunction } from '../js/acoustics.js';
import { FALLBACK_PRESETS } from '../js/presets.js';
import { computeFormantSensitivities, recommendAdjustments } from '../js/sensitivity.js';
import { rosenbergPulse, computeGlottalHarmonics, freqToNoteLabel } from '../js/glottalSource.js';

test('合成マルチ極スペクトルから放物線補間で F1〜F4 と帯域幅を高精度に抽出できる', () => {
  const trueFormants = [
    { f: 503.7, bw: 55 },
    { f: 1486.2, bw: 80 },
    { f: 2512.8, bw: 110 },
    { f: 3494.4, bw: 130 },
  ];

  const df = 10;
  const count = 501; // 0..5000 Hz
  const freqs = new Float64Array(count);
  const mags = new Float64Array(count);

  for (let i = 0; i < count; i++) {
    const f = i * df;
    freqs[i] = f;
    // 全極伝達関数 ∏ (f_k^2 / sqrt((f^2 - f_k^2)^2 + (f * bw_k)^2))
    let mag = 1;
    for (const p of trueFormants) {
      const dr = p.f * p.f - f * f;
      const di = f * p.bw;
      mag *= (p.f * p.f) / Math.hypot(dr, di);
    }
    mags[i] = mag;
  }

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
    const fm = extractFormants(tf.freqs, tf.huMag, { maxFormants: 3 });
    assert.ok(fm.length >= 2, `${id} で F1/F2 が検出されること`);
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

test('感度計算と目標母音への調整提案が上位2件の日本語指示を返す', () => {
  const params = FALLBACK_PRESETS.male.ja_a;
  const tract = computeVocalTract(params, 'male');
  const tf = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: true,
    fMin: 0,
    fMax: 4000,
    df: 10,
  });
  const fm = extractFormants(tf.freqs, tf.huMag, { maxFormants: 3 });
  assert.ok(fm.length >= 2);

  const cur = { f1: fm[0].freq, f2: fm[1].freq };
  const sens = computeFormantSensitivities(params, 'male', cur);
  assert.equal(sens.length, 8);

  // [i] を目標にした場合、上位2件の提案が返る
  const rec = recommendAdjustments(cur, { f1: 270, f2: 2290 }, sens);
  assert.equal(rec.isClose, false);
  assert.equal(rec.suggestions.length, 2);
  for (const s of rec.suggestions) {
    assert.ok(typeof s.instruction === 'string' && s.instruction.length > 0);
  }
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
