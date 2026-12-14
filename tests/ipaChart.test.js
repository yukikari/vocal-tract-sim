import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  IPA_CLAMP_MARGIN,
  LIP_ROUND_MISMATCH_THRESHOLD,
  IPA_RBF_LIP_SCALE,
  IPA_RBF_SIGMA,
  IPA_RBF_LAMBDA,
  xFront,
  xBack,
  xCentral,
  getCanonicalIpaPosition,
  clampToIpaTrapezoid,
  getIpaTransform,
  barkToIpa,
  formantsToIpa,
  projectEllipseToIpa,
  lipRoundMismatch,
  getLipRoundMismatchMessage,
  computeIpaChartLayout,
} from '../js/ipaChart.js';
import { VOWELS, CARDINAL_VOWELS, hzToBark } from '../js/vowelData.js';
import { extractLipRound, normalizeParams } from '../js/presets.js';
import { computeVocalTract } from '../js/articulator.js';
import { computeTransferFunction } from '../js/acoustics.js';
import { extractFormants } from '../js/formants.js';

const PRESETS = JSON.parse(
  fs.readFileSync(new URL('../js/presets.json', import.meta.url), 'utf8')
);

test('IPA 台形の形状（xFront(0)=0, xFront(1)=0.5）と正準位置・クランプが正しい', () => {
  assert.equal(xFront(0), 0);
  assert.equal(xFront(1), 0.5);
  assert.equal(xFront(0.5), 0.25);
  assert.equal(xBack(0), 1);
  assert.equal(xBack(1), 1);
  assert.equal(xCentral(0), 0.5);
  assert.equal(xCentral(1), 0.75);

  // 上書き表の明示項目
  const ipaA = getCanonicalIpaPosition('ipa_a');
  assert.equal(ipaA.height, 'open');
  assert.equal(ipaA.backness, 'front');
  assert.equal(ipaA.x, 0.5);
  assert.equal(ipaA.y, 1);

  const jaA = getCanonicalIpaPosition('ja_a');
  assert.equal(jaA.x, 0.75);
  assert.equal(jaA.y, 1);

  const jaU = getCanonicalIpaPosition('ja_u');
  assert.equal(jaU.x, 0.75);
  assert.equal(jaU.y, 0);

  const jaO = getCanonicalIpaPosition('ja_o');
  assert.equal(jaO.x, 1);
  assert.ok(Math.abs(jaO.y - 1 / 3) < 1e-12);

  const jaE = getCanonicalIpaPosition('ja_e');
  assert.ok(Math.abs(jaE.x - 1 / 6) < 1e-12);
  assert.ok(Math.abs(jaE.y - 1 / 3) < 1e-12);

  const jaI = getCanonicalIpaPosition('ja_i');
  assert.equal(jaI.x, 0);
  assert.equal(jaI.y, 0);

  // 円唇の組は同じ正準座標を共有する
  const ipaI = getCanonicalIpaPosition('ipa_i');
  const ipaY = getCanonicalIpaPosition('ipa_y');
  assert.equal(ipaI.x, ipaY.x);
  assert.equal(ipaI.y, ipaY.y);
  assert.equal(ipaI.rounded, false);
  assert.equal(ipaY.rounded, true);

  // 基本母音参照系列（cv_*）がすべて台形内の正準位置を持つ
  for (const cv of CARDINAL_VOWELS) {
    const pos = getCanonicalIpaPosition(cv);
    assert.ok(pos, `${cv.id} の正準位置が得られること`);
    assert.ok(pos.y >= 0 && pos.y <= 1, `${cv.id} の y=${pos.y} が [0, 1] 内`);
    assert.ok(
      pos.x >= xFront(pos.y) - 1e-12 && pos.x <= 1 + 1e-12,
      `${cv.id} の x=${pos.x} が台形内`
    );
  }

  // 台形外のクランプ（余白 0.08）
  const inside = clampToIpaTrapezoid(0.6, 0.4);
  assert.equal(inside.clamped, false);
  assert.equal(inside.outsideTrapezoid, false);

  const inMargin = clampToIpaTrapezoid(-0.05, 0);
  assert.equal(inMargin.clamped, false);
  assert.equal(inMargin.outsideTrapezoid, true);

  const outTopLeft = clampToIpaTrapezoid(-0.5, -0.5);
  assert.equal(outTopLeft.clamped, true);
  assert.ok(Math.abs(outTopLeft.x - (-IPA_CLAMP_MARGIN)) < 1e-12);
  assert.ok(Math.abs(outTopLeft.y - (-IPA_CLAMP_MARGIN)) < 1e-12);

  const outBottomRight = clampToIpaTrapezoid(1.5, 1.5);
  assert.equal(outBottomRight.clamped, true);
  assert.ok(Math.abs(outBottomRight.x - (1 + IPA_CLAMP_MARGIN)) < 1e-12);
  assert.ok(Math.abs(outBottomRight.y - (1 + IPA_CLAMP_MARGIN)) < 1e-12);
});

test('各声種で基準母音を補正込み換算式で写した点と正準位置の距離が平均 0.08 以下・各母音 0.16 以下（楕円の歪みを抑えるため λ=0.2 で平滑化）である', () => {
  for (const voiceType of ['male', 'female']) {
    const tf = getIpaTransform(voiceType, PRESETS);
    assert.ok(tf.sampleCount >= 14, `${voiceType}: 基準母音数が十分あること (${tf.sampleCount})`);
    assert.equal(tf.centers.length, tf.sampleCount);
    assert.equal(tf.weights.length, tf.sampleCount);
    assert.equal(tf.sigma, IPA_RBF_SIGMA);
    assert.equal(tf.lambda, IPA_RBF_LAMBDA);
    assert.equal(tf.lipScale, IPA_RBF_LIP_SCALE);

    const affineTf = { ...tf, weights: [] };
    let sumDist = 0;
    let sumAffineDist = 0;
    let count = 0;
    for (const v of VOWELS) {
      const ref = v.formants && v.formants[voiceType];
      if (!ref) continue;
      const canonical = getCanonicalIpaPosition(v);
      const r = extractLipRound(PRESETS[voiceType][v.id]);
      const b1 = hzToBark(ref.f1);
      const b2 = hzToBark(ref.f2);

      const mapped = barkToIpa(b1, b2, r, tf);
      const dist = Math.hypot(mapped.x - canonical.x, mapped.y - canonical.y);
      assert.ok(
        dist <= 0.16,
        `${voiceType}/${v.id}: 基準母音の換算誤差 ${dist.toFixed(4)} <= 0.16 であること`
      );
      sumDist += dist;

      const mappedAff = barkToIpa(b1, b2, r, affineTf);
      sumAffineDist += Math.hypot(mappedAff.x - canonical.x, mappedAff.y - canonical.y);
      count++;
    }

    assert.equal(count, tf.sampleCount);
    const meanDist = sumDist / count;
    const affineMeanDist = sumAffineDist / count;
    assert.ok(Math.abs(meanDist - tf.meanError) < 1e-12);
    assert.ok(Math.abs(affineMeanDist - tf.affineMeanError) < 1e-12);
    assert.ok(
      meanDist <= 0.08,
      `${voiceType}: 基準母音の平均換算誤差 ${meanDist.toFixed(4)} <= 0.08 であること`
    );
    assert.ok(
      tf.meanError < tf.affineMeanError,
      `${voiceType}: 補正込み平均誤差 (${tf.meanError.toFixed(4)}) が一次式のみ (${tf.affineMeanError.toFixed(4)}) より小さいこと`
    );
  }
});

test('presets.json の話し声プリセットを声道計算して換算した点の高さの段と前後の順序が正しい', () => {
  for (const voiceType of ['male', 'female']) {
    const projected = [];

    for (const v of VOWELS) {
      if (!v.formants || !v.formants[voiceType]) continue;
      const rawPreset = PRESETS[voiceType][v.id];
      assert.ok(rawPreset, `${voiceType}/${v.id} のプリセットが存在すること`);
      const params = normalizeParams(rawPreset);
      const tract = computeVocalTract(params, voiceType);
      const tf = computeTransferFunction(tract.sections, {
        includeLosses: true,
        includeRadiation: true,
        radiationModel: 'piston',
        fMin: 0,
        fMax: 5000,
        df: 10,
      });
      const formants = extractFormants(tf.freqs, tf.huMag, {
        maxFormants: 3,
        voiceType,
      });
      assert.ok(
        formants[0] && formants[1],
        `${voiceType}/${v.id}: 声道計算から F1/F2 が抽出できること`
      );

      const canonical = getCanonicalIpaPosition(v);
      const pt = formantsToIpa(
        formants[0].freq,
        formants[1].freq,
        extractLipRound(params),
        voiceType,
        PRESETS
      );
      assert.ok(pt, `${voiceType}/${v.id}: IPA 座標へ換算できること`);
      projected.push({
        id: v.id,
        height: canonical.height,
        backness: canonical.backness,
        x: pt.x,
        y: pt.y,
      });
    }

    // 1. close の母音はすべて open の母音より y が小さい
    const closeVowels = projected.filter((p) => p.height === 'close');
    const openVowels = projected.filter((p) => p.height === 'open');
    assert.ok(closeVowels.length > 0 && openVowels.length > 0);
    for (const c of closeVowels) {
      for (const o of openVowels) {
        assert.ok(
          c.y < o.y,
          `${voiceType}: close(${c.id}, y=${c.y.toFixed(3)}) < open(${o.id}, y=${o.y.toFixed(3)})`
        );
      }
    }

    // 高さの段ごとの平均 y も狭→半狭→半広→広の順に単調増加
    const meanY = (h) => {
      const list = projected.filter((p) => p.height === h);
      return list.reduce((acc, p) => acc + p.y, 0) / list.length;
    };
    assert.ok(meanY('close') < meanY('close-mid'), `${voiceType}: meanY(close) < meanY(close-mid)`);
    assert.ok(meanY('close-mid') < meanY('open-mid'), `${voiceType}: meanY(close-mid) < meanY(open-mid)`);
    assert.ok(meanY('open-mid') < meanY('open'), `${voiceType}: meanY(open-mid) < meanY(open)`);

    // 2. 同じ高さの組で front は back より x が小さい（既知の限界のある [ɔ] は除外）
    for (const height of ['close', 'close-mid', 'open-mid', 'open']) {
      const fronts = projected.filter((p) => p.height === height && p.backness === 'front' && p.id !== 'ipa_ao');
      const backs = projected.filter((p) => p.height === height && p.backness === 'back' && p.id !== 'ipa_ao');
      for (const f of fronts) {
        for (const b of backs) {
          assert.ok(
            f.x < b.x,
            `${voiceType} (${height}): front(${f.id}, x=${f.x.toFixed(3)}) < back(${b.id}, x=${b.x.toFixed(3)})`
          );
        }
      }
    }
  }
});

function segmentsIntersect(a, b, c, d) {
  const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);

  if (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  ) {
    return true;
  }

  const onSeg = (p, q, r) =>
    r.x >= Math.min(p.x, q.x) - 1e-12 &&
    r.x <= Math.max(p.x, q.x) + 1e-12 &&
    r.y >= Math.min(p.y, q.y) - 1e-12 &&
    r.y <= Math.max(p.y, q.y) + 1e-12;

  if (Math.abs(d1) < 1e-12 && onSeg(a, b, c)) return true;
  if (Math.abs(d2) < 1e-12 && onSeg(a, b, d)) return true;
  if (Math.abs(d3) < 1e-12 && onSeg(c, d, a)) return true;
  if (Math.abs(d4) < 1e-12 && onSeg(c, d, b)) return true;
  return false;
}

test('一次式部分で楕円が楕円に写り、補正込みでも閉曲線で自己交差しない', () => {
  for (const voiceType of ['male', 'female']) {
    const r1 = 0.35;
    const r2 = 0.55;
    const segs = 64;
    const tf = getIpaTransform(voiceType, PRESETS);
    const affineTf = { ...tf, weights: [] };

    // 1. 補正なし（weights を空にした transform）の一次式部分で厳密な楕円に写る
    const affineEllipse = projectEllipseToIpa(500, 1500, r1, r2, 0.25, voiceType, PRESETS, segs, {
      transform: affineTf,
    });
    assert.ok(affineEllipse && affineEllipse.points.length === segs);

    // L = M * diag(r1, r2), S = L * L^T, Q = S^{-1} として (p - c)^T Q (p - c) = 1 を検証
    const [[m00, m01], [m10, m11]] = affineEllipse.linearMatrix;
    const l00 = m00 * r1;
    const l01 = m01 * r2;
    const l10 = m10 * r1;
    const l11 = m11 * r2;

    const s00 = l00 * l00 + l01 * l01;
    const s01 = l00 * l10 + l01 * l11;
    const s11 = l10 * l10 + l11 * l11;
    const detS = s00 * s11 - s01 * s01;
    assert.ok(detS > 1e-10, `${voiceType}: 写像後の楕円が退化していないこと (det=${detS})`);

    const q00 = s11 / detS;
    const q01 = -s01 / detS;
    const q11 = s00 / detS;
    assert.ok(q00 > 0 && q11 > 0 && q00 * q11 - q01 * q01 > 0, '二次形式が正定値であること');

    for (let i = 0; i < segs; i++) {
      const pt = affineEllipse.points[i];
      const dx = pt.x - affineEllipse.center.x;
      const dy = pt.y - affineEllipse.center.y;
      const quad = q00 * dx * dx + 2 * q01 * dx * dy + q11 * dy * dy;
      assert.ok(
        Math.abs(quad - 1) < 1e-10,
        `${voiceType}: 境界点 #${i} の二次形式値 ${quad} が 1 に一致すること`
      );
    }

    // 点対称性（中心に対して反対側の点の中点が中心に一致）
    const half = segs / 2;
    for (let i = 0; i < half; i++) {
      const p1 = affineEllipse.points[i];
      const p2 = affineEllipse.points[i + half];
      assert.ok(Math.abs(0.5 * (p1.x + p2.x) - affineEllipse.center.x) < 1e-10);
      assert.ok(Math.abs(0.5 * (p1.y + p2.y) - affineEllipse.center.y) < 1e-10);
    }

    // 2. 補正込みでも楕円の写像が閉曲線（隣り合う境界点距離 < 0.2）で自己交差しない
    const correctedEllipse = projectEllipseToIpa(500, 1500, r1, r2, 0.25, voiceType, PRESETS, segs);
    assert.ok(correctedEllipse && correctedEllipse.points.length === segs);
    const pts = correctedEllipse.points;

    for (let i = 0; i < segs; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % segs];
      assert.ok(Number.isFinite(a.x) && Number.isFinite(a.y));
      const stepDist = Math.hypot(b.x - a.x, b.y - a.y);
      assert.ok(
        stepDist > 0 && stepDist < 0.2,
        `${voiceType}: 隣接境界点 #${i}->#${(i + 1) % segs} の距離 ${stepDist.toFixed(4)} が (0, 0.2) 内であること`
      );
    }

    for (let i = 0; i < segs; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % segs];
      for (let j = i + 2; j < segs; j++) {
        if (i === 0 && j === segs - 1) continue;
        const c = pts[j];
        const d = pts[(j + 1) % segs];
        assert.equal(
          segmentsIntersect(a, b, c, d),
          false,
          `${voiceType}: 辺 #${i} と辺 #${j} が自己交差しないこと`
        );
      }
    }
  }
});

test('基準母音から十分離れた点（4 Bark 以上）では補正込みと一次式の差が 0.01 未満である', () => {
  const farQueries = [
    { b1: 12.2, b2: 10.0, r: 0 },
    { b1: 5.0, b2: 3.0, r: 0 },
    { b1: 13.0, b2: 18.0, r: 0 },
  ];

  for (const voiceType of ['male', 'female']) {
    const tf = getIpaTransform(voiceType, PRESETS);
    const affineTf = { ...tf, weights: [] };

    for (const q of farQueries) {
      let minDist = Infinity;
      for (const c of tf.centers) {
        const d = Math.hypot(q.b1 - c[0], q.b2 - c[1], tf.lipScale * q.r - c[2]);
        if (d < minDist) minDist = d;
      }
      assert.ok(
        minDist >= 4.0,
        `${voiceType}: 検証点 (${q.b1}, ${q.b2}, r=${q.r}) が全基準母音から 4 Bark 以上離れていること (minDist=${minDist.toFixed(2)})`
      );

      const withRbf = barkToIpa(q.b1, q.b2, q.r, tf);
      const affineOnly = barkToIpa(q.b1, q.b2, q.r, affineTf);
      const diff = Math.hypot(withRbf.x - affineOnly.x, withRbf.y - affineOnly.y);
      assert.ok(
        diff < 0.01,
        `${voiceType}: 遠方点 (${q.b1}, ${q.b2}, r=${q.r}) での補正量 ${diff.toFixed(6)} < 0.01 であること`
      );
    }
  }
});

test('lipRoundMismatch と助言文生成がしきい値 0.35 と向きを正しく判定する', () => {
  assert.equal(LIP_ROUND_MISMATCH_THRESHOLD, 0.35);

  // 一致・しきい値以内・ちょうど境界（浮動小数点誤差を含む 0.3 vs 0.65 も含む）
  for (const [cur, tgt] of [
    [0, 0],
    [0.7, 0.7],
    [0, 0.34],
    [0, 0.35],
    [0.35, 0],
    [0.3, 0.65],
    [-0.2, 0.15],
  ]) {
    const res = lipRoundMismatch(cur, tgt);
    assert.equal(res.mismatch, false, `(${cur}, ${tgt}) は不一致にならないこと`);
    assert.equal(res.direction, null);
    assert.equal(getLipRoundMismatchMessage(cur, tgt), null);
  }

  // 目標より丸めが足りない（current < target → more / もっと丸める）
  for (const [cur, tgt] of [
    [0, 0.36],
    [0.02, 0.85],
    [-0.4, 0.2],
  ]) {
    const res = lipRoundMismatch(cur, tgt);
    assert.equal(res.mismatch, true, `(${cur}, ${tgt}) は不一致であること`);
    assert.equal(res.direction, 'more');
    assert.equal(
      getLipRoundMismatchMessage(cur, tgt),
      '唇の丸めが目標と違います（もっと丸める）'
    );
  }

  // 目標より丸めが強い（current > target → less / 丸めを緩める）
  for (const [cur, tgt] of [
    [0.36, 0],
    [0.7, 0.1],
    [0.2, -0.4],
  ]) {
    const res = lipRoundMismatch(cur, tgt);
    assert.equal(res.mismatch, true, `(${cur}, ${tgt}) は不一致であること`);
    assert.equal(res.direction, 'less');
    assert.equal(
      getLipRoundMismatchMessage(cur, tgt),
      '唇の丸めが目標と違います（丸めを緩める）'
    );
  }

  // カスタムしきい値
  assert.equal(lipRoundMismatch(0, 0.2, 0.2).mismatch, false);
  assert.deepEqual(
    {
      mismatch: lipRoundMismatch(0, 0.21, 0.2).mismatch,
      direction: lipRoundMismatch(0, 0.21, 0.2).direction,
    },
    { mismatch: true, direction: 'more' }
  );
  assert.deepEqual(
    {
      mismatch: lipRoundMismatch(0.21, 0, 0.2).mismatch,
      direction: lipRoundMismatch(0.21, 0, 0.2).direction,
    },
    { mismatch: true, direction: 'less' }
  );

  // 非有限値は不一致にしない
  for (const [cur, tgt] of [
    [null, 0.5],
    [0.5, undefined],
    [NaN, 0],
    [0, Infinity],
  ]) {
    const res = lipRoundMismatch(cur, tgt);
    assert.equal(res.mismatch, false);
    assert.equal(res.direction, null);
    assert.equal(getLipRoundMismatchMessage(cur, tgt), null);
  }
});

test('computeIpaChartLayout がスマホ幅（390px相当）を含む各サイズで端の印・クランプ点・2倍楕円を枠内に収める', () => {
  const sizes = [
    { name: 'mobile-390', w: 360, h: 324 },
    { name: 'mobile-360', w: 330, h: 297 },
    { name: 'compact', w: 245, h: 230 },
    { name: 'desktop', w: 480, h: 340 },
  ];

  for (const { name, w, h } of sizes) {
    const layout = computeIpaChartLayout(w, h);
    const toPxX = (x) => layout.trapL + x * layout.trapW;
    const toPxY = (y) => layout.trapT + y * layout.trapH;

    // クランプ余白 0.08 の点（外周リング半径 11px 込み）が枠内かつ左ラベルに被らないこと
    assert.ok(
      toPxX(-IPA_CLAMP_MARGIN) - 11 >= layout.heightLabelX + 4,
      `${name}: 左クランプ点が高さラベルと重ならないこと`
    );
    assert.ok(
      toPxX(1 + IPA_CLAMP_MARGIN) + 11 <= layout.clipBounds.right,
      `${name}: 右クランプ点が枠内に収まること`
    );
    assert.ok(
      toPxY(-IPA_CLAMP_MARGIN) - 11 >= layout.clipBounds.top,
      `${name}: 上クランプ点が枠内に収まること`
    );
    assert.ok(
      toPxY(1 + IPA_CLAMP_MARGIN) + 11 <= layout.clipBounds.bottom,
      `${name}: 下クランプ点が枠内に収まること`
    );

    // 端の母音記号（[i]/[y] の左ずらし・[u] の右端）が収まること
    assert.ok(
      toPxX(0) - layout.pairOffset - layout.targetR >= layout.heightLabelX + 2,
      `${name}: 左端 [i] の組記号が高さラベルと重ならないこと`
    );
    assert.ok(
      toPxX(1) + layout.targetR <= layout.clipBounds.right,
      `${name}: 右端 [u] の記号が枠内に収まること`
    );

    // 高音域（最大2倍半径）の許容楕円が張り出す範囲も枠内に収まること
    assert.ok(
      toPxX(-0.15) >= layout.heightLabelX + 4,
      `${name}: 左側の大きい楕円が収まること`
    );
    assert.ok(
      toPxX(1.18) <= layout.clipBounds.right,
      `${name}: 右側 [u] の大きい楕円が収まること`
    );
    assert.ok(
      toPxY(-0.14) >= layout.clipBounds.top,
      `${name}: 上側の楕円が収まること`
    );
    assert.ok(
      toPxY(1.16) <= layout.clipBounds.bottom,
      `${name}: 下側の楕円が収まること`
    );
  }
});
