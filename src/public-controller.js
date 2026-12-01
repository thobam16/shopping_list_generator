import { getRecipes, loadRecipeImage, mode } from './data.js';
import { aggregateIngredients, categoryOrder, categoryLabels, formatQuantity, normalizeShoppingState } from './model.js';

const $ = id => document.getElementById(id);
const stateKey = 'cook:selection:v1';
const listKey = 'cook:shopping:v1';
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { notify('Browser storage is full. Your changes will last for this visit only.'); } };
const initialSelection = read(stateKey, []);
let selected = new Set(Array.isArray(initialSelection) ? initialSelection.filter(id => typeof id === 'string') : []);
let shopping = normalizeShoppingState(read(listKey, null));
let recipes = [], cuisine = 'All', query = '', onlySelected = false, toastTimer;
const imagePromises = new Map();
const imageFor = recipe => {
  const key = recipe.id + (recipe.imageRevision || recipe.image || '');
  if (!imagePromises.has(key)) imagePromises.set(key, loadRecipeImage(recipe).catch(() => { imagePromises.delete(key); return ''; }));
  return imagePromises.get(key);
};
const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
  entries.forEach(entry => { if (entry.isIntersecting) { observer.unobserve(entry.target); showImage(entry.target.querySelector('.food-photo')); } });
}, { rootMargin: '120px' }) : null;
function element(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
function notify(message) { clearTimeout(toastTimer); $('toast').textContent = message; $('toast').hidden = false; toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500); }
function showImage(image) {
  const recipe = recipes.find(item => item.id === image.dataset.recipe);
  if (!recipe) return;
  imageFor(recipe).then(url => { if (url && image.isConnected) { image.src = url; image.hidden = false; } });
}
function selectionChanged() {
  write(stateKey, [...selected]); updateSelection();
  document.querySelectorAll('.recipe-card').forEach(card => {
    const checked = selected.has(card.dataset.id);
    card.classList.toggle('selected', checked);
    card.querySelector('input').checked = checked;
  });
  if (onlySelected) renderRecipes();
}
function updateSelection() {
  const count = selected.size;
  $('selection-count').textContent = `${count} ${count === 1 ? 'recipe' : 'recipes'} selected`;
  $('selection-bar').hidden = count === 0 || location.hash === '#shopping';
  $('selected-filter').textContent = `Selected${count ? ` (${count})` : ''}`;
  $('selected-filter').setAttribute('aria-pressed', String(onlySelected));
  $('generate-btn').disabled = !count;
}
function renderFilters() {
  const box = $('cuisine-filters'); box.replaceChildren();
  const choices = ['All', ...[...new Set(recipes.map(recipe => recipe.cuisine))].filter(value => value !== 'All').sort((a,b) => a.localeCompare(b))];
  if (!choices.includes(cuisine)) cuisine = 'All';
  choices.forEach(name => {
    const button = element('button', 'filter', name === 'All' ? 'All recipes' : name);
    button.type = 'button'; button.setAttribute('aria-pressed', String(cuisine === name));
    button.addEventListener('click', () => { cuisine = name; renderFilters(); renderRecipes(); }); box.append(button);
  });
}
function renderRecipes() {
  observer?.disconnect();
  const visible = recipes.filter(recipe => (cuisine === 'All' || recipe.cuisine === cuisine) && (!onlySelected || selected.has(recipe.id)) && `${recipe.title} ${recipe.cuisine} ${recipe.ingredients.map(i => i.name).join(' ')}`.toLocaleLowerCase().includes(query));
  $('recipe-count').textContent = `${visible.length} ${visible.length === 1 ? 'recipe' : 'recipes'}`;
  const grid = $('recipe-grid'); grid.replaceChildren();
  $('empty-recipes').hidden = visible.length > 0;
  $('empty-message').textContent = recipes.length ? 'Try a different search or filter.' : 'Your recipes will appear here.';
  visible.forEach(recipe => {
    const card = element('article', `recipe-card${selected.has(recipe.id) ? ' selected' : ''}`); card.dataset.id = recipe.id;
    const pictureButton = element('button', 'recipe-photo'); pictureButton.type = 'button'; pictureButton.setAttribute('aria-label', `View ${recipe.title}`);
    const placeholder = element('span', 'photo-placeholder'); placeholder.setAttribute('aria-hidden', 'true');
    const bowl = element('img'); bowl.src = 'logo.svg'; bowl.alt = ''; placeholder.append(bowl);
    const image = element('img', 'food-photo'); image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; image.width = 600; image.height = 400; image.dataset.recipe = recipe.id; image.hidden = true;
    image.addEventListener('error', () => { image.hidden = true; }); pictureButton.append(placeholder, image);
    pictureButton.addEventListener('click', () => openRecipe(recipe));
    const label = element('label', 'recipe-select');
    const checkbox = element('input'); checkbox.type = 'checkbox'; checkbox.checked = selected.has(recipe.id); checkbox.setAttribute('aria-label', `Select ${recipe.title}`);
    checkbox.addEventListener('change', () => { checkbox.checked ? selected.add(recipe.id) : selected.delete(recipe.id); selectionChanged(); });
    label.append(checkbox, element('span', 'check-mark', '✓'));
    const body = element('div', 'recipe-body'); body.append(element('p', 'recipe-cuisine', recipe.cuisine));
    const heading = element('h2'); const title = element('button', 'recipe-title', recipe.title); title.type = 'button'; title.addEventListener('click', () => openRecipe(recipe)); heading.append(title); body.append(heading);
    body.append(element('p', 'recipe-meta', `${recipe.ingredients.length} ingredients`));
    card.append(pictureButton, label, body); grid.append(card);
    if (observer) observer.observe(pictureButton); else showImage(image);
  });
  updateSelection();
}
async function openRecipe(recipe) {
  $('recipe-dialog').dataset.recipe = recipe.id;
  $('detail-title').textContent = recipe.title;
  $('detail-cuisine').textContent = recipe.cuisine;
  $('detail-count').textContent = `${recipe.ingredients.length} ingredients`;
  $('detail-image').hidden = true; $('detail-image').removeAttribute('src');
  $('detail-instructions').textContent = recipe.instructions || 'No instructions added.';
  $('detail-ingredients').replaceChildren(...recipe.ingredients.map(ingredient => {
    const row = element('li'); row.append(element('span', '', ingredient.name), element('span', 'ingredient-amount', `${formatQuantity(ingredient.quantity)} ${ingredient.unit}`)); return row;
  }));
  const selectButton = $('detail-select');
  function label() { selectButton.textContent = selected.has(recipe.id) ? 'Remove from selection' : 'Select recipe'; selectButton.setAttribute('aria-pressed', String(selected.has(recipe.id))); }
  label(); selectButton.onclick = () => { selected.has(recipe.id) ? selected.delete(recipe.id) : selected.add(recipe.id); selectionChanged(); label(); };
  $('recipe-dialog').showModal();
  const url = await imageFor(recipe);
  if ($('recipe-dialog').dataset.recipe === recipe.id && url) { $('detail-image').src = url; $('detail-image').hidden = false; }
}
function renderShopping() {
  const items = shopping.items, checked = new Set(shopping.checked);
  $('shopping-empty').hidden = items.length > 0;
  $('shopping-content').hidden = !items.length;
  const box = $('shopping-groups'); box.replaceChildren();
  $('shopping-recipes').textContent = shopping.recipes.map(recipe => recipe.title).join(' · ');
  categoryOrder.forEach(category => {
    const groupItems = items.filter(item => item.category === category);
    if (!groupItems.length) return;
    const section = element('section', 'shopping-group'); section.append(element('h2', '', categoryLabels[category]));
    const list = element('ul');
    groupItems.forEach(item => {
      const li = element('li'); const label = element('label', 'shopping-item');
      const input = element('input'); input.type = 'checkbox'; input.checked = checked.has(item.key); input.setAttribute('aria-label', `${item.name}, ${formatQuantity(item.quantity)} ${item.unit}`);
      input.addEventListener('change', () => {
        const set = new Set(shopping.checked); input.checked ? set.add(item.key) : set.delete(item.key);
        shopping.checked = [...set]; write(listKey, shopping); updateProgress();
      });
      label.append(input, element('span', 'ingredient-name', item.name), element('span', 'ingredient-amount', `${formatQuantity(item.quantity)} ${item.unit}`));
      li.append(label); list.append(li);
    });
    section.append(list); box.append(section);
  });
  updateProgress();
}
function updateProgress() {
  const count = shopping.items.filter(item => shopping.checked.includes(item.key)).length;
  $('shopping-progress').textContent = `${count} of ${shopping.items.length} items checked`;
  $('shopping-badge').textContent = shopping.items.length ? shopping.items.length : '';
}
function route() {
  const list = location.hash === '#shopping';
  $('recipes-view').hidden = list; $('shopping-view').hidden = !list;
  $('recipes-link').setAttribute('aria-current', list ? 'false' : 'page');
  $('shopping-link').setAttribute('aria-current', list ? 'page' : 'false');
  document.title = list ? 'Shopping list · Cook' : 'Cook'; updateSelection();
}
$('search').addEventListener('input', event => { query = event.target.value.trim().toLocaleLowerCase(); renderRecipes(); });
$('selected-filter').addEventListener('click', () => { onlySelected = !onlySelected; renderRecipes(); });
$('reset-filters').addEventListener('click', () => { query = ''; cuisine = 'All'; onlySelected = false; $('search').value = ''; renderFilters(); renderRecipes(); });
$('clear-selection').addEventListener('click', () => { selected.clear(); selectionChanged(); });
$('generate-btn').addEventListener('click', () => {
  try {
    const items = aggregateIngredients(recipes, selected);
    const previous = new Map(shopping.items.map(item => [item.key, item]));
    shopping = { items, checked: shopping.checked.filter(key => items.some(item => item.key === key && previous.get(key)?.quantity === item.quantity)), recipes: recipes.filter(recipe => selected.has(recipe.id)).map(({id,title}) => ({id,title})) };
    write(listKey, shopping); renderShopping(); location.hash = 'shopping'; window.scrollTo({top:0,behavior:'instant'});
  } catch (error) { notify(error.message); }
});
$('reset-checks').addEventListener('click', () => { shopping.checked = []; write(listKey, shopping); renderShopping(); });
$('copy-btn').addEventListener('click', async () => {
  const text = categoryOrder.map(category => {
    const items = shopping.items.filter(item => item.category === category);
    return items.length ? `${categoryLabels[category]}\n${items.map(item => `${item.name} — ${formatQuantity(item.quantity)} ${item.unit}`).join('\n')}` : '';
  }).filter(Boolean).join('\n\n');
  try { await navigator.clipboard.writeText(text); notify('Shopping list copied.'); }
  catch { $('copy-text').value = text; $('copy-dialog').showModal(); $('copy-text').select(); }
});
$('print-btn').addEventListener('click', () => window.print());
$('close-recipe').addEventListener('click', () => $('recipe-dialog').close());
$('close-copy').addEventListener('click', () => $('copy-dialog').close());
$('recipe-dialog').addEventListener('click', event => { if (event.target === $('recipe-dialog')) { const rect = event.target.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) event.target.close(); } });
window.addEventListener('hashchange', route);
window.addEventListener('cook:recipes-updated', event => {
  recipes = event.detail.sort((a,b) => a.title.localeCompare(b.title));
  const ids = new Set(recipes.map(recipe => recipe.id)); selected = new Set([...selected].filter(id => ids.has(id))); write(stateKey, [...selected]);
  renderFilters(); renderRecipes();
});
async function load() {
  $('load-error').hidden = true; $('loading').hidden = false;
  try {
    recipes = (await getRecipes()).sort((a,b) => a.title.localeCompare(b.title));
    const ids = new Set(recipes.map(recipe => recipe.id)); selected = new Set([...selected].filter(id => ids.has(id))); write(stateKey, [...selected]);
    renderFilters(); renderRecipes();
    if (mode() === 'local') $('local-notice').hidden = false;
  } catch { $('load-error').hidden = false; }
  finally { $('loading').hidden = true; }
}
$('retry-btn').addEventListener('click', load);
renderShopping(); route(); load();
