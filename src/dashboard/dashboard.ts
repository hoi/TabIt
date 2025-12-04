import './dashboard.css';
import { Tag, TagStats, CombinedTabInfo, Message, STALE_THRESHOLD_MS } from '../types';

// DOM Elements
const tabBtns = document.querySelectorAll('.tab-btn') as NodeListOf<HTMLButtonElement>;
const tagsTab = document.getElementById('tags-tab') as HTMLElement;
const savedTab = document.getElementById('saved-tab') as HTMLElement;
const newTagNameInput = document.getElementById('new-tag-name') as HTMLInputElement;
const newTagColorInput = document.getElementById('new-tag-color') as HTMLInputElement;
const createTagBtn = document.getElementById('create-tag-btn') as HTMLButtonElement;
const tagsList = document.getElementById('tags-list') as HTMLDivElement;
const filterTagSelect = document.getElementById('filter-tag') as HTMLSelectElement;
const showOpenTabsCheckbox = document.getElementById('show-open-tabs') as HTMLInputElement;
const savedTabsList = document.getElementById('saved-tabs-list') as HTMLDivElement;

// Modals
const editModal = document.getElementById('edit-modal') as HTMLDivElement;
const editTagNameInput = document.getElementById('edit-tag-name') as HTMLInputElement;
const editTagColorInput = document.getElementById('edit-tag-color') as HTMLInputElement;
const cancelEditBtn = document.getElementById('cancel-edit') as HTMLButtonElement;
const saveEditBtn = document.getElementById('save-edit') as HTMLButtonElement;

const deleteModal = document.getElementById('delete-modal') as HTMLDivElement;
const deleteMessage = document.getElementById('delete-message') as HTMLParagraphElement;
const cancelDeleteBtn = document.getElementById('cancel-delete') as HTMLButtonElement;
const confirmDeleteBtn = document.getElementById('confirm-delete') as HTMLButtonElement;

// State
let allTags: Tag[] = [];
let tagStats: TagStats[] = [];
let combinedTabs: CombinedTabInfo[] = [];
let editingTagId: string | null = null;
let deletingTagId: string | null = null;

// Helper to send messages to background script
async function sendMessage<T>(message: Message): Promise<T> {
  return chrome.runtime.sendMessage(message);
}

// Get contrasting text color
function getContrastColor(hexColor: string): string {
  const hex = hexColor.replace('#', '');
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5 ? '#000000' : '#FFFFFF';
}

// Escape HTML
function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Format time ago
function formatTimeAgo(timestamp: number): string {
  const now = Date.now();
  const diff = now - timestamp;

  const minutes = Math.floor(diff / (1000 * 60));
  const hours = Math.floor(diff / (1000 * 60 * 60));
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const months = Math.floor(days / 30);

  if (months > 0) return `${months} month${months > 1 ? 's' : ''} ago`;
  if (days > 0) return `${days} day${days > 1 ? 's' : ''} ago`;
  if (hours > 0) return `${hours} hour${hours > 1 ? 's' : ''} ago`;
  if (minutes > 0) return `${minutes} minute${minutes > 1 ? 's' : ''} ago`;
  return 'Just now';
}

// Check if URL is stale (based on lastOpenedAt, with fallback to lastClosedAt)
function isStale(tab: CombinedTabInfo): boolean {
  if (tab.isOpen) return false;
  // Use lastOpenedAt if available and non-zero, otherwise fall back to lastClosedAt
  const lastActivity = (tab.lastOpenedAt && tab.lastOpenedAt > 0)
    ? tab.lastOpenedAt
    : (tab.lastClosedAt || Date.now());
  return Date.now() - lastActivity > STALE_THRESHOLD_MS;
}

// ============ TAB NAVIGATION ============

tabBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    tabBtns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');

    const tabName = btn.dataset.tab;
    if (tabName === 'tags') {
      tagsTab.classList.add('active');
      savedTab.classList.remove('active');
    } else {
      tagsTab.classList.remove('active');
      savedTab.classList.add('active');
      loadSavedTabs();
    }
  });
});

// ============ TAGS TAB ============

async function loadTags(): Promise<void> {
  allTags = await sendMessage<Tag[]>({ type: 'GET_TAGS' });
  tagStats = await sendMessage<TagStats[]>({ type: 'GET_TAG_STATS' });
  renderTags();
  updateFilterDropdown();
}

function renderTags(): void {
  if (tagStats.length === 0) {
    tagsList.innerHTML = `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
          <line x1="7" y1="7" x2="7.01" y2="7"></line>
        </svg>
        <p>No tags yet. Create one above!</p>
      </div>
    `;
    return;
  }

  tagsList.innerHTML = tagStats.map(stat => {
    const tag = allTags.find(t => t.id === stat.tagId);
    if (!tag) return '';

    return `
      <div class="tag-card" data-tag-id="${tag.id}">
        <div class="tag-card-header">
          <div class="tag-info">
            <div class="tag-color" style="background-color: ${tag.color}"></div>
            <span class="tag-name">${escapeHtml(tag.name)}</span>
          </div>
          <div class="tag-actions">
            <button class="btn-icon open-tabs" title="Open all in new window" ${stat.savedUrlCount === 0 ? 'disabled' : ''}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                <polyline points="15 3 21 3 21 9"></polyline>
                <line x1="10" y1="14" x2="21" y2="3"></line>
              </svg>
            </button>
            <button class="btn-icon edit-tag" title="Edit">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
              </svg>
            </button>
            <button class="btn-icon danger delete-tag" title="Delete">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
            </button>
          </div>
        </div>
        <div class="tag-stats">
          <a href="#" class="stat saved-tabs-link" data-tag-id="${tag.id}">
            <span class="stat-value saved">${stat.savedUrlCount}</span> saved tab${stat.savedUrlCount !== 1 ? 's' : ''}
          </a>
          ${stat.staleUrlCount > 0 ? `
            <span class="stat">
              <span class="stat-value stale">${stat.staleUrlCount}</span> stale
            </span>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');

  // Add event listeners
  tagsList.querySelectorAll('.tag-card').forEach(card => {
    const tagId = (card as HTMLElement).dataset.tagId!;

    card.querySelector('.edit-tag')?.addEventListener('click', () => openEditModal(tagId));
    card.querySelector('.delete-tag')?.addEventListener('click', () => openDeleteModal(tagId));
    card.querySelector('.open-tabs')?.addEventListener('click', () => openTabsByTag(tagId));
    card.querySelector('.saved-tabs-link')?.addEventListener('click', (e) => {
      e.preventDefault();
      navigateToSavedTabsWithFilter(tagId);
    });
  });
}

function navigateToSavedTabsWithFilter(tagId: string): void {
  // Switch to Saved Tabs tab
  tabBtns.forEach(b => b.classList.remove('active'));
  const savedTabBtn = document.querySelector('.tab-btn[data-tab="saved"]') as HTMLButtonElement;
  savedTabBtn?.classList.add('active');

  tagsTab.classList.remove('active');
  savedTab.classList.add('active');

  // Set the filter and load
  filterTagSelect.value = tagId;
  loadSavedTabs();
}

async function createTag(): Promise<void> {
  const name = newTagNameInput.value.trim();
  const color = newTagColorInput.value;

  if (!name) return;

  await sendMessage({ type: 'CREATE_TAG', payload: { name, color } });
  newTagNameInput.value = '';
  createTagBtn.disabled = true;
  await loadTags();
}

async function openTabsByTag(tagId: string): Promise<void> {
  await sendMessage({ type: 'OPEN_TABS_BY_TAG', payload: { tagId } });
  await loadTags();
}

// ============ EDIT MODAL ============

function openEditModal(tagId: string): void {
  const tag = allTags.find(t => t.id === tagId);
  if (!tag) return;

  editingTagId = tagId;
  editTagNameInput.value = tag.name;
  editTagColorInput.value = tag.color;
  editModal.classList.remove('hidden');
}

function closeEditModal(): void {
  editingTagId = null;
  editModal.classList.add('hidden');
}

async function saveEdit(): Promise<void> {
  if (!editingTagId) return;

  const name = editTagNameInput.value.trim();
  const color = editTagColorInput.value;

  if (!name) return;

  await sendMessage({
    type: 'UPDATE_TAG',
    payload: { tagId: editingTagId, updates: { name, color } },
  });

  closeEditModal();
  await loadTags();
}

cancelEditBtn.addEventListener('click', closeEditModal);
saveEditBtn.addEventListener('click', saveEdit);
editModal.querySelector('.modal-overlay')?.addEventListener('click', closeEditModal);

// ============ DELETE MODAL ============

function openDeleteModal(tagId: string): void {
  const tag = allTags.find(t => t.id === tagId);
  if (!tag) return;

  deletingTagId = tagId;
  deleteMessage.textContent = `Are you sure you want to delete "${tag.name}"?`;
  deleteModal.classList.remove('hidden');
}

function closeDeleteModal(): void {
  deletingTagId = null;
  deleteModal.classList.add('hidden');
}

async function confirmDelete(): Promise<void> {
  if (!deletingTagId) return;

  await sendMessage({ type: 'DELETE_TAG', payload: { tagId: deletingTagId } });
  closeDeleteModal();
  await loadTags();
}

cancelDeleteBtn.addEventListener('click', closeDeleteModal);
confirmDeleteBtn.addEventListener('click', confirmDelete);
deleteModal.querySelector('.modal-overlay')?.addEventListener('click', closeDeleteModal);

// ============ SAVED TABS TAB ============

async function loadSavedTabs(): Promise<void> {
  combinedTabs = await sendMessage<CombinedTabInfo[]>({ type: 'GET_ALL_TAGGED_TABS' });
  renderSavedTabs();
}

function updateFilterDropdown(): void {
  const currentValue = filterTagSelect.value;

  filterTagSelect.innerHTML = '<option value="">All Tags</option>' +
    allTags.map(tag => `<option value="${tag.id}">${escapeHtml(tag.name)}</option>`).join('');

  filterTagSelect.value = currentValue;
}

function renderSavedTabs(): void {
  const filterTagId = filterTagSelect.value;
  const showOpen = showOpenTabsCheckbox.checked;

  let filteredTabs = combinedTabs;

  // Filter by tag
  if (filterTagId) {
    filteredTabs = filteredTabs.filter(tab => tab.tagIds.includes(filterTagId));
  }

  // Filter out open tabs if checkbox unchecked
  if (!showOpen) {
    filteredTabs = filteredTabs.filter(tab => !tab.isOpen);
  }

  if (filteredTabs.length === 0) {
    savedTabsList.innerHTML = `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
        </svg>
        <p>No saved tabs yet. Tag some tabs to see them here.</p>
      </div>
    `;
    return;
  }

  savedTabsList.innerHTML = filteredTabs.map(tab => {
    const tabTags = allTags.filter(t => tab.tagIds.includes(t.id));
    const stale = isStale(tab);
    const availableTags = allTags.filter(t => !tab.tagIds.includes(t.id));

    const faviconUrl = tab.favicon || `https://www.google.com/s2/favicons?domain=${encodeURIComponent(new URL(tab.url).hostname)}&sz=32`;

    return `
      <div class="saved-tab-card ${stale ? 'stale' : ''} ${tab.isOpen ? 'is-open' : ''}" data-tab-id="${tab.id}" data-is-open="${tab.isOpen}" data-chrome-tab-id="${tab.tabId || ''}" data-window-id="${tab.windowId || ''}">
        <div class="saved-tab-header">
          <img class="saved-tab-favicon" src="${faviconUrl}" alt="" onerror="this.style.display='none'">
          <div class="saved-tab-info">
            <div class="saved-tab-title">${escapeHtml(tab.title || 'Untitled')}</div>
            <div class="saved-tab-url">${escapeHtml(tab.url)}</div>
            <div class="saved-tab-meta">
              ${tab.isOpen ? '<span class="open-badge">Open</span>' : ''}
              ${stale ? '<span class="stale-badge">Stale</span>' : ''}
              ${!tab.isOpen && tab.lastClosedAt ? `<span>Closed ${formatTimeAgo(tab.lastClosedAt)}</span>` : ''}
            </div>
          </div>
          <div class="saved-tab-actions">
            ${tab.isOpen ? `
              <button class="btn-icon focus-tab" title="Go to tab">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <circle cx="11" cy="11" r="8"></circle>
                  <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                </svg>
              </button>
            ` : `
              <button class="btn-icon open-tab" title="Open in new tab">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                  <polyline points="15 3 21 3 21 9"></polyline>
                  <line x1="10" y1="14" x2="21" y2="3"></line>
                </svg>
              </button>
            `}
            <button class="btn-icon danger delete-tab" title="Delete">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
            </button>
          </div>
        </div>
        <div class="saved-tab-tags">
          ${tabTags.map(tag => `
            <span class="tag-chip" style="background-color: ${tag.color}; color: ${getContrastColor(tag.color)}" data-tag-id="${tag.id}">
              ${escapeHtml(tag.name)}
              <button class="remove-tag" title="Remove tag">×</button>
            </span>
          `).join('')}
          ${availableTags.length > 0 ? `
            <select class="add-tag-select">
              <option value="">+ Add tag</option>
              ${availableTags.map(tag => `<option value="${tag.id}">${escapeHtml(tag.name)}</option>`).join('')}
            </select>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');

  // Add event listeners
  savedTabsList.querySelectorAll('.saved-tab-card').forEach(card => {
    const tabId = (card as HTMLElement).dataset.tabId!;
    const isOpen = (card as HTMLElement).dataset.isOpen === 'true';
    const chromeTabId = parseInt((card as HTMLElement).dataset.chromeTabId || '0');
    const windowId = parseInt((card as HTMLElement).dataset.windowId || '0');

    // Focus/Open button
    if (isOpen) {
      card.querySelector('.focus-tab')?.addEventListener('click', () => focusTab(chromeTabId, windowId));
    } else {
      card.querySelector('.open-tab')?.addEventListener('click', () => openSavedTab(tabId));
    }

    // Delete button
    card.querySelector('.delete-tab')?.addEventListener('click', () => deleteSavedTab(tabId, isOpen, chromeTabId));

    // Remove tag buttons
    card.querySelectorAll('.tag-chip').forEach(chip => {
      const tagId = (chip as HTMLElement).dataset.tagId!;
      chip.querySelector('.remove-tag')?.addEventListener('click', (e) => {
        e.stopPropagation();
        removeTagFromTab(tabId, tagId, isOpen, chromeTabId, windowId);
      });
    });

    // Add tag dropdown
    const addTagSelect = card.querySelector('.add-tag-select') as HTMLSelectElement | null;
    addTagSelect?.addEventListener('change', () => {
      const tagId = addTagSelect.value;
      if (tagId) {
        addTagToTab(tabId, tagId, isOpen, chromeTabId, windowId);
        addTagSelect.value = '';
      }
    });
  });
}

async function focusTab(tabId: number, windowId: number): Promise<void> {
  await sendMessage({ type: 'FOCUS_TAB', payload: { tabId, windowId } });
}

async function openSavedTab(urlId: string): Promise<void> {
  await sendMessage({ type: 'OPEN_SAVED_URL', payload: { urlId } });
  await loadSavedTabs();
}

async function deleteSavedTab(tabId: string, isOpen: boolean, chromeTabId: number): Promise<void> {
  if (isOpen) {
    // Close the tab and it will be saved automatically
    await chrome.tabs.remove(chromeTabId);
  } else {
    // Delete from saved URLs
    await sendMessage({ type: 'DELETE_SAVED_URL', payload: { urlId: tabId } });
  }
  await loadSavedTabs();
  await loadTags(); // Update stats
}

async function removeTagFromTab(tabId: string, tagId: string, isOpen: boolean, chromeTabId: number, windowId: number): Promise<void> {
  if (isOpen) {
    await sendMessage({ type: 'REMOVE_TAG_FROM_TAB', payload: { tabId: chromeTabId, tagId } });
  } else {
    await sendMessage({ type: 'REMOVE_TAG_FROM_SAVED_URL', payload: { urlId: tabId, tagId } });
  }
  await loadSavedTabs();
  await loadTags();
}

async function addTagToTab(tabId: string, tagId: string, isOpen: boolean, chromeTabId: number, windowId: number): Promise<void> {
  if (isOpen) {
    await sendMessage({ type: 'ADD_TAG_TO_TAB', payload: { tabId: chromeTabId, tagId, windowId } });
  } else {
    await sendMessage({ type: 'ADD_TAG_TO_SAVED_URL', payload: { urlId: tabId, tagId } });
  }
  await loadSavedTabs();
  await loadTags();
}

filterTagSelect.addEventListener('change', renderSavedTabs);
showOpenTabsCheckbox.addEventListener('change', renderSavedTabs);

// ============ CREATE TAG ============

newTagNameInput.addEventListener('input', () => {
  createTagBtn.disabled = !newTagNameInput.value.trim();
});

newTagNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && newTagNameInput.value.trim()) {
    createTag();
  }
});

createTagBtn.addEventListener('click', createTag);

// ============ INITIALIZE ============

// Load data on page load
loadTags();

// Refresh data when page becomes visible (e.g., switching back to this tab)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    loadTags();
    // Also refresh saved tabs if that tab is active
    if (savedTab.classList.contains('active')) {
      loadSavedTabs();
    }
  }
});
