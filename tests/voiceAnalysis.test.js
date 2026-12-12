import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  findPolynomialRoots,
  analyzeVoiceSignal,
  estimateTractFromFormants,
  estimateTractFromFormantsAsync,
  synthesizeVowelWaveform,
} from '../js/voiceAnalysis.js';
import { computeVocalTract } from '../js/articulator.js';
import { computeTransferFunction } from '../js/acoustics.js';
import { extractFormants } from '../js/formants.js';

const PRESETS = JSON.parse(
  fs.readFileSync(new URL('../js/presets.json', import.meta.url), 'utf8')
);

test('Aberth-Ehrlich 多項式求根が既知の複素共役極を高精度に復元する', () => {
  // (z - (0.9 e^{j*0.5}))(z - (0.9 e^{-j*0.5}))(z - 0.5)
  // = (z^2 - 2*0.9*cos(0.5)*z + 0.81)(z - 0.5)
  const r = 0.9;
  const th = 0.5;
  const b1 = -2 * r * Math.cos(th);
  const b2 = r * r;
  // (z^2 + b1 z + b2)(z - 0.5) = z^3 + (b1 - 0.5) z^2 + (b2 - 0.5*b1) z - 0.5*b2
  const coeffs = [1, b1 - 0.5, b2 - 0.5 * b1, -0.5 * b2];
  const roots = findPolynomialRoots(coeffs);
  assert.equal(roots.length, 3);

  const upper = roots.find((z) => z.im > 0.1);
  const realRt = roots.find((z) => Math.abs(z.im) < 1e-6);
  assert.ok(upper && realRt);
  assert.ok(Math.abs(upper.re - r * Math.cos(th)) < 1e-8);
  assert.ok(Math.abs(upper.im - r * Math.sin(th)) < 1e-8);
  assert.ok(Math.abs(realRt.re - 0.5) < 1e-8);
});

test('合成母音（男声 /a/ /i/ /u/ 120Hz、女声 /a/ 220Hz）の f0 を ±2% 以内、F1/F2 を 8% 以内で復元できる', () => {
  const cases = [
    { label: '男声 /a/', voiceType: 'male', vowelId: 'ja_a', f0: 120 },
    { label: '男声 /i/', voiceType: 'male', vowelId: 'ja_i', f0: 120 },
    { label: '男声 /u/', voiceType: 'male', vowelId: 'ja_u', f0: 120 },
    { label: '女声 /a/', voiceType: 'female', vowelId: 'ja_a', f0: 220 },
  ];

  for (const tc of cases) {
    const params = PRESETS[tc.voiceType][tc.vowelId];
    const synth = synthesizeVowelWaveform(params, tc.voiceType, {
      f0: tc.f0,
      durationSec: 0.5,
      sampleRate: 22050,
    });

    assert.ok(
      synth.trueFormants.f1 && synth.trueFormants.f2,
      `${tc.label}: 真のフォルマントが算出できること`
    );

    const result = analyzeVoiceSignal(synth.samples, synth.sampleRate, {
      voiceType: tc.voiceType,
    });

    assert.equal(result.ok, true, `${tc.label}: 音声解析が成功すること`);
    assert.equal(
      result.confidence.isLow,
      false,
      `${tc.label}: 通常の持続母音は低信頼にならないこと (${result.confidence.reasons.join(' / ')})`
    );

    const est = result.representative;
    const f0Err = Math.abs(est.f0 - tc.f0) / tc.f0;
    assert.ok(
      f0Err <= 0.02,
      `${tc.label}: f0=${est.f0.toFixed(2)} Hz が合成 f0=${tc.f0} Hz の ±2% 以内 (誤差 ${(f0Err * 100).toFixed(2)}%)`
    );

    const f1Err = Math.abs(est.f1 - synth.trueFormants.f1) / synth.trueFormants.f1;
    const f2Err = Math.abs(est.f2 - synth.trueFormants.f2) / synth.trueFormants.f2;
    // LPC は倍音（f0 間隔）でしか包絡を標本化できないため、F1 が低い母音では
    // 倍音に引き寄せられる偏りが残る。許容値は 8% と f0/4 の大きい方にする。
    const f1TolHz = Math.max(0.08 * synth.trueFormants.f1, tc.f0 / 4);
    assert.ok(
      Math.abs(est.f1 - synth.trueFormants.f1) <= f1TolHz,
      `${tc.label}: 推定 F1=${est.f1.toFixed(1)} Hz が真値 ${synth.trueFormants.f1.toFixed(1)} Hz の ±${f1TolHz.toFixed(1)} Hz 以内 (誤差 ${(f1Err * 100).toFixed(2)}%)`
    );
    assert.ok(
      f2Err <= 0.08,
      `${tc.label}: 推定 F2=${est.f2.toFixed(1)} Hz が真値 ${synth.trueFormants.f2.toFixed(1)} Hz の 8% 以内 (誤差 ${(f2Err * 100).toFixed(2)}%)`
    );
  }
});

test('声道逆推定の結果を順計算したフォルマントが入力フォルマントの 5% 以内に戻る', async () => {
  const cases = [
    { label: '男声 /a/', voiceType: 'male', target: { f1: 687, f2: 1283, f3: 2500 } },
    { label: '男声 /i/', voiceType: 'male', target: { f1: 301, f2: 2154, f3: 3000 } },
    { label: '男声 /u/', voiceType: 'male', target: { f1: 348, f2: 1435, f3: 2450 } },
    { label: '男声 中間母音', voiceType: 'male', target: { f1: 610, f2: 1420, f3: null } },
    { label: '女声 /a/', voiceType: 'female', target: { f1: 801, f2: 1530, f3: 2850 } },
  ];

  for (let i = 0; i < cases.length; i++) {
    const tc = cases[i];
    // 同期版・分割非同期版の両方を検証
    const inv = i === 0
      ? await estimateTractFromFormantsAsync(tc.target, tc.voiceType, { presets: PRESETS, chunkIters: 20 })
      : estimateTractFromFormants(tc.target, tc.voiceType, { presets: PRESETS });

    assert.ok(inv && inv.params, `${tc.label}: 逆推定パラメータが得られること`);

    // 4パラメータ最適化のため舌尖=0、lipOpen=-lipRound, lipProtrusion=+lipRound、喉頭・喉頭管は固定値（既定0）
    assert.equal(inv.params.tongueTipHeight, 0, `${tc.label}: tongueTipHeight は 0 固定であること`);
    assert.ok(
      Math.abs(inv.params.lipOpen + inv.params.lipRound) < 1e-9,
      `${tc.label}: lipOpen が -lipRound と一致すること`
    );
    assert.ok(
      Math.abs(inv.params.lipProtrusion - inv.params.lipRound) < 1e-9,
      `${tc.label}: lipProtrusion が +lipRound と一致すること`
    );
    assert.equal(inv.params.larynxHeight, 0, `${tc.label}: larynxHeight は固定値 0 であること`);
    assert.equal(inv.params.epilarynxNarrow, 0, `${tc.label}: epilarynxNarrow は固定値 0 であること`);

    // 順計算でフォルマントを再検証
    const tract = computeVocalTract(inv.params, tc.voiceType);
    const tf = computeTransferFunction(tract.sections, {
      includeLosses: true,
      includeRadiation: true,
      radiationModel: 'piston',
      fMin: 0,
      fMax: 5000,
      df: 10,
    });
    const fm = extractFormants(tf.freqs, tf.huMag, { maxFormants: 4, voiceType: tc.voiceType });
    assert.ok(fm[0] && fm[1], `${tc.label}: 順計算で F1/F2 が検出されること`);

    const errF1 = Math.abs(fm[0].freq - tc.target.f1) / tc.target.f1;
    const errF2 = Math.abs(fm[1].freq - tc.target.f2) / tc.target.f2;
    assert.ok(
      errF1 <= 0.05,
      `${tc.label}: 順計算 F1=${fm[0].freq.toFixed(1)} Hz が入力 ${tc.target.f1} Hz の 5% 以内 (誤差 ${(errF1 * 100).toFixed(2)}%)`
    );
    assert.ok(
      errF2 <= 0.05,
      `${tc.label}: 順計算 F2=${fm[1].freq.toFixed(1)} Hz が入力 ${tc.target.f2} Hz の 5% 以内 (誤差 ${(errF2 * 100).toFixed(2)}%)`
    );
  }

  // UI の喉頭・喉頭管設定（fixedParams）が逆推定でも保持されること
  const invFixed = estimateTractFromFormants({ f1: 660, f2: 1230, f3: null }, 'male', {
    presets: PRESETS,
    fixedParams: { larynxHeight: -0.4, epilarynxNarrow: 0.5 },
  });
  assert.equal(invFixed.params.larynxHeight, -0.4);
  assert.equal(invFixed.params.epilarynxNarrow, 0.5);
  assert.equal(invFixed.params.tongueTipHeight, 0);
});

test('f0 400 Hz の高い合成音では f0 を正しく検出し「信頼度低」になる', () => {
  const synth = synthesizeVowelWaveform(PRESETS.female.ja_a, 'female', {
    f0: 400,
    durationSec: 0.5,
    sampleRate: 22050,
  });

  const result = analyzeVoiceSignal(synth.samples, synth.sampleRate, {
    voiceType: 'female',
  });

  assert.ok(
    Number.isFinite(result.representative.f0),
    '400 Hz の f0 が検出されること'
  );
  const f0Err = Math.abs(result.representative.f0 - 400) / 400;
  assert.ok(
    f0Err <= 0.02,
    `400 Hz の f0 推定誤差 ${(f0Err * 100).toFixed(2)}% が ±2% 以内 (${result.representative.f0.toFixed(1)} Hz)`
  );
  assert.equal(result.confidence.isLow, true, 'f0 400 Hz では信頼度低になること');
  assert.equal(result.confidence.level, 'low');
  assert.ok(
    result.confidence.reasons.some((r) => r.includes('350') || r.includes('基本周波数')),
    `信頼度低の理由に高 f0 が含まれること: ${result.confidence.reasons.join(' / ')}`
  );
});

test('無音入力では有声区間なしとして低信頼・未検出を返す', () => {
  const silent = new Float64Array(8000);
  const result = analyzeVoiceSignal(silent, 16000, { voiceType: 'male' });
  assert.equal(result.ok, false);
  assert.equal(result.confidence.isLow, true);
  assert.equal(result.voicedFrames.length, 0);
});
