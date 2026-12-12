import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SINGING_DEFAULTS,
  CHOIR_STORAGE_KEY,
  CHOIR_STORAGE_KEY_V1,
  MAX_CHOIR_HASH_LENGTH,
  VOWEL_HASH_CODES,
  smoothmax,
  computePitchAdjustedTarget,
  isPointInTargetEllipse,
  getSingingModeTargets,
  resolveSingingTarget,
  createEmptyChoirTargets,
  sanitizeChoirTargets,
  upsertChoirTarget,
  findChoirTargetConflicts,
  mergeChoirTargets,
  loadChoirTargetsFromStorage,
  saveChoirTargetsToStorage,
  encodeChoirTargetsHash,
  decodeChoirTargetsHash,
  bytesToBase64Url,
  base64UrlToBytes,
} from '../js/singingTargets.js';
import { VOWELS, getVowelById, hzToBark, barkToHz } from '../js/vowelData.js';
import { FALLBACK_PRESETS, getPresetParams, normalizeParams } from '../js/presets.js';
import { computeVocalTract } from '../js/articulator.js';
import { computeTransferFunction } from '../js/acoustics.js';
import { extractFormants } from '../js/formants.js';

test('smoothmax は対称・単調で max 以上かつ max + tau/2 以下を満たす', () => {
  const tau = 50;
  assert.equal(smoothmax(300, 500, 0), 500);
  assert.equal(smoothmax(500, 300, 0), 500);

  // 対称性
  assert.ok(Math.abs(smoothmax(320, 480, tau) - smoothmax(480, 320, tau)) < 1e-12);

  // a === b のとき a + tau/2
  assert.ok(Math.abs(smoothmax(400, 400, tau) - (400 + tau / 2)) < 1e-12);

  // 任意の組で max(a, b) <= smoothmax(a, b; tau) <= max(a, b) + tau/2
  for (const [a, b] of [[250, 120], [300, 300], [340, 600], [700, 1000], [800, 150]]) {
    const sm = smoothmax(a, b, tau);
    const mx = Math.max(a, b);
    assert.ok(sm >= mx - 1e-12, `smoothmax(${a},${b})=${sm} >= max=${mx}`);
    assert.ok(sm <= mx + tau / 2 + 1e-12, `smoothmax(${a},${b})=${sm} <= max+tau/2=${mx + tau / 2}`);
  }

  // 単調性
  assert.ok(smoothmax(300, 450, tau) > smoothmax(300, 400, tau));
  assert.ok(smoothmax(350, 400, tau) > smoothmax(300, 400, tau));
});

test('f0 が低いとき目標は基準にほぼ一致し、f0 が高いとき目標 F1 >= 1.05*f0 となり、1100 Hz 超で追従停止する', () => {
  const base = { f1: 350, f2: 2100 };

  // 低い f0（120 Hz）では目標 F1 は基準（350 Hz）に極めて近い
  const low = computePitchAdjustedTarget(base, 120);
  assert.ok(Math.abs(low.f1 - base.f1) < 5, `低f0で F1=${low.f1} が基準 ${base.f1} 付近であること`);
  assert.equal(low.f2, base.f2);
  assert.equal(low.pitchAdjusted, false);
  assert.equal(low.pitchCapped, false);

  // 高い f0（500, 700, 1000 Hz）では目標 F1 >= 1.05 * f0
  for (const f0 of [500, 700, 900, 1000, 1100]) {
    const high = computePitchAdjustedTarget(base, f0);
    assert.ok(
      high.f1 >= 1.05 * f0,
      `f0=${f0} Hz で目標 F1=${high.f1.toFixed(1)} Hz >= ${(1.05 * f0).toFixed(1)} Hz`
    );
    assert.equal(high.pitchAdjusted, true);
    assert.equal(high.pitchCapped, false);
  }

  // 1100 Hz を超えたら追従を止める（1100 Hz の目標値で頭打ち）
  const atCap = computePitchAdjustedTarget(base, 1100);
  const aboveCap = computePitchAdjustedTarget(base, 1400);
  assert.equal(aboveCap.pitchCapped, true);
  assert.ok(
    Math.abs(aboveCap.f1 - atCap.f1) < 1e-9,
    `1100 Hz 超で追従停止: f0=1400 の F1=${aboveCap.f1} が f0=1100 の F1=${atCap.f1} と一致すること`
  );
});

test('「日本語（合唱）」の「う」は話し声より F2 が低く、α=0.96・w_u=0.7 の補間式と一致する', () => {
  for (const voiceType of ['male', 'female']) {
    const speechList = getSingingModeTargets('ja_speech', voiceType);
    const choralList = getSingingModeTargets('ja_choral', voiceType);

    const speechU = speechList.find((t) => t.id === 'ja_u');
    const choralU = choralList.find((t) => t.id === 'ja_u');
    const deU = getVowelById('ipa_u').formants[voiceType];

    assert.ok(speechU && choralU && deU);
    assert.ok(
      choralU.f2Base < speechU.f2Base - 250,
      `${voiceType}: 合唱「う」F2 (${choralU.f2Base.toFixed(1)}) が話し声 (${speechU.f2Base}) より十分低いこと`
    );

    const expectedF1 = 0.96 * ((1 - 0.7) * speechU.f1Base + 0.7 * deU.f1);
    const expectedF2 = 0.96 * ((1 - 0.7) * speechU.f2Base + 0.7 * deU.f2);
    assert.ok(Math.abs(choralU.f1Base - expectedF1) < 1e-9);
    assert.ok(Math.abs(choralU.f2Base - expectedF2) < 1e-9);

    // 他の母音（例: あ）は α=0.96 のみ
    const speechA = speechList.find((t) => t.id === 'ja_a');
    const choralA = choralList.find((t) => t.id === 'ja_a');
    assert.ok(Math.abs(choralA.f1Base - 0.96 * speechA.f1Base) < 1e-9);
    assert.ok(Math.abs(choralA.f2Base - 0.96 * speechA.f2Base) < 1e-9);
  }
});

test('「イタリア語・ラテン語」は出典確認済みの母音のみ α=0.96 で返し、未確認の [o] は含めない', () => {
  for (const voiceType of ['male', 'female']) {
    const itList = getSingingModeTargets('it_latin', voiceType);
    const ids = itList.map((t) => t.id);
    assert.deepEqual(ids, ['ipa_i', 'ipa_e', 'ipa_eh', 'ipa_a', 'ipa_ao', 'ipa_u']);
    assert.ok(!ids.includes('ipa_o'), '原典未確認の [o] は表示しないこと');

    const itI = itList.find((t) => t.id === 'ipa_i');
    const refI = getVowelById('ipa_i').formants[voiceType];
    assert.ok(Math.abs(itI.f1Base - 0.96 * refI.f1) < 1e-9);
    assert.ok(Math.abs(itI.f2Base - 0.96 * refI.f2) < 1e-9);
  }
});

test('許容楕円の半径は基本 0.35 Bark、f0 > F1_base で f0/F1_base 倍に広がり上限 2 倍となる', () => {
  const base = { f1: 400, f2: 1500 };

  // f0 <= F1_base では基本半径 0.35 Bark
  const low = computePitchAdjustedTarget(base, 200);
  assert.ok(Math.abs(low.radiusF1Bark - SINGING_DEFAULTS.baseRadiusBark) < 1e-12);
  assert.ok(Math.abs(low.radiusF2Bark - SINGING_DEFAULTS.baseRadiusBark) < 1e-12);
  assert.equal(low.radiusScale, 1.0);

  const eq = computePitchAdjustedTarget(base, 400);
  assert.equal(eq.radiusScale, 1.0);

  // f0 = 600 Hz (> 400 Hz) では 600/400 = 1.5 倍
  const mid = computePitchAdjustedTarget(base, 600);
  assert.ok(Math.abs(mid.radiusScale - 1.5) < 1e-12);
  assert.ok(Math.abs(mid.radiusF1Bark - 0.35 * 1.5) < 1e-12);
  assert.ok(Math.abs(mid.radiusF2Bark - 0.35 * 1.5) < 1e-12);

  // f0 = 1000 Hz (2.5 倍相当) では上限 2.0 倍（0.70 Bark）
  const capped = computePitchAdjustedTarget(base, 1000);
  assert.equal(capped.radiusScale, 2.0);
  assert.ok(Math.abs(capped.radiusF1Bark - 0.70) < 1e-12);
  assert.ok(Math.abs(capped.radiusF2Bark - 0.70) < 1e-12);

  // 楕円内外の判定とヒステリシス（出るときは 1.1 倍）
  const target = resolveSingingTarget('ja_choral', 'ja_a', 'male', 130);
  const insidePt = {
    f1: barkToHz(hzToBark(target.f1) + 0.2),
    f2: barkToHz(hzToBark(target.f2) - 0.1),
  };
  const borderPt = {
    f1: barkToHz(hzToBark(target.f1) + target.radiusF1Bark * 1.05),
    f2: target.f2,
  };
  const outsidePt = {
    f1: barkToHz(hzToBark(target.f1) + target.radiusF1Bark * 1.15),
    f2: target.f2,
  };
  assert.equal(isPointInTargetEllipse(insidePt, target).inside, true);
  assert.equal(isPointInTargetEllipse(borderPt, target, { wasInside: false }).inside, false);
  assert.equal(isPointInTargetEllipse(borderPt, target, { wasInside: true }).inside, true);
  assert.equal(isPointInTargetEllipse(outsidePt, target, { wasInside: true }).inside, false);
});

test('団の目標の保存・読込（try/catch 耐性含む）・短い base64url ハッシュ往復・古い8パラメータ換算が動く', () => {
  // base64url ラウンドトリップ（各余り長 0, 1, 2 を検証）
  for (const sample of [
    new Uint8Array([1]),
    new Uint8Array([1, 2]),
    new Uint8Array([1, 2, 3]),
    new Uint8Array([0, 127, 128, 255, 42, 99, 13]),
  ]) {
    const enc = bytesToBase64Url(sample);
    assert.ok(!/[+/=]/.test(enc), 'base64url に +, /, = を含まないこと');
    const dec = base64UrlToBytes(enc);
    assert.deepEqual(Array.from(dec), Array.from(sample));
  }

  // 団の目標の追加とハッシュ往復
  let choir = createEmptyChoirTargets();
  choir = upsertChoirTarget(choir, 'male', 'ja_u', {
    f1: 315,
    f2: 960,
    params: { jawOpen: -0.25, tongueFrontBack: -0.35, tongueHeight: 0.85, lipRound: 0.52, larynxHeight: -0.3, epilarynxNarrow: 0.2 },
  });
  choir = upsertChoirTarget(choir, 'female', 'ja_a', {
    f1: 760,
    f2: 1450,
    params: { jawOpen: 0.55, tongueFrontBack: -0.60, tongueHeight: -0.75, lipRound: -0.10, larynxHeight: -0.2, epilarynxNarrow: 0 },
  });

  const hash = encodeChoirTargetsHash(choir);
  assert.ok(hash.startsWith('ct='));
  assert.ok(hash.length < 60, `2母音のハッシュ長 ${hash.length} が十分短いこと`);

  const decoded = decodeChoirTargetsHash(`#${hash}`);
  assert.ok(decoded);
  assert.equal(decoded.male.ja_u.f1, 315);
  assert.equal(decoded.male.ja_u.f2, 960);
  assert.ok(Math.abs(decoded.male.ja_u.params.lipRound - 0.52) < 1e-6);
  assert.ok(Math.abs(decoded.male.ja_u.params.lipOpen + 0.52) < 1e-6);
  assert.ok(Math.abs(decoded.male.ja_u.params.lipProtrusion - 0.52) < 1e-6);
  assert.equal(decoded.male.ja_u.params.tongueTipHeight, 0);
  assert.ok(Math.abs(decoded.male.ja_u.params.larynxHeight + 0.3) < 1e-6);
  assert.equal(decoded.female.ja_a.f1, 760);

  // 古い8パラメータ形式（lipRound なし）のプリセットおよび JSON ハッシュからの復元
  const legacy8 = {
    jawOpen: 0.2,
    tongueFrontBack: -0.5,
    tongueHeight: 0.6,
    tongueTipHeight: 0.4,
    lipOpen: -0.8,
    lipProtrusion: 0.4,
    larynxHeight: -0.25,
    epilarynxNarrow: 0.1,
  };
  const norm = normalizeParams(legacy8);
  assert.ok(Math.abs(norm.lipRound - 0.6) < 1e-12, '(0.4 - (-0.8))/2 = 0.6 に換算されること');
  assert.ok(Math.abs(norm.lipOpen + 0.6) < 1e-12);
  assert.ok(Math.abs(norm.lipProtrusion - 0.6) < 1e-12);
  assert.equal(norm.tongueTipHeight, 0);

  const fromLegacyPreset = getPresetParams({ male: { ja_u: legacy8 }, female: {} }, 'male', 'ja_u');
  assert.ok(Math.abs(fromLegacyPreset.lipRound - 0.6) < 1e-12);

  // 古い JSON 形式の #hash 取り込みは廃止・2 KB 超の #hash は拒否されること（H1）
  const legacyJson = JSON.stringify({ male: { ja_u: { f1: 330, f2: 1050, params: legacy8 } } });
  const legacyBytes = new TextEncoder().encode(legacyJson);
  const legacyHash = `#${bytesToBase64Url(legacyBytes)}`;
  assert.equal(decodeChoirTargetsHash(legacyHash), null);
  assert.equal(decodeChoirTargetsHash(`#ct=${'A'.repeat(MAX_CHOIR_HASH_LENGTH + 10)}`), null);
  assert.equal(decodeChoirTargetsHash('#unrelated=123'), null);

  // localStorage モック（正常系と例外発生系）
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
  };
  assert.equal(saveChoirTargetsToStorage(choir, mockStorage).ok, true);
  assert.ok(mem.has(CHOIR_STORAGE_KEY), 'v2 キーへ保存されること');
  const loaded = loadChoirTargetsFromStorage(mockStorage);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.migrated, false);
  assert.equal(loaded.targets.male.ja_u.f2, 960);

  const brokenStorage = {
    getItem: () => { throw new Error('quota/blocked'); },
    setItem: () => { throw new Error('quota/blocked'); },
  };
  assert.equal(saveChoirTargetsToStorage(choir, brokenStorage).ok, false);
  const loadedBroken = loadChoirTargetsFromStorage(brokenStorage);
  assert.equal(loadedBroken.ok, false);
  assert.deepEqual(loadedBroken.targets, createEmptyChoirTargets());
});

test('団の目標の検証・固定コード表・範囲検査・上書き判定・キャッシュが正しく動く（H1/M2/L1/L2/L4）', () => {
  // L1: VOWEL_HASH_CODES は VOWELS 全件を一意な 0..127 コードへ写像する
  const usedCodes = new Set();
  for (const v of VOWELS) {
    assert.ok(Object.prototype.hasOwnProperty.call(VOWEL_HASH_CODES, v.id), `${v.id} が固定コード表にあること`);
    const code = VOWEL_HASH_CODES[v.id];
    assert.ok(Number.isInteger(code) && code >= 0 && code <= 127);
    assert.ok(!usedCodes.has(code), `コード ${code} が重複していないこと`);
    usedCodes.add(code);
  }

  // H1 / L2 / M2: 未知 ID・__proto__・偽ラベル・範囲外 F1/F2 を弾く
  const untrusted = JSON.parse(
    '{"male":{"ja_a":{"f1":680,"f2":1280,"symbol":"偽記号","shortLabel":"外部URLへ移動","params":{}},' +
    '"unknown_id":{"f1":500,"f2":1500,"params":{}},' +
    '"__proto__":{"f1":500,"f2":1500,"params":{}},' +
    '"ja_i":{"f1":100,"f2":2200,"params":{}},' +
    '"ja_e":{"f1":1600,"f2":2000,"params":{}},' +
    '"ja_o":{"f1":900,"f2":800,"params":{}},' +
    '"ja_u":{"f1":350,"f2":3600,"params":{}}}}'
  );
  const cleaned = sanitizeChoirTargets(untrusted);
  assert.deepEqual(Object.keys(cleaned.male), ['ja_a']);
  assert.equal(cleaned.male.ja_a.symbol, 'a', '偽の symbol を捨てて VOWELS から作り直すこと');
  assert.equal(cleaned.male.ja_a.shortLabel, 'あ', '偽の shortLabel を捨てて VOWELS から作り直すこと');
  assert.equal(Object.getPrototypeOf(cleaned.male), Object.prototype, '__proto__ でプロトタイプが差し替わらないこと');

  // L4: 正規化・凍結済みオブジェクトは再正規化せず同一参照を返す
  assert.strictEqual(sanitizeChoirTargets(cleaned), cleaned);

  // M2: バイナリ #hash でも範囲外（F1=65535 や F1>=F2）を捨てる
  const badBytes = new Uint8Array([
    1, 1,           // version=1, count=1
    0,              // male, ja_a (code 0)
    0xff, 0xff,     // f1 = 65535 (invalid)
    0x05, 0x00,     // f2 = 1280
    0, 0, 0, 0, 0, 0,
  ]);
  assert.equal(decodeChoirTargetsHash(`#ct=${bytesToBase64Url(badBytes)}`), null);

  // H1: 上書き対象の一覧取得と「追加のみ／上書き」切替
  let existing = createEmptyChoirTargets();
  existing = upsertChoirTarget(existing, 'male', 'ja_a', { f1: 680, f2: 1280, params: {} });
  let incoming = createEmptyChoirTargets();
  incoming = upsertChoirTarget(incoming, 'male', 'ja_a', { f1: 650, f2: 1230, params: {} });
  incoming = upsertChoirTarget(incoming, 'male', 'ja_u', { f1: 315, f2: 960, params: {} });

  const conflicts = findChoirTargetConflicts(existing, incoming);
  assert.equal(conflicts.total, 1);
  assert.deepEqual(conflicts.male.map((c) => c.vowelId), ['ja_a']);

  const addedOnly = mergeChoirTargets(existing, incoming, { mode: 'add_only' });
  assert.equal(addedOnly.male.ja_a.f1, 680, '追加のみモードでは既存の ja_a を保持すること');
  assert.equal(addedOnly.male.ja_u.f1, 315, '新規の ja_u は追加されること');

  const overwritten = mergeChoirTargets(existing, incoming, { mode: 'overwrite' });
  assert.equal(overwritten.male.ja_a.f1, 650, '上書きモードでは既存の ja_a を置き換えること');
  assert.equal(overwritten.male.ja_u.f1, 315);
});

test('localStorage v1→v2 移行は一度だけ行われ、移行後に 0.35 Bark 超ずれた目標を検出する（M3）', () => {
  // 1. 移行後も F1/F2 が一致する項目（ja_a）と、8パラメータ換算で大きくずれる項目（ja_u）を v1 に用意
  const validParams = FALLBACK_PRESETS.male.ja_a;
  const tractA = computeVocalTract(validParams, 'male');
  const tfA = computeTransferFunction(tractA.sections, {
    includeLosses: true,
    includeRadiation: true,
    radiationModel: 'piston',
    fMin: 0,
    fMax: 5000,
    df: 10,
  });
  const fmA = extractFormants(tfA.freqs, tfA.huMag, { maxFormants: 3, voiceType: 'male' });

  const v1Payload = {
    male: {
      ja_a: {
        f1: Math.round(fmA[0].freq),
        f2: Math.round(fmA[1].freq),
        params: validParams,
      },
      ja_u: {
        // lipOpen=+0.6, lipProtrusion=+0.6 は lipRound=0 に潰れ、保存した F1/F2 と大きくずれる
        f1: 300,
        f2: 850,
        params: {
          jawOpen: 0.4,
          tongueFrontBack: 0.5,
          tongueHeight: -0.3,
          tongueTipHeight: 0.8,
          lipOpen: 0.6,
          lipProtrusion: 0.6,
          larynxHeight: 0.7,
          epilarynxNarrow: 0,
        },
      },
    },
    female: {},
  };

  const mem = new Map([[CHOIR_STORAGE_KEY_V1, JSON.stringify(v1Payload)]]);
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
  };

  const first = loadChoirTargetsFromStorage(storage);
  assert.equal(first.ok, true);
  assert.equal(first.migrated, true);
  assert.ok(mem.has(CHOIR_STORAGE_KEY), '移行後に v2 キーが作成されること');
  assert.equal(first.targets.male.ja_u.params.lipRound, 0);
  assert.equal(first.targets.male.ja_u.params.larynxHeight, 0);
  assert.equal(first.targets.male.ja_u.params.tongueTipHeight, 0);
  assert.deepEqual(
    first.driftedEntries.map((d) => d.vowelId),
    ['ja_u'],
    '0.35 Bark 超ずれた ja_u のみが driftedEntries に含まれること'
  );

  // 2回目の読み込みは v2 を直接読み、再移行しない
  const second = loadChoirTargetsFromStorage(storage);
  assert.equal(second.ok, true);
  assert.equal(second.migrated, false);
  assert.deepEqual(second.driftedEntries, []);
});
