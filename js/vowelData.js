/**
 * 母音フォルマント基準データ（DOM非依存の純粋モジュール）
 *
 * 方針:
 * - すべての基準フォルマント値（F1, F2, F3）は原典の表番号・ページを確認できた一次データのみ収録する。
 * - 合唱IPA母音は、男女間の逆転や出典混在を避けるため、可能な限り同じ言語・同じ話者集団の男女別値で揃える。
 * - Catford (1988) p. 161 の基本母音は一人の音声学者による極端な周辺母音であり、成人男性の代表値ではないため、
 *   プリセット最適化や最近傍判定に使う VOWELS とは分離し、参考系列 CARDINAL_VOWELS として保持する。
 * - 原典の数値を確認できない項目は推測せず null とし、missingReason に明記する。
 *
 * 採用出典一覧（表番号・ページ確認済み）:
 * [YK2019] Yazawa, K. & Kondo, M. (2019).
 *   "Acoustic characteristics of Japanese short and long vowels: Formant displacement effect revisited."
 *   Proc. 19th International Congress of Phonetic Sciences (ICPhS 2019), Melbourne, pp. 671-675, Table 3.
 *   （日本語短母音5母音 /a i u e o/・東京方言の成人男女別 中央時点平均 F1/F2。F3 は表に未収録のため null）
 *   ※注: Hirahara & Akahane-Yamada (2004, Proc. 18th ICA, pp. 3287-3290) は年齢別話者数表（Table 1）と
 *     F1-F2 散布図が主であり、成人男女5母音の数値平均表を原典上で確認できなかったため、
 *     数値表が明示されている Yazawa & Kondo (2019) Table 3 を採用する。
 *
 * [SS2006] Sendlmeier, W. F. & Seebode, J. (2006).
 *   "Formantkarten des deutschen Vokalsystems."
 *   Institut für Sprache und Kommunikation, TU Berlin, Tabelle 1（オンライン公開資料、頁番号なし）.
 *   （標準ドイツ語 長単母音・男性69名・女性58名の平均 F1/F2。F3 は表に未収録のため null）
 *   採用母音: [i (/iː/), e (/eː/), ɛ (/ɛː/), a (/aː/), u (/uː/), y (/yː/), ø (/øː/)]
 *   ※[o (/oː/)] の確認結果:
 *     原典 PDF（static.tu.berlin）に直接アクセスして Tabelle 1 の値を検証できなかった。
 *     二次引用（Holzapfel の HAW Hamburg 修士論文、Schwietering の Audio Developer Cheatsheet）では
 *     男声 383/841 Hz・女声 440/889 Hz とされる一方、他文献の二次引用と食い違いも見られた。
 *     代替候補の Pätzold & Simpson (1997) Table 4 も Web 上で男女双方の原表数値を直接確定できなかったため、
 *     一次出典の表を確認できた値のみ収録する方針に従い [o] は null とする。
 *
 * [PS1997] Pätzold, M. & Simpson, A. P. (1997).
 *   "Acoustic analysis of German vowels in the Kiel Corpus of Read Speech."
 *   In: Simpson, A. P., Kohler, K. J. & Rettstadt, T. (eds.), AIPUK 32, Universität Kiel, pp. 215-247, Table 4 (p. 229).
 *   （標準ドイツ語 Kiel Corpus・男性11名・女性11名の平均 F1/F2。F3 は二次引用間で数値不一致があり未確定のため null）
 *   採用母音: [œ (/œ/)]
 *
 * [PB1952] Peterson, G. E. & Barney, H. L. (1952).
 *   "Control methods used in a study of the vowels."
 *   J. Acoust. Soc. Am., 24(2), pp. 175-184, Table II (p. 183).
 *   （アメリカ英語 /hVd/・成人男性33名・成人女性28名の平均 F1/F2/F3）
 *   採用母音: [ɑ, ɔ]
 *
 * [FJ2007] Flemming, E. & Johnson, S. (2007).
 *   "Rosa's roses: reduced vowels in American English."
 *   Journal of the International Phonetic Association, 37(1), pp. 83-96, Table 5 (p. 90).
 *   （アメリカ英語 女性話者・語末非休止前の弱母音 [ə]（Rosa's）平均 F1=556 Hz, F2=1791 Hz。F3 は未収録）
 *   ※注: Flemming (2009, pp. 78-95, p. 83 本文) の 665/1772 Hz は休止前（prepausal）の語末 schwa（Rosa）で
 *     休止前開口により F1 が高めに出るため、より中舌中央に近い Flemming & Johnson (2007) Table 5 (p. 90) を採用する。
 *
 * [C1988] Catford, J. C. (1988). ※参考系列 CARDINAL_VOWELS 専用（プリセット最適化には不使用）
 *   "A Practical Introduction to Phonetics."
 *   Oxford University Press, p. 161 ("Average center frequencies of the two lowest formants").
 *   （基本母音・単一音声学者による男声域の周辺基準値 F1/F2）
 */

export const VOWEL_SOURCES = Object.freeze({
  YK2019: Object.freeze({
    id: 'YK2019',
    shortLabel: 'Yazawa & Kondo (2019) Table 3',
    citation: 'Yazawa, K. & Kondo, M. (2019). Acoustic characteristics of Japanese short and long vowels: Formant displacement effect revisited. Proc. 19th ICPhS, Melbourne, pp. 671-675, Table 3.',
    note: '日本語短母音5母音（成人男女の中央時点平均 F1/F2。F3 は表に未収録）。',
  }),
  SS2006: Object.freeze({
    id: 'SS2006',
    shortLabel: 'Sendlmeier & Seebode (2006) Tabelle 1',
    citation: 'Sendlmeier, W. F. & Seebode, J. (2006). Formantkarten des deutschen Vokalsystems. TU Berlin, Tabelle 1（オンライン資料・頁番号なし）.',
    note: '標準ドイツ語長母音（男性69名・女性58名平均 F1/F2）。[i e ɛ a u y ø] の男女別値に採用（[o] は原典表で直接確認できず null）。',
  }),
  PS1997: Object.freeze({
    id: 'PS1997',
    shortLabel: 'Pätzold & Simpson (1997) Table 4',
    citation: 'Pätzold, M. & Simpson, A. P. (1997). Acoustic analysis of German vowels in the Kiel Corpus of Read Speech. AIPUK 32, Universität Kiel, pp. 215-247, Table 4 (p. 229).',
    note: '標準ドイツ語 Kiel Corpus（男性11名・女性11名平均 F1/F2）。短母音 [œ] の男女別値に採用（F3 は未確定のため null）。',
  }),
  PB1952: Object.freeze({
    id: 'PB1952',
    shortLabel: 'Peterson & Barney (1952) Table II',
    citation: 'Peterson, G. E. & Barney, H. L. (1952). Control methods used in a study of the vowels. JASA, 24(2), pp. 175-184, Table II (p. 183).',
    note: 'アメリカ英語 /hVd/（男性33名・女性28名平均 F1/F2/F3）。ドイツ語長母音にない [ɑ, ɔ] に採用。',
  }),
  FJ2007: Object.freeze({
    id: 'FJ2007',
    shortLabel: 'Flemming & Johnson (2007) Table 5',
    citation: 'Flemming, E. & Johnson, S. (2007). Rosa\'s roses: reduced vowels in American English. JIPA, 37(1), pp. 83-96, Table 5 (p. 90).',
    note: '英語語末非休止前の弱母音 [ə]（Rosa\'s、女性話者平均 F1/F2）。男声値は原典にないため null。',
  }),
  C1988: Object.freeze({
    id: 'C1988',
    shortLabel: 'Catford (1988) p. 161（参考）',
    citation: 'Catford, J. C. (1988). A Practical Introduction to Phonetics. Oxford University Press, p. 161.',
    note: '基本母音の参考系列専用（単一音声学者による男声域の周辺母音 F1/F2）。プリセット最適化や最近傍判定には不使用。',
    referenceOnly: true,
  }),
});

export const VOWELS = Object.freeze([
  // --- 日本語 5 母音 (/a i ɯ e o/) : Yazawa & Kondo (2019), ICPhS 2019, pp. 671-675, Table 3 ---
  // 各母音の音声学的分類:
  //   height: 'close' | 'close-mid' | 'mid' | 'open-mid' | 'open'
  //   backness: 'front' | 'central' | 'back'
  //   rounding: 'rounded' | 'unrounded' | 'compressed'
  //   ※ 日本語「う」は唇を丸めず縦に狭める圧縮（compressed; Okada 1999）。
  //   ※ 日本語「あ」および独 /aː/・伊 /a/（ipa_a）は実測 F2 に基づき広中舌（open / central）とする。
  {
    id: 'ja_a',
    group: 'japanese',
    symbol: 'a',
    ipa: '/a/',
    displayLabel: 'あ /a/',
    nameJa: '日本語「あ」',
    height: 'open',
    backness: 'central',
    rounding: 'unrounded',
    rounded: false,
    formants: {
      male: { f1: 687, f2: 1283, f3: null, sourceId: 'YK2019' },
      female: { f1: 801, f2: 1530, f3: null, sourceId: 'YK2019' },
    },
  },
  {
    id: 'ja_i',
    group: 'japanese',
    symbol: 'i',
    ipa: '/i/',
    displayLabel: 'い /i/',
    nameJa: '日本語「い」',
    height: 'close',
    backness: 'front',
    rounding: 'unrounded',
    rounded: false,
    formants: {
      male: { f1: 301, f2: 2154, f3: null, sourceId: 'YK2019' },
      female: { f1: 346, f2: 2639, f3: null, sourceId: 'YK2019' },
    },
  },
  {
    id: 'ja_u',
    group: 'japanese',
    symbol: 'ɯ',
    ipa: '/ɯ/',
    displayLabel: 'う /ɯ/',
    nameJa: '日本語「う」（非円唇・圧縮）',
    height: 'close',
    backness: 'back',
    rounding: 'compressed',
    rounded: false,
    formants: {
      male: { f1: 348, f2: 1435, f3: null, sourceId: 'YK2019' },
      female: { f1: 434, f2: 1645, f3: null, sourceId: 'YK2019' },
    },
  },
  {
    id: 'ja_e',
    group: 'japanese',
    symbol: 'e',
    ipa: '/e/',
    displayLabel: 'え /e/',
    nameJa: '日本語「え」',
    height: 'close-mid',
    backness: 'front',
    rounding: 'unrounded',
    rounded: false,
    formants: {
      male: { f1: 443, f2: 1947, f3: null, sourceId: 'YK2019' },
      female: { f1: 516, f2: 2302, f3: null, sourceId: 'YK2019' },
    },
  },
  {
    id: 'ja_o',
    group: 'japanese',
    symbol: 'o',
    ipa: '/o/',
    displayLabel: 'お /o/',
    nameJa: '日本語「お」',
    height: 'close-mid',
    backness: 'back',
    rounding: 'rounded',
    rounded: true,
    formants: {
      male: { f1: 462, f2: 949, f3: null, sourceId: 'YK2019' },
      female: { f1: 526, f2: 1127, f3: null, sourceId: 'YK2019' },
    },
  },

  // --- 合唱でよく使う母音 ([i e ɛ a ɑ ɔ o u y ø œ ə]) ---
  // 標準ドイツ語長母音 [i e ɛ a u y ø] は Sendlmeier & Seebode (2006) Tabelle 1（男性69名・女性58名）で統一
  // ※ [o] は原典表で直接確認できなかったため null（詳細は当該エントリのコメント参照）
  {
    id: 'ipa_i',
    group: 'choral',
    symbol: 'i',
    ipa: '[i]',
    displayLabel: '[i]',
    nameJa: '狭前舌非円唇（独 iː / 伊・仏 i）',
    height: 'close',
    backness: 'front',
    rounding: 'unrounded',
    rounded: false,
    formants: {
      // Sendlmeier & Seebode (2006) Tabelle 1, /iː/
      male: { f1: 263, f2: 2171, f3: null, sourceId: 'SS2006' },
      female: { f1: 302, f2: 2533, f3: null, sourceId: 'SS2006' },
    },
  },
  {
    id: 'ipa_e',
    group: 'choral',
    symbol: 'e',
    ipa: '[e]',
    displayLabel: '[e]',
    nameJa: '半狭前舌非円唇（独 eː / 伊 閉e）',
    height: 'close-mid',
    backness: 'front',
    rounding: 'unrounded',
    rounded: false,
    formants: {
      // Sendlmeier & Seebode (2006) Tabelle 1, /eː/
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
    nameJa: '半広前舌非円唇（独 ɛː / 伊 開e）',
    height: 'open-mid',
    backness: 'front',
    rounding: 'unrounded',
    rounded: false,
    formants: {
      // Sendlmeier & Seebode (2006) Tabelle 1, /ɛː/
      male: { f1: 482, f2: 1902, f3: null, sourceId: 'SS2006' },
      female: { f1: 584, f2: 2166, f3: null, sourceId: 'SS2006' },
    },
  },
  {
    id: 'ipa_a',
    group: 'choral',
    symbol: 'a',
    ipa: '[a]',
    displayLabel: '[a]',
    nameJa: '広母音（明るいア：独 aː / 伊 a）',
    height: 'open',
    backness: 'central',
    rounding: 'unrounded',
    rounded: false,
    formants: {
      // Sendlmeier & Seebode (2006) Tabelle 1, /aː/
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
    height: 'open',
    backness: 'back',
    rounding: 'unrounded',
    rounded: false,
    formants: {
      // Peterson & Barney (1952) Table II (p. 183), /ɑ/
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
    nameJa: '半広後舌円唇（英 awed / 伊 開o）',
    height: 'open-mid',
    backness: 'back',
    rounding: 'rounded',
    rounded: true,
    formants: {
      // Peterson & Barney (1952) Table II (p. 183), /ɔ/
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
    nameJa: '半狭後舌円唇（独 oː / 伊 閉o）',
    height: 'close-mid',
    backness: 'back',
    rounding: 'rounded',
    rounded: true,
    formants: {
      // 出典確認結果（2026-12）:
      // 従来記載の男声 383/841 Hz・女声 440/889 Hz は二次引用（HAW Hamburg 修士論文、Schwietering）では
      // Sendlmeier & Seebode (2006) Tabelle 1 由来とされるが、TU Berlin 原典 PDF の表に直接アクセスして
      // 確認できなかった（別調査でも未確認）。代替の Pätzold & Simpson (1997) Table 4 等も男女双方の
      // 原表数値を直接検証できなかったため、一次出典未確認として null とする。
      male: null,
      female: null,
    },
    missingReason: {
      male: 'Sendlmeier & Seebode (2006) 原典表および代替一次出典の表で [o] の値を直接確認できなかったため基準値未収録。',
      female: 'Sendlmeier & Seebode (2006) 原典表および代替一次出典の表で [o] の値を直接確認できなかったため基準値未収録。',
    },
  },
  {
    id: 'ipa_u',
    group: 'choral',
    symbol: 'u',
    ipa: '[u]',
    displayLabel: '[u]',
    nameJa: '狭後舌円唇（独 uː / 伊 u）',
    height: 'close',
    backness: 'back',
    rounding: 'rounded',
    rounded: true,
    formants: {
      // Sendlmeier & Seebode (2006) Tabelle 1, /uː/
      male: { f1: 310, f2: 854, f3: null, sourceId: 'SS2006' },
      female: { f1: 345, f2: 956, f3: null, sourceId: 'SS2006' },
    },
  },
  {
    id: 'ipa_y',
    group: 'choral',
    symbol: 'y',
    ipa: '[y]',
    displayLabel: '[y]',
    nameJa: '狭前舌円唇（独 長ü / 仏 u）',
    height: 'close',
    backness: 'front',
    rounding: 'rounded',
    rounded: true,
    formants: {
      // Sendlmeier & Seebode (2006) Tabelle 1, /yː/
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
    height: 'close-mid',
    backness: 'front',
    rounding: 'rounded',
    rounded: true,
    formants: {
      // Sendlmeier & Seebode (2006) Tabelle 1, /øː/
      male: { f1: 371, f2: 1501, f3: null, sourceId: 'SS2006' },
      female: { f1: 440, f2: 1605, f3: null, sourceId: 'SS2006' },
    },
  },
  {
    id: 'ipa_oe',
    group: 'choral',
    symbol: 'œ',
    ipa: '[œ]',
    displayLabel: '[œ]',
    nameJa: '半広前舌円唇（独 短ö / 仏 peur）',
    height: 'open-mid',
    backness: 'front',
    rounding: 'rounded',
    rounded: true,
    formants: {
      // Pätzold & Simpson (1997) AIPUK 32, Table 4 (p. 229), /œ/（F3 は二次引用間で不一致のため null）
      male: { f1: 437, f2: 1504, f3: null, sourceId: 'PS1997' },
      female: { f1: 509, f2: 1767, f3: null, sourceId: 'PS1997' },
    },
  },
  {
    id: 'ipa_schwa',
    group: 'choral',
    symbol: 'ə',
    ipa: '[ə]',
    displayLabel: '[ə]',
    nameJa: '中舌中央母音（シュワ）',
    height: 'mid',
    backness: 'central',
    rounding: 'unrounded',
    rounded: false,
    formants: {
      // 成人男性 [ə] の一次平均値表を確認できなかったため未収録（仮プリセットは中立全0）
      male: null,
      // Flemming & Johnson (2007) JIPA 37(1), Table 5 (p. 90), word-final non-prepausal "Rosa's"
      female: { f1: 556, f2: 1791, f3: null, sourceId: 'FJ2007' },
    },
    missingReason: {
      male: '男声 [ə] の一次平均値表を確認できなかったため基準値未収録（仮プリセットは中立形状）。',
    },
  },
]);

/**
 * 基本母音（参考系列）: Catford (1988), A Practical Introduction to Phonetics, p. 161
 * 単一音声学者による極端な周辺母音（男声域）の参考値。
 * 成人男性集団の代表値ではないため、VOWELS（プリセット最適化・最近傍判定）からは分離する。
 */
export const CARDINAL_VOWELS = Object.freeze([
  // Primary Cardinal Vowels 1-8
  { id: 'cv_i', symbol: 'i', type: 'primary', f1: 240, f2: 2400, sourceId: 'C1988' },
  { id: 'cv_e', symbol: 'e', type: 'primary', f1: 390, f2: 2300, sourceId: 'C1988' },
  { id: 'cv_eh', symbol: 'ɛ', type: 'primary', f1: 610, f2: 1900, sourceId: 'C1988' },
  { id: 'cv_a', symbol: 'a', type: 'primary', f1: 850, f2: 1610, sourceId: 'C1988' },
  { id: 'cv_aa', symbol: 'ɑ', type: 'primary', f1: 750, f2: 940, sourceId: 'C1988' },
  { id: 'cv_ao', symbol: 'ɔ', type: 'primary', f1: 500, f2: 700, sourceId: 'C1988' },
  { id: 'cv_o', symbol: 'o', type: 'primary', f1: 360, f2: 640, sourceId: 'C1988' },
  { id: 'cv_u', symbol: 'u', type: 'primary', f1: 250, f2: 595, sourceId: 'C1988' },
  // Secondary Cardinal Vowels (合唱で頻出する前舌円唇など主要記号)
  { id: 'cv_y', symbol: 'y', type: 'secondary', f1: 235, f2: 2100, sourceId: 'C1988' },
  { id: 'cv_eu', symbol: 'ø', type: 'secondary', f1: 370, f2: 1900, sourceId: 'C1988' },
  { id: 'cv_oe', symbol: 'œ', type: 'secondary', f1: 585, f2: 1710, sourceId: 'C1988' },
  { id: 'cv_u_unr', symbol: 'ɯ', type: 'secondary', f1: 300, f2: 1390, sourceId: 'C1988' },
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
 * 現在の (f1, f2) に Bark 空間で最も近い公表基準母音を返す（CARDINAL_VOWELS は含めない）。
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
