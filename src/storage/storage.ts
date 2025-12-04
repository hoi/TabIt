import {
  Tag,
  TabTagAssociation,
  SavedTabUrl,
  StorageSchema,
  DEFAULT_COLORS,
} from '../types';

// Generate UUID
function generateId(): string {
  return crypto.randomUUID();
}

// Get random color from defaults
function getRandomColor(): string {
  return DEFAULT_COLORS[Math.floor(Math.random() * DEFAULT_COLORS.length)];
}

// Initialize storage with defaults if empty
async function initStorage(): Promise<void> {
  const data = await chrome.storage.local.get(['tags', 'tabAssociations', 'savedUrls']);

  if (!data.tags) {
    await chrome.storage.local.set({ tags: [] });
  }
  if (!data.tabAssociations) {
    await chrome.storage.local.set({ tabAssociations: [] });
  }
  if (!data.savedUrls) {
    await chrome.storage.local.set({ savedUrls: [] });
  }
}

// ============ TAG OPERATIONS ============

export async function getAllTags(): Promise<Tag[]> {
  const data = await chrome.storage.local.get('tags');
  return data.tags || [];
}

export async function getTagById(tagId: string): Promise<Tag | undefined> {
  const tags = await getAllTags();
  return tags.find(t => t.id === tagId);
}

export async function createTag(name: string, color?: string): Promise<Tag> {
  const tags = await getAllTags();

  const newTag: Tag = {
    id: generateId(),
    name: name.trim(),
    color: color || getRandomColor(),
    createdAt: Date.now(),
  };

  tags.push(newTag);
  await chrome.storage.local.set({ tags });

  return newTag;
}

export async function updateTag(tagId: string, updates: Partial<Pick<Tag, 'name' | 'color'>>): Promise<Tag | null> {
  const tags = await getAllTags();
  const index = tags.findIndex(t => t.id === tagId);

  if (index === -1) return null;

  if (updates.name !== undefined) {
    tags[index].name = updates.name.trim();
  }
  if (updates.color !== undefined) {
    tags[index].color = updates.color;
  }

  await chrome.storage.local.set({ tags });
  return tags[index];
}

export async function deleteTag(tagId: string): Promise<boolean> {
  const tags = await getAllTags();
  const filteredTags = tags.filter(t => t.id !== tagId);

  if (filteredTags.length === tags.length) return false;

  // Remove tag from all tab associations
  const associations = await getAllTabAssociations();
  const updatedAssociations = associations.map(a => ({
    ...a,
    tagIds: a.tagIds.filter(id => id !== tagId),
  }));

  // Remove tag from all saved URLs
  const savedUrls = await getAllSavedUrls();
  const updatedUrls = savedUrls.map(u => ({
    ...u,
    tagIds: u.tagIds.filter(id => id !== tagId),
  }));

  await chrome.storage.local.set({
    tags: filteredTags,
    tabAssociations: updatedAssociations,
    savedUrls: updatedUrls,
  });

  return true;
}

// ============ TAB ASSOCIATION OPERATIONS ============

export async function getAllTabAssociations(): Promise<TabTagAssociation[]> {
  const data = await chrome.storage.local.get('tabAssociations');
  return data.tabAssociations || [];
}

export async function getTabAssociation(tabId: number): Promise<TabTagAssociation | undefined> {
  const associations = await getAllTabAssociations();
  return associations.find(a => a.tabId === tabId);
}

export async function getTabTags(tabId: number): Promise<Tag[]> {
  const association = await getTabAssociation(tabId);
  if (!association || association.tagIds.length === 0) return [];

  const allTags = await getAllTags();
  return allTags.filter(t => association.tagIds.includes(t.id));
}

export async function setTabTags(tabId: number, tagIds: string[], windowId: number): Promise<void> {
  const associations = await getAllTabAssociations();
  const index = associations.findIndex(a => a.tabId === tabId);

  if (index === -1) {
    associations.push({ tabId, tagIds, windowId });
  } else {
    associations[index].tagIds = tagIds;
    associations[index].windowId = windowId;
  }

  await chrome.storage.local.set({ tabAssociations: associations });
}

export async function addTagToTab(tabId: number, tagId: string, windowId: number): Promise<void> {
  const associations = await getAllTabAssociations();
  const index = associations.findIndex(a => a.tabId === tabId);

  if (index === -1) {
    associations.push({ tabId, tagIds: [tagId], windowId });
  } else if (!associations[index].tagIds.includes(tagId)) {
    associations[index].tagIds.push(tagId);
  }

  await chrome.storage.local.set({ tabAssociations: associations });
}

export async function removeTagFromTab(tabId: number, tagId: string): Promise<void> {
  const associations = await getAllTabAssociations();
  const index = associations.findIndex(a => a.tabId === tabId);

  if (index !== -1) {
    associations[index].tagIds = associations[index].tagIds.filter(id => id !== tagId);
    await chrome.storage.local.set({ tabAssociations: associations });
  }
}

export async function removeTabAssociation(tabId: number): Promise<TabTagAssociation | undefined> {
  const associations = await getAllTabAssociations();
  const index = associations.findIndex(a => a.tabId === tabId);

  if (index === -1) return undefined;

  const [removed] = associations.splice(index, 1);
  await chrome.storage.local.set({ tabAssociations: associations });

  return removed;
}

export async function getTabsByTagId(tagId: string): Promise<number[]> {
  const associations = await getAllTabAssociations();
  return associations
    .filter(a => a.tagIds.includes(tagId))
    .map(a => a.tabId);
}

export async function getCommonTagsForWindow(windowId: number, excludeTabId?: number): Promise<string[]> {
  const associations = await getAllTabAssociations();
  const windowAssociations = associations.filter(
    a => a.windowId === windowId && a.tabId !== excludeTabId && a.tagIds.length > 0
  );

  if (windowAssociations.length === 0) return [];

  // Find tags that ALL tabs in the window have
  const firstTagIds = new Set(windowAssociations[0].tagIds);

  for (let i = 1; i < windowAssociations.length; i++) {
    const currentTagIds = new Set(windowAssociations[i].tagIds);
    for (const tagId of firstTagIds) {
      if (!currentTagIds.has(tagId)) {
        firstTagIds.delete(tagId);
      }
    }
  }

  return Array.from(firstTagIds);
}

// ============ SAVED URL OPERATIONS ============

export async function getAllSavedUrls(): Promise<SavedTabUrl[]> {
  const data = await chrome.storage.local.get('savedUrls');
  return data.savedUrls || [];
}

export async function getSavedUrlsByTagId(tagId: string): Promise<SavedTabUrl[]> {
  const urls = await getAllSavedUrls();
  return urls.filter(u => u.tagIds.includes(tagId));
}

export async function saveTabUrl(
  url: string,
  title: string,
  tagIds: string[],
  favicon?: string
): Promise<SavedTabUrl> {
  const urls = await getAllSavedUrls();

  // Check if URL already exists with same tags
  const existingIndex = urls.findIndex(u => u.url === url);

  if (existingIndex !== -1) {
    // Update existing entry - merge tags
    const existing = urls[existingIndex];
    const mergedTagIds = Array.from(new Set([...existing.tagIds, ...tagIds]));
    urls[existingIndex] = {
      ...existing,
      title,
      tagIds: mergedTagIds,
      lastClosedAt: Date.now(),
      favicon,
    };
    await chrome.storage.local.set({ savedUrls: urls });
    return urls[existingIndex];
  }

  // Create new entry
  const newUrl: SavedTabUrl = {
    id: generateId(),
    url,
    title,
    tagIds,
    favicon,
    lastClosedAt: Date.now(),
    lastOpenedAt: 0,
  };

  urls.push(newUrl);
  await chrome.storage.local.set({ savedUrls: urls });

  return newUrl;
}

export async function updateSavedUrlLastOpened(urlId: string): Promise<void> {
  const urls = await getAllSavedUrls();
  const index = urls.findIndex(u => u.id === urlId);

  if (index !== -1) {
    urls[index].lastOpenedAt = Date.now();
    await chrome.storage.local.set({ savedUrls: urls });
  }
}

export async function deleteSavedUrl(urlId: string): Promise<boolean> {
  const urls = await getAllSavedUrls();
  const filtered = urls.filter(u => u.id !== urlId);

  if (filtered.length === urls.length) return false;

  await chrome.storage.local.set({ savedUrls: filtered });
  return true;
}

export async function deleteStaleSavedUrls(thresholdMs: number): Promise<number> {
  const urls = await getAllSavedUrls();
  const now = Date.now();

  const filtered = urls.filter(u => {
    const lastActivity = Math.max(u.lastOpenedAt, u.lastClosedAt);
    return now - lastActivity < thresholdMs;
  });

  const deletedCount = urls.length - filtered.length;

  if (deletedCount > 0) {
    await chrome.storage.local.set({ savedUrls: filtered });
  }

  return deletedCount;
}

export async function removeSavedUrlByUrl(url: string): Promise<SavedTabUrl | undefined> {
  const urls = await getAllSavedUrls();
  const index = urls.findIndex(u => u.url === url);

  if (index === -1) return undefined;

  const [removed] = urls.splice(index, 1);
  await chrome.storage.local.set({ savedUrls: urls });

  return removed;
}

export async function addTagToSavedUrl(urlId: string, tagId: string): Promise<boolean> {
  const urls = await getAllSavedUrls();
  const index = urls.findIndex(u => u.id === urlId);

  if (index === -1) return false;

  if (!urls[index].tagIds.includes(tagId)) {
    urls[index].tagIds.push(tagId);
    await chrome.storage.local.set({ savedUrls: urls });
  }

  return true;
}

export async function removeTagFromSavedUrl(urlId: string, tagId: string): Promise<boolean> {
  const urls = await getAllSavedUrls();
  const index = urls.findIndex(u => u.id === urlId);

  if (index === -1) return false;

  urls[index].tagIds = urls[index].tagIds.filter(id => id !== tagId);
  await chrome.storage.local.set({ savedUrls: urls });

  return true;
}

export async function getSavedUrlById(urlId: string): Promise<SavedTabUrl | undefined> {
  const urls = await getAllSavedUrls();
  return urls.find(u => u.id === urlId);
}

// ============ INITIALIZATION ============

export { initStorage };
