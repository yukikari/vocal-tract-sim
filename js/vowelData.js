/**
 * 母音フォルマント基準データ（DOM非依存の純粋モジュール）
 *
 * 方針:
 * - すべての基準フォルマント値（F1, F2, F3）は出典が確認できた公表データのみ収録する。
 * - 公表データを確認できなかった声種・母音の組み合わせは値を捏造せず null とし、
 *   missingReason に明記する。
 *
 * 採用出典一覧:
 * [HA2004] Hirahara, T. & Akahane-Yamada, R. (2004).
 *   "Acoustic characteristics of Japanese vowels."
 *   Proc. 18th International Congress on Acoustics (ICA 2004), Kyoto, pp. 3287-3290.
 *   （日本語5母音・成人男性および成人女性の中央時点平均 F1/F2）
 *
 * [PB1952] Peterson, G. E. & Barney, H. L. (1952).
 *   "Control methods used in a study of the vowels."
 *   J. Acoust. Soc. Am., 24(2), 175-184, Table II.
 *   （アメリカ英語 /hVd/・成人男性33名・成人女性28名の平均 F1/F2/F3）
 *
 * [SS2006] Sendlmeier, W. F. & Seebode, J. (2006).
 *   "Formantkarten des deutschen Vokalsystems."
 *   Institut für Sprache und Kommunikation, TU Berlin.
 *   （標準ドイツ語・成人男性および成人女性の平均 F1/F2）
 *
 * [PS1997] Pätzold, M. & Simpson, A. P. (1997).
 *   "Acoustic analysis of German vowels in the Kiel Corpus of Read Speech."
 *   AIPUK 32, Universität Kiel, pp. 215-247.
 *   （標準ドイツ語・Kiel Corpus 女性11名の平均 F1/F2/F3）
 *
 * [C1988] Catford, J. C. (1988).
 *   "A Practical Introduction to Phonetics."
 *   Oxford University Press, p. 161.
 *   （基本母音・成人男性の代表 F1/F2）
 *
 * [F2009] Flemming, E. (2009).
 *   "The phonetics of schwa vowels."
 *   In: Minkova, D. (ed.), Phonological Weakness in English, Palgrave Macmillan, pp. 78-95.
 *   （英語語末休止前の [ə]・女性話者の平均 F1/F2）
 */

export const VOWEL_SOURCES = Object.freeze({
  HA2004: Object.freeze({
    id: 'HA2004',
    shortLabel: 'Hirahara & Akahane-Yamada (2004)',
    citation: 'Hirahara, T. & Akahane-Yamada, R. (2004). Acoustic characteristics of Japanese vowels. Proc. 18th ICA, Kyoto, 3287-3290.',
    note: '日本語5母音（成人男性・成人女性の中央時点平均 F1/F2。F3 は未収録）。',
  }),
  PB1952: Object.freeze({
    id: 'PB1952',
    shortLabel: 'Peterson & Barney (1952)',
    citation: 'Peterson, G. E. & Barney, H. L. (1952). Control methods used in a study of the vowels. JASA, 24(2), 175-184, Table II.',
    note: 'アメリカ英語 /hVd/（男声33名・女声28名の平均 F1/F2/F3）。[i, ɛ, ɑ, ɔ, u] に採用。',
  }),
  SS2006: Object.freeze({
    id: 'SS2006',
    shortLabel: 'Sendlmeier & Seebode (2006)',
    citation: 'Sendlmeier, W. F. & Seebode, J. (2006). Formantkarten des deutschen Vokalsystems. TU Berlin.',
    note: '標準ドイツ語（男声・女声平均 F1/F2）。[e (eː), a (aː), y (yː)] に採用。',
  }),
  PS1997: Object.freeze({
    id: 'PS1997',
    shortLabel: 'Pätzold & Simpson (1997)',
    citation: 'Pätzold, M. & Simpson, A. P. (1997). Acoustic analysis of German vowels in the Kiel Corpus of Read Speech. AIPUK 32, 215-247.',
    note: '標準ドイツ語 Kiel Corpus（女声11名平均 F1/F2/F3）。女声 [ø (øː), œ] に採用。',
  }),
  C1988: Object.freeze({
    id: 'C1988',
    shortLabel: 'Catford (1988)',
    citation: 'Catford, J. C. (1988). A Practical Introduction to Phonetics. Oxford University Press, p. 161.',
    note: 'IPA基本母音（男声代表値 F1/F2）。男声 [o, ø, œ] に採用。',
  }),
  F2009: Object.freeze({
    id: 'F2009',
    shortLabel: 'Flemming (2009)',
    citation: 'Flemming, E. (2009). The phonetics of schwa vowels. In: Phonological Weakness in English, Palgrave Macmillan, 78-95.',
    note: '英語語末休止前の弱母音 [ə]（女声平均 F1/F2）。文脈依存が強いため参考値として収録。',
  }),
});

export const VOWELS = Object.freeze([
  // --- 日本語 5 母音 (/a i ɯ e o/) ---
  {
    id: 'ja_a',
    group: 'japanese',
    symbol: 'a',
    ipa: '/a/',
    displayLabel: 'あ /a/',
    nameJa: '日本語「あ」',
    rounded: false,
    formants: {
      male: { f1: 687, f2: 1283, f3: null, sourceId: 'HA2004' },
      female: { f1: 801, f2: 1530, f3: null, sourceId: 'HA2004' },
    },
  },
  {
    id: 'ja_i',
    group: 'japanese',
    symbol: 'i',
    ipa: '/i/',
    displayLabel: 'い /i/',
    nameJa: '日本語「い」',
    rounded: false,
    formants: {
      male: { f1: 301, f2: 2154, f3: null, sourceId: 'HA2004' },
      female: { f1: 346, f2: 2639, f3: null, sourceId: 'HA2004' },
    },
  },
  {
    id: 'ja_u',
    group: 'japanese',
    symbol: 'ɯ',
    ipa: '/ɯ/',
    displayLabel: 'う /ɯ/',
    nameJa: '日本語「う」（非円唇・圧縮）',
    rounded: false,
    formants: {
      male: { f1: 348, f2: 1435, f3: null, sourceId: 'HA2004' },
      female: { f1: 434, f2: 1645, f3: null, sourceId: 'HA2004' },
    },
  },
  {
    id: 'ja_e',
    group: 'japanese',
    symbol: 'e',
    ipa: '/e/',
    displayLabel: 'え /e/',
    nameJa: '日本語「え」',
    rounded: false,
    formants: {
      male: { f1: 443, f2: 1947, f3: null, sourceId: 'HA2004' },
      female: { f1: 516, f2: 2302, f3: null, sourceId: 'HA2004' },
    },
  },
  {
    id: 'ja_o',
    group: 'japanese',
    symbol: 'o',
    ipa: '/o/',
    displayLabel: 'お /o/',
    nameJa: '日本語「お」',
    rounded: true,
    formants: {
      male: { f1: 462, f2: 949, f3: null, sourceId: 'HA2004' },
      female: { f1: 526, f2: 1127, f3: null, sourceId: 'HA2004' },
    },
  },

  // --- 合唱でよく使う母音 ([i e ɛ a ɑ ɔ o u y ø œ ə]) ---
  {
    id: 'ipa_i',
    group: 'choral',
    symbol: 'i',
    ipa: '[i]',
    displayLabel: '[i]',
    nameJa: '狭前舌非円唇（伊・独・仏 i）',
    rounded: false,
    formants: {
      male: { f1: 270, f2: 2290, f3: 3010, sourceId: 'PB1952' },
      female: { f1: 310, f2: 2790, f3: 3310, sourceId: 'PB1952' },
    },
  },
  {
    id: 'ipa_e',
    group: 'choral',
    symbol: 'e',
    ipa: '[e]',
    displayLabel: '[e]',
    nameJa: '半狭前舌非円唇（独 eː / 伊 閉e）',
    rounded: false,
    formants: {
      male: { f1: 348, f2: 2126, f3: null, sourceId: 'SS2006' },
      female: { f1: 434, f2: 2461, f3: null, sourceId: 'SS2006' },
    },
  },
  {
    id: 'ipa_eh',
    group: 'choral',
    symbol: 'ɛ',
    ipa: '[ɛ]',
    displayLabel: '[ɛ]',
    nameJa: '半広前舌非円唇（独 ä / 伊 開e）',
    rounded: false,
    formants: {
      male: { f1: 530, f2: 1840, f3: 2480, sourceId: 'PB1952' },
      female: { f1: 610, f2: 2330, f3: 2990, sourceId: 'PB1952' },
    },
  },
  {
    id: 'ipa_a',
    group: 'choral',
    symbol: 'a',
    ipa: '[a]',
    displayLabel: '[a]',
    nameJa: '広母音（明るいア：独 aː / 伊 a）',
    rounded: false,
    formants: {
      male: { f1: 737, f2: 1275, f3: null, sourceId: 'SS2006' },
      female: { f1: 896, f2: 1517, f3: null, sourceId: 'SS2006' },
    },
  },
  {
    id: 'ipa_aa',
    group: 'choral',
    symbol: 'ɑ',
    ipa: '[ɑ]',
    displayLabel: '[ɑ]',
    nameJa: '広後舌非円唇（深いア：英 father）',
    rounded: false,
    formants: {
      male: { f1: 730, f2: 1090, f3: 2440, sourceId: 'PB1952' },
      female: { f1: 850, f2: 1220, f3: 2810, sourceId: 'PB1952' },
    },
  },
  {
    id: 'ipa_ao',
    group: 'choral',
    symbol: 'ɔ',
    ipa: '[ɔ]',
    displayLabel: '[ɔ]',
    nameJa: '半広後舌円唇（伊 開o / 独 短o）',
    rounded: true,
    formants: {
      male: { f1: 570, f2: 840, f3: 2410, sourceId: 'PB1952' },
      female: { f1: 590, f2: 920, f3: 2710, sourceId: 'PB1952' },
    },
  },
  {
    id: 'ipa_o',
    group: 'choral',
    symbol: 'o',
    ipa: '[o]',
    displayLabel: '[o]',
    nameJa: '半狭後舌円唇（伊 閉o / 独 長o）',
    rounded: true,
    formants: {
      male: { f1: 360, f2: 640, f3: null, sourceId: 'C1988' },
      // 女声の単母音 [o] については原著一次表の厳密数値を確認できなかったため未収録
      female: null,
    },
    missingReason: {
      female: '単母音 [o] の女声公表一次データ（平均値表）を確認できなかったため基準値未収録（仮プリセットのみ提供）。',
    },
  },
  {
    id: 'ipa_u',
    group: 'choral',
    symbol: 'u',
    ipa: '[u]',
    displayLabel: '[u]',
    nameJa: '狭後舌円唇（伊・独・英 u）',
    rounded: true,
    formants: {
      male: { f1: 300, f2: 870, f3: 2240, sourceId: 'PB1952' },
      female: { f1: 370, f2: 950, f3: 2670, sourceId: 'PB1952' },
    },
  },
  {
    id: 'ipa_y',
    group: 'choral',
    symbol: 'y',
    ipa: '[y]',
    displayLabel: '[y]',
    nameJa: '狭前舌円唇（独 長ü / 仏 u）',
    rounded: true,
    formants: {
      male: { f1: 302, f2: 1722, f3: null, sourceId: 'SS2006' },
      female: { f1: 320, f2: 1810, f3: null, sourceId: 'SS2006' },
    },
  },
  {
    id: 'ipa_eu',
    group: 'choral',
    symbol: 'ø',
    ipa: '[ø]',
    displayLabel: '[ø]',
    nameJa: '半狭前舌円唇（独 長ö / 仏 peu）',
    rounded: true,
    formants: {
      male: { f1: 370, f2: 1900, f3: null, sourceId: 'C1988' },
      female: { f1: 434, f2: 1646, f3: 2573, sourceId: 'PS1997' },
    },
  },
  {
    id: 'ipa_oe',
    group: 'choral',
    symbol: 'œ',
    ipa: '[œ]',
    displayLabel: '[œ]',
    nameJa: '半広前舌円唇（独 短ö / 仏 peur）',
    rounded: true,
    formants: {
      male: { f1: 585, f2: 1710, f3: null, sourceId: 'C1988' },
      female: { f1: 509, f2: 1767, f3: 2640, sourceId: 'PS1997' },
    },
  },
  {
    id: 'ipa_schwa',
    group: 'choral',
    symbol: 'ə',
    ipa: '[ə]',
    displayLabel: '[ə]',
    nameJa: '中舌中央母音（シュワ）',
    rounded: false,
    formants: {
      // 男声 [ə] の実測公表平均値（厳密表）を確認できなかったため未収録（仮プリセットは中立全0）
      male: null,
      female: { f1: 665, f2: 1772, f3: null, sourceId: 'F2009' },
    },
    missingReason: {
      male: '男声 [ə] の実測公表一次データ（平均値表）を確認できなかったため基準値未収録（仮プリセットは中立形状）。',
    },
  },
]);

export function getVowelById(id) {
  return VOWELS.find((v) => v.id === id) || null;
}

export function getVowelsByGroup(group) {
  if (group === 'all') return VOWELS;
  return VOWELS.filter((v) => v.group === group);
}

/**
 * Traunmüller (1990) による Hz → Bark 変換
 */
export function hzToBark(freqHz) {
  const f = Math.max(20, freqHz);
  return (26.81 * f) / (1960 + f) - 0.53;
}

/**
 * Traunmüller (1990) 逆変換 Bark → Hz
 */
export function barkToHz(bark) {
  const z = bark + 0.53;
  return (1960 * z) / Math.max(0.01, 26.81 - z);
}

/**
 * 現在の (f1, f2) に Bark 空間で最も近い公表基準母音を返す。
 */
export function findNearestVowel(f1, f2, voiceType = 'male', groupFilter = 'all') {
  if (!Number.isFinite(f1) || !Number.isFinite(f2)) return null;
  const b1 = hzToBark(f1);
  const b2 = hzToBark(f2);

  let best = null;
  let bestDist = Infinity;

  for (const v of VOWELS) {
    if (groupFilter !== 'all' && v.group !== groupFilter) continue;
    const ref = v.formants[voiceType];
    if (!ref) continue;
    const d1 = b1 - hzToBark(ref.f1);
    const d2 = b2 - hzToBark(ref.f2);
    const dist = Math.hypot(d1, d2);
    if (dist < bestDist) {
      bestDist = dist;
      best = { vowel: v, ref, distBark: dist };
    }
  }
  return best;
}
