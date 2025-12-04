// Core data types for TabIt extension

export interface Tag {
  id: string;
  name: string;
  color: string;
  createdAt: number;
}

export interface TabTagAssociation {
  tabId: number;
  tagIds: string[];
  windowId: number;
  currentUrl?: string;  // Track current URL for replacement on navigation
}

export interface SavedTabUrl {
  id: string;
  url: string;
  title: string;
  favicon?: string;
  tagIds: string[];
  lastClosedAt: number;
  lastOpenedAt: number;
}

export interface StorageSchema {
  tags: Tag[];
  tabAssociations: TabTagAssociation[];
  savedUrls: SavedTabUrl[];
}

// Combined view of a tab (open or saved)
export interface CombinedTabInfo {
  id: string;  // savedUrl.id or `tab-${tabId}`
  url: string;
  title: string;
  favicon?: string;
  tagIds: string[];
  isOpen: boolean;
  tabId?: number;  // Only if currently open
  windowId?: number;  // Only if currently open
  lastClosedAt?: number;
  lastOpenedAt?: number;
}

// Message types for communication between components
export type MessageType =
  | 'GET_TAGS'
  | 'CREATE_TAG'
  | 'UPDATE_TAG'
  | 'DELETE_TAG'
  | 'GET_TAB_TAGS'
  | 'SET_TAB_TAGS'
  | 'ADD_TAG_TO_TAB'
  | 'REMOVE_TAG_FROM_TAB'
  | 'GET_TAG_STATS'
  | 'CLOSE_TABS_BY_TAG'
  | 'OPEN_TABS_BY_TAG'
  | 'GET_SAVED_URLS'
  | 'DELETE_SAVED_URL'
  | 'OPEN_SIDE_PANEL'
  | 'GET_ALL_TAGGED_TABS'
  | 'ADD_TAG_TO_SAVED_URL'
  | 'REMOVE_TAG_FROM_SAVED_URL'
  | 'OPEN_SAVED_URL'
  | 'FOCUS_TAB';

export interface Message {
  type: MessageType;
  payload?: unknown;
}

export interface TagStats {
  tagId: string;
  tagName: string;
  tagColor: string;
  openTabCount: number;
  savedUrlCount: number;
  staleUrlCount: number;
}

// Constants
export const DEFAULT_COLORS = [
  '#EF4444', // Red
  '#F97316', // Orange
  '#EAB308', // Yellow
  '#22C55E', // Green
  '#14B8A6', // Teal
  '#3B82F6', // Blue
  '#8B5CF6', // Purple
  '#EC4899', // Pink
  '#6B7280', // Gray
];

export const STALE_THRESHOLD_MS = 30 * 24 * 60 * 60 * 1000; // 1 month
export const DELETE_THRESHOLD_MS = 6 * 30 * 24 * 60 * 60 * 1000; // 6 months
export const CLEANUP_ALARM_NAME = 'tabit-cleanup';
