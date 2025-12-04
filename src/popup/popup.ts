import './popup.css';
import { Tag, TagStats, Message } from '../types';

// DOM Elements
const currentTagsContainer = document.getElementById('current-tags') as HTMLDivElement;
const availableTagsContainer = document.getElementById('available-tags') as HTMLDivElement;
const tagStatsContainer = document.getElementById('tag-stats') as HTMLDivElement;
const newTagInput = document.getElementById('new-tag-input') as HTMLInputElement;
const newTagColor = document.getElementById('new-tag-color') as HTMLInputElement;
const createTagBtn = document.getElementById('create-tag-btn') as HTMLButtonElement;
const openSidePanelBtn = document.getElementById('open-sidepanel') as HTMLButtonElement;

// State
let currentTab: chrome.tabs.Tab | null = null;
let allTags: Tag[] = [];
let currentTabTags: Tag[] = [];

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

// Render current tab's tags
function renderCurrentTags(): void {
  if (currentTabTags.length === 0) {
    currentTagsContainer.innerHTML = '<span class="no-tags">No tags assigned</span>';
    return;
  }

  currentTagsContainer.innerHTML = currentTabTags
    .map(tag => `
      <button class="tag" style="background-color: ${tag.color}; color: ${getContrastColor(tag.color)}" data-tag-id="${tag.id}">
        ${escapeHtml(tag.name)}
        <span class="remove-tag" data-action="remove">×</span>
      </button>
    `)
    .join('');

  // Add click handlers
  currentTagsContainer.querySelectorAll('.tag').forEach(tagEl => {
    tagEl.addEventListener('click', async (e) => {
      const target = e.target as HTMLElement;
      if (target.dataset.action === 'remove') {
        const tagId = (tagEl as HTMLElement).dataset.tagId;
        if (tagId && currentTab?.id) {
          await sendMessage({
            type: 'REMOVE_TAG_FROM_TAB',
            payload: { tabId: currentTab.id, tagId },
          });
          await refreshData();
        }
      }
    });
  });
}

// Render available tags (tags not on current tab)
function renderAvailableTags(): void {
  const currentTagIds = new Set(currentTabTags.map(t => t.id));
  const available = allTags.filter(t => !currentTagIds.has(t.id));

  if (available.length === 0 && allTags.length > 0) {
    availableTagsContainer.innerHTML = '<span class="no-tags">All tags assigned</span>';
    return;
  }

  if (available.length === 0) {
    availableTagsContainer.innerHTML = '<span class="no-tags">No tags yet - create one below</span>';
    return;
  }

  availableTagsContainer.innerHTML = available
    .map(tag => `
      <button class="tag available-tag" style="background-color: ${tag.color}; color: ${getContrastColor(tag.color)}" data-tag-id="${tag.id}">
        ${escapeHtml(tag.name)}
      </button>
    `)
    .join('');

  // Add click handlers to add tags
  availableTagsContainer.querySelectorAll('.tag').forEach(tagEl => {
    tagEl.addEventListener('click', async () => {
      const tagId = (tagEl as HTMLElement).dataset.tagId;
      if (tagId && currentTab?.id && currentTab?.windowId) {
        await sendMessage({
          type: 'ADD_TAG_TO_TAB',
          payload: { tabId: currentTab.id, tagId, windowId: currentTab.windowId },
        });
        await refreshData();
      }
    });
  });
}

// Render tag statistics
function renderStats(stats: TagStats[]): void {
  if (stats.length === 0) {
    tagStatsContainer.innerHTML = '<div class="no-stats">No tags created yet</div>';
    return;
  }

  tagStatsContainer.innerHTML = stats
    .map(stat => `
      <div class="stat-row">
        <span class="tag-name">
          <span class="tag-dot" style="background-color: ${stat.tagColor}"></span>
          ${escapeHtml(stat.tagName)}
        </span>
        <span class="counts">
          <span class="open">${stat.openTabCount} open</span> /
          <span class="saved">${stat.savedUrlCount} saved</span>
        </span>
      </div>
    `)
    .join('');
}

// Escape HTML to prevent XSS
function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Refresh all data
async function refreshData(): Promise<void> {
  try {
    // Get current tab
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = tab;

    // Get all tags
    allTags = await sendMessage<Tag[]>({ type: 'GET_TAGS' });

    // Get current tab's tags
    if (currentTab?.id) {
      currentTabTags = await sendMessage<Tag[]>({
        type: 'GET_TAB_TAGS',
        payload: { tabId: currentTab.id },
      });
    } else {
      currentTabTags = [];
    }

    // Get stats
    const stats = await sendMessage<TagStats[]>({ type: 'GET_TAG_STATS' });

    // Render UI
    renderCurrentTags();
    renderAvailableTags();
    renderStats(stats);
  } catch (error) {
    console.error('Error refreshing data:', error);
  }
}

// Create new tag
async function createNewTag(): Promise<void> {
  const name = newTagInput.value.trim();
  const color = newTagColor.value;

  if (!name) return;

  try {
    await sendMessage({
      type: 'CREATE_TAG',
      payload: { name, color },
    });

    newTagInput.value = '';
    await refreshData();
  } catch (error) {
    console.error('Error creating tag:', error);
  }
}

// Event listeners
newTagInput.addEventListener('input', () => {
  createTagBtn.disabled = !newTagInput.value.trim();
});

newTagInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && newTagInput.value.trim()) {
    createNewTag();
  }
});

createTagBtn.addEventListener('click', createNewTag);

openSidePanelBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
  window.close();
});

// Initialize
refreshData();
