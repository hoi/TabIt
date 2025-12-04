import {
  Message,
  Tag,
  TagStats,
  SavedTabUrl,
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
  getTabsByTagId,
  getCommonTagsForWindow,
  getSavedUrlsByTagId,
  saveTabUrl,
  updateSavedUrlLastOpened,
  deleteSavedUrl,
  deleteStaleSavedUrls,
  removeSavedUrlByUrl,
  getAllSavedUrls,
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

// Track tab info before it's removed (for saving URL)
const tabInfoCache = new Map<number, { url: string; title: string; favicon?: string }>();

// Keep track of tab info for when tabs are closed
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab.url && tab.title) {
    tabInfoCache.set(tabId, {
      url: tab.url,
      title: tab.title,
      favicon: tab.favIconUrl,
    });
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

// Handle tab closure
chrome.tabs.onRemoved.addListener(async (tabId, removeInfo) => {
  // Get the association before removing it
  const association = await removeTabAssociation(tabId);

  // If tab had tags, save the URL
  if (association && association.tagIds.length > 0) {
    const cachedInfo = tabInfoCache.get(tabId);

    if (cachedInfo && cachedInfo.url && !cachedInfo.url.startsWith('chrome://')) {
      await saveTabUrl(
        cachedInfo.url,
        cachedInfo.title,
        association.tagIds,
        cachedInfo.favicon
      );
    }
  }

  // Clean up cache
  tabInfoCache.delete(tabId);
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
        // Get tab info before closing
        const tabs = await chrome.tabs.query({});
        for (const tabId of tabIds) {
          const tab = tabs.find(t => t.id === tabId);
          if (tab && tab.url && tab.title) {
            tabInfoCache.set(tabId, {
              url: tab.url,
              title: tab.title,
              favicon: tab.favIconUrl,
            });
          }
        }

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

    default:
      return { error: 'Unknown message type' };
  }
}

// ============ SIDE PANEL ============

// Enable side panel on all pages
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: false })
  .catch((error) => console.error('Side panel error:', error));
