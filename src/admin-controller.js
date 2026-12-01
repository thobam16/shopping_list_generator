import {
  getRecipes, loadRecipeImage, saveRecipe, deleteRecipe, exportRecipes,
  importRecipes, subscribeRecipes, signIn, signOut, watchAuth, isApprovedEditor, mode
} from './data.js';
import { compressRecipeImage, safeImageSource } from './image.js';

const byId = (id) => document.getElementById(id);
const form = byId('recipe-form');
const fields = byId('editor-fields');
const list = byId('recipe-list');
const rows = byId('ingredients-container');
const units = ['units', 'grams', 'ml', 'cups', 'tbsp', 'tsp'];
const categories = {
  produce: 'Produce', meat_seafood: 'Meat & seafood', dairy: 'Dairy',
  baked: 'Bakery', pantry: 'Pantry', other: 'Other'
};
const cuisines = ['General', 'Italian', 'Indian', 'Mexican', 'Asian', 'Mediterranean', 'American', 'Moroccan', 'Ukrainian', 'Persian', 'BBQ', 'Vegetarian', 'Salad', 'Dessert'];
let recipes = [];
let editing = null;
let imageValue = '';
let imageRemoved = false;
let dirty = false;
let working = false;
let processingImage = false;
let editVersion = 0;
let authVersion = 0;
let stopRecipes = null;
let rowIndex = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function status(message, error = false) {
  const notice = byId('admin-status');
  notice.textContent = message;
  notice.classList.toggle('error', error);
  notice.hidden = !message;
  notice.setAttribute('role', error ? 'alert' : 'status');
}

function formError(message = '') {
  const notice = byId('form-error');
  notice.textContent = message;
  notice.hidden = !message;
}

function updateBusy() {
  const locked = working || processingImage;
  fields.disabled = locked;
  byId('save-recipe-btn').disabled = locked;
  byId('save-recipe-btn').textContent = working ? 'Saving…' : processingImage ? 'Preparing photo…' : editing ? 'Save changes' : 'Save recipe';
  byId('cancel-edit-btn').disabled = locked;
  byId('add-recipe-btn').disabled = locked;
  byId('download-backup-btn').disabled = locked;
  byId('import-backup-btn').disabled = locked;
  byId('logout-btn').disabled = locked;
  list.querySelectorAll('button').forEach((button) => { button.disabled = locked; });
  form.setAttribute('aria-busy', String(locked));
}

function option(select, value, label = value) {
  select.add(new Option(label, value));
}

function setSelect(select, choices, value) {
  select.replaceChildren();
  for (const [key, label] of Object.entries(choices)) option(select, key, label);
  if (value && !Object.hasOwn(choices, value)) option(select, value);
  select.value = value || Object.keys(choices)[0];
}

function addIngredient(data = {}) {
  const row = element('div', 'admin-ingredient-row');
  row.originalIngredient = { ...data };
  const prefix = `ingredient-${++rowIndex}`;
  const createField = (label, control, key) => {
    const wrapper = element('label', 'field');
    wrapper.htmlFor = `${prefix}-${key}`;
    wrapper.append(element('span', '', label));
    control.id = wrapper.htmlFor;
    control.dataset.field = key;
    wrapper.append(control);
    row.append(wrapper);
    return control;
  };
  const name = createField('Ingredient', element('input'), 'name');
  name.type = 'text'; name.required = true; name.maxLength = 160; name.value = data.name || ''; name.autocomplete = 'off';
  const quantity = createField('Quantity', element('input'), 'quantity');
  quantity.type = 'text'; quantity.inputMode = 'decimal'; quantity.required = true; quantity.value = data.quantity ?? '';
  const unit = createField('Unit', element('select'), 'unit');
  setSelect(unit, Object.fromEntries(units.map((value) => [value, value])), data.unit || 'units');
  const category = createField('Shopping category', element('select'), 'category');
  setSelect(category, categories, data.category || 'produce');
  const remove = element('button', 'button button-quiet button-danger admin-remove-row', '×');
  remove.type = 'button'; remove.setAttribute('aria-label', 'Remove ingredient');
  remove.addEventListener('click', () => {
    const fallback = row.nextElementSibling?.querySelector('input') || row.previousElementSibling?.querySelector('input');
    row.remove(); dirty = true;
    if (!rows.children.length) addIngredient();
    (fallback || rows.querySelector('input')).focus();
  });
  row.append(remove); rows.append(row);
  return row;
}

function parseQuantity(value) {
  const normalized = value.trim();
  if (/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return Number(normalized);
  const fraction = normalized.match(/^(?:(\d+)\s+)?(\d+)\/(\d+)$/);
  if (fraction && Number(fraction[3])) return Number(fraction[1] || 0) + Number(fraction[2]) / Number(fraction[3]);
  return NaN;
}

function getIngredients() {
  return [...rows.children].map((row, index) => {
    const name = row.querySelector('[data-field="name"]').value.trim();
    const quantityInput = row.querySelector('[data-field="quantity"]');
    const quantity = parseQuantity(quantityInput.value);
    if (!name) throw new Error(`Enter a name for ingredient ${index + 1}.`);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      quantityInput.focus();
      throw new Error(`Enter a positive quantity for ${name}, such as 2, 0.5 or 1/2.`);
    }
    return {
      ...row.originalIngredient, name, quantity,
      unit: row.querySelector('[data-field="unit"]').value,
      category: row.querySelector('[data-field="category"]').value
    };
  });
}

function renderImage() {
  const preview = byId('image-preview');
  preview.replaceChildren();
  const source = safeImageSource(imageValue);
  if (source) {
    const image = element('img');
    image.src = source; image.alt = 'Recipe photo preview';
    image.addEventListener('error', () => { preview.replaceChildren(element('span', '', 'Photo unavailable')); }, { once: true });
    preview.append(image);
  } else preview.append(element('span', '', 'No photo'));
  byId('remove-image-btn').hidden = !source && !editing?.hasImage;
}

function resetEditor() {
  editVersion += 1;
  form.reset(); editing = null; imageValue = ''; imageRemoved = false; dirty = false;
  setSelect(byId('recipe-cuisine'), Object.fromEntries(cuisines.map((value) => [value, value])), 'General');
  rows.replaceChildren(); addIngredient(); renderImage(); formError();
  byId('editor-title').textContent = 'Add recipe';
  form.hidden = true; byId('editor-intro').hidden = false;
  updateBusy(); renderLibrary();
}

function confirmAction({ title, message, confirmLabel, destructive = false }) {
  const dialog = byId('confirm-dialog');
  byId('confirm-title').textContent = title;
  byId('confirm-message').textContent = message;
  const accept = byId('confirm-accept');
  accept.textContent = confirmLabel;
  accept.classList.toggle('button-danger-fill', destructive);
  accept.classList.toggle('button-primary', !destructive);
  dialog.returnValue = '';
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    dialog.showModal();
    byId('confirm-cancel').focus();
  });
}

async function canDiscard() {
  return !dirty || confirmAction({ title: 'Discard changes?', message: 'Your unsaved changes will be lost.', confirmLabel: 'Discard changes', destructive: true });
}

async function openEditor(recipe = null) {
  if (working || processingImage || !await canDiscard()) return;
  resetEditor();
  const version = ++editVersion;
  editing = recipe ? structuredClone(recipe) : null;
  byId('editor-title').textContent = recipe ? 'Edit recipe' : 'Add recipe';
  byId('recipe-title').value = recipe?.title || '';
  setSelect(byId('recipe-cuisine'), Object.fromEntries(cuisines.map((value) => [value, value])), recipe?.cuisine || 'General');
  byId('recipe-instructions').value = recipe?.instructions || '';
  rows.replaceChildren();
  if (recipe?.ingredients?.length) recipe.ingredients.forEach(addIngredient);
  else addIngredient();
  form.hidden = false; byId('editor-intro').hidden = true;
  formError(); renderLibrary();
  byId('recipe-title').focus({ preventScroll: true });
  byId('editor-region').scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (recipe) {
    processingImage = true; updateBusy();
    try { imageValue = await loadRecipeImage(recipe); }
    catch { status('The photo could not be loaded. It will be kept unless you remove or replace it.', true); }
    finally {
      if (version === editVersion) { processingImage = false; renderImage(); updateBusy(); }
    }
  } else updateBusy();
}

function renderLibrary() {
  const query = byId('admin-search').value.trim().toLocaleLowerCase();
  const filtered = recipes.filter((recipe) => `${recipe.title} ${recipe.cuisine}`.toLocaleLowerCase().includes(query));
  byId('recipe-count').textContent = `${recipes.length} ${recipes.length === 1 ? 'recipe' : 'recipes'}`;
  list.replaceChildren();
  if (!filtered.length) {
    list.append(element('li', 'admin-editor-intro', query ? 'No matching recipes.' : 'No recipes yet.'));
    return;
  }
  for (const recipe of filtered) {
    const row = element('li', 'admin-recipe-row');
    row.dataset.editing = String(recipe.id === editing?.id);
    row.append(element('h3', '', recipe.title));
    row.append(element('p', '', `${recipe.cuisine || 'General'} · ${recipe.ingredients?.length || 0} ingredients`));
    const actions = element('div', 'admin-row-actions');
    const edit = element('button', 'button button-quiet', 'Edit');
    edit.type = 'button'; edit.setAttribute('aria-label', `Edit ${recipe.title}`);
    edit.addEventListener('click', () => openEditor(recipe));
    const remove = element('button', 'button button-quiet button-danger', 'Delete');
    remove.type = 'button'; remove.setAttribute('aria-label', `Delete ${recipe.title}`);
    remove.addEventListener('click', () => removeRecipe(recipe));
    actions.append(edit, remove); row.append(actions); list.append(row);
  }
  updateBusy();
}

async function reloadRecipes() {
  recipes = await getRecipes({ refresh: true });
  renderLibrary();
}

async function removeRecipe(recipe) {
  if (working || processingImage) return;
  const approved = await confirmAction({ title: 'Delete recipe?', message: `Delete “${recipe.title}”? Download a backup first if you want to keep a copy.`, confirmLabel: 'Delete recipe', destructive: true });
  if (!approved) return;
  working = true; updateBusy(); status('');
  try {
    await deleteRecipe(recipe.id);
    if (editing?.id === recipe.id) resetEditor();
    await reloadRecipes().catch(() => {}); status('Recipe deleted.');
  } catch (error) { status(error.message || 'The recipe could not be deleted.', true); }
  finally { working = false; updateBusy(); }
}

form.addEventListener('input', () => { dirty = true; });
form.addEventListener('change', () => { dirty = true; });
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (working || processingImage) return;
  formError(); status('');
  try {
    const title = byId('recipe-title').value.trim();
    if (!title) throw new Error('Enter a recipe title.');
    const recipe = {
      ...(editing || {}), title, cuisine: byId('recipe-cuisine').value,
      instructions: byId('recipe-instructions').value.trim(),
      ingredients: getIngredients(), image: imageValue, imageRemoved
    };
    working = true; updateBusy();
    await saveRecipe(recipe);
    dirty = false; resetEditor(); await reloadRecipes().catch(() => {});
    status('Recipe saved.');
    byId('add-recipe-btn').focus();
  } catch (error) { formError(error.message || 'The recipe could not be saved.'); }
  finally { working = false; updateBusy(); }
});

byId('add-recipe-btn').addEventListener('click', () => openEditor());
byId('cancel-edit-btn').addEventListener('click', async () => {
  if (await canDiscard()) { resetEditor(); byId('add-recipe-btn').focus(); }
});
byId('add-row-btn').addEventListener('click', () => {
  const row = addIngredient(); dirty = true; row.querySelector('input').focus();
});
byId('admin-search').addEventListener('input', renderLibrary);
byId('remove-image-btn').addEventListener('click', () => {
  imageValue = ''; imageRemoved = true; byId('image-file').value = ''; dirty = true; renderImage();
  byId('remove-image-btn').hidden = true;
});
byId('image-file').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  processingImage = true; updateBusy(); formError();
  try {
    imageValue = await compressRecipeImage(file); imageRemoved = false; dirty = true; renderImage();
  } catch (error) { formError(error.message); event.target.value = ''; }
  finally { processingImage = false; updateBusy(); }
});

byId('download-backup-btn').addEventListener('click', async () => {
  if (working || processingImage) return;
  working = true; updateBusy(); status('Preparing backup…');
  try {
    const backup = await exportRecipes();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = element('a');
    link.href = url; link.download = `cook-recipes-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    status(`Backup downloaded: ${backup.recipes.length} recipes.`);
  } catch (error) { status(error.message || 'The backup could not be downloaded.', true); }
  finally { working = false; updateBusy(); }
});

byId('import-backup-btn').addEventListener('click', () => byId('backup-file').click());
byId('backup-file').addEventListener('change', async (event) => {
  const file = event.target.files[0]; event.target.value = '';
  if (!file || working || processingImage) return;
  try {
    if (file.size > 100 * 1024 * 1024) throw new Error('Choose a backup smaller than 100 MB.');
    const backup = JSON.parse(await file.text());
    if (!Array.isArray(backup.recipes)) throw new Error('Choose a Cook recipe backup file.');
    const approved = await confirmAction({ title: 'Import recipes?', message: `Add ${backup.recipes.length} recipes from this backup? Existing recipe IDs will not be overwritten.`, confirmLabel: 'Import recipes' });
    if (!approved) return;
    working = true; updateBusy(); status('Importing recipes…');
    await importRecipes(backup); await reloadRecipes().catch(() => {}); status('Recipes imported.');
  } catch (error) { status(error.message || 'The backup could not be imported.', true); }
  finally { working = false; updateBusy(); }
});

byId('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = byId('login-btn'); button.disabled = true; button.textContent = 'Signing in…';
  byId('login-error').hidden = true;
  try {
    await signIn(byId('email').value.trim(), byId('password').value);
    byId('password').value = '';
  } catch {
    byId('login-error').textContent = 'Could not sign in. Check your email and password, then try again.';
    byId('login-error').hidden = false;
  } finally { button.disabled = false; button.textContent = 'Sign in'; }
});

byId('logout-btn').addEventListener('click', async () => {
  if (!await canDiscard()) return;
  try { await signOut(); dirty = false; resetEditor(); }
  catch (error) { status(error.message || 'Could not sign out.', true); }
});

async function showEditor(user) {
  const version = ++authVersion;
  stopRecipes?.(); stopRecipes = null;
  const local = mode() === 'local';
  byId('logout-btn').hidden = local || !user;
  byId('login-form').hidden = Boolean(user);
  const approved = local || (user && await isApprovedEditor(user));
  if (version !== authVersion) return;
  byId('auth-section').hidden = Boolean(approved);
  byId('admin-panel').hidden = !approved;
  byId('add-recipe-btn').hidden = !approved;
  byId('logout-btn').hidden = local || !user;
  byId('mode-notice').hidden = !local;
  byId('access-denied').hidden = !user || approved;
  byId('login-form').hidden = Boolean(user);
  if (!approved) { status(''); return; }
  status('Loading recipes…');
  try {
    recipes = await getRecipes();
    if (version !== authVersion) return;
    renderLibrary(); status('');
    const cleanup = await subscribeRecipes((updated) => {
      if (version !== authVersion) return;
      recipes = updated; renderLibrary();
    }, (error) => status(error.message || 'Recipe updates are unavailable. Reload to try again.', true));
    if (version === authVersion) stopRecipes = cleanup;
    else cleanup?.();
  } catch (error) { status(error.message || 'Recipes could not be loaded.', true); }
}

window.addEventListener('beforeunload', (event) => {
  if (dirty) { event.preventDefault(); event.returnValue = ''; }
});
resetEditor();
if (mode() === 'local') showEditor(null).catch((error) => status(error.message, true));
else watchAuth((user) => showEditor(user).catch((error) => status(error.message, true))).catch((error) => status(error.message, true));
