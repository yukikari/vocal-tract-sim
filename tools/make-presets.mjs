#!/usr/bin/env node
/**
 * 公表フォルマント基準値から各母音の4次元調音プリセット
 * （jawOpen, tongueFrontBack, tongueHeight, lipRound；舌尖・喉頭管は 0 固定）
 * を音声学的ソフト制約付きで数値最適化し、js/presets.json に書き出すスクリプト。
 *
 * - male / female: 話し声基準（larynxHeight = 0 固定）
 * - choir.male / choir.female: 合唱・伊羅基準（α = 0.96 相当の larynxHeight 固定、
 *   日本語「う」は w_u = 0.70 で独 [u] へ補間・円唇扱い）
 *
 * 実行方法:
 *   node tools/make-presets.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { VOWELS, getVowelById } from '../js/vowelData.js';
import { optimizeVowelPreset, DEFAULT_CONSTRAINT_WEIGHT } from '../js/optimizer.js';
import {
  FALLBACK_PRESETS,
  createNeutralUiParams,
  normalizeParams,
} from '../js/presets.js';
import {
  SINGING_DEFAULTS,
  larynxHeightForAlpha,
} from '../js/singingTargets.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const outPath = path.resolve(__dirname, '../js/presets.json');

const choirAlpha = SINGING_DEFAULTS.alpha;
const choirWU = SINGING_DEFAULTS.wU;
const choirLarynxHeight = {
  male: larynxHeightForAlpha(choirAlpha, 'male'),
  female: larynxHeightForAlpha(choirAlpha, 'female'),
};

const result = {
  meta: {
    provisional: false,
    paramsModel: '4-param-lipRound',
    choirAlpha,
    choirWU,
    choirLarynxHeight,
    generatedAt: new Date().toISOString(),
    note: 'tools/make-presets.mjs による音声学的制約付き4パラメータ数値最適化済みプリセット（male/female: 話し声・larynxHeight=0、choir.male/choir.female: 合唱/伊羅・α=0.96相当のlarynxHeight固定）。基準値未収録項目は仮プリセットを維持。',
  },
  male: {},
  female: {},
  choir: {
    male: {},
    female: {},
  },
};

function getClassification(vowel, overrideRounding = null) {
  return {
    height: vowel.height,
    backness: vowel.backness,
    rounding: overrideRounding || vowel.rounding,
  };
}

// 1. 話し声プリセット（male / female, larynxHeight = 0 固定）
for (const voiceType of ['male', 'female']) {
  console.log(`\n=== 話し声 ${voiceType === 'male' ? '男声 (17.5 cm)' : '女声 (14.5 cm)'} ===`);
  for (const vowel of VOWELS) {
    const ref = vowel.formants[voiceType];
    const seed = FALLBACK_PRESETS[voiceType][vowel.id] || createNeutralUiParams();

    if (!ref) {
      // 出典未確認の基準値は最適化せず、仮プリセット（舌尖・喉頭・喉頭管は 0 固定）を維持
      const baseFallback = (voiceType === 'female' && result.male[vowel.id])
        ? result.male[vowel.id]
        : seed;
      const normalized = normalizeParams(baseFallback);
      result[voiceType][vowel.id] = {
        ...normalized,
        tongueTipHeight: 0,
        larynxHeight: 0,
        epilarynxNarrow: 0,
      };
      console.log(`  ${vowel.id.padEnd(10)} ${vowel.displayLabel.padEnd(8)} : 基準値未収録（仮プリセット維持）`);
      continue;
    }

    const classification = getClassification(vowel);
    const opt = optimizeVowelPreset(ref, voiceType, {
      initialGuess: seed,
      classification,
      constraintWeight: DEFAULT_CONSTRAINT_WEIGHT,
      fixedParams: { larynxHeight: 0, epilarynxNarrow: 0 },
      maxIter: 260,
    });
    result[voiceType][vowel.id] = opt.params;

    const a = opt.achievedFormants;
    const p = opt.params;
    const e1 = a.f1 ? (((a.f1 - ref.f1) / ref.f1) * 100).toFixed(1) : '--';
    const e2 = a.f2 ? (((a.f2 - ref.f2) / ref.f2) * 100).toFixed(1) : '--';
    console.log(
      `  ${vowel.id.padEnd(10)} ${vowel.displayLabel.padEnd(8)} : ` +
      `目標 (${ref.f1}/${ref.f2}${ref.f3 ? `/${ref.f3}` : ''}) -> ` +
      `計算 (${a.f1}/${a.f2}${a.f3 ? `/${a.f3}` : ''}) ` +
      `誤差 F1:${e1}% F2:${e2}% | jaw:${p.jawOpen} fb:${p.tongueFrontBack} th:${p.tongueHeight} lr:${p.lipRound}`
    );
  }
}

// 2. 合唱・伊羅プリセット（choir.male / choir.female, α=0.96 相当の larynxHeight 固定）
for (const voiceType of ['male', 'female']) {
  const hChoir = choirLarynxHeight[voiceType];
  const deU = getVowelById('ipa_u')?.formants?.[voiceType] || null;
  console.log(`\n=== 合唱・伊羅 ${voiceType === 'male' ? '男声' : '女声'} (α=${choirAlpha}, larynxHeight=${hChoir}) ===`);

  for (const vowel of VOWELS) {
    const ref = vowel.formants[voiceType];
    const speechParams = result[voiceType][vowel.id] || FALLBACK_PRESETS[voiceType][vowel.id] || createNeutralUiParams();

    if (!ref) {
      const normalized = normalizeParams({
        ...speechParams,
        larynxHeight: hChoir,
        epilarynxNarrow: 0,
      });
      result.choir[voiceType][vowel.id] = {
        ...normalized,
        tongueTipHeight: 0,
        larynxHeight: hChoir,
        epilarynxNarrow: 0,
      };
      console.log(`  ${vowel.id.padEnd(10)} ${vowel.displayLabel.padEnd(8)} : 基準値未収録（仮プリセット+喉頭低下）`);
      continue;
    }

    let choirTarget;
    let choirClassification;
    let seed;

    if (vowel.id === 'ja_u' && deU) {
      // 日本語(合唱)「う」: 話し声「う」と独 [u] を w_u で補間してから α を掛け、円唇扱いで最適化
      choirTarget = {
        f1: choirAlpha * ((1 - choirWU) * ref.f1 + choirWU * deU.f1),
        f2: choirAlpha * ((1 - choirWU) * ref.f2 + choirWU * deU.f2),
        f3: null,
      };
      choirClassification = getClassification(vowel, 'rounded');
      const ipaUSeed = result[voiceType].ipa_u || FALLBACK_PRESETS[voiceType].ipa_u;
      seed = {
        jawOpen: (1 - choirWU) * speechParams.jawOpen + choirWU * ipaUSeed.jawOpen,
        tongueFrontBack: (1 - choirWU) * speechParams.tongueFrontBack + choirWU * ipaUSeed.tongueFrontBack,
        tongueHeight: (1 - choirWU) * speechParams.tongueHeight + choirWU * ipaUSeed.tongueHeight,
        lipRound: (1 - choirWU) * speechParams.lipRound + choirWU * ipaUSeed.lipRound,
      };
    } else {
      choirTarget = {
        f1: choirAlpha * ref.f1,
        f2: choirAlpha * ref.f2,
        f3: ref.f3 ? choirAlpha * ref.f3 : null,
      };
      choirClassification = getClassification(vowel);
      seed = speechParams;
    }

    const opt = optimizeVowelPreset(choirTarget, voiceType, {
      initialGuess: seed,
      classification: choirClassification,
      constraintWeight: DEFAULT_CONSTRAINT_WEIGHT,
      fixedParams: { larynxHeight: hChoir, epilarynxNarrow: 0 },
      maxIter: 260,
    });
    result.choir[voiceType][vowel.id] = opt.params;

    const a = opt.achievedFormants;
    const p = opt.params;
    const tf1 = Math.round(choirTarget.f1);
    const tf2 = Math.round(choirTarget.f2);
    const e1 = a.f1 ? (((a.f1 - choirTarget.f1) / choirTarget.f1) * 100).toFixed(1) : '--';
    const e2 = a.f2 ? (((a.f2 - choirTarget.f2) / choirTarget.f2) * 100).toFixed(1) : '--';
    console.log(
      `  ${vowel.id.padEnd(10)} ${vowel.displayLabel.padEnd(8)} : ` +
      `目標 (${tf1}/${tf2}) -> 計算 (${a.f1}/${a.f2}) ` +
      `誤差 F1:${e1}% F2:${e2}% | jaw:${p.jawOpen} fb:${p.tongueFrontBack} th:${p.tongueHeight} lr:${p.lipRound} lx:${p.larynxHeight}`
    );
  }
}

fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(`\n書き出し完了: ${outPath}`);
