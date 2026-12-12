import test from 'node:test';
import assert from 'node:assert/strict';

import {
  VOWELS,
  VOWEL_SOURCES,
  CARDINAL_VOWELS,
  getVowelById,
  findNearestVowel,
} from '../js/vowelData.js';

test('Catford (1988) はプリセット目標 VOWELS ではなく別系列 CARDINAL_VOWELS に分離されている', () => {
  for (const v of VOWELS) {
    for (const vt of ['male', 'female']) {
      const ref = v.formants[vt];
      if (!ref) continue;
      assert.notEqual(
        ref.sourceId,
        'C1988',
        `${v.id} (${vt}) に Catford (1988) が混入していないこと`
      );
      assert.ok(VOWEL_SOURCES[ref.sourceId], `出典 ${ref.sourceId} が定義されていること`);
    }
  }
  assert.ok(CARDINAL_VOWELS.length >= 8);
  assert.ok(CARDINAL_VOWELS.every((cv) => cv.sourceId === 'C1988'));

  // findNearestVowel が CARDINAL_VOWELS を返さないこと
  const near = findNearestVowel(360, 640, 'male', 'all');
  assert.ok(near && !near.vowel.id.startsWith('cv_'));
});

test('男女両方の一次データがある全母音で同一出典に揃い、女声の F1/F2 が男声より高い', () => {
  for (const v of VOWELS) {
    const m = v.formants.male;
    const f = v.formants.female;
    if (m && f) {
      assert.equal(
        m.sourceId,
        f.sourceId,
        `${v.id}: 男女で出典が混在していないこと (${m.sourceId} vs ${f.sourceId})`
      );
      assert.ok(
        f.f1 > m.f1,
        `${v.id}: 女声 F1 (${f.f1}) > 男声 F1 (${m.f1})`
      );
      assert.ok(
        f.f2 > m.f2,
        `${v.id}: 女声 F2 (${f.f2}) > 男声 F2 (${m.f2})`
      );
    }
  }
});

test('未確認データは null と理由が明記され、日本語5母音と [ə] の出典が正確である', () => {
  const jaA = getVowelById('ja_a');
  assert.equal(jaA.formants.male.sourceId, 'YK2019');
  assert.equal(jaA.formants.female.sourceId, 'YK2019');

  const ipaU = getVowelById('ipa_u');
  assert.ok(ipaU.formants.male && ipaU.formants.female);
  assert.equal(ipaU.formants.male.sourceId, 'SS2006');
  assert.equal(ipaU.formants.female.sourceId, 'SS2006');

  // [o] は原典表で直接確認できなかったため null と理由を明記
  const ipaO = getVowelById('ipa_o');
  assert.equal(ipaO.formants.male, null);
  assert.equal(ipaO.formants.female, null);
  assert.ok(ipaO.missingReason && typeof ipaO.missingReason.male === 'string');
  assert.ok(ipaO.missingReason && typeof ipaO.missingReason.female === 'string');

  const schwa = getVowelById('ipa_schwa');
  assert.equal(schwa.formants.male, null);
  assert.ok(schwa.missingReason && typeof schwa.missingReason.male === 'string');
  assert.equal(schwa.formants.female.sourceId, 'FJ2007');
  assert.ok(schwa.formants.female.f1 < 600, '女声 [ə] の F1 が休止前開口の過大値でないこと');
});
