#!/usr/bin/env node
/**
 * 公表フォルマント基準値から各母音の調音プリセットを数値最適化し、
 * js/presets.json に書き出すスクリプト。
 *
 * 実行方法:
 *   node tools/make-presets.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createNeutralParams } from '../js/articulator.js';
import { VOWELS } from '../js/vowelData.js';
import { optimizeVowelPreset } from '../js/optimizer.js';
import { FALLBACK_PRESETS } from '../js/presets.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const outPath = path.resolve(__dirname, '../js/presets.json');

const result = {
  meta: {
    provisional: false,
    generatedAt: new Date().toISOString(),
    note: 'tools/make-presets.mjs による数値最適化済みプリセット（基準値未収録項目は仮プリセットを維持）。',
  },
  male: {},
  female: {},
};

for (const voiceType of ['male', 'female']) {
  console.log(`\n=== ${voiceType === 'male' ? '男声 (17.5 cm)' : '女声 (14.5 cm)'} ===`);
  for (const vowel of VOWELS) {
    const ref = vowel.formants[voiceType];
    const seed = FALLBACK_PRESETS[voiceType][vowel.id] || createNeutralParams();

    if (!ref) {
      // 出典未確認の基準値は最適化せず、仮プリセット（例: 中立または男声対応値）を維持
      const fallback = (voiceType === 'female' && result.male[vowel.id])
        ? { ...result.male[vowel.id] }
        : { ...seed };
      result[voiceType][vowel.id] = fallback;
      console.log(`  ${vowel.id.padEnd(10)} ${vowel.displayLabel.padEnd(8)} : 基準値未収録（仮プリセット維持）`);
      continue;
    }

    const opt = optimizeVowelPreset(ref, voiceType, {
      initialGuess: seed,
      rounded: Boolean(vowel.rounded),
      maxIter: 260,
    });
    result[voiceType][vowel.id] = opt.params;

    const a = opt.achievedFormants;
    const e1 = a.f1 ? (((a.f1 - ref.f1) / ref.f1) * 100).toFixed(1) : '--';
    const e2 = a.f2 ? (((a.f2 - ref.f2) / ref.f2) * 100).toFixed(1) : '--';
    console.log(
      `  ${vowel.id.padEnd(10)} ${vowel.displayLabel.padEnd(8)} : ` +
      `目標 (${ref.f1}/${ref.f2}${ref.f3 ? `/${ref.f3}` : ''}) -> ` +
      `計算 (${a.f1}/${a.f2}${a.f3 ? `/${a.f3}` : ''}) ` +
      `誤差 F1:${e1}% F2:${e2}%`
    );
  }
}

fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(`\n書き出し完了: ${outPath}`);
