import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const seed = [{ id: 'rice', title: 'Rice bowl', cuisine: 'Asian', instructions: 'Cook the rice.', image: 'data:image/jpeg;base64,YWJj', ingredients: [{ name: 'Rice', quantity: 100, unit: 'grams', category: 'pantry' }], originalSource: { page: 42 } }];

async function fixture(t, config = null) {
  const directory = await mkdtemp(join(tmpdir(), 'cook-data-test-'));
  const path = join(directory, 'data.mjs');
  const source = (await readFile(new URL('../src/data.js', import.meta.url), 'utf8'))
    .replace("import { firebaseConfig } from '../firebase-config.js';", `const firebaseConfig = ${JSON.stringify(config)};`)
    .replace("from './model.js'", `from '${new URL('../src/model.js', import.meta.url).href}'`);
  await writeFile(path, source);
  const values = new Map();
  const savedGlobals = new Map(['localStorage', 'fetch'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) } });
  globalThis.fetch = async () => ({ ok: true, json: async () => structuredClone(seed) });
  t.after(async () => {
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await unlink(path);
    await rmdir(directory);
  });
  return { api: await import(pathToFileURL(path)), values };
}

test('local save, export, delete and restore preserve IDs, photos and additional fields', async t => {
  const { api } = await fixture(t);
  assert.equal(api.mode(), 'local');
  const recipes = await api.getRecipes();
  recipes[0].title = 'Changed outside the store';
  assert.equal((await api.getRecipes())[0].title, 'Rice bowl');
  const id = await api.saveRecipe({ ...seed[0], title: 'Updated rice bowl' });
  assert.equal(id, 'rice');
  const backup = await api.exportRecipes();
  assert.equal(backup.recipes[0].image, seed[0].image);
  assert.deepEqual(backup.recipes[0].originalSource, { page: 42 });
  await api.deleteRecipe('rice');
  assert.equal((await api.getRecipes()).length, 0);
  assert.equal(await api.importRecipes(backup), 1);
  const restored = (await api.getRecipes())[0];
  assert.equal(restored.id, 'rice');
  assert.equal(restored.title, 'Updated rice bowl');
  assert.equal(restored.image, seed[0].image);
});

test('an import collision rejects the whole import and cannot overwrite existing recipes', async t => {
  const { api } = await fixture(t);
  await assert.rejects(api.importRecipes({ schemaVersion: 1, recipes: [{ ...seed[0], id: 'new' }, { ...seed[0], title: 'Overwritten' }] }), /never overwrites/);
  assert.deepEqual((await api.getRecipes()).map(recipe => recipe.title), ['Rice bowl']);
});

test('a failed persistent write never reports success or changes in-memory recipes', async t => {
  const { api } = await fixture(t);
  localStorage.setItem = () => { throw new Error('Quota exceeded'); };
  await assert.rejects(api.saveRecipe({ ...seed[0], title: 'Unsaved' }), /could not save/);
  assert.equal((await api.getRecipes())[0].title, 'Rice bowl');
});

test('public cloud reading paginates without importing the Firebase SDK and caches media', async t => {
  const { api } = await fixture(t, { projectId: 'cook-test', apiKey: 'public-web-key' });
  const calls = [];
  globalThis.fetch = async input => {
    const url = new URL(input);
    calls.push(url);
    if (url.pathname.includes('/recipeImages/')) return { ok: true, json: async () => ({ name: 'projects/cook-test/databases/(default)/documents/recipeImages/a', fields: { data: { stringValue: 'data:image/jpeg;base64,YWJj' } } }) };
    const id = url.searchParams.has('pageToken') ? 'b' : 'a';
    return { ok: true, json: async () => ({ documents: [{ name: `projects/cook-test/databases/(default)/documents/recipes/${id}`, fields: { title: { stringValue: id }, hasImage: { booleanValue: true }, imageRevision: { stringValue: 'v1' } } }], ...(id === 'a' ? { nextPageToken: 'next' } : {}) }) };
  };
  const recipes = await api.getRecipes();
  assert.deepEqual(recipes.map(recipe => recipe.id), ['a', 'b']);
  assert.equal(calls[1].searchParams.get('pageToken'), 'next');
  assert.equal(await api.loadRecipeImage(recipes[0]), 'data:image/jpeg;base64,YWJj');
  assert.equal(await api.loadRecipeImage(recipes[0]), 'data:image/jpeg;base64,YWJj');
  assert.equal(calls.filter(url => url.pathname.includes('/recipeImages/')).length, 1);
  assert.ok(calls.every(url => url.hostname === 'firestore.googleapis.com'));
});

test('the protected original Firebase project is rejected before any network request', async t => {
  const { api } = await fixture(t, { projectId: 'shopping-list-generator-14c2e' });
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw new Error('Unexpected request'); };
  await assert.rejects(api.getRecipes(), /protected/);
  await assert.rejects(api.saveRecipe(seed[0]), /protected/);
  await assert.rejects(api.deleteRecipe('rice'), /protected/);
  await assert.rejects(api.importRecipes({ schemaVersion: 1, recipes: seed }), /protected/);
  assert.equal(requests, 0);
});

test('backup export fails for a missing cloud photo but permits recipes without a photo', async t => {
  const { api } = await fixture(t, { projectId: 'cook-test' });
  let hasImage = true;
  let mediaRequests = 0;
  globalThis.fetch = async input => {
    if (new URL(input).pathname.includes('/recipeImages/')) {
      mediaRequests += 1;
      return { ok: false, status: 404 };
    }
    return { ok: true, json: async () => ({ documents: [{ name: 'projects/cook-test/databases/(default)/documents/recipes/rice', fields: { title: { stringValue: 'Rice bowl' }, hasImage: { booleanValue: hasImage }, imageRevision: { stringValue: 'v1' } } }] }) };
  };
  await assert.rejects(api.exportRecipes(), /photo for “Rice bowl” is unavailable.*Reload/);
  hasImage = false;
  const exported = await api.exportRecipes();
  assert.equal(exported.recipes.length, 1);
  assert.equal(exported.recipes[0].image, '');
  assert.equal(mediaRequests, 1);
});
