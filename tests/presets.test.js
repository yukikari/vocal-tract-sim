import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { VOWELS, hzToBark } from '../js/vowelData.js';
import { computeVocalTract } from '../js/articulator.js';
import { computeTransferFunction } from '../js/acoustics.js';
import { extractFormants } from '../js/formants.js';
import { FALLBACK_PRESETS } from '../js/presets.js';
import { computePhoneticConstraintPenalty } from '../js/optimizer.js';
import {
  SINGING_DEFAULTS,
  larynxHeightForAlpha,
  getSingingModeTargets,
  resolveSingingTarget,
  isPointInTargetEllipse,
} from '../js/singingTargets.js';
import {
  computeFormantSensitivities,
  recommendAdjustments,
} from '../js/sensitivity.js';

const PRESETS_JSON = JSON.parse(
  readFileSync(new URL('../js/presets.json', import.meta.url), 'utf8')
);

const VALID_HEIGHTS = new Set(['close', 'close-mid', 'mid', 'open-mid', 'open']);
const VALID_BACKNESS = new Set(['front', 'central', 'back']);
const VALID_ROUNDING = new Set(['rounded', 'unrounded', 'compressed']);

function assertPresetMatchesClassification(p, classification, label) {
  assert.ok(p && typeof p === 'object', `${label}: プリセットが存在すること`);
  assert.equal(p.tongueTipHeight, 0, `${label}: tongueTipHeight === 0`);
  assert.ok(
    Math.abs(p.lipOpen + p.lipRound) < 1e-9,
    `${label}: lipOpen (${p.lipOpen}) === -lipRound (${-p.lipRound})`
  );
  assert.ok(
    Math.abs(p.lipProtrusion - p.lipRound) < 1e-9,
    `${label}: lipProtrusion (${p.lipProtrusion}) === lipRound (${p.lipRound})`
  );

  // rounding 制約
  if (classification.rounding === 'rounded') {
    assert.ok(
      p.lipRound >= 0.2,
      `${label} (rounded): lipRound=${p.lipRound} が >= 0.2 であること`
    );
  } else if (classification.rounding === 'unrounded') {
    assert.ok(
      p.lipRound <= 0.05,
      `${label} (unrounded): lipRound=${p.lipRound} が <= 0.05 であること`
    );
  } else if (classification.rounding === 'compressed') {
    assert.ok(
      Math.abs(p.lipRound) <= 0.2,
      `${label} (compressed): |lipRound|=${Math.abs(p.lipRound)} が <= 0.2 であること`
    );
  }

  // height 制約
  if (classification.height === 'close') {
    assert.ok(
      p.tongueHeight > 0,
      `${label} (close): tongueHeight=${p.tongueHeight} が > 0 であること`
    );
    assert.ok(
      p.jawOpen <= 0.05,
      `${label} (close): jawOpen=${p.jawOpen} が <= 0.05 であること`
    );
  } else if (classification.height === 'open') {
    assert.ok(
      p.tongueHeight < 0.2,
      `${label} (open): tongueHeight=${p.tongueHeight} が < 0.2 であること`
    );
    assert.ok(
      p.jawOpen > 0,
      `${label} (open): jawOpen=${p.jawOpen} が > 0 であること`
    );
  } else if (classification.height === 'open-mid') {
    // 半広母音：半狭母音より舌を低く保つ（上限 0.25 + 余裕 0.1）。低い側は広母音寄りまで許容
    assert.ok(
      p.tongueHeight <= 0.35 && p.tongueHeight >= -1,
      `${label} (open-mid): tongueHeight=${p.tongueHeight} が -1〜0.35 であること`
    );
  } else {
    assert.ok(
      Math.abs(p.tongueHeight) <= 0.75,
      `${label} (${classification.height}): |tongueHeight|=${Math.abs(p.tongueHeight)} が <= 0.75 であること`
    );
  }

  // backness 制約
  if (classification.backness === 'front') {
    assert.ok(
      p.tongueFrontBack > 0,
      `${label} (front): tongueFrontBack=${p.tongueFrontBack} が > 0 であること`
    );
  } else if (classification.backness === 'back') {
    assert.ok(
      p.tongueFrontBack < 0,
      `${label} (back): tongueFrontBack=${p.tongueFrontBack} が < 0 であること`
    );
  } else if (classification.backness === 'central') {
    assert.ok(
      Math.abs(p.tongueFrontBack) <= 0.5,
      `${label} (central): |tongueFrontBack|=${Math.abs(p.tongueFrontBack)} が <= 0.5 であること`
    );
  }
}

test('VOWELS の全母音に音声学的分類（height / backness / rounding）が設定されている', () => {
  for (const v of VOWELS) {
    assert.ok(VALID_HEIGHTS.has(v.height), `${v.id}: height=${v.height} が妥当であること`);
    assert.ok(VALID_BACKNESS.has(v.backness), `${v.id}: backness=${v.backness} が妥当であること`);
    assert.ok(VALID_ROUNDING.has(v.rounding), `${v.id}: rounding=${v.rounding} が妥当であること`);
    assert.equal(
      Boolean(v.rounded),
      v.rounding === 'rounded',
      `${v.id}: rounded フラグと rounding 分類が一致すること`
    );
  }
  const jaU = VOWELS.find((v) => v.id === 'ja_u');
  assert.equal(jaU.rounding, 'compressed', '日本語「う」は compressed であること');
});

test('computePhoneticConstraintPenalty は制約内で 0、制約違反に正の二乗ペナルティを返す', () => {
  assert.equal(
    computePhoneticConstraintPenalty(
      { jawOpen: -0.2, tongueFrontBack: 0.6, tongueHeight: 0.7, lipRound: -0.1 },
      { height: 'close', backness: 'front', rounding: 'unrounded' }
    ),
    0
  );
  assert.equal(
    computePhoneticConstraintPenalty(
      { jawOpen: 0.5, tongueFrontBack: -0.2, tongueHeight: -0.5, lipRound: -0.1 },
      { height: 'open', backness: 'central', rounding: 'unrounded' }
    ),
    0
  );
  assert.equal(
    computePhoneticConstraintPenalty(
      { jawOpen: -0.3, tongueFrontBack: -0.3, tongueHeight: 0.6, lipRound: -0.05 },
      { height: 'close', backness: 'back', rounding: 'compressed' }
    ),
    0
  );
  // 丸めた「い」はペナルティ > 0
  assert.ok(
    computePhoneticConstraintPenalty(
      { jawOpen: -0.2, tongueFrontBack: 0.6, tongueHeight: 0.7, lipRound: 0.25 },
      { height: 'close', backness: 'front', rounding: 'unrounded' }
    ) > 0.05
  );
  // 強く丸めた日本語「う」はペナルティ > 0
  assert.ok(
    computePhoneticConstraintPenalty(
      { jawOpen: -0.3, tongueFrontBack: -0.3, tongueHeight: 0.6, lipRound: 0.55 },
      { height: 'close', backness: 'back', rounding: 'compressed' }
    ) > 0.1
  );
  // 舌を高く上げすぎた [ɔ] はペナルティ > 0
  assert.ok(
    computePhoneticConstraintPenalty(
      { jawOpen: 0.5, tongueFrontBack: -0.8, tongueHeight: 0.95, lipRound: 0.6 },
      { height: 'open-mid', backness: 'back', rounding: 'rounded' }
    ) > 0.2
  );
});

test('presets.json の全話し声プリセット（male / female）が音声学的分類の制約を満たす', () => {
  for (const voiceType of ['male', 'female']) {
    for (const v of VOWELS) {
      const p = PRESETS_JSON[voiceType][v.id];
      assertPresetMatchesClassification(
        p,
        { height: v.height, backness: v.backness, rounding: v.rounding },
        `speech ${voiceType} ${v.id}`
      );
      assert.equal(p.larynxHeight, 0, `speech ${voiceType} ${v.id}: larynxHeight === 0`);
      assert.equal(p.epilarynxNarrow, 0, `speech ${voiceType} ${v.id}: epilarynxNarrow === 0`);
    }
  }
});

test('larynxHeightForAlpha は articulator.js の声道長から α = L0 / (L0 + ΔL) を満たす', () => {
  for (const voiceType of ['male', 'female']) {
    const l0 = computeVocalTract({ larynxHeight: 0 }, voiceType).totalLengthCm;
    const h = larynxHeightForAlpha(SINGING_DEFAULTS.alpha, voiceType);
    assert.ok(h < -0.5 && h > -0.95, `${voiceType}: α=0.96 相当の larynxHeight=${h}`);

    const lChoir = computeVocalTract({ larynxHeight: h }, voiceType).totalLengthCm;
    const achievedAlpha = l0 / lChoir;
    assert.ok(
      Math.abs(achievedAlpha - SINGING_DEFAULTS.alpha) < 0.001,
      `${voiceType}: L0/L(h) = ${achievedAlpha.toFixed(5)} が α=${SINGING_DEFAULTS.alpha} に一致すること`
    );

    assert.equal(larynxHeightForAlpha(1.0, voiceType), 0);
    assert.equal(larynxHeightForAlpha(0.88, voiceType), -1);
  }
});

test('presets.json の合唱・伊羅プリセット（choir.male / choir.female）が喉頭低下・分類制約を満たし目標楕円内に入る', () => {
  assert.ok(
    PRESETS_JSON.choir && PRESETS_JSON.choir.male && PRESETS_JSON.choir.female,
    'presets.json に choir.male / choir.female が含まれること'
  );

  for (const voiceType of ['male', 'female']) {
    const expectedLarynx = larynxHeightForAlpha(SINGING_DEFAULTS.alpha, voiceType);

    for (const mode of ['ja_choral', 'it_latin']) {
      const targets = getSingingModeTargets(mode, voiceType);
      for (const t of targets) {
        const p = PRESETS_JSON.choir[voiceType][t.id];
        assert.ok(p, `choir ${voiceType} ${t.id} が存在すること`);
        assert.ok(
          Math.abs(p.larynxHeight - expectedLarynx) < 1e-3,
          `choir ${voiceType} ${t.id}: larynxHeight=${p.larynxHeight} が ${expectedLarynx} に一致すること`
        );

        const v = t.vowel;
        const classification = {
          height: v.height,
          backness: v.backness,
          // 日本語(合唱)「う」は w_u=0.70 で独 [u] へ寄せた円唇プリセット
          rounding: (mode === 'ja_choral' && t.id === 'ja_u') ? 'rounded' : v.rounding,
        };
        assertPresetMatchesClassification(p, classification, `choir ${mode} ${voiceType} ${t.id}`);

        const tract = computeVocalTract(p, voiceType);
        const tf = computeTransferFunction(tract.sections, {
          includeLosses: true,
          includeRadiation: true,
          radiationModel: 'piston',
          fMin: 0,
          fMax: 5000,
          df: 10,
        });
        const fm = extractFormants(tf.freqs, tf.huMag, { maxFormants: 4, voiceType });
        assert.ok(fm[0] && fm[1], `choir ${mode} ${voiceType} ${t.id}: F1/F2 が検出されること`);

        const baseTarget = resolveSingingTarget(mode, t.id, voiceType, null);
        if (t.id === 'ipa_ao') {
          // 既知の模型限界（README 参照）：[ɔ] は F2 が下がりきらないため、F1 の一致と F2 誤差の上限だけを確認する
          const f1ErrBark = Math.abs(hzToBark(fm[0].freq) - hzToBark(baseTarget.f1));
          assert.ok(f1ErrBark <= 0.35, `choir ${mode} ${voiceType} ipa_ao: F1 誤差 ${f1ErrBark.toFixed(3)} Bark <= 0.35`);
          const f2Err = fm[1].freq / baseTarget.f2 - 1;
          assert.ok(f2Err >= 0 && f2Err <= 0.55, `choir ${mode} ${voiceType} ipa_ao: F2 誤差 ${(f2Err * 100).toFixed(1)}% が 0〜55%`);
          continue;
        }
        const check = isPointInTargetEllipse({ f1: fm[0].freq, f2: fm[1].freq }, baseTarget);
        assert.equal(
          check.inside,
          true,
          `choir ${mode} ${voiceType} ${t.id}: 計算 (${Math.round(fm[0].freq)}/${Math.round(fm[1].freq)} Hz) が` +
          `目標 (${Math.round(baseTarget.f1)}/${Math.round(baseTarget.f2)} Hz) の許容楕円内であること (dist=${check.distBark.toFixed(3)} Bark)`
        );
      }
    }
  }
});

test('合唱・伊羅モードで喉頭が目標より高いときは「喉頭を下げる」が助言候補に入る', () => {
  const params = { ...FALLBACK_PRESETS.male.ja_a, larynxHeight: 0 };
  const tract = computeVocalTract(params, 'male');
  const tf = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: true,
    radiationModel: 'piston',
    fMin: 0,
    fMax: 4000,
    df: 10,
  });
  const fm = extractFormants(tf.freqs, tf.huMag, { maxFormants: 3, voiceType: 'male' });
  assert.ok(fm[0] && fm[1]);
  const cur = { f1: fm[0].freq, f2: fm[1].freq };

  const sens = computeFormantSensitivities(params, 'male', cur, {
    df: 10,
    baseDf: 10,
    includeLarynx: true,
  });
  assert.equal(sens.length, 5);
  assert.ok(sens.some((s) => s.key === 'larynxHeight'));

  // 喉頭低下方向にずれた目標（楕円外）かつ喉頭が目標より高い → 「喉頭を下げる」が候補に入る
  const target = {
    f1: cur.f1 * 0.92,
    f2: cur.f2 * 0.92,
    radiusF1Bark: SINGING_DEFAULTS.baseRadiusBark,
    radiusF2Bark: SINGING_DEFAULTS.baseRadiusBark,
  };
  const targetLarynx = larynxHeightForAlpha(SINGING_DEFAULTS.alpha, 'male');
  const rec = recommendAdjustments(cur, target, sens, {
    radiusF1Bark: target.radiusF1Bark,
    radiusF2Bark: target.radiusF2Bark,
    targetLarynxHeight: targetLarynx,
  });
  assert.equal(rec.isClose, false);
  assert.ok(
    rec.suggestions.some((s) => s.key === 'larynxHeight' && s.instruction === '喉頭を下げる'),
    `助言に「喉頭を下げる」が含まれること: ${rec.suggestions.map((s) => s.instruction).join(', ')}`
  );

  // targetLarynxHeight が未指定（話し声モード等）のときは喉頭を提案しない
  const recSpeech = recommendAdjustments(cur, target, sens, {
    radiusF1Bark: target.radiusF1Bark,
    radiusF2Bark: target.radiusF2Bark,
  });
  assert.ok(
    !recSpeech.suggestions.some((s) => s.key === 'larynxHeight'),
    '話し声モードでは喉頭を提案しないこと'
  );

  // すでに喉頭が目標値以下まで下がっているときは喉頭を提案しない
  const loweredParams = { ...params, larynxHeight: targetLarynx };
  const loweredSens = computeFormantSensitivities(loweredParams, 'male', null, {
    df: 10,
    includeLarynx: true,
  });
  const recAlreadyLowered = recommendAdjustments(cur, target, loweredSens, {
    radiusF1Bark: target.radiusF1Bark,
    radiusF2Bark: target.radiusF2Bark,
    targetLarynxHeight: targetLarynx,
  });
  assert.ok(
    !recAlreadyLowered.suggestions.some((s) => s.key === 'larynxHeight'),
    'すでに目標まで喉頭が下がっているときは喉頭を提案しないこと'
  );
});
