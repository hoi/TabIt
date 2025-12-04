import {
  Message,
  Tag,
  TagStats,
  SavedTabUrl,
  CombinedTabInfo,
  CLEANUP_ALARM_NAME,
  DELETE_THRESHOLD_MS,
} from '../types';
import {
  initStorage,
  getAllTags,
  createTag,
  updateTag,
  deleteTag,
  getTabTags,
  setTabTags,
  addTagToTab,
  removeTagFromTab,
  getTabAssociation,
  removeTabAssociation,
  getAllTabAssociations,
  getTabsByTagId,
  getSavedUrlsByTagId,
  saveTabUrl,
  saveOrUpdateUrl,
  replaceUrlForTab,
  updateSavedUrlLastOpened,
  deleteSavedUrl,
  deleteStaleSavedUrls,
  getAllSavedUrls,
  addTagToSavedUrl,
  removeTagFromSavedUrl,
  getSavedUrlById,
  updateTabCurrentUrl,
} from '../storage/storage';
import { getTagStats } from '../utils/tag-utils';

// ============ INITIALIZATION ============

chrome.runtime.onInstalled.addListener(async () => {
  await initStorage();
  setupCleanupAlarm();
  console.log('TabIt extension installed');
});

chrome.runtime.onStartup.addListener(async () => {
  await initStorage();
  setupCleanupAlarm();
  runCleanup();
});

// ============ CLEANUP ALARM ============

function setupCleanupAlarm(): void {
  chrome.alarms.create(CLEANUP_ALARM_NAME, {
    periodInMinutes: 24 * 60, // Run daily
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CLEANUP_ALARM_NAME) {
    runCleanup();
  }
});

async function runCleanup(): Promise<void> {
  const deletedCount = await deleteStaleSavedUrls(DELETE_THRESHOLD_MS);
  if (deletedCount > 0) {
    console.log(`TabIt: Cleaned up ${deletedCount} stale URLs (>6 months old)`);
  }
}

// ============ TAB LIFECYCLE EVENTS ============

// Helper to get all currently open URLs
async function getOpenTabUrls(): Promise<Set<string>> {
  const tabs = await chrome.tabs.query({});
  const urls = new Set<string>();
  for (const tab of tabs) {
    if (tab.url && !tab.url.startsWith('chrome://') && !tab.url.startsWith('chrome-extension://')) {
      urls.add(tab.url);
    }
  }
  return urls;
}

// Handle URL changes when a tagged tab navigates
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Only act when the page has finished loading and we have URL + title
  if (changeInfo.status !== 'complete' || !tab.url || !tab.title) {
    return;
  }

  // Skip chrome:// URLs
  if (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) {
    return;
  }

  // Check if this tab has tags
  const association = await getTabAssociation(tabId);
  if (!association || association.tagIds.length === 0) {
    return;
  }

  const oldUrl = association.currentUrl;
  const newUrl = tab.url;

  // Get all currently open URLs (excluding the old URL of this tab if it changed)
  const openUrls = await getOpenTabUrls();

  // Replace old URL with new URL in saved URLs
  // - Removes old URL entry if not open in another tab
  // - Merges tags if new URL already exists
  const { mergedTagIds } = await replaceUrlForTab(
    oldUrl || null,
    newUrl,
    tab.title,
    association.tagIds,
    openUrls,
    tab.favIconUrl
  );

  // Update the tab's current URL tracking
  await updateTabCurrentUrl(tabId, newUrl);

  // If there were merged tags, update the tab's tags too
  if (mergedTagIds && mergedTagIds.length > association.tagIds.length) {
    await setTabTags(tabId, mergedTagIds, tab.windowId!, newUrl);
  }
});

// Handle new tab creation
chrome.tabs.onCreated.addListener(async (tab) => {
  if (!tab.id || !tab.windowId) return;

  // Skip special chrome:// URLs
  const url = tab.pendingUrl || tab.url;
  if (!url || url.startsWith('chrome://') || url.startsWith('chrome-extension://') || url === 'about:blank') {
    return;
  }

  // Only inherit tags if opened from a parent tab
  if (tab.openerTabId) {
    const parentAssociation = await getTabAssociation(tab.openerTabId);
    if (parentAssociation && parentAssociation.tagIds.length > 0) {
      // Inherit parent's tags
      const tagIds = [...parentAssociation.tagIds];

      // Set tags on the new tab
      await setTabTags(tab.id, tagIds, tab.windowId, url);

      // Save the URL immediately with the inherited tags
      const openUrls = await getOpenTabUrls();
      const { mergedTagIds } = await saveOrUpdateUrl(
        url,
        tab.title || 'New Tab',
        tagIds,
        tab.favIconUrl
      );

      // If merged with existing URL's tags, update the tab
      if (mergedTagIds && mergedTagIds.length > tagIds.length) {
        await setTabTags(tab.id, mergedTagIds, tab.windowId, url);
      }
    }
  }
  // If opened via "New Tab" button (no openerTabId), don't auto-assign tags
});

// Handle tab closure - just clean up the association
// URL is already saved, so nothing else needed
chrome.tabs.onRemoved.addListener(async (tabId) => {
  await removeTabAssociation(tabId);
});

// ============ MESSAGE HANDLING ============

chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((error) => {
      console.error('Message handling error:', error);
      sendResponse({ error: error.message });
    });

  return true; // Keep channel open for async response
});

async function handleMessage(
  message: Message,
  sender: chrome.runtime.MessageSender
): Promise<unknown> {
  switch (message.type) {
    case 'GET_TAGS':
      return getAllTags();

    case 'CREATE_TAG': {
      const { name, color } = message.payload as { name: string; color?: string };
      return createTag(name, color);
    }

    case 'UPDATE_TAG': {
      const { tagId, updates } = message.payload as {
        tagId: string;
        updates: Partial<Pick<Tag, 'name' | 'color'>>;
      };
      return updateTag(tagId, updates);
    }

    case 'DELETE_TAG': {
      const { tagId } = message.payload as { tagId: string };
      return deleteTag(tagId);
    }

    case 'GET_TAB_TAGS': {
      const { tabId } = message.payload as { tabId: number };
      return getTabTags(tabId);
    }

    case 'SET_TAB_TAGS': {
      const { tabId, tagIds, windowId } = message.payload as {
        tabId: number;
        tagIds: string[];
        windowId: number;
      };
      // Get tab info to save the URL
      const tab = await chrome.tabs.get(tabId);
      if (tab.url && !tab.url.startsWith('chrome://') && !tab.url.startsWith('chrome-extension://')) {
        await setTabTags(tabId, tagIds, windowId, tab.url);
        // Save the URL immediately with the tags
        if (tagIds.length > 0) {
          await saveOrUpdateUrl(tab.url, tab.title || 'Untitled', tagIds, tab.favIconUrl);
        }
      } else {
        await setTabTags(tabId, tagIds, windowId);
      }
      return { success: true };
    }

    case 'ADD_TAG_TO_TAB': {
      const { tabId, tagId, windowId } = message.payload as {
        tabId: number;
        tagId: string;
        windowId: number;
      };
      await addTagToTab(tabId, tagId, windowId);
      // Get tab info to save the URL
      const tabForAdd = await chrome.tabs.get(tabId);
      if (tabForAdd.url && !tabForAdd.url.startsWith('chrome://') && !tabForAdd.url.startsWith('chrome-extension://')) {
        // Get all tags for this tab now
        const tabTags = await getTabTags(tabId);
        const allTagIds = tabTags.map(t => t.id);
        await saveOrUpdateUrl(tabForAdd.url, tabForAdd.title || 'Untitled', allTagIds, tabForAdd.favIconUrl);
      }
      return { success: true };
    }

    case 'REMOVE_TAG_FROM_TAB': {
      const { tabId, tagId } = message.payload as { tabId: number; tagId: string };
      await removeTagFromTab(tabId, tagId);
      return { success: true };
    }

    case 'GET_TAG_STATS':
      return getTagStats();

    case 'CLOSE_TABS_BY_TAG': {
      const { tagId } = message.payload as { tagId: string };
      const tabIds = await getTabsByTagId(tagId);

      if (tabIds.length > 0) {
        // URLs are already saved proactively via onUpdated, just close the tabs
        await chrome.tabs.remove(tabIds);
      }

      return { closedCount: tabIds.length };
    }

    case 'OPEN_TABS_BY_TAG': {
      const { tagId } = message.payload as { tagId: string };
      const savedUrls = await getSavedUrlsByTagId(tagId);

      if (savedUrls.length === 0) {
        return { openedCount: 0 };
      }

      // Create a new window with the first URL
      const newWindow = await chrome.windows.create({
        url: savedUrls[0].url,
        focused: true,
      });

      if (!newWindow.id) {
        return { error: 'Failed to create window' };
      }

      // Get the first tab that was created with the window
      const firstTab = newWindow.tabs?.[0];
      if (firstTab?.id) {
        await setTabTags(firstTab.id, savedUrls[0].tagIds, newWindow.id);
        await updateSavedUrlLastOpened(savedUrls[0].id);
      }

      // Open remaining URLs in the same window
      for (let i = 1; i < savedUrls.length; i++) {
        const savedUrl = savedUrls[i];
        const newTab = await chrome.tabs.create({
          windowId: newWindow.id,
          url: savedUrl.url,
        });

        if (newTab.id) {
          await setTabTags(newTab.id, savedUrl.tagIds, newWindow.id);
          await updateSavedUrlLastOpened(savedUrl.id);
        }
      }

      return { openedCount: savedUrls.length };
    }

    case 'GET_SAVED_URLS': {
      const payload = message.payload as { tagId?: string } | undefined;
      if (payload?.tagId) {
        return getSavedUrlsByTagId(payload.tagId);
      }
      return getAllSavedUrls();
    }

    case 'DELETE_SAVED_URL': {
      const { urlId } = message.payload as { urlId: string };
      return deleteSavedUrl(urlId);
    }

    case 'OPEN_SIDE_PANEL': {
      // Get the current window since popup doesn't have sender.tab
      const window = await chrome.windows.getCurrent();
      if (window.id) {
        await chrome.sidePanel.open({ windowId: window.id });
      }
      return { success: true };
    }

    case 'GET_ALL_TAGGED_TABS': {
      // Get all open tabs with their associations
      const [allTabs, associations, savedUrls] = await Promise.all([
        chrome.tabs.query({}),
        getAllTabAssociations(),
        getAllSavedUrls(),
      ]);

      const combinedTabs: CombinedTabInfo[] = [];
      const openUrlSet = new Set<string>();

      // First, add all open tabs that have tags
      for (const assoc of associations) {
        if (assoc.tagIds.length === 0) continue;

        const tab = allTabs.find(t => t.id === assoc.tabId);
        if (tab && tab.url && !tab.url.startsWith('chrome://')) {
          openUrlSet.add(tab.url);
          combinedTabs.push({
            id: `tab-${tab.id}`,
            url: tab.url,
            title: tab.title || 'Untitled',
            favicon: tab.favIconUrl,
            tagIds: assoc.tagIds,
            isOpen: true,
            tabId: tab.id,
            windowId: tab.windowId,
          });
        }
      }

      // Then, add saved URLs that are NOT currently open
      for (const saved of savedUrls) {
        if (saved.tagIds.length === 0) continue;
        if (openUrlSet.has(saved.url)) continue; // Skip if already open

        combinedTabs.push({
          id: saved.id,
          url: saved.url,
          title: saved.title,
          favicon: saved.favicon,
          tagIds: saved.tagIds,
          isOpen: false,
          lastClosedAt: saved.lastClosedAt,
          lastOpenedAt: saved.lastOpenedAt,
        });
      }

      return combinedTabs;
    }

    case 'ADD_TAG_TO_SAVED_URL': {
      const { urlId, tagId } = message.payload as { urlId: string; tagId: string };
      return addTagToSavedUrl(urlId, tagId);
    }

    case 'REMOVE_TAG_FROM_SAVED_URL': {
      const { urlId, tagId } = message.payload as { urlId: string; tagId: string };
      return removeTagFromSavedUrl(urlId, tagId);
    }

    case 'OPEN_SAVED_URL': {
      const { urlId } = message.payload as { urlId: string };
      const savedUrl = await getSavedUrlById(urlId);

      if (!savedUrl) {
        return { error: 'URL not found' };
      }

      // Create new tab with the URL
      const newTab = await chrome.tabs.create({ url: savedUrl.url });

      if (newTab.id && newTab.windowId) {
        // Assign the tags to the new tab
        await setTabTags(newTab.id, savedUrl.tagIds, newTab.windowId);
        await updateSavedUrlLastOpened(urlId);
      }

      return { success: true, tabId: newTab.id };
    }

    case 'FOCUS_TAB': {
      const { tabId, windowId } = message.payload as { tabId: number; windowId: number };

      // Focus the window first, then the tab
      await chrome.windows.update(windowId, { focused: true });
      await chrome.tabs.update(tabId, { active: true });

      return { success: true };
    }

    default:
      return { error: 'Unknown message type' };
  }
}

// ============ SIDE PANEL ============

// Enable side panel on all pages
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: false })
  .catch((error) => console.error('Side panel error:', error));
