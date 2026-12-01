export const categoryOrder = ['produce', 'meat_seafood', 'dairy', 'baked', 'pantry', 'other'];
export const categoryLabels = { produce: 'Produce', meat_seafood: 'Meat & seafood', dairy: 'Dairy', baked: 'Bakery', pantry: 'Pantry', other: 'Other' };
export const units = ['units', 'grams', 'ml', 'cups', 'tbsp', 'tsp'];
export const protectedProjectId = 'shopping-list-generator-14c2e';

export function assertSafeProject(projectId) {
  if (!projectId || projectId === protectedProjectId) {
    throw new Error('The original database is protected. Configure a separate Firebase project before making cloud changes.');
  }
  return projectId;
}

export function normalizeRecipe(value = {}) {
  return {
    ...value,
    id: String(value.id || ''),
    title: String(value.title || '').trim(),
    cuisine: String(value.cuisine || 'General').trim() || 'General',
    instructions: String(value.instructions || ''),
    image: typeof value.image === 'string' ? value.image : '',
    ingredients: Array.isArray(value.ingredients) ? value.ingredients.map(ingredient => ({
      ...ingredient,
      name: String(ingredient?.name || '').trim(),
      quantity: typeof ingredient?.quantity === 'string' && ingredient.quantity.trim() !== '' ? Number(ingredient.quantity) : ingredient?.quantity,
      unit: String(ingredient?.unit || 'units'),
      category: String(ingredient?.category || 'other')
    })) : []
  };
}

export function validateRecipe(value) {
  const recipe = normalizeRecipe(value);
  if (!recipe.title) throw new Error('Enter a recipe title.');
  if (recipe.title.length > 200) throw new Error('Keep the recipe title under 200 characters.');
  if (recipe.cuisine.length > 100) throw new Error('Keep the cuisine name under 100 characters.');
  if (recipe.instructions.length > 200000) throw new Error('These instructions are too long to save.');
  if (!recipe.ingredients.length) throw new Error('Add at least one ingredient.');
  if (recipe.ingredients.length > 500) throw new Error('A recipe can contain at most 500 ingredients.');
  recipe.ingredients.forEach((ingredient, index) => {
    if (!ingredient.name) throw new Error(`Enter a name for ingredient ${index + 1}.`);
    if (typeof ingredient.quantity !== 'number' || !Number.isFinite(ingredient.quantity) || ingredient.quantity <= 0) {
      throw new Error(`Enter a quantity greater than zero for ${ingredient.name}.`);
    }
  });
  if (recipe.id && (recipe.id.includes('/') || recipe.id === '.' || recipe.id === '..')) throw new Error('Invalid recipe ID.');
  return recipe;
}

export function editorIsEnabled(record) {
  return record?.enabled === true;
}

export function normalizeShoppingState(value) {
  const items = [];
  const keys = new Set();
  for (const item of Array.isArray(value?.items) ? value.items : []) {
    if (!item || typeof item.key !== 'string' || !item.key || keys.has(item.key)
      || typeof item.name !== 'string' || !item.name.trim()
      || typeof item.quantity !== 'number' || !Number.isFinite(item.quantity) || item.quantity < 0) continue;
    items.push({ ...item, name: item.name.trim(), unit: typeof item.unit === 'string' ? item.unit : 'units', category: categoryOrder.includes(item.category) ? item.category : 'other' });
    keys.add(item.key);
  }
  const checked = [...new Set((Array.isArray(value?.checked) ? value.checked : []).filter(key => typeof key === 'string' && keys.has(key)))];
  const recipes = (Array.isArray(value?.recipes) ? value.recipes : []).filter(recipe => recipe && typeof recipe.id === 'string' && typeof recipe.title === 'string').map(({ id, title }) => ({ id, title }));
  return { items, checked, recipes };
}

export function formatQuantity(quantity) {
  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) return '—';
  return new Intl.NumberFormat('en-GB', { maximumFractionDigits: 6 }).format(quantity);
}

export function aggregateIngredients(recipes, selectedIds) {
  const ids = new Set(selectedIds);
  const map = new Map();
  for (const source of recipes) {
    if (!ids.has(source.id)) continue;
    const recipe = normalizeRecipe(source);
    if (!recipe.ingredients.length) throw new Error(`${recipe.title} has no ingredients. Edit it before generating the list.`);
    for (const ingredient of recipe.ingredients) {
      if (!ingredient.name || typeof ingredient.quantity !== 'number' || !Number.isFinite(ingredient.quantity) || ingredient.quantity < 0) {
        throw new Error(`Check the quantity and name of an ingredient in ${recipe.title}.`);
      }
      // Keep units exact: cups and grams cannot safely be combined without density data.
      const key = JSON.stringify([ingredient.name.toLocaleLowerCase('en-GB').trim(), ingredient.unit]);
      const category = categoryOrder.includes(ingredient.category) ? ingredient.category : 'other';
      const existing = map.get(key);
      if (existing) {
        existing.quantity = Math.round((existing.quantity + ingredient.quantity) * 1e9) / 1e9;
        if (!Number.isFinite(existing.quantity)) throw new Error(`The total quantity for ${ingredient.name} is too large.`);
      } else {
        map.set(key, { ...ingredient, key, category, quantity: ingredient.quantity });
      }
    }
  }
  return [...map.values()].sort((a, b) => categoryOrder.indexOf(a.category) - categoryOrder.indexOf(b.category) || a.name.localeCompare(b.name, 'en-GB'));
}

export function safeImageUrl(value) {
  if (typeof value !== 'string' || !value) return '';
  if (/^data:image\/(jpeg|png|webp|gif|avif);base64,[A-Za-z0-9+/=\s]+$/i.test(value)) return value;
  if (value.startsWith('data:') || value.startsWith('blob:') || value.includes('\\')) return '';
  try {
    const url = new URL(value, 'https://cook.invalid/');
    return ['http:', 'https:'].includes(url.protocol) ? value : '';
  } catch { return ''; }
}

export function decodeFirestoreValue(value) {
  if ('nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) {
    const number = Number(value.integerValue);
    return Number.isSafeInteger(number) ? number : value.integerValue;
  }
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('referenceValue' in value) return value.referenceValue;
  if ('bytesValue' in value) return value.bytesValue;
  if ('geoPointValue' in value) return { ...value.geoPointValue };
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeFirestoreValue);
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields || {}).map(([key, field]) => [key, decodeFirestoreValue(field)]));
  throw new Error('A recipe contains an unrecognized database value.');
}

export function decodeFirestoreDocument(document) {
  return { ...Object.fromEntries(Object.entries(document.fields || {}).map(([key, value]) => [key, decodeFirestoreValue(value)])), id: document.name.split('/').at(-1) };
}
