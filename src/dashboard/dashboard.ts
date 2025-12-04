import './dashboard.css';
import { Tag, TagStats, SavedTabUrl, Message, STALE_THRESHOLD_MS } from '../types';

// DOM Elements
const tabBtns = document.querySelectorAll('.tab-btn') as NodeListOf<HTMLButtonElement>;
const tagsTab = document.getElementById('tags-tab') as HTMLElement;
const savedTab = document.getElementById('saved-tab') as HTMLElement;
const newTagNameInput = document.getElementById('new-tag-name') as HTMLInputElement;
const newTagColorInput = document.getElementById('new-tag-color') as HTMLInputElement;
const createTagBtn = document.getElementById('create-tag-btn') as HTMLButtonElement;
const tagsList = document.getElementById('tags-list') as HTMLDivElement;
const filterTagSelect = document.getElementById('filter-tag') as HTMLSelectElement;
const savedUrlsList = document.getElementById('saved-urls-list') as HTMLDivElement;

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
let savedUrls: SavedTabUrl[] = [];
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

// Check if URL is stale
function isStale(url: SavedTabUrl): boolean {
  const lastActivity = Math.max(url.lastOpenedAt, url.lastClosedAt);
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
      loadSavedUrls();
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
          <span class="stat">
            <span class="stat-value open">${stat.openTabCount}</span> open tabs
          </span>
          <span class="stat">
            <span class="stat-value saved">${stat.savedUrlCount}</span> saved URLs
          </span>
          ${stat.staleUrlCount > 0 ? `
            <span class="stat">
              <span class="stat-value stale">${stat.staleUrlCount}</span> stale
            </span>
          ` : ''}
        </div>
        <div class="tag-card-actions">
          <button class="btn btn-sm btn-secondary close-tabs" ${stat.openTabCount === 0 ? 'disabled' : ''}>
            Close ${stat.openTabCount} Tab${stat.openTabCount !== 1 ? 's' : ''}
          </button>
          <button class="btn btn-sm btn-primary open-tabs" ${stat.savedUrlCount === 0 ? 'disabled' : ''}>
            Open ${stat.savedUrlCount} Saved
          </button>
        </div>
      </div>
    `;
  }).join('');

  // Add event listeners
  tagsList.querySelectorAll('.tag-card').forEach(card => {
    const tagId = (card as HTMLElement).dataset.tagId!;

    card.querySelector('.edit-tag')?.addEventListener('click', () => openEditModal(tagId));
    card.querySelector('.delete-tag')?.addEventListener('click', () => openDeleteModal(tagId));
    card.querySelector('.close-tabs')?.addEventListener('click', () => closeTabsByTag(tagId));
    card.querySelector('.open-tabs')?.addEventListener('click', () => openTabsByTag(tagId));
  });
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

async function closeTabsByTag(tagId: string): Promise<void> {
  await sendMessage({ type: 'CLOSE_TABS_BY_TAG', payload: { tagId } });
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

// ============ SAVED URLS TAB ============

async function loadSavedUrls(): Promise<void> {
  const filterTagId = filterTagSelect.value;

  if (filterTagId) {
    savedUrls = await sendMessage<SavedTabUrl[]>({
      type: 'GET_SAVED_URLS',
      payload: { tagId: filterTagId },
    });
  } else {
    savedUrls = await sendMessage<SavedTabUrl[]>({ type: 'GET_SAVED_URLS' });
  }

  renderSavedUrls();
}

function updateFilterDropdown(): void {
  const currentValue = filterTagSelect.value;

  filterTagSelect.innerHTML = '<option value="">All Tags</option>' +
    allTags.map(tag => `<option value="${tag.id}">${escapeHtml(tag.name)}</option>`).join('');

  filterTagSelect.value = currentValue;
}

function renderSavedUrls(): void {
  if (savedUrls.length === 0) {
    savedUrlsList.innerHTML = `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
        </svg>
        <p>No saved URLs yet. Close some tagged tabs to save them.</p>
      </div>
    `;
    return;
  }

  savedUrlsList.innerHTML = savedUrls.map(url => {
    const urlTags = allTags.filter(t => url.tagIds.includes(t.id));
    const stale = isStale(url);
    const lastActivity = Math.max(url.lastOpenedAt, url.lastClosedAt);

    return `
      <div class="saved-url-card ${stale ? 'stale' : ''}" data-url-id="${url.id}">
        <div class="saved-url-info">
          <div class="saved-url-title">${escapeHtml(url.title || 'Untitled')}</div>
          <div class="saved-url-url">${escapeHtml(url.url)}</div>
          <div class="saved-url-meta">
            <span>${formatTimeAgo(lastActivity)}</span>
            ${stale ? '<span class="stale-badge">Stale</span>' : ''}
          </div>
        </div>
        <div class="saved-url-tags">
          ${urlTags.map(tag => `
            <span class="mini-tag" style="background-color: ${tag.color}; color: ${getContrastColor(tag.color)}">
              ${escapeHtml(tag.name)}
            </span>
          `).join('')}
        </div>
        <button class="btn-icon danger delete-url" title="Delete">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>
    `;
  }).join('');

  // Add event listeners
  savedUrlsList.querySelectorAll('.saved-url-card').forEach(card => {
    const urlId = (card as HTMLElement).dataset.urlId!;
    card.querySelector('.delete-url')?.addEventListener('click', () => deleteSavedUrl(urlId));
  });
}

async function deleteSavedUrl(urlId: string): Promise<void> {
  await sendMessage({ type: 'DELETE_SAVED_URL', payload: { urlId } });
  await loadSavedUrls();
}

filterTagSelect.addEventListener('change', loadSavedUrls);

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
    // Also refresh saved URLs if that tab is active
    if (savedTab.classList.contains('active')) {
      loadSavedUrls();
    }
  }
});
