import { Tag, TagStats, STALE_THRESHOLD_MS } from '../types';
import {
  getAllTags,
  getAllTabAssociations,
  getAllSavedUrls,
} from '../storage/storage';

// Get contrasting text color (black or white) for a given background color
export function getContrastColor(hexColor: string): string {
  const hex = hexColor.replace('#', '');
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);

  // Calculate relative luminance
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  return luminance > 0.5 ? '#000000' : '#FFFFFF';
}

// Helper to check if a URL should be tracked (not a browser internal URL)
function isTrackableUrl(url: string | undefined): boolean {
  if (!url) return false;
  return !url.startsWith('chrome://') &&
         !url.startsWith('chrome-extension://') &&
         !url.startsWith('about:') &&
         !url.startsWith('edge://') &&
         !url.startsWith('brave://');
}

// Generate statistics for all tags
export async function getTagStats(): Promise<TagStats[]> {
  const [tags, associations, savedUrls, allTabs] = await Promise.all([
    getAllTags(),
    getAllTabAssociations(),
    getAllSavedUrls(),
    chrome.tabs.query({}),
  ]);

  const now = Date.now();

  // Build a map of open tab URLs by tag
  const openTabUrlsByTag = new Map<string, Set<string>>();
  for (const assoc of associations) {
    const tab = allTabs.find(t => t.id === assoc.tabId);
    if (isTrackableUrl(tab?.url)) {
      for (const tagId of assoc.tagIds) {
        if (!openTabUrlsByTag.has(tagId)) {
          openTabUrlsByTag.set(tagId, new Set());
        }
        openTabUrlsByTag.get(tagId)!.add(tab!.url!);
      }
    }
  }

  return tags.map(tag => {
    const openTabUrls = openTabUrlsByTag.get(tag.id) || new Set<string>();
    const openTabCount = openTabUrls.size;

    // Get saved URLs for this tag
    const tagSavedUrls = savedUrls.filter(u => u.tagIds.includes(tag.id));

    // Count all unique URLs (saved URLs + open tab URLs that might not be saved yet)
    const allUrlsForTag = new Set<string>();
    for (const saved of tagSavedUrls) {
      allUrlsForTag.add(saved.url);
    }
    for (const url of openTabUrls) {
      allUrlsForTag.add(url);
    }
    const savedUrlCount = allUrlsForTag.size;

    // Stale count only applies to saved URLs that are NOT currently open
    const staleUrlCount = tagSavedUrls.filter(u => {
      // Skip if currently open
      if (openTabUrls.has(u.url)) return false;
      // Use lastOpenedAt if available and non-zero, otherwise fall back to lastClosedAt
      const lastActivity = (u.lastOpenedAt && u.lastOpenedAt > 0)
        ? u.lastOpenedAt
        : (u.lastClosedAt || now);
      return now - lastActivity > STALE_THRESHOLD_MS;
    }).length;

    return {
      tagId: tag.id,
      tagName: tag.name,
      tagColor: tag.color,
      openTabCount,
      savedUrlCount,
      staleUrlCount,
    };
  });
}

// Get stats for a single tag
export async function getTagStatsById(tagId: string): Promise<TagStats | null> {
  const stats = await getTagStats();
  return stats.find(s => s.tagId === tagId) || null;
}

// Check if a saved URL is stale (based on lastOpenedAt, with fallback to lastClosedAt)
export function isUrlStale(lastOpenedAt: number, lastClosedAt: number): boolean {
  const now = Date.now();
  const lastActivity = (lastOpenedAt && lastOpenedAt > 0)
    ? lastOpenedAt
    : (lastClosedAt || now);
  return now - lastActivity > STALE_THRESHOLD_MS;
}

// Format time ago string
export function formatTimeAgo(timestamp: number): string {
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

// Lighten a hex color
export function lightenColor(hex: string, percent: number): string {
  const num = parseInt(hex.replace('#', ''), 16);
  const amt = Math.round(2.55 * percent);
  const R = (num >> 16) + amt;
  const G = ((num >> 8) & 0x00ff) + amt;
  const B = (num & 0x0000ff) + amt;

  return (
    '#' +
    (
      0x1000000 +
      (R < 255 ? (R < 1 ? 0 : R) : 255) * 0x10000 +
      (G < 255 ? (G < 1 ? 0 : G) : 255) * 0x100 +
      (B < 255 ? (B < 1 ? 0 : B) : 255)
    )
      .toString(16)
      .slice(1)
  );
}
