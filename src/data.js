import { firebaseConfig } from '../firebase-config.js';
import { assertSafeProject, normalizeRecipe, validateRecipe, safeImageUrl, decodeFirestoreDocument, editorIsEnabled } from './model.js';

const prefix = 'cook-v1:';
const cloudKey = () => `${prefix}recipes:${firebaseConfig?.projectId || 'local'}`;
let sdkPromise;
let authPromise;
let databasePromise;
let localRecipes;
let cloudRecipes;
let refreshPromise;
const listeners = new Set();
const mediaMemory = new Map();
const channel = globalThis.window && globalThis.BroadcastChannel ? new BroadcastChannel('cook-local-recipes') : null;
if (channel) channel.onmessage = async () => {
  if (mode() !== 'local') return;
  const saved = await readValue(cloudKey());
  if (Array.isArray(saved)) { localRecipes = saved.map(normalizeRecipe); notify(localRecipes); }
};

export function mode() { return firebaseConfig?.projectId ? 'cloud' : 'local'; }

function storageRead(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function storageWrite(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

function openDatabase() {
  if (!databasePromise) databasePromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('Browser storage is unavailable.')); return; }
    const request = indexedDB.open('cook-data-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('values');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close other Cook tabs and try again.'));
  });
  return databasePromise;
}

async function readValue(key) {
  // A fallback write may be newer than an older IndexedDB record after a quota error.
  const fallback = storageRead(key);
  if (fallback !== null) return fallback;
  try {
    const database = await openDatabase();
    return await new Promise((resolve, reject) => {
      const request = database.transaction('values').objectStore('values').get(key);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
  } catch { return storageRead(key); }
}

async function writeValue(key, value, required = false) {
  try {
    const database = await openDatabase();
    await new Promise((resolve, reject) => {
      const transaction = database.transaction('values', 'readwrite');
      transaction.objectStore('values').put(value, key);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('Storage write was interrupted.'));
    });
    try { localStorage.removeItem(key); } catch {}
  } catch {
    if (!storageWrite(key, value) && required) throw new Error('Your browser could not save this change. Free some storage or download a backup before trying again.');
  }
}

async function firebase() {
  assertSafeProject(firebaseConfig?.projectId);
  if (!sdkPromise) sdkPromise = Promise.all([
    import('https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js')
  ]).then(([appSdk, store]) => {
    const app = appSdk.getApps().find(item => item.name === 'cook') || appSdk.initializeApp(firebaseConfig, 'cook');
    return { app, store, db: store.getFirestore(app) };
  }).catch(error => { sdkPromise = null; throw error; });
  return sdkPromise;
}

async function authentication() {
  if (!authPromise) authPromise = Promise.all([firebase(), import('https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js')])
    .then(([client, authSdk]) => ({ ...client, authSdk, auth: authSdk.getAuth(client.app) }))
    .catch(error => { authPromise = null; throw error; });
  return authPromise;
}

function notify(recipes) {
  const copy = structuredClone(recipes);
  listeners.forEach(callback => { try { callback(structuredClone(copy)); } catch (error) { console.error(error); } });
  if (globalThis.window) window.dispatchEvent(new CustomEvent('cook:recipes-updated', { detail: copy }));
}

async function getLocalRecipes(refresh = false) {
  if (!localRecipes || refresh) {
    const saved = await readValue(cloudKey());
    if (Array.isArray(saved)) localRecipes = saved.map(normalizeRecipe);
    else {
      const response = await fetch(new URL('../data/recipes.json', import.meta.url));
      if (!response.ok) throw new Error('Recipes could not be loaded. Please try again.');
      const seed = await response.json();
      localRecipes = (Array.isArray(seed) ? seed : seed.recipes).map(normalizeRecipe);
    }
  }
  return structuredClone(localRecipes);
}

async function readPublicDocument(path, parameters = {}) {
  const projectId = assertSafeProject(firebaseConfig?.projectId);
  const url = new URL(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${path}`);
  for (const [key, value] of Object.entries(parameters)) if (value) url.searchParams.set(key, value);
  if (firebaseConfig.apiKey) url.searchParams.set('key', firebaseConfig.apiKey);
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Recipes could not be loaded. Check your connection and try again.');
  return response.json();
}

async function refreshCloud() {
  if (!refreshPromise) refreshPromise = (async () => {
    const documents = [];
    let pageToken = '';
    do {
      const page = await readPublicDocument('recipes', { pageSize: '100', pageToken });
      if (!page) throw new Error('The recipe database is not ready yet.');
      documents.push(...(page.documents || []));
      pageToken = page.nextPageToken || '';
    } while (pageToken);
    cloudRecipes = documents.map(document => normalizeRecipe(decodeFirestoreDocument(document)));
    storageWrite(cloudKey(), cloudRecipes);
    notify(cloudRecipes);
    return structuredClone(cloudRecipes);
  })().finally(() => { refreshPromise = null; });
  return refreshPromise;
}

export async function getRecipes({ refresh = false } = {}) {
  if (mode() === 'local') return getLocalRecipes(refresh);
  assertSafeProject(firebaseConfig.projectId);
  if (refresh) return refreshCloud();
  const cache = cloudRecipes || storageRead(cloudKey());
  if (Array.isArray(cache)) {
    cloudRecipes = cache.map(normalizeRecipe);
    refreshCloud().catch(() => {});
    return structuredClone(cloudRecipes);
  }
  return refreshCloud();
}

export async function loadRecipeImage(recipe) {
  if (recipe.image) return safeImageUrl(recipe.image);
  if (mode() !== 'cloud' || !recipe.hasImage) return '';
  const key = `${prefix}image:${firebaseConfig.projectId}:${recipe.id}:${recipe.imageRevision || ''}`;
  if (mediaMemory.has(key)) return mediaMemory.get(key);
  const cached = await readValue(key);
  if (typeof cached === 'string') { mediaMemory.set(key, cached); return cached; }
  const image = await readPublicDocument(`recipeImages/${encodeURIComponent(recipe.id)}`);
  const value = safeImageUrl(image ? decodeFirestoreDocument(image).data : '');
  mediaMemory.set(key, value);
  if (value) await writeValue(key, value);
  return value;
}

export async function signIn(email, password) {
  if (mode() === 'local') throw new Error('Sign-in is available after connecting the new Firebase project.');
  const { authSdk, auth } = await authentication();
  return authSdk.signInWithEmailAndPassword(auth, email, password);
}

export async function signOut() {
  if (mode() === 'local') return;
  const { authSdk, auth } = await authentication();
  await authSdk.signOut(auth);
}

export async function watchAuth(callback) {
  if (mode() === 'local') { callback(null); return () => {}; }
  const { authSdk, auth } = await authentication();
  return authSdk.onAuthStateChanged(auth, callback);
}

export async function isApprovedEditor(user) {
  if (mode() === 'local') return true;
  if (!user?.uid) return false;
  const { store, db } = await firebase();
  const editor = await store.getDoc(store.doc(db, 'editors', user.uid));
  return editor.exists() && editorIsEnabled(editor.data());
}

async function requireEditor() {
  assertSafeProject(firebaseConfig?.projectId);
  const client = await authentication();
  if (!await isApprovedEditor(client.auth.currentUser)) throw new Error('Sign in with an approved editor account to make changes.');
  return client;
}

function prepareCloudRecipe(source) {
  const recipe = validateRecipe(source);
  const { id, imageRemoved, ...metadata } = recipe;
  metadata.updatedAt = new Date().toISOString();
  let media = null;
  if (metadata.image && !safeImageUrl(metadata.image)) throw new Error('Choose a JPEG, PNG, WebP, GIF or AVIF image.');
  if (metadata.image.startsWith('data:')) {
    if (metadata.image.length > 250000) throw new Error('This photo is too large. Choose a smaller image.');
    metadata.hasImage = true;
    metadata.imageRevision = crypto.randomUUID();
    media = { data: metadata.image, revision: metadata.imageRevision };
    metadata.image = '';
  } else if (metadata.image || imageRemoved || !metadata.hasImage) {
    if (metadata.image.length > 2048) throw new Error('This image URL is too long. Upload the photo instead.');
    metadata.hasImage = false;
    metadata.imageRevision = '';
    media = false;
  }
  return { id: id || crypto.randomUUID(), metadata, media };
}

export async function saveRecipe(source) {
  const recipe = validateRecipe(source);
  if (!safeImageUrl(recipe.image) && recipe.image) throw new Error('Choose a supported recipe image.');
  if (mode() === 'local') {
    const current = await getLocalRecipes(true);
    const id = recipe.id || crypto.randomUUID();
    const previous = current.find(item => item.id === id);
    const saved = normalizeRecipe({ ...previous, ...recipe, id, updatedAt: new Date().toISOString() });
    delete saved.imageRemoved;
    const next = previous ? current.map(item => item.id === id ? saved : item) : [...current, saved];
    await writeValue(cloudKey(), next, true);
    localRecipes = next;
    notify(next);
    channel?.postMessage('changed');
    return id;
  }
  const { store, db } = await requireEditor();
  const { id, metadata, media } = prepareCloudRecipe(recipe);
  const batch = store.writeBatch(db);
  batch.set(store.doc(db, 'recipes', id), metadata, { merge: true });
  if (media) batch.set(store.doc(db, 'recipeImages', id), media);
  else if (media === false) batch.delete(store.doc(db, 'recipeImages', id));
  await batch.commit();
  // A refresh failure must never turn an already committed save into an apparent failure.
  cloudRecipes = null;
  try { localStorage.removeItem(cloudKey()); } catch {}
  await refreshCloud().catch(() => {});
  return id;
}

export async function deleteRecipe(id) {
  if (!id || id.includes('/')) throw new Error('Invalid recipe ID.');
  if (mode() === 'local') {
    const next = (await getLocalRecipes(true)).filter(recipe => recipe.id !== id);
    await writeValue(cloudKey(), next, true);
    localRecipes = next;
    notify(next);
    channel?.postMessage('changed');
    return;
  }
  const { store, db } = await requireEditor();
  const batch = store.writeBatch(db);
  batch.delete(store.doc(db, 'recipes', id));
  batch.delete(store.doc(db, 'recipeImages', id));
  await batch.commit();
  cloudRecipes = null;
  try { localStorage.removeItem(cloudKey()); } catch {}
  await refreshCloud().catch(() => {});
}

export async function subscribeRecipes(callback, onError = () => {}) {
  if (mode() === 'local') {
    listeners.add(callback);
    try { callback(await getLocalRecipes()); } catch (error) { onError(error); }
    return () => listeners.delete(callback);
  }
  const { store, db } = await firebase();
  return store.onSnapshot(store.collection(db, 'recipes'), snapshot => {
    cloudRecipes = snapshot.docs.map(doc => normalizeRecipe({ ...doc.data(), id: doc.id }));
    storageWrite(cloudKey(), cloudRecipes);
    callback(structuredClone(cloudRecipes));
  }, onError);
}

async function portableImage(value) {
  if (!value || value.startsWith('data:')) return value;
  const url = new URL(value, document.baseURI);
  if (url.origin !== location.origin) return value;
  const response = await fetch(url);
  if (!response.ok) throw new Error('A recipe photo could not be included in the backup. Please try again.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return `data:${response.headers.get('Content-Type')?.split(';')[0] || 'image/jpeg'};base64,${btoa(binary)}`;
}

export async function exportRecipes() {
  const recipes = await getRecipes({ refresh: true });
  const exported = [];
  for (const recipe of recipes) {
    const image = await loadRecipeImage(recipe);
    if (recipe.hasImage && !image) throw new Error(`The photo for “${recipe.title}” is unavailable. Reload and try again before downloading a backup.`);
    exported.push({ ...recipe, image: await portableImage(image) });
  }
  return { schemaVersion: 1, exportedAt: new Date().toISOString(), source: mode() === 'cloud' ? firebaseConfig.projectId : 'local', recipes: exported };
}

export async function importRecipes(payload) {
  if (payload?.schemaVersion !== 1 || !Array.isArray(payload.recipes)) throw new Error('Choose a Cook recipe backup.');
  if (!payload.recipes.length) throw new Error('This backup contains no recipes.');
  const recipes = payload.recipes.map(validateRecipe);
  const ids = recipes.map(recipe => recipe.id);
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw new Error('The backup contains missing or duplicate recipe IDs.');
  if (mode() === 'local') {
    const current = await getLocalRecipes(true);
    if (current.some(recipe => ids.includes(recipe.id))) throw new Error('Some recipes already exist. Import only adds new recipes and never overwrites them.');
    const next = [...current, ...recipes];
    await writeValue(cloudKey(), next, true);
    localRecipes = next;
    notify(next);
    channel?.postMessage('changed');
    return recipes.length;
  }
  const { store, db } = await requireEditor();
  if (recipes.length > 200 || JSON.stringify(payload).length > 8000000) throw new Error('Import at most 200 recipes and 8 MB at a time.');
  const prepared = recipes.map(prepareCloudRecipe);
  await store.runTransaction(db, async transaction => {
    const existing = await Promise.all(prepared.map(recipe => transaction.get(store.doc(db, 'recipes', recipe.id))));
    if (existing.some(doc => doc.exists())) throw new Error('Some recipes already exist. Import only adds new recipes and never overwrites them.');
    for (const recipe of prepared) {
      transaction.set(store.doc(db, 'recipes', recipe.id), recipe.metadata);
      if (recipe.media) transaction.set(store.doc(db, 'recipeImages', recipe.id), recipe.media);
    }
  });
  cloudRecipes = null;
  try { localStorage.removeItem(cloudKey()); } catch {}
  await refreshCloud().catch(() => {});
  return recipes.length;
}
