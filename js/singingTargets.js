/**
 * 歌の目標母音モジュール（DOM非依存の純粋モジュール）
 *
 * 目標母音 = 「歌い方の基準」×「音高に合わせた調整」、または「団の目標（保存したもの）」。
 *
 * 文献的根拠と設計値の区別:
 * - 話し声基準: 日本語は Yazawa & Kondo (2019) Table 3、独 [u] ほか合唱母音は
 *   vowelData.js の出典確認済みデータのみ使用（出典未確認の母音は表示しない）。
 * - 喉頭低下補正 α=0.96、日本語「う」の円唇補間重み w_u=0.7 は
 *   Sundberg & Nordström (1976)・Story et al. (1996)・Okada (1999) 等の方向性に基づく設計値（目安）。
 * - 高音域の F1 追従（smoothmax, k=1.08, τ=50 Hz, 上限 1100 Hz）は
 *   Joliveau et al. (2004a, 2004b)・Titze (2008)・Garnier et al. (2010) に基づく設計式。
 * - 許容楕円の基本半径 0.35 Bark および高音域拡大上限 2 倍は設計値。
 */

import { clamp, computeVocalTract } from './articulator.js';
import { computeTransferFunction } from './acoustics.js';
import { extractFormants } from './formants.js';
import { VOWELS, getVowelById, hzToBark } from './vowelData.js';
import { normalizeParams } from './presets.js';

export const SINGING_DEFAULTS = Object.freeze({
  alpha: 0.96,            // 設計値（目安）: 喉頭を軽く下げた分の F1・F2 補正倍率
  wU: 0.7,                // 設計値（目安）: 日本語「う」を独 [u] へ寄せる補間重み (0..1)
  kPitch: 1.08,           // 設計値: 高音域の F1 追従係数 (R1 > f0 の正イナータンス確保)
  tauHz: 50,              // 設計値: smoothmax の平滑遷移幅 [Hz]
  f0TrackingMaxHz: 1100,  // 追従停止上限 [Hz] (Garnier et al. 2010: C6–D6)
  baseRadiusBark: 0.35,   // 設計値: 許容楕円の基本半径 [Bark]
  maxRadiusScale: 2.0,    // 設計値: 高音域での許容半径拡大の上限倍率
  ellipseExitScale: 1.1,  // 設計値: 許容楕円の内外切替ヒステリシス（出るときだけ 1.1 倍）
  pitchShiftNoticeHz: 25, // 音高調整の案内を出す最小 F1 移動量 [Hz]
});

export const SINGING_MODES = Object.freeze([
  Object.freeze({ id: 'ja_speech', shortLabel: '日本語(話)', label: '日本語（話し声）' }),
  Object.freeze({ id: 'ja_choral', shortLabel: '日本語(合唱)', label: '日本語（合唱）' }),
  Object.freeze({ id: 'it_latin', shortLabel: '伊・羅', label: 'イタリア語・ラテン語' }),
  Object.freeze({ id: 'choir', shortLabel: '団', label: '団の目標' }),
]);

export const JAPANESE_VOWEL_IDS = Object.freeze(['ja_a', 'ja_i', 'ja_u', 'ja_e', 'ja_o']);
export const ITALIAN_VOWEL_IDS = Object.freeze(['ipa_i', 'ipa_e', 'ipa_eh', 'ipa_a', 'ipa_ao', 'ipa_o', 'ipa_u']);
export const LATIN_VOWEL_IDS = Object.freeze(['ipa_i', 'ipa_eh', 'ipa_a', 'ipa_ao', 'ipa_u']);

export const CHOIR_STORAGE_KEY_V1 = 'vocal-tract-sim:choir-targets:v1';
export const CHOIR_STORAGE_KEY = 'vocal-tract-sim:choir-targets:v2';

export const MAX_CHOIR_HASH_LENGTH = 2048; // #hash 本文の上限（2 KB）
export const MAX_CHOIR_TARGETS_PER_VOICE = VOWELS.length;

export const CHOIR_FORMANT_BOUNDS = Object.freeze({
  f1Min: 150,
  f1Max: 1500,
  f2Min: 400,
  f2Max: 3500,
});

/**
 * #hash バイナリ形式用の母音 ID 固定コード表（0..127）。
 * VOWELS の並び順を変更・挿入しても既存共有リンクが別母音に化けないよう固定する。
 * 新しい母音を追加するときは未使用の末尾番号のみ割り当てること。
 */
export const VOWEL_HASH_CODES = Object.freeze({
  ja_a: 0,
  ja_i: 1,
  ja_u: 2,
  ja_e: 3,
  ja_o: 4,
  ipa_i: 5,
  ipa_e: 6,
  ipa_eh: 7,
  ipa_a: 8,
  ipa_aa: 9,
  ipa_ao: 10,
  ipa_o: 11,
  ipa_u: 12,
  ipa_y: 13,
  ipa_eu: 14,
  ipa_oe: 15,
  ipa_schwa: 16,
});

const VOWEL_ORDER_LIST = Object.freeze(VOWELS.map((v) => v.id));
const KNOWN_VOWEL_IDS = new Set(VOWEL_ORDER_LIST);
const CODE_TO_VOWEL_ID = new Map(
  Object.entries(VOWEL_HASH_CODES).map(([id, code]) => [code, id])
);

const SANITIZED_CHOIR_TAG = Symbol('sanitizedChoirTargets');
const choirTargetListCache = new WeakMap();

/**
 * 喉頭低下によるフォルマント倍率 α（既定 0.96）に対応する larynxHeight（-1..0）を求める。
 *
 * 計算式:
 *   声道長 L と共振周波数の反比例関係 α = L0 / (L0 + ΔL) より、必要な声道延長量は
 *     ΔL = L0 * (1 / α - 1)
 *   articulator.js では larynxHeight ∈ [-1, 0] に対し咽頭後壁を -1.0 * larynxHeight * lengthScale [cm]
 *   延長し（中立長補正係数込みで最大延長 ΔL_max = L(larynxHeight=-1) - L0）、
 *   L(larynxHeight) は [-1, 0] 上で単調減少する。
 *   よって computeVocalTract の実声道長で L0 / L(h) = α を満たす h ∈ [-1, 0] を二分法で求める
 *   （larynxHeight = -1 の最大延長を超える低い α は -1 にクランプ、α >= 1 は 0）。
 *   例: α = 0.96 のとき男声（L0 = 17.5 cm, ΔL ≈ 0.729 cm）で h ≈ -0.725、
 *       女声（L0 = 14.5 cm, ΔL ≈ 0.604 cm）で h ≈ -0.722。
 */
const LARYNX_LENGTH_STATS = Object.freeze({
  male: (() => {
    const l0 = computeVocalTract({ larynxHeight: 0 }, 'male').totalLengthCm;
    const lMax = computeVocalTract({ larynxHeight: -1 }, 'male').totalLengthCm;
    return Object.freeze({ l0, lMax, deltaMax: lMax - l0 });
  })(),
  female: (() => {
    const l0 = computeVocalTract({ larynxHeight: 0 }, 'female').totalLengthCm;
    const lMax = computeVocalTract({ larynxHeight: -1 }, 'female').totalLengthCm;
    return Object.freeze({ l0, lMax, deltaMax: lMax - l0 });
  })(),
});

export function larynxHeightForAlpha(alpha = SINGING_DEFAULTS.alpha, voiceType = 'male') {
  const a = Number(alpha);
  if (!Number.isFinite(a) || a >= 1) return 0;
  const vt = voiceType === 'female' ? 'female' : 'male';
  const { l0, lMax } = LARYNX_LENGTH_STATS[vt];
  const targetLen = l0 / Math.max(0.5, a);
  if (targetLen >= lMax) return -1;

  let lo = -1;
  let hi = 0;
  for (let i = 0; i < 24; i++) {
    const mid = 0.5 * (lo + hi);
    const len = computeVocalTract({ larynxHeight: mid }, vt).totalLengthCm;
    if (len > targetLen) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const h = Math.round(clamp(0.5 * (lo + hi), -1, 0) * 1000) / 1000;
  return Object.is(h, -0) ? 0 : h;
}

/**
 * 滑らかな最大値関数:
 *   smoothmax(a, b; tau) = (a + b + sqrt((a - b)^2 + tau^2)) / 2
 */
export function smoothmax(a, b, tau = SINGING_DEFAULTS.tauHz) {
  const t = Math.max(0, Number(tau) || 0);
  const diff = a - b;
  return 0.5 * (a + b + Math.sqrt(diff * diff + t * t));
}

function shortLabelForVowel(v) {
  if (!v) return '--';
  if (v.group === 'japanese') {
    return v.displayLabel.split(' ')[0];
  }
  return v.displayLabel;
}

/**
 * 音高 f0 に合わせた F1 目標値と許容楕円半径（Bark）を計算する。
 *
 * - F1_target = smoothmax(F1_base, k * min(f0, 1100); tau)
 * - f0 > 1100 Hz では追従を止める（1100 Hz 時点の値を上限とする）
 * - 楕円半径: 基本 0.35 Bark、f0 > F1_base では f0 / F1_base 倍（上限 2 倍）
 *
 * @param {{ f1: number, f2: number }} baseTarget
 * @param {number|null|undefined} f0Hz
 * @param {object} options
 */
export function computePitchAdjustedTarget(baseTarget, f0Hz = null, options = {}) {
  const kPitch = Number.isFinite(Number(options.kPitch)) ? Number(options.kPitch) : SINGING_DEFAULTS.kPitch;
  const tauHz = Number.isFinite(Number(options.tauHz)) ? Math.max(0, Number(options.tauHz)) : SINGING_DEFAULTS.tauHz;
  const f0TrackingMaxHz = Number.isFinite(Number(options.f0TrackingMaxHz))
    ? Number(options.f0TrackingMaxHz)
    : SINGING_DEFAULTS.f0TrackingMaxHz;
  const baseRadiusBark = Number.isFinite(Number(options.baseRadiusBark))
    ? Math.max(0.05, Number(options.baseRadiusBark))
    : SINGING_DEFAULTS.baseRadiusBark;
  const maxRadiusScale = Number.isFinite(Number(options.maxRadiusScale))
    ? Math.max(1, Number(options.maxRadiusScale))
    : SINGING_DEFAULTS.maxRadiusScale;
  const noticeHz = Number.isFinite(Number(options.pitchShiftNoticeHz))
    ? Number(options.pitchShiftNoticeHz)
    : SINGING_DEFAULTS.pitchShiftNoticeHz;

  const f1Base = Number(baseTarget && baseTarget.f1);
  const f2Base = Number(baseTarget && baseTarget.f2);
  if (!Number.isFinite(f1Base) || !Number.isFinite(f2Base)) {
    return null;
  }

  const hasValidF0 = Number.isFinite(Number(f0Hz)) && Number(f0Hz) > 0;
  const f0 = hasValidF0 ? Number(f0Hz) : null;

  let f1 = f1Base;
  let pitchCapped = false;
  if (hasValidF0) {
    pitchCapped = f0 > f0TrackingMaxHz;
    const f0Eff = pitchCapped ? f0TrackingMaxHz : f0;
    f1 = smoothmax(f1Base, kPitch * f0Eff, tauHz);
  }

  const pitchShiftHz = f1 - f1Base;
  const pitchAdjusted = hasValidF0 && pitchShiftHz >= noticeHz;

  const radiusScale = (hasValidF0 && f0 > f1Base && f1Base > 0)
    ? Math.min(maxRadiusScale, f0 / f1Base)
    : 1.0;
  const radiusF1Bark = baseRadiusBark * radiusScale;
  const radiusF2Bark = baseRadiusBark * radiusScale;

  return {
    f1,
    f2: f2Base,
    f1Base,
    f2Base,
    f0,
    pitchShiftHz,
    pitchAdjusted,
    pitchCapped,
    radiusScale,
    radiusF1Bark,
    radiusF2Bark,
  };
}

/**
 * 現在の (f1, f2) が目標の許容楕円内（Bark 空間）にあるかを判定する。
 * options.wasInside が true のときは境界のちらつきを防ぐため exitScale（既定 1.1 倍）でヒステリシスを掛ける。
 */
export function isPointInTargetEllipse(currentF, target, options = {}) {
  if (!currentF || !target) {
    return { inside: false, normalizedDist: Infinity, distBark: Infinity };
  }
  const cf1 = Number(currentF.f1);
  const cf2 = Number(currentF.f2);
  const tf1 = Number(target.f1);
  const tf2 = Number(target.f2);
  if (!Number.isFinite(cf1) || !Number.isFinite(cf2) || !Number.isFinite(tf1) || !Number.isFinite(tf2)) {
    return { inside: false, normalizedDist: Infinity, distBark: Infinity };
  }
  const r1 = Math.max(1e-6, Number(target.radiusF1Bark) || SINGING_DEFAULTS.baseRadiusBark);
  const r2 = Math.max(1e-6, Number(target.radiusF2Bark) || SINGING_DEFAULTS.baseRadiusBark);
  const d1 = hzToBark(cf1) - hzToBark(tf1);
  const d2 = hzToBark(cf2) - hzToBark(tf2);
  const distBark = Math.hypot(d1, d2);
  const normalizedDist = Math.hypot(d1 / r1, d2 / r2);
  const wasInside = Boolean(options && options.wasInside);
  const exitScale = Number.isFinite(Number(options && options.exitScale))
    ? Math.max(1.0, Number(options.exitScale))
    : SINGING_DEFAULTS.ellipseExitScale;
  const threshold = wasInside ? exitScale : 1.0;
  return {
    inside: normalizedDist <= threshold,
    normalizedDist,
    distBark,
  };
}

/**
 * 指定した歌い方の基準（'ja_speech' | 'ja_choral' | 'it_latin' | 'choir'）に対する
 * 目標母音の基準リスト（f1Base, f2Base）を返す。出典のない母音は含めない。
 */
export function getSingingModeTargets(mode = 'ja_choral', voiceType = 'male', options = {}) {
  const vt = voiceType === 'female' ? 'female' : 'male';
  const alpha = Number.isFinite(Number(options.alpha))
    ? clamp(Number(options.alpha), 0.75, 1.05)
    : SINGING_DEFAULTS.alpha;
  const wU = Number.isFinite(Number(options.wU))
    ? clamp(Number(options.wU), 0, 1)
    : SINGING_DEFAULTS.wU;

  if (mode === 'ja_speech') {
    const list = [];
    for (const id of JAPANESE_VOWEL_IDS) {
      const v = getVowelById(id);
      const ref = v && v.formants[vt];
      if (!v || !ref) continue;
      list.push({
        id: v.id,
        vowel: v,
        mode: 'ja_speech',
        symbol: v.symbol,
        shortLabel: shortLabelForVowel(v),
        displayLabel: v.displayLabel,
        nameJa: v.nameJa,
        group: 'japanese',
        f1Base: ref.f1,
        f2Base: ref.f2,
        sourceId: ref.sourceId,
        isDesignAdjusted: false,
      });
    }
    return list;
  }

  if (mode === 'ja_choral') {
    const deU = getVowelById('ipa_u');
    const refDeU = deU && deU.formants[vt];
    const targetLarynxHeight = larynxHeightForAlpha(alpha, vt);
    const list = [];
    for (const id of JAPANESE_VOWEL_IDS) {
      const v = getVowelById(id);
      const ref = v && v.formants[vt];
      if (!v || !ref) continue;
      let f1Base = alpha * ref.f1;
      let f2Base = alpha * ref.f2;
      let uBlended = false;
      if (id === 'ja_u' && refDeU) {
        f1Base = alpha * ((1 - wU) * ref.f1 + wU * refDeU.f1);
        f2Base = alpha * ((1 - wU) * ref.f2 + wU * refDeU.f2);
        uBlended = true;
      }
      list.push({
        id: v.id,
        vowel: v,
        mode: 'ja_choral',
        symbol: v.symbol,
        shortLabel: shortLabelForVowel(v),
        displayLabel: v.displayLabel,
        nameJa: uBlended ? '日本語「う」（合唱・円唇補間）' : `${v.nameJa}（合唱）`,
        group: 'japanese',
        f1Base,
        f2Base,
        sourceId: ref.sourceId,
        isDesignAdjusted: true,
        uBlended,
        alpha,
        wU: uBlended ? wU : 0,
        targetLarynxHeight,
      });
    }
    return list;
  }

  if (mode === 'it_latin') {
    const latinSet = new Set(LATIN_VOWEL_IDS);
    const targetLarynxHeight = larynxHeightForAlpha(alpha, vt);
    const list = [];
    for (const id of ITALIAN_VOWEL_IDS) {
      const v = getVowelById(id);
      const ref = v && v.formants[vt];
      // 出典確認済みの値がない母音（例: 原典未確認の [o]）は表示しない
      if (!v || !ref) continue;
      const isLatin = latinSet.has(id);
      list.push({
        id: v.id,
        vowel: v,
        mode: 'it_latin',
        symbol: v.symbol,
        shortLabel: v.displayLabel,
        displayLabel: v.displayLabel,
        nameJa: isLatin ? `${v.displayLabel}（伊・羅）` : `${v.displayLabel}（伊）`,
        group: 'choral',
        isLatin,
        f1Base: alpha * ref.f1,
        f2Base: alpha * ref.f2,
        sourceId: ref.sourceId,
        isDesignAdjusted: true,
        alpha,
        targetLarynxHeight,
      });
    }
    return list;
  }

  if (mode === 'choir') {
    const choirTargets = sanitizeChoirTargets(options.choirTargets);
    let cachedByVoice = choirTargetListCache.get(choirTargets);
    if (!cachedByVoice) {
      cachedByVoice = { male: null, female: null };
      choirTargetListCache.set(choirTargets, cachedByVoice);
    }
    if (cachedByVoice[vt]) {
      return cachedByVoice[vt];
    }

    const bucket = choirTargets[vt] || {};
    const list = [];
    for (const id of VOWEL_ORDER_LIST) {
      if (!Object.prototype.hasOwnProperty.call(bucket, id)) continue;
      const entry = bucket[id];
      const v = getVowelById(id);
      if (!entry || !v) continue;
      const shortLbl = shortLabelForVowel(v);
      list.push(Object.freeze({
        id: v.id,
        vowel: v,
        mode: 'choir',
        symbol: v.symbol,
        shortLabel: shortLbl,
        displayLabel: v.displayLabel,
        nameJa: `団の目標 ${shortLbl}`,
        group: v.group,
        f1Base: entry.f1,
        f2Base: entry.f2,
        params: entry.params,
        isChoirTarget: true,
        isDesignAdjusted: false,
      }));
    }
    const frozenList = Object.freeze(list);
    cachedByVoice[vt] = frozenList;
    return frozenList;
  }

  return [];
}

/**
 * 選択中の歌い方の基準・母音ID・声種・音高 f0 から、
 * 音高調整と許容楕円半径を含む完全な目標母音オブジェクトを返す。
 */
export function resolveSingingTarget(mode, vowelId, voiceType = 'male', f0Hz = null, options = {}) {
  if (!vowelId) return null;
  const targets = getSingingModeTargets(mode, voiceType, options);
  const base = targets.find((t) => t.id === vowelId);
  if (!base) return null;

  const adjusted = computePitchAdjustedTarget(
    { f1: base.f1Base, f2: base.f2Base },
    f0Hz,
    options
  );
  if (!adjusted) return null;

  return {
    ...base,
    ...adjusted,
  };
}

// ===========================================================================
// 団の目標（保存・読込・v1→v2移行・URL #hash 短縮 base64url 共有）
// ===========================================================================

export function createEmptyChoirTargets() {
  return { male: {}, female: {} };
}

function freezeTaggedChoirTargets(obj) {
  Object.freeze(obj.male);
  Object.freeze(obj.female);
  Object.defineProperty(obj, SANITIZED_CHOIR_TAG, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return Object.freeze(obj);
}

function isValidChoirFormants(f1, f2) {
  return (
    Number.isFinite(f1) &&
    Number.isFinite(f2) &&
    f1 >= CHOIR_FORMANT_BOUNDS.f1Min &&
    f1 <= CHOIR_FORMANT_BOUNDS.f1Max &&
    f2 >= CHOIR_FORMANT_BOUNDS.f2Min &&
    f2 <= CHOIR_FORMANT_BOUNDS.f2Max &&
    f1 < f2
  );
}

function sanitizeChoirEntry(voiceType, vowelId, raw) {
  if (typeof vowelId !== 'string' || !KNOWN_VOWEL_IDS.has(vowelId)) return null;
  if (!raw || typeof raw !== 'object') return null;
  const f1 = Number(raw.f1);
  const f2 = Number(raw.f2);
  if (!isValidChoirFormants(f1, f2)) {
    return null;
  }
  const v = getVowelById(vowelId);
  if (!v) return null;
  const params = Object.freeze(normalizeParams(raw.params || {}));
  // symbol / shortLabel は入力を信用せず、既知の VOWELS 定義から必ず作り直す
  return Object.freeze({
    voiceType: voiceType === 'female' ? 'female' : 'male',
    vowelId: v.id,
    symbol: v.symbol,
    shortLabel: shortLabelForVowel(v),
    f1: Math.round(f1),
    f2: Math.round(f2),
    params,
  });
}

/**
 * localStorage や URL から復元した団の目標データを検証・正規化して凍結キャッシュする。
 * すでに正規化・凍結済みのオブジェクトは O(1) でそのまま返す。
 * 既知母音 ID のみ許可し（__proto__ 等は除外）、F1/F2 範囲外や1声種あたり上限超を弾く。
 */
export function sanitizeChoirTargets(raw) {
  if (raw && typeof raw === 'object' && raw[SANITIZED_CHOIR_TAG] === true && Object.isFrozen(raw)) {
    return raw;
  }
  const out = createEmptyChoirTargets();
  if (!raw || typeof raw !== 'object') {
    return freezeTaggedChoirTargets(out);
  }
  for (const vt of ['male', 'female']) {
    const bucket = Object.prototype.hasOwnProperty.call(raw, vt) ? raw[vt] : null;
    if (!bucket || typeof bucket !== 'object') continue;
    let count = 0;
    for (const vowelId of Object.keys(bucket)) {
      if (count >= MAX_CHOIR_TARGETS_PER_VOICE) break;
      if (!KNOWN_VOWEL_IDS.has(vowelId)) continue;
      const clean = sanitizeChoirEntry(vt, vowelId, bucket[vowelId]);
      if (clean) {
        out[vt][vowelId] = clean;
        count++;
      }
    }
  }
  return freezeTaggedChoirTargets(out);
}

export function upsertChoirTarget(choirTargets, voiceType, vowelId, entry) {
  const vt = voiceType === 'female' ? 'female' : 'male';
  const base = sanitizeChoirTargets(choirTargets);
  const clean = sanitizeChoirEntry(vt, vowelId, entry);
  if (!clean) return base;
  return freezeTaggedChoirTargets({
    male: vt === 'male' ? { ...base.male, [vowelId]: clean } : { ...base.male },
    female: vt === 'female' ? { ...base.female, [vowelId]: clean } : { ...base.female },
  });
}

export function deleteChoirTarget(choirTargets, voiceType, vowelId) {
  const vt = voiceType === 'female' ? 'female' : 'male';
  const base = sanitizeChoirTargets(choirTargets);
  if (!Object.prototype.hasOwnProperty.call(base[vt], vowelId)) return base;
  const nextBucket = { ...base[vt] };
  delete nextBucket[vowelId];
  return freezeTaggedChoirTargets({
    male: vt === 'male' ? nextBucket : { ...base.male },
    female: vt === 'female' ? nextBucket : { ...base.female },
  });
}

/**
 * 既存の団目標と取り込み候補の間で、同じ声種・同じ母音 ID が重複（上書き対象）する一覧を返す。
 */
export function findChoirTargetConflicts(existing, incoming) {
  const base = sanitizeChoirTargets(existing);
  const add = sanitizeChoirTargets(incoming);
  const male = [];
  const female = [];
  for (const id of VOWEL_ORDER_LIST) {
    if (Object.prototype.hasOwnProperty.call(base.male, id) && Object.prototype.hasOwnProperty.call(add.male, id)) {
      male.push({ vowelId: id, shortLabel: add.male[id].shortLabel });
    }
    if (Object.prototype.hasOwnProperty.call(base.female, id) && Object.prototype.hasOwnProperty.call(add.female, id)) {
      female.push({ vowelId: id, shortLabel: add.female[id].shortLabel });
    }
  }
  return { male, female, total: male.length + female.length };
}

/**
 * 既存の団目標へ取り込み候補を統合する。
 * options.mode: 'overwrite'（既定・重複を上書き）| 'add_only'（未保存の母音だけ追加）
 */
export function mergeChoirTargets(existing, incoming, options = {}) {
  const mode = options && options.mode === 'add_only' ? 'add_only' : 'overwrite';
  const base = sanitizeChoirTargets(existing);
  const add = sanitizeChoirTargets(incoming);
  if (mode === 'add_only') {
    const male = { ...base.male };
    const female = { ...base.female };
    for (const id of Object.keys(add.male)) {
      if (!Object.prototype.hasOwnProperty.call(male, id)) {
        male[id] = add.male[id];
      }
    }
    for (const id of Object.keys(add.female)) {
      if (!Object.prototype.hasOwnProperty.call(female, id)) {
        female[id] = add.female[id];
      }
    }
    return freezeTaggedChoirTargets({ male, female });
  }
  return freezeTaggedChoirTargets({
    male: { ...base.male, ...add.male },
    female: { ...base.female, ...add.female },
  });
}

export function countChoirTargets(choirTargets) {
  const clean = sanitizeChoirTargets(choirTargets);
  const male = Object.keys(clean.male).length;
  const female = Object.keys(clean.female).length;
  return { total: male + female, male, female };
}

/**
 * 移行後の正規化パラメータから F1/F2 を再計算し、保存 F1/F2 との Bark 差を検証する。
 */
export function evaluateChoirEntryDrift(voiceType, entry) {
  if (!entry || !entry.params) {
    return { drifted: true, distBark: Infinity, computedF1: null, computedF2: null };
  }
  const vt = voiceType === 'female' ? 'female' : 'male';
  const tract = computeVocalTract(entry.params, vt);
  const tf = computeTransferFunction(tract.sections, {
    includeLosses: true,
    includeRadiation: true,
    radiationModel: 'piston',
    fMin: 0,
    fMax: 5000,
    df: 10,
  });
  const formants = extractFormants(tf.freqs, tf.huMag, { maxFormants: 3, voiceType: vt });
  if (!formants[0] || !formants[1]) {
    return { drifted: true, distBark: Infinity, computedF1: null, computedF2: null };
  }
  const calcF1 = formants[0].freq;
  const calcF2 = formants[1].freq;
  const distBark = Math.hypot(
    hzToBark(calcF1) - hzToBark(entry.f1),
    hzToBark(calcF2) - hzToBark(entry.f2)
  );
  return {
    drifted: distBark > SINGING_DEFAULTS.baseRadiusBark,
    distBark,
    computedF1: Math.round(calcF1),
    computedF2: Math.round(calcF2),
  };
}

function getDefaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // プライベートモード等でアクセス不可
  }
  return null;
}

/**
 * localStorage から団の目標を読み込む。
 * v2 キーが存在しない場合のみ v1 キーから一度だけ移行し、移行後の形で F1/F2 を再計算して
 * 保存値との差が 0.35 Bark を超える項目を driftedEntries として返す。
 */
export function loadChoirTargetsFromStorage(storage = getDefaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { ok: false, targets: sanitizeChoirTargets(null), migrated: false, driftedEntries: [] };
  }
  try {
    const rawV2 = storage.getItem(CHOIR_STORAGE_KEY);
    if (rawV2 !== null && rawV2 !== undefined && rawV2 !== '') {
      const parsedV2 = JSON.parse(rawV2);
      return {
        ok: true,
        targets: sanitizeChoirTargets(parsedV2),
        migrated: false,
        driftedEntries: [],
      };
    }

    // v2 が未作成のときのみ v1 から一度だけ移行
    const rawV1 = storage.getItem(CHOIR_STORAGE_KEY_V1);
    if (!rawV1) {
      return {
        ok: true,
        targets: sanitizeChoirTargets(null),
        migrated: false,
        driftedEntries: [],
      };
    }

    const parsedV1 = JSON.parse(rawV1);
    const targets = sanitizeChoirTargets(parsedV1);
    const driftedEntries = [];

    for (const vt of ['male', 'female']) {
      for (const vowelId of VOWEL_ORDER_LIST) {
        if (!Object.prototype.hasOwnProperty.call(targets[vt], vowelId)) continue;
        const entry = targets[vt][vowelId];
        const drift = evaluateChoirEntryDrift(vt, entry);
        if (drift.drifted) {
          driftedEntries.push({
            voiceType: vt,
            vowelId,
            shortLabel: entry.shortLabel,
            distBark: drift.distBark,
          });
        }
      }
    }

    // 移行は一度だけ行うため v2 キーへ書き出す（書込制限時でも読込結果自体は返す）
    if (typeof storage.setItem === 'function') {
      try {
        storage.setItem(CHOIR_STORAGE_KEY, JSON.stringify(targets));
      } catch {
        // プライベートモード等で保存不可でも読込自体は継続
      }
    }

    return {
      ok: true,
      targets,
      migrated: true,
      driftedEntries,
    };
  } catch {
    return {
      ok: false,
      targets: sanitizeChoirTargets(null),
      migrated: false,
      driftedEntries: [],
    };
  }
}

export function saveChoirTargetsToStorage(choirTargets, storage = getDefaultStorage()) {
  if (!storage || typeof storage.setItem !== 'function') {
    return { ok: false };
  }
  try {
    const clean = sanitizeChoirTargets(choirTargets);
    storage.setItem(CHOIR_STORAGE_KEY, JSON.stringify(clean));
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

// --- 純JS base64url（ブラウザ / Node 両対応・依存なし） ---
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64URL_REV = new Int8Array(128).fill(-1);
for (let i = 0; i < B64URL.length; i++) {
  B64URL_REV[B64URL.charCodeAt(i)] = i;
}
B64URL_REV['+'.charCodeAt(0)] = 62;
B64URL_REV['/'.charCodeAt(0)] = 63;

export function bytesToBase64Url(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  let i = 0;
  const len = arr.length;
  while (i + 3 <= len) {
    const n = (arr[i] << 16) | (arr[i + 1] << 8) | arr[i + 2];
    out += B64URL[(n >> 18) & 63]
      + B64URL[(n >> 12) & 63]
      + B64URL[(n >> 6) & 63]
      + B64URL[n & 63];
    i += 3;
  }
  const rem = len - i;
  if (rem === 1) {
    const n = arr[i] << 16;
    out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63];
  } else if (rem === 2) {
    const n = (arr[i] << 16) | (arr[i + 1] << 8);
    out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63] + B64URL[(n >> 6) & 63];
  }
  return out;
}

export function base64UrlToBytes(str) {
  if (typeof str !== 'string') return null;
  const clean = str.trim().replace(/=+$/, '');
  if (!clean.length) return new Uint8Array(0);
  const rem = clean.length % 4;
  if (rem === 1) return null;
  const outLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let j = 0;
  let i = 0;
  while (i + 4 <= clean.length) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = clean.charCodeAt(i + 2);
    const c3 = clean.charCodeAt(i + 3);
    if (c0 > 127 || c1 > 127 || c2 > 127 || c3 > 127) return null;
    const v0 = B64URL_REV[c0];
    const v1 = B64URL_REV[c1];
    const v2 = B64URL_REV[c2];
    const v3 = B64URL_REV[c3];
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return null;
    const n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[j++] = (n >> 16) & 0xff;
    out[j++] = (n >> 8) & 0xff;
    out[j++] = n & 0xff;
    i += 4;
  }
  if (rem === 2) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    if (c0 > 127 || c1 > 127) return null;
    const v0 = B64URL_REV[c0];
    const v1 = B64URL_REV[c1];
    if (v0 < 0 || v1 < 0) return null;
    const n = (v0 << 18) | (v1 << 12);
    out[j++] = (n >> 16) & 0xff;
  } else if (rem === 3) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = clean.charCodeAt(i + 2);
    if (c0 > 127 || c1 > 127 || c2 > 127) return null;
    const v0 = B64URL_REV[c0];
    const v1 = B64URL_REV[c1];
    const v2 = B64URL_REV[c2];
    if (v0 < 0 || v1 < 0 || v2 < 0) return null;
    const n = (v0 << 18) | (v1 << 12) | (v2 << 6);
    out[j++] = (n >> 16) & 0xff;
    out[j++] = (n >> 8) & 0xff;
  }
  return out;
}

const HASH_BINARY_VERSION = 1;
const HASH_ENTRY_BYTES = 11;

function quantizeParamToByte(v) {
  const q = Math.max(-100, Math.min(100, Math.round(clamp(Number(v) || 0, -1, 1) * 100)));
  return q & 0xff;
}

function dequantizeByteToParam(b) {
  const signed = b >= 128 ? b - 256 : b;
  return clamp(signed / 100, -1, 1);
}

/**
 * 団の目標を短い base64url 文字列にエンコードする（1母音あたり 11 バイト・固定コード表 VOWEL_HASH_CODES 使用）。
 * 戻り値は "ct=<base64url>" 形式（保存件数 0 なら空文字）。
 */
export function encodeChoirTargetsHash(choirTargets) {
  const clean = sanitizeChoirTargets(choirTargets);
  const records = [];
  for (const vt of ['male', 'female']) {
    const voiceBit = vt === 'female' ? 1 : 0;
    for (const vowelId of VOWEL_ORDER_LIST) {
      if (!Object.prototype.hasOwnProperty.call(clean[vt], vowelId)) continue;
      const entry = clean[vt][vowelId];
      if (!entry) continue;
      const vCode = Object.prototype.hasOwnProperty.call(VOWEL_HASH_CODES, vowelId)
        ? VOWEL_HASH_CODES[vowelId]
        : undefined;
      if (vCode === undefined) continue;
      records.push({ voiceBit, vCode, entry });
    }
  }
  if (!records.length) return '';

  const limit = Math.min(255, MAX_CHOIR_TARGETS_PER_VOICE * 2, records.length);
  const bytes = new Uint8Array(2 + limit * HASH_ENTRY_BYTES);
  bytes[0] = HASH_BINARY_VERSION;
  bytes[1] = limit;

  let off = 2;
  for (let i = 0; i < limit; i++) {
    const { voiceBit, vCode, entry } = records[i];
    const p = normalizeParams(entry.params);
    const f1 = Math.max(CHOIR_FORMANT_BOUNDS.f1Min, Math.min(CHOIR_FORMANT_BOUNDS.f1Max, Math.round(entry.f1)));
    const f2 = Math.max(CHOIR_FORMANT_BOUNDS.f2Min, Math.min(CHOIR_FORMANT_BOUNDS.f2Max, Math.round(entry.f2)));

    bytes[off++] = ((voiceBit & 1) << 7) | (vCode & 0x7f);
    bytes[off++] = (f1 >> 8) & 0xff;
    bytes[off++] = f1 & 0xff;
    bytes[off++] = (f2 >> 8) & 0xff;
    bytes[off++] = f2 & 0xff;
    bytes[off++] = quantizeParamToByte(p.jawOpen);
    bytes[off++] = quantizeParamToByte(p.tongueFrontBack);
    bytes[off++] = quantizeParamToByte(p.tongueHeight);
    bytes[off++] = quantizeParamToByte(p.lipRound);
    bytes[off++] = quantizeParamToByte(p.larynxHeight);
    bytes[off++] = quantizeParamToByte(p.epilarynxNarrow);
  }

  return `ct=${bytesToBase64Url(bytes)}`;
}

/**
 * URL の #hash（"#ct=..." のバイナリ v1 形式のみ許可、2 KB 超は拒否）から団の目標をデコードする。
 * 不正・空・上限超過・旧 JSON 形式の場合は null を返す。
 */
export function decodeChoirTargetsHash(hashStr) {
  if (typeof hashStr !== 'string') return null;
  let body = hashStr.trim();
  if (body.startsWith('#')) body = body.slice(1);
  if (!body || body.length > MAX_CHOIR_HASH_LENGTH) return null;

  // 複数パラメータがある場合は ct= または choir= を抽出（base64 末尾の = パディングと区別する）
  const parts = body.split('&');
  const hit = parts.find((part) => part.startsWith('ct=') || part.startsWith('choir='));
  if (hit) {
    body = hit.slice(hit.indexOf('=') + 1);
  } else if (/^[a-zA-Z0-9_-]+=/.test(body) && !/^[A-Za-z0-9+/_-]+={1,2}$/.test(body)) {
    return null;
  }
  if (!body || body.length > MAX_CHOIR_HASH_LENGTH) return null;

  const bytes = base64UrlToBytes(body);
  if (!bytes || bytes.length < 2) return null;

  // バイナリ v1 形式のみ受け付ける（古い JSON 形式は廃止）
  if (bytes[0] !== HASH_BINARY_VERSION) {
    return null;
  }

  const count = bytes[1];
  if (
    count === 0 ||
    count > MAX_CHOIR_TARGETS_PER_VOICE * 2 ||
    bytes.length !== 2 + count * HASH_ENTRY_BYTES
  ) {
    return null;
  }

  const out = createEmptyChoirTargets();
  const voiceCount = { male: 0, female: 0 };
  let off = 2;
  for (let i = 0; i < count; i++) {
    const header = bytes[off++];
    const voiceType = (header & 0x80) ? 'female' : 'male';
    const vCode = header & 0x7f;
    const vowelId = CODE_TO_VOWEL_ID.get(vCode);
    const f1 = (bytes[off++] << 8) | bytes[off++];
    const f2 = (bytes[off++] << 8) | bytes[off++];
    const jawOpen = dequantizeByteToParam(bytes[off++]);
    const tongueFrontBack = dequantizeByteToParam(bytes[off++]);
    const tongueHeight = dequantizeByteToParam(bytes[off++]);
    const lipRound = dequantizeByteToParam(bytes[off++]);
    const larynxHeight = dequantizeByteToParam(bytes[off++]);
    const epilarynxNarrow = dequantizeByteToParam(bytes[off++]);

    if (!vowelId || !isValidChoirFormants(f1, f2)) continue;
    const isNewKey = !Object.prototype.hasOwnProperty.call(out[voiceType], vowelId);
    if (isNewKey && voiceCount[voiceType] >= MAX_CHOIR_TARGETS_PER_VOICE) continue;

    const entry = sanitizeChoirEntry(voiceType, vowelId, {
      f1,
      f2,
      params: {
        jawOpen,
        tongueFrontBack,
        tongueHeight,
        lipRound,
        larynxHeight,
        epilarynxNarrow,
      },
    });
    if (entry) {
      if (isNewKey) voiceCount[voiceType]++;
      out[voiceType][vowelId] = entry;
    }
  }

  const clean = freezeTaggedChoirTargets(out);
  return countChoirTargets(clean).total > 0 ? clean : null;
}
