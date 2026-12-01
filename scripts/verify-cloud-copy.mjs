/** Compare the separate Cook cloud copy with a portable backup. GET requests only. */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { cookCloudConfig } from '../firebase-config.js';
import { assertSafeProject, decodeFirestoreDocument } from '../src/model.js';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const introducedFields = ['updatedAt', 'hasImage', 'imageRevision'];
const requiredDefaults = { cuisine: 'General', instructions: '' };

function indexed(records, label) {
  const result = new Map();
  for (const record of records) {
    if (typeof record?.id !== 'string' || !record.id || record.id.includes('/')) throw new Error(`Invalid ${label} document ID.`);
    if (result.has(record.id)) throw new Error(`Duplicate ${label} document ID: ${record.id}`);
    result.set(record.id, record);
  }
  return result;
}

function sameIds(expected, actual, label) {
  const missing = [...expected.keys()].filter(id => !actual.has(id));
  const extra = [...actual.keys()].filter(id => !expected.has(id));
  if (missing.length || extra.length) throw new Error(`${label} IDs differ: ${missing.length} missing, ${extra.length} extra. Missing: ${missing.join(', ') || 'none'}. Extra: ${extra.join(', ') || 'none'}.`);
}

function embeddedImage(value, label) {
  if (typeof value !== 'string' || !value.startsWith('data:')) return null;
  const match = /^data:(image\/(?:jpeg|png|webp|gif|avif));base64,([a-z0-9+/=\r\n]+)$/i.exec(value);
  if (!match) throw new Error(`Unsupported embedded photo: ${label}`);
  const encoded = match[2].replace(/[\r\n]/g, '');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) throw new Error(`Invalid photo encoding: ${label}`);
  return { mime: match[1].toLowerCase(), bytes };
}

export function compareCloudCopy(payload, cloudRecipes, cloudImages) {
  if (payload?.schemaVersion !== 1 || !Array.isArray(payload.recipes) || !payload.recipes.length) throw new Error('Choose a nonempty Cook portable backup.');
  const originals = indexed(payload.recipes, 'backup recipe');
  const recipes = indexed(cloudRecipes, 'cloud recipe');
  const images = indexed(cloudImages, 'cloud image');
  const expectedImages = new Map([...originals].filter(([, recipe]) => embeddedImage(recipe.image, recipe.id)));
  sameIds(originals, recipes, 'Recipe');
  sameIds(expectedImages, images, 'Photo');

  let imageBytes = 0;
  const addedSchemaDefaults = [];
  for (const [id, original] of originals) {
    const cloud = { ...recipes.get(id) };
    const photo = embeddedImage(original.image, id);
    if (photo) {
      const media = images.get(id);
      if (cloud.image !== '' || cloud.hasImage !== true || typeof cloud.imageRevision !== 'string' || !cloud.imageRevision || cloud.imageRevision !== media.revision) throw new Error(`Photo metadata or revision mismatch: ${id}`);
      const copied = embeddedImage(media.data, id);
      if (!copied || copied.mime !== photo.mime || !copied.bytes.equals(photo.bytes)) throw new Error(`Photo bytes differ: ${id}`);
      imageBytes += photo.bytes.length;
      cloud.image = original.image;
    }
    for (const field of introducedFields) if (!Object.hasOwn(original, field)) delete cloud[field];
    for (const [field, value] of Object.entries(requiredDefaults)) {
      if (!Object.hasOwn(original, field) && Object.hasOwn(cloud, field) && cloud[field] === value) {
        addedSchemaDefaults.push({ id, field, value });
        delete cloud[field];
      }
    }
    const fields = new Set([...Object.keys(original), ...Object.keys(cloud)]);
    for (const field of fields) {
      if (Object.hasOwn(original, field) !== Object.hasOwn(cloud, field) || !isDeepStrictEqual(cloud[field], original[field])) throw new Error(`Recipe field differs: ${id}.${field}`);
    }
  }
  return {
    recipes: originals.size,
    embeddedImages: expectedImages.size,
    imageBytes,
    ingredientRows: payload.recipes.reduce((sum, recipe) => sum + (recipe.ingredients?.length || 0), 0),
    addedSchemaDefaults
  };
}

export async function verifyCloudCopy(payload, { config = cookCloudConfig, fetcher = fetch } = {}) {
  const projectId = assertSafeProject(config?.projectId);
  // Validate the source before spending any Firestore reads.
  if (payload?.schemaVersion !== 1 || !Array.isArray(payload.recipes) || !payload.recipes.length) throw new Error('Choose a nonempty Cook portable backup.');
  indexed(payload.recipes, 'backup recipe');
  let requests = 0;
  async function collection(name) {
    const resource = `projects/${projectId}/databases/(default)/documents/${name}`;
    const documents = [];
    const seenTokens = new Set();
    let nextPageToken;
    do {
      const url = new URL(`https://firestore.googleapis.com/v1/${resource}`);
      url.searchParams.set('pageSize', '100');
      if (config.apiKey) url.searchParams.set('key', config.apiKey);
      if (nextPageToken) url.searchParams.set('pageToken', nextPageToken);
      requests += 1;
      const response = await fetcher(url, { method: 'GET', signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error(`Cannot read ${name}: HTTP ${response.status}.`);
      const page = await response.json();
      if (page.documents !== undefined && !Array.isArray(page.documents)) throw new Error(`Invalid ${name} response.`);
      for (const document of page.documents || []) {
        if (!document.name?.startsWith(`${resource}/`) || document.name.slice(resource.length + 1).includes('/')) throw new Error(`Unexpected ${name} document path.`);
        documents.push(decodeFirestoreDocument(document));
      }
      nextPageToken = page.nextPageToken;
      if (nextPageToken && (typeof nextPageToken !== 'string' || seenTokens.has(nextPageToken))) throw new Error(`Invalid or repeated ${name} pagination token.`);
      if (nextPageToken) seenTokens.add(nextPageToken);
    } while (nextPageToken);
    return documents;
  }
  const [recipes, images] = await Promise.all([collection('recipes'), collection('recipeImages')]);
  return { status: 'verified', projectId, verifiedAt: new Date().toISOString(), ...compareCloudCopy(payload, recipes, images), requests, access: 'Unauthenticated GET only; no database writes.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const sourcePath = process.argv[2] && path.resolve(process.argv[2]);
    if (!sourcePath) throw new Error('Usage: node scripts/verify-cloud-copy.mjs <portable-cook.json> [new-report.json]');
    const sourceBytes = await readFile(sourcePath);
    const report = { ...await verifyCloudCopy(JSON.parse(sourceBytes)), sourceBackup: sourcePath, sourceSha256: sha256(sourceBytes) };
    if (process.argv[3]) await writeFile(path.resolve(process.argv[3]), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ status: 'failed', error: error.message, cause: error.cause?.code || error.cause?.message }, null, 2));
    process.exitCode = 1;
  }
}
