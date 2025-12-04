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
  getCommonTagsForWindow,
  getSavedUrlsByTagId,
  saveTabUrl,
  updateSavedUrlLastOpened,
  deleteSavedUrl,
  deleteStaleSavedUrls,
  removeSavedUrlByUrl,
  getAllSavedUrls,
  addTagToSavedUrl,
  removeTagFromSavedUrl,
  getSavedUrlById,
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

// Proactively save URL when a tagged tab loads a page
// This ensures URLs are persisted even if browser/window closes abruptly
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
  if (association && association.tagIds.length > 0) {
    // Proactively save/update the URL for this tagged tab
    await saveTabUrl(
      tab.url,
      tab.title,
      association.tagIds,
      tab.favIconUrl
    );
  }
});

// Handle new tab creation
chrome.tabs.onCreated.addListener(async (tab) => {
  if (!tab.id || !tab.windowId) return;

  // Skip special chrome:// URLs
  if (tab.pendingUrl?.startsWith('chrome://') || tab.url?.startsWith('chrome://')) {
    return;
  }

  let tagIds: string[] = [];

  if (tab.openerTabId) {
    // Tab opened from a parent tab - inherit parent's tags
    const parentAssociation = await getTabAssociation(tab.openerTabId);
    if (parentAssociation) {
      tagIds = [...parentAssociation.tagIds];
    }
  } else {
    // Tab opened via "New Tab" - get common tags from window
    tagIds = await getCommonTagsForWindow(tab.windowId, tab.id);
  }

  if (tagIds.length > 0) {
    await setTabTags(tab.id, tagIds, tab.windowId);
  }
});

// Handle tab closure - just clean up the association
// URL is already saved proactively via onUpdated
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
      await setTabTags(tabId, tagIds, windowId);
      return { success: true };
    }

    case 'ADD_TAG_TO_TAB': {
      const { tabId, tagId, windowId } = message.payload as {
        tabId: number;
        tagId: string;
        windowId: number;
      };
      await addTagToTab(tabId, tagId, windowId);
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
