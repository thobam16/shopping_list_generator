import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateIngredients, normalizeRecipe, validateRecipe, formatQuantity, assertSafeProject, safeImageUrl, decodeFirestoreDocument, editorIsEnabled, normalizeShoppingState } from '../src/model.js';

const recipe = (id, ingredients) => ({ id, title: id, ingredients });
const ingredient = (name, quantity, unit = 'grams', category = 'pantry') => ({ name, quantity, unit, category });

test('combines normalized names while preserving incompatible units and selected recipes', () => {
  const actual = aggregateIngredients([
    recipe('a', [ingredient(' Rice ', 100), ingredient('Rice', 1, 'cups')]),
    recipe('b', [ingredient('rice', 200)]),
    recipe('c', [ingredient('Rice', 500)])
  ], ['a', 'b']);
  assert.equal(actual.length, 2);
  assert.equal(actual.find(item => item.unit === 'grams').quantity, 300);
  assert.equal(actual.find(item => item.unit === 'cups').quantity, 1);
});

test('keeps unfamiliar shopping categories visible and sorts by aisle then name', () => {
  const actual = aggregateIngredients([recipe('a', [ingredient('Zest', 1, 'grams', 'unknown'), ingredient('Tomato', 1, 'units', 'produce'), ingredient('Apple', 1, 'units', 'produce')])], ['a']);
  assert.deepEqual(actual.map(item => [item.name, item.category]), [['Apple', 'produce'], ['Tomato', 'produce'], ['Zest', 'other']]);
});

test('rounds floating point addition, rejects malformed quantities and does not lose ingredients', () => {
  assert.equal(aggregateIngredients([recipe('a', [ingredient('Salt', 0.1), ingredient('salt', 0.2)])], ['a'])[0].quantity, 0.3);
  assert.throws(() => aggregateIngredients([recipe('a', [ingredient('Salt', '1/2')])], ['a']), /quantity/);
  assert.throws(() => aggregateIngredients([recipe('a', [])], ['a']), /no ingredients/);
  assert.equal(formatQuantity(0.3), '0.3');
});

test('normalization preserves additional fields and arbitrary units', () => {
  const source = { ...recipe('a', [ingredient('Salt', '2', 'pinches', 'seasoning')]), originalSource: { url: 'https://example.org' } };
  const normalized = normalizeRecipe(source);
  assert.deepEqual(normalized.originalSource, source.originalSource);
  assert.equal(normalized.ingredients[0].unit, 'pinches');
  assert.equal(normalized.ingredients[0].quantity, 2);
  assert.equal(normalized.cuisine, 'General');
});

test('recipe validation rejects destructive or incomplete input', () => {
  assert.throws(() => validateRecipe(recipe('a', [ingredient('Salt', -1)])), /greater than zero/);
  assert.throws(() => validateRecipe(recipe('a', [])), /at least one ingredient/);
  assert.throws(() => validateRecipe(recipe('a/b', [ingredient('Salt', 1)])), /Invalid recipe ID/);
  assert.throws(() => validateRecipe({ ...recipe('a', [ingredient('Salt', 1)]), cuisine: 'x'.repeat(101) }), /cuisine/);
  assert.throws(() => validateRecipe(recipe('a', Array.from({ length: 501 }, () => ingredient('Salt', 1)))), /500 ingredients/);
});

test('only an explicit boolean editor approval grants editing', () => {
  assert.equal(editorIsEnabled({ enabled: true }), true);
  for (const value of [undefined, null, {}, { enabled: false }, { enabled: 'true' }, { enabled: 1 }]) assert.equal(editorIsEnabled(value), false);
});

test('corrupted saved checklist data cannot hide valid items or inflate progress', () => {
  const state = normalizeShoppingState({
    items: [null, 'bad', { name: 'Missing quantity', key: 'bad' }, { name: ' Salt ', key: 'salt', quantity: 1, unit: 'tsp', category: 'old-category' }, { name: 'Duplicate salt', key: 'salt', quantity: 2 }, { name: 'Rice', key: 'rice', quantity: 100, unit: 'grams', category: 'pantry' }],
    checked: ['salt', 'salt', 'removed', null], recipes: [null, { id: 'a', title: 'Rice bowl' }, { id: 'bad' }]
  });
  assert.equal(state.items.length, 2);
  assert.equal(state.items[0].name, 'Salt');
  assert.equal(state.items[0].category, 'other');
  assert.deepEqual(state.checked, ['salt']);
  assert.deepEqual(state.recipes, [{ id: 'a', title: 'Rice bowl' }]);
  assert.deepEqual(normalizeShoppingState(null), { items: [], checked: [], recipes: [] });
});

test('original project cannot be used as a cloud target', () => {
  assert.throws(() => assertSafeProject('shopping-list-generator-14c2e'), /protected/);
  assert.throws(() => assertSafeProject(null), /protected/);
  assert.equal(assertSafeProject('cook-new-project'), 'cook-new-project');
});

test('images allow normal photo URLs and reject active content', () => {
  assert.equal(safeImageUrl('javascript:alert(1)'), '');
  assert.equal(safeImageUrl('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.equal(safeImageUrl('data:image/jpeg;base64,YWJj'), 'data:image/jpeg;base64,YWJj');
  assert.equal(safeImageUrl('data/photos/a.jpg'), 'data/photos/a.jpg');
});

test('public REST decoding handles nested ingredients, empty arrays and unknown recipe fields', () => {
  const result = decodeFirestoreDocument({ name: 'projects/new/databases/(default)/documents/recipes/abc', fields: {
    title: { stringValue: 'Rice' },
    ingredients: { arrayValue: { values: [{ mapValue: { fields: { name: { stringValue: 'Rice' }, quantity: { doubleValue: 0.5 }, unit: { stringValue: 'cups' } } } }] } },
    tags: { arrayValue: {} },
    source: { mapValue: { fields: { page: { integerValue: '42' }, reviewed: { booleanValue: false } } } },
    veryLargeReference: { integerValue: '9007199254740993' }
  } });
  assert.equal(result.id, 'abc');
  assert.deepEqual(result.ingredients, [{ name: 'Rice', quantity: 0.5, unit: 'cups' }]);
  assert.deepEqual(result.tags, []);
  assert.deepEqual(result.source, { page: 42, reviewed: false });
  assert.equal(result.veryLargeReference, '9007199254740993');
});
