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

// Generate statistics for all tags
export async function getTagStats(): Promise<TagStats[]> {
  const [tags, associations, savedUrls] = await Promise.all([
    getAllTags(),
    getAllTabAssociations(),
    getAllSavedUrls(),
  ]);

  const now = Date.now();

  return tags.map(tag => {
    const openTabCount = associations.filter(a => a.tagIds.includes(tag.id)).length;

    const tagUrls = savedUrls.filter(u => u.tagIds.includes(tag.id));
    const savedUrlCount = tagUrls.length;

    const staleUrlCount = tagUrls.filter(u => {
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
