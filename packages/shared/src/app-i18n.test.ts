/** The app's hand-written words: Hindi has every English key, with the same placeholders, and nothing empty. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_AREA_NAMES, APP_AREAS, builtinAppStrings, fill, placeholders, splitPlaceholders } from './i18n/index.ts';

for (const area of APP_AREA_NAMES) {
  const { en, hi, about } = APP_AREAS[area] as { en: Record<string, string>; hi: Record<string, string>; about: string };
  test(`app words "${area}": Hindi matches English key for key, placeholder for placeholder`, () => {
    assert.ok(about.trim(), 'about says where the words appear');
    assert.deepEqual(Object.keys(hi).sort(), Object.keys(en).sort());
    for (const key of Object.keys(en)) {
      assert.ok(en[key]!.trim(), `en.${key} is empty`);
      assert.ok(hi[key]!.trim(), `hi.${key} is empty`);
      assert.deepEqual(placeholders(hi[key]!), placeholders(en[key]!), `${area}.${key}: placeholders differ`);
    }
  });
}

test('app words: area keys are names a JSON schema takes', () => {
  for (const area of APP_AREA_NAMES) for (const key of Object.keys(APP_AREAS[area].en)) assert.match(key, /^[A-Za-z][A-Za-z0-9_]*$/, `${area}.${key}`);
});

test('fill puts values in and leaves unknown placeholders', () => {
  assert.equal(fill('It works for {minutes} minutes.', { minutes: 10 }), 'It works for 10 minutes.');
  assert.equal(fill('{a} and {b}', { a: 'x' }), 'x and {b}');
  assert.equal(fill('no vars'), 'no vars');
  assert.deepEqual(placeholders('{b} {a} {b}'), ['a', 'b']);
});

test('splitPlaceholders keeps the text around each placeholder', () => {
  assert.deepEqual(splitPlaceholders('You are {who}.'), ['You are ', { name: 'who' }, '.']);
  assert.deepEqual(splitPlaceholders('{who}'), [{ name: 'who' }]);
});

test('builtinAppStrings has every area', () => {
  assert.deepEqual(Object.keys(builtinAppStrings('hi')).sort(), [...APP_AREA_NAMES].sort());
  assert.equal(builtinAppStrings('en').signin.title, 'Sign in to Melody');
});

test('no two groups name an area the same (a spread would hide one)', async () => {
  const groups = await Promise.all(['screens', 'make', 'practice', 'more'].map((g) => import(`./i18n/${g}/index.ts`)));
  const names = [...['signin', 'errors', 'nav'], ...groups.flatMap((m) => Object.keys(Object.values(m)[0] as object))];
  assert.equal(new Set(names).size, names.length, `repeated: ${names.filter((n, i) => names.indexOf(n) !== i).join(', ')}`);
});

test('no area grows too big for one translation call', () => {
  for (const area of APP_AREA_NAMES) assert.ok(Object.keys(APP_AREAS[area].en).length <= 120, `${area} has more than 120 keys: split it`);
});
