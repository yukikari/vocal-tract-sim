import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LF_RD_MIN,
  LF_RD_MAX,
  LF_RD_DEFAULT,
  clampRd,
  rdToLfTiming,
  solveLfParameters,
  lfFlowDerivative,
  sampleLfDerivativeWave,
  rosenbergPulse,
  computeGlottalHarmonics,
  clearGlottalHarmonicsCache,
} from '../js/glottalSource.js';

test('Rd = 0.3, 1.0, 2.7 のそれぞれで LF 波形 E(t) の積分・境界値・時刻条件を満たす', () => {
  for (const rd of [0.3, 1.0, 2.7]) {
    const sampled = sampleLfDerivativeWave(rd, 2048);
    assert.ok(sampled && sampled.params && sampled.params.converged, `Rd=${rd} で収束すること`);

    const { params, wave } = sampled;
    assert.ok(
      params.tp > 0 && params.tp < params.te && params.te < 1,
      `Rd=${rd}: 0 < tp (${params.tp}) < te (${params.te}) < 1 を満たすこと`
    );
    assert.ok(
      params.ta > 0 && params.te + params.ta <= 1,
      `Rd=${rd}: ta (${params.ta}) > 0 かつ te + ta (${params.te + params.ta}) <= 1 を満たすこと`
    );

    const eAtTe = lfFlowDerivative(params.te, params);
    assert.ok(
      Math.abs(eAtTe + 1) < 1e-6,
      `Rd=${rd}: E(te) = ${eAtTe} が -1 に一致すること`
    );

    const eAfterTe = lfFlowDerivative(params.te + 1e-9, params);
    assert.ok(
      Math.abs(eAfterTe + 1) < 1e-4,
      `Rd=${rd}: E(te+) = ${eAfterTe} が -1 に連続接続すること`
    );

    let sum = 0;
    let maxAbs = 0;
    for (let m = 0; m < wave.length; m++) {
      const v = wave[m];
      assert.ok(Number.isFinite(v), `Rd=${rd}: wave[${m}] が有限値であること`);
      sum += v;
      const av = Math.abs(v);
      if (av > maxAbs) maxAbs = av;
    }
    const integral = sum / wave.length;
    assert.ok(maxAbs >= 0.9, `Rd=${rd}: max|E| (${maxAbs}) >= 0.9`);
    assert.ok(
      Math.abs(integral) < 1e-3 * maxAbs,
      `Rd=${rd}: |∫E| = ${Math.abs(integral)} が 1e-3 * max|E| (${1e-3 * maxAbs}) 未満であること`
    );
  }
});

test('Rd が大きいほど高い倍音が弱い（k=10 と k=1 の比 dB が Rd=0.3 > Rd=1.0 > Rd=2.7）', () => {
  const ratioDbFor = (rd) => {
    const h = computeGlottalHarmonics(20, { rd, spectralTiltDbPerOct: 0 });
    const mag1 = Math.hypot(h.real[1], h.imag[1]);
    const mag10 = Math.hypot(h.real[10], h.imag[10]);
    assert.ok(mag1 > 0 && mag10 > 0, `Rd=${rd}: k=1 (${mag1}), k=10 (${mag10}) が正であること`);
    return 20 * Math.log10(mag10 / mag1);
  };

  const db03 = ratioDbFor(0.3);
  const db10 = ratioDbFor(1.0);
  const db27 = ratioDbFor(2.7);

  assert.ok(
    db03 > db10 && db10 > db27,
    `k=10/k=1 比 [dB] が Rd=0.3 (${db03.toFixed(2)}) > Rd=1.0 (${db10.toFixed(2)}) > Rd=2.7 (${db27.toFixed(2)}) の順であること`
  );
});

test('開放率 Oq = te + ta（近似）が Rd とともに増加し、範囲外の Rd は安全にクランプされる', () => {
  const rds = [0.3, 0.7, 1.0, 1.5, 2.0, 2.7];
  const oqs = rds.map((rd) => {
    const timing = rdToLfTiming(rd);
    assert.ok(timing.tp < timing.te && timing.te < 1);
    assert.ok(timing.te + timing.ta <= 1);
    return timing.te + timing.ta;
  });

  for (let i = 1; i < oqs.length; i++) {
    assert.ok(
      oqs[i] > oqs[i - 1],
      `Rd=${rds[i]} の Oq (${oqs[i].toFixed(4)}) が Rd=${rds[i - 1]} (${oqs[i - 1].toFixed(4)}) より大きいこと`
    );
  }

  assert.equal(clampRd(-1), LF_RD_MIN);
  assert.equal(clampRd(0.05), LF_RD_MIN);
  assert.equal(clampRd(5.0), LF_RD_MAX);
  assert.equal(clampRd(NaN), LF_RD_DEFAULT);
});

test('computeGlottalHarmonics の戻り値の形・位相・傾斜・キャッシュ動作が正しい', () => {
  clearGlottalHarmonicsCache();

  const maxH = 40;
  const h = computeGlottalHarmonics(maxH, { rd: 1.0, spectralTiltDbPerOct: 0 });
  assert.ok(h.real instanceof Float64Array, 'real が Float64Array であること');
  assert.ok(h.imag instanceof Float64Array, 'imag が Float64Array であること');
  assert.equal(h.real.length, maxH + 1);
  assert.equal(h.imag.length, maxH + 1);
  assert.equal(h.real[0], 0);
  assert.equal(h.imag[0], 0);

  for (let k = 1; k <= maxH; k++) {
    assert.ok(Number.isFinite(h.real[k]) && Number.isFinite(h.imag[k]));
  }
  assert.ok(
    Math.abs(h.real[1]) > 0 && Math.abs(h.imag[1]) > 0,
    '位相情報（実部・虚部）が保持されていること'
  );

  // フーリエ級数から流量波形 u(t) - u(0) を再構成し、位相の符号が正しいことを確認
  const params = solveLfParameters(1.0);
  const evalFlowAc = (t) => {
    let val = 0;
    for (let k = 1; k <= maxH; k++) {
      const ang = 2 * Math.PI * k * t;
      val += h.real[k] * Math.cos(ang) - h.imag[k] * Math.sin(ang);
    }
    return val;
  };
  const u0 = evalFlowAc(0);
  const uAtTp = evalFlowAc(params.tp) - u0;
  const uNearEnd = evalFlowAc(0.95) - u0;
  assert.ok(
    uAtTp > 0.05,
    `流量再構成 u(tp) = ${uAtTp.toFixed(4)} が正のピークを持つこと（U_k = E_k/(j2πk) の符号確認）`
  );
  assert.ok(
    Math.abs(uNearEnd) < 0.1 * uAtTp,
    `周期終端付近 u(0.95) = ${uNearEnd.toFixed(4)} が 0 付近に戻ること`
  );

  // スペクトル傾斜（+6 dB/oct で k=2 が約半分、k=1 は不変）
  const hTilted = computeGlottalHarmonics(maxH, { rd: 1.0, spectralTiltDbPerOct: 6 });
  const mag1Base = Math.hypot(h.real[1], h.imag[1]);
  const mag1Tilt = Math.hypot(hTilted.real[1], hTilted.imag[1]);
  assert.ok(Math.abs(mag1Tilt - mag1Base) < 1e-12, 'k=1 はスペクトル傾斜で変化しないこと');

  const mag2Base = Math.hypot(h.real[2], h.imag[2]);
  const mag2Tilt = Math.hypot(hTilted.real[2], hTilted.imag[2]);
  const expectedGain = Math.pow(10, -6 / 20);
  assert.ok(
    Math.abs(mag2Tilt / mag2Base - expectedGain) < 1e-6,
    `k=2 の減衰比 ${mag2Tilt / mag2Base} が ${expectedGain} に一致すること`
  );

  // maxHarmonic が異なれば再計算され、返却配列の変更がキャッシュを壊さないこと
  const savedRe1 = h.real[1];
  h.real[1] = 999;
  const hAgain = computeGlottalHarmonics(maxH, { rd: 1.0, spectralTiltDbPerOct: 0 });
  assert.equal(hAgain.real[1], savedRe1, '戻り値の書き換えがキャッシュに影響しないこと');

  const hSmaller = computeGlottalHarmonics(10, { rd: 1.0, spectralTiltDbPerOct: 0 });
  assert.equal(hSmaller.real.length, 11);
  assert.ok(Math.abs(hSmaller.real[1] - savedRe1) < 1e-12);

  // Rosenberg 関数もテスト・比較用として残っていること
  assert.ok(rosenbergPulse(0.3, 0.6) > 0);
  assert.equal(rosenbergPulse(0.8, 0.6), 0);
});

test('Rd=1.0 の LF タイミングが Fant (1995) の換算式の既知値と一致する', () => {
  const t = rdToLfTiming(1.0);
  assert.ok(Math.abs(t.rap - 0.038) < 1e-9, `Rap=${t.rap}`);
  assert.ok(Math.abs(t.rkp - 0.342) < 1e-9, `Rkp=${t.rkp}`);
  assert.ok(Math.abs(t.rgp - 1.0323) < 1e-3, `Rgp=${t.rgp}`);
  assert.ok(Math.abs(t.te - 0.6500) < 1e-3, `te=${t.te}`);
  // Rd の定義式 Rd = (1/0.11)·(0.5 + 1.2·Rkp)·(Rkp/(4·Rgp) + Rap) に戻ること
  const rdBack = (1 / 0.11) * (0.5 + 1.2 * t.rkp) * (t.rkp / (4 * t.rgp) + t.rap);
  assert.ok(Math.abs(rdBack - 1.0) < 1e-9, `Rd 逆算=${rdBack}`);
});
