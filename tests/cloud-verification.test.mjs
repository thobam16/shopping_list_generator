import test from 'node:test';
import assert from 'node:assert/strict';
import { compareCloudCopy, verifyCloudCopy } from '../scripts/verify-cloud-copy.mjs';

const original = { id: 'rice', title: 'Rice', cuisine: 'General', instructions: 'Boil.', image: 'data:image/jpeg;base64,YWJj', ingredients: [{ name: 'Rice', quantity: 100, unit: 'grams', category: 'pantry', note: 'rinsed' }], source: { page: 42 } };
const backup = { schemaVersion: 1, recipes: [original] };
const cloud = { ...original, image: '', hasImage: true, imageRevision: 'revision', updatedAt: '2026-12-01' };
const media = { id: 'rice', data: original.image, revision: 'revision' };

test('cloud-copy comparison preserves every legacy field and checks photo bytes', () => {
  assert.deepEqual(compareCloudCopy(backup, [cloud], [media]), { recipes: 1, embeddedImages: 1, imageBytes: 3, ingredientRows: 1, addedSchemaDefaults: [] });
  assert.throws(() => compareCloudCopy(backup, [{ ...cloud, source: { page: 43 } }], [media]), /rice.source/);
  assert.throws(() => compareCloudCopy(backup, [cloud], [{ ...media, data: 'data:image/jpeg;base64,YWJk' }]), /Photo bytes differ/);
  assert.throws(() => compareCloudCopy(backup, [cloud], [{ ...media, revision: 'different' }]), /revision mismatch/);
  const timestamped = { schemaVersion: 1, recipes: [{ ...original, updatedAt: 'original timestamp' }] };
  assert.throws(() => compareCloudCopy(timestamped, [cloud], [media]), /rice.updatedAt/);
});

test('cloud-copy comparison reports only allowed defaults for originally absent fields', () => {
  const { cuisine, instructions, ...withoutFields } = original;
  const missing = { schemaVersion: 1, recipes: [withoutFields] };
  const defaulted = { ...cloud, cuisine: 'General', instructions: '' };
  assert.deepEqual(compareCloudCopy(missing, [defaulted], [media]).addedSchemaDefaults, [
    { id: 'rice', field: 'cuisine', value: 'General' },
    { id: 'rice', field: 'instructions', value: '' }
  ]);
  assert.throws(() => compareCloudCopy(missing, [{ ...defaulted, cuisine: 'Italian' }], [media]), /rice.cuisine/);
  assert.throws(() => compareCloudCopy(missing, [{ ...defaulted, instructions: 'New instructions' }], [media]), /rice.instructions/);
  assert.throws(() => compareCloudCopy(backup, [defaulted], [media]), /rice.instructions/);
  assert.throws(() => compareCloudCopy(missing, [{ ...defaulted, unknownDefault: '' }], [media]), /rice.unknownDefault/);
});

test('cloud-copy comparison rejects missing, extra and duplicate records', () => {
  assert.throws(() => compareCloudCopy(backup, [], [media]), /1 missing/);
  assert.throws(() => compareCloudCopy(backup, [cloud, { ...cloud, id: 'extra' }], [media]), /1 extra/);
  assert.throws(() => compareCloudCopy(backup, [cloud], []), /Photo IDs differ/);
  assert.throws(() => compareCloudCopy(backup, [cloud], [media, { ...media, id: 'extra' }]), /Photo IDs differ/);
  assert.throws(() => compareCloudCopy(backup, [cloud, cloud], [media]), /Duplicate/);
});

test('cloud verifier blocks the protected project before any network request', async () => {
  let calls = 0;
  await assert.rejects(verifyCloudCopy(backup, { config: { projectId: 'shopping-list-generator-14c2e' }, fetcher: async () => { calls += 1; } }), /original database is protected/);
  assert.equal(calls, 0);
});

const typed = value => value === null ? { nullValue: null } : Array.isArray(value) ? { arrayValue: { values: value.map(typed) } } : typeof value === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, typed(item)])) } } : typeof value === 'number' ? { doubleValue: value } : typeof value === 'boolean' ? { booleanValue: value } : { stringValue: value };
const document = (collection, record) => ({ name: `projects/cook-test/databases/(default)/documents/${collection}/${record.id}`, fields: typed(Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'id'))).mapValue.fields });

test('cloud verifier reads both collections with GET only and follows pagination', async () => {
  const calls = [];
  const report = await verifyCloudCopy(backup, { config: { projectId: 'cook-test' }, fetcher: async (input, options) => {
    const url = new URL(input);
    calls.push({ url, options });
    const images = url.pathname.endsWith('/recipeImages');
    const page = images ? { documents: [document('recipeImages', media)] } : url.searchParams.has('pageToken') ? { documents: [document('recipes', cloud)] } : { documents: [], nextPageToken: 'second-page' };
    return { ok: true, json: async () => page };
  } });
  assert.equal(report.status, 'verified');
  assert.equal(report.requests, 3);
  assert.ok(calls.every(({ url, options }) => url.hostname === 'firestore.googleapis.com' && options.method === 'GET' && !options.body && !options.headers));
  assert.ok(calls.some(({ url }) => url.searchParams.get('pageToken') === 'second-page'));
});
