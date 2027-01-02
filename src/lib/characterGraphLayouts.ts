import { isTauriRuntime } from './apiClient';
import { readDesktopJsonOptional, writeDesktopJson } from './tauriStorage';

export type GraphLayoutMode = 'force' | 'circle' | 'radial' | 'genealogy';
export type GraphEdgeStyle = 'ortho' | 'curve';

export interface GraphNodePosition {
  x: number;
  y: number;
}

export type GraphNodeSide = 'left' | 'right' | 'top' | 'bottom';
export type GraphEdgeRouteShape = 'HZ' | 'VZ' | 'LHV' | 'LVH';

export interface GraphEdgeRouteOverride {
  shape?: GraphEdgeRouteShape;
  sideA?: GraphNodeSide;
  sideB?: GraphNodeSide;
  /** World-space coordinate for the middle orthogonal rail (X for vertical rail, Y for horizontal rail). */
  railCoord?: number;
  /** Offset along source node side from side center (px). */
  startOffset?: number;
  /** Offset along target node side from side center (px). */
  endOffset?: number;
  /** Explicit interior orthogonal bend points (world coords) for independent per-segment dragging. */
  waypoints?: GraphNodePosition[];
}

export interface GraphLayoutState {
  layoutMode: GraphLayoutMode;
  relationFilter: string;
  showIsolated: boolean;
  showGhostNodes: boolean;
  edgeStyle?: GraphEdgeStyle;
  mergeEquivalent?: boolean;
  showClusters?: boolean;
  quietLabels?: boolean;
  zoom: number;
  pan: { x: number; y: number };
  positions: Record<string, GraphNodePosition>;
  edgeOverrides?: Record<string, GraphEdgeRouteOverride>;
  updatedAt: number;
}

export interface GraphLayoutSnapshot extends GraphLayoutState {
  id: string;
  name: string;
  createdAt: number;
  nodeCount: number;
}

export interface BookGraphLayoutStore {
  workingLayout?: GraphLayoutState;
  activeSnapshotId?: string | null;
  snapshots: GraphLayoutSnapshot[];
}

const LAYOUT_STORE_PREFIX = 'suxin_char_graph_layouts_v1_';
const LEGACY_POS_PREFIX = 'suxin_char_graph_pos_';
const DESKTOP_LAYOUTS_FILE = 'character_graph_layouts.json';
const MAX_SNAPSHOTS_PER_BOOK = 30;

function isValidMode(val: unknown): val is GraphLayoutMode {
  return val === 'force' || val === 'circle' || val === 'radial' || val === 'genealogy';
}

function isValidEdgeStyle(val: unknown): val is GraphEdgeStyle {
  return val === 'ortho' || val === 'curve';
}

function sanitizePositions(raw: unknown): Record<string, GraphNodePosition> {
  const out: Record<string, GraphNodePosition> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, pt] of Object.entries(raw as Record<string, unknown>)) {
    if (!id || !pt || typeof pt !== 'object') continue;
    const rec = pt as Record<string, unknown>;
    const x = typeof rec.x === 'number' && Number.isFinite(rec.x) ? Math.round(rec.x) : null;
    const y = typeof rec.y === 'number' && Number.isFinite(rec.y) ? Math.round(rec.y) : null;
    if (x !== null && y !== null) {
      out[id] = { x, y };
    }
  }
  return out;
}

function isValidSide(val: unknown): val is GraphNodeSide {
  return val === 'left' || val === 'right' || val === 'top' || val === 'bottom';
}

function isValidRouteShape(val: unknown): val is GraphEdgeRouteShape {
  return val === 'HZ' || val === 'VZ' || val === 'LHV' || val === 'LVH';
}

export function sanitizeEdgeOverrides(raw: unknown): Record<string, GraphEdgeRouteOverride> {
  const out: Record<string, GraphEdgeRouteOverride> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [edgeId, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!edgeId || !val || typeof val !== 'object') continue;
    const rec = val as Record<string, unknown>;
    const clean: GraphEdgeRouteOverride = {};
    if (isValidRouteShape(rec.shape)) clean.shape = rec.shape;
    if (isValidSide(rec.sideA)) clean.sideA = rec.sideA;
    if (isValidSide(rec.sideB)) clean.sideB = rec.sideB;
    if (typeof rec.railCoord === 'number' && Number.isFinite(rec.railCoord)) {
      clean.railCoord = Math.round(rec.railCoord);
    }
    if (typeof rec.startOffset === 'number' && Number.isFinite(rec.startOffset)) {
      clean.startOffset = Math.round(Math.max(-90, Math.min(90, rec.startOffset)));
    }
    if (typeof rec.endOffset === 'number' && Number.isFinite(rec.endOffset)) {
      clean.endOffset = Math.round(Math.max(-90, Math.min(90, rec.endOffset)));
    }
    if (Array.isArray(rec.waypoints)) {
      const pts: GraphNodePosition[] = [];
      for (const wp of rec.waypoints.slice(0, 12)) {
        if (!wp || typeof wp !== 'object') continue;
        const wRec = wp as Record<string, unknown>;
        if (
          typeof wRec.x === 'number' &&
          Number.isFinite(wRec.x) &&
          typeof wRec.y === 'number' &&
          Number.isFinite(wRec.y)
        ) {
          pts.push({ x: Math.round(wRec.x), y: Math.round(wRec.y) });
        }
      }
      if (pts.length > 0) {
        clean.waypoints = pts;
      }
    }
    if (Object.keys(clean).length > 0) {
      out[edgeId] = clean;
    }
  }
  return out;
}

function sanitizeLayoutState(raw: unknown): GraphLayoutState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const positions = sanitizePositions(obj.positions);
  const edgeOverrides = sanitizeEdgeOverrides(obj.edgeOverrides);
  const panObj = (obj.pan && typeof obj.pan === 'object' ? obj.pan : {}) as Record<string, unknown>;
  const zoom =
    typeof obj.zoom === 'number' && Number.isFinite(obj.zoom)
      ? Math.min(2.4, Math.max(0.28, Number(obj.zoom.toFixed(2))))
      : 0.95;
  const panX = typeof panObj.x === 'number' && Number.isFinite(panObj.x) ? Math.round(panObj.x) : 0;
  const panY = typeof panObj.y === 'number' && Number.isFinite(panObj.y) ? Math.round(panObj.y) : 0;

  return {
    layoutMode: isValidMode(obj.layoutMode) ? obj.layoutMode : 'force',
    relationFilter:
      typeof obj.relationFilter === 'string' && obj.relationFilter.trim()
        ? obj.relationFilter.trim()
        : 'all',
    showIsolated: typeof obj.showIsolated === 'boolean' ? obj.showIsolated : true,
    showGhostNodes: typeof obj.showGhostNodes === 'boolean' ? obj.showGhostNodes : true,
    ...(isValidEdgeStyle(obj.edgeStyle) ? { edgeStyle: obj.edgeStyle } : {}),
    ...(typeof obj.mergeEquivalent === 'boolean' ? { mergeEquivalent: obj.mergeEquivalent } : {}),
    ...(typeof obj.showClusters === 'boolean' ? { showClusters: obj.showClusters } : {}),
    ...(typeof obj.quietLabels === 'boolean' ? { quietLabels: obj.quietLabels } : {}),
    zoom,
    pan: { x: panX, y: panY },
    positions,
    ...(Object.keys(edgeOverrides).length > 0 ? { edgeOverrides } : {}),
    updatedAt:
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
  };
}

function sanitizeSnapshot(raw: unknown): GraphLayoutSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const state = sanitizeLayoutState(obj);
  if (!state) return null;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 48) : '';
  if (!id || !name) return null;
  return {
    ...state,
    id,
    name,
    createdAt:
      typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
        ? obj.createdAt
        : state.updatedAt,
    nodeCount:
      typeof obj.nodeCount === 'number' && Number.isFinite(obj.nodeCount)
        ? Math.max(0, Math.round(obj.nodeCount))
        : Object.keys(state.positions).length,
  };
}

function sanitizeBookStore(raw: unknown): BookGraphLayoutStore {
  if (!raw || typeof raw !== 'object') {
    return { snapshots: [] };
  }
  const obj = raw as Record<string, unknown>;
  const workingLayout = sanitizeLayoutState(obj.workingLayout);
  const snapshots = Array.isArray(obj.snapshots)
    ? obj.snapshots
        .map(sanitizeSnapshot)
        .filter((s): s is GraphLayoutSnapshot => s !== null)
        .slice(0, MAX_SNAPSHOTS_PER_BOOK)
    : [];
  const activeSnapshotId =
    typeof obj.activeSnapshotId === 'string' &&
    snapshots.some((s) => s.id === obj.activeSnapshotId)
      ? obj.activeSnapshotId
      : null;

  return {
    workingLayout,
    activeSnapshotId,
    snapshots,
  };
}

export function createSnapshotId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `snap_${Date.now()}_${rand}`;
}

export function loadBookGraphLayoutStore(bookId: string): BookGraphLayoutStore {
  if (!bookId) return { snapshots: [] };
  try {
    const raw = localStorage.getItem(`${LAYOUT_STORE_PREFIX}${bookId}`);
    if (raw) {
      return sanitizeBookStore(JSON.parse(raw));
    }
    // One-time fallback migration from legacy saved force positions
    const legacyRaw = localStorage.getItem(`${LEGACY_POS_PREFIX}${bookId}`);
    if (legacyRaw) {
      const legacyPositions = sanitizePositions(JSON.parse(legacyRaw));
      if (Object.keys(legacyPositions).length > 0) {
        const migrated: BookGraphLayoutStore = {
          workingLayout: {
            layoutMode: 'force',
            relationFilter: 'all',
            showIsolated: true,
            showGhostNodes: true,
            zoom: 0.95,
            pan: { x: 0, y: 0 },
            positions: legacyPositions,
            updatedAt: Date.now(),
          },
          activeSnapshotId: null,
          snapshots: [],
        };
        saveBookGraphLayoutStore(bookId, migrated);
        return migrated;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return { snapshots: [] };
}

let desktopSyncTimer: number | null = null;
const pendingDesktopStores = new Map<string, BookGraphLayoutStore>();

function scheduleDesktopSync(bookId: string, store: BookGraphLayoutStore) {
  if (!isTauriRuntime()) return;
  pendingDesktopStores.set(bookId, store);
  if (desktopSyncTimer !== null) {
    window.clearTimeout(desktopSyncTimer);
  }
  desktopSyncTimer = window.setTimeout(async () => {
    desktopSyncTimer = null;
    try {
      const existing =
        (await readDesktopJsonOptional<Record<string, BookGraphLayoutStore>>(
          DESKTOP_LAYOUTS_FILE
        )) || {};
      const merged: Record<string, BookGraphLayoutStore> = { ...existing };
      for (const [id, val] of pendingDesktopStores.entries()) {
        merged[id] = val;
      }
      pendingDesktopStores.clear();
      await writeDesktopJson(DESKTOP_LAYOUTS_FILE, merged);
    } catch {
      // Ignore desktop write failures
    }
  }, 220);
}

export function saveBookGraphLayoutStore(bookId: string, store: BookGraphLayoutStore): void {
  if (!bookId) return;
  const clean = sanitizeBookStore(store);
  try {
    localStorage.setItem(`${LAYOUT_STORE_PREFIX}${bookId}`, JSON.stringify(clean));
    if (clean.workingLayout?.positions) {
      localStorage.setItem(
        `${LEGACY_POS_PREFIX}${bookId}`,
        JSON.stringify(clean.workingLayout.positions)
      );
    } else {
      localStorage.removeItem(`${LEGACY_POS_PREFIX}${bookId}`);
    }
  } catch {
    // Ignore storage quota errors
  }
  scheduleDesktopSync(bookId, clean);
}

export async function hydrateBookGraphLayoutStoreFromDesktop(
  bookId: string
): Promise<BookGraphLayoutStore | null> {
  if (!bookId || !isTauriRuntime()) return null;
  try {
    const all = await readDesktopJsonOptional<Record<string, unknown>>(DESKTOP_LAYOUTS_FILE);
    if (!all || typeof all !== 'object' || !(bookId in all)) return null;
    const disk = sanitizeBookStore(all[bookId]);
    const local = loadBookGraphLayoutStore(bookId);

    const diskUpdated = Math.max(
      disk.workingLayout?.updatedAt || 0,
      ...disk.snapshots.map((s) => s.updatedAt)
    );
    const localUpdated = Math.max(
      local.workingLayout?.updatedAt || 0,
      ...local.snapshots.map((s) => s.updatedAt)
    );

    if (diskUpdated > localUpdated || (local.snapshots.length === 0 && disk.snapshots.length > 0)) {
      try {
        localStorage.setItem(`${LAYOUT_STORE_PREFIX}${bookId}`, JSON.stringify(disk));
      } catch {
        // Ignore
      }
      return disk;
    }
  } catch {
    // Ignore
  }
  return null;
}

export function roundPositions(
  positions: Record<string, GraphNodePosition>
): Record<string, GraphNodePosition> {
  const out: Record<string, GraphNodePosition> = {};
  for (const [id, pt] of Object.entries(positions)) {
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    out[id] = { x: Math.round(pt.x), y: Math.round(pt.y) };
  }
  return out;
}

export function buildNextSnapshotName(existing: GraphLayoutSnapshot[], layoutMode: GraphLayoutMode): string {
  const modeLabel =
    layoutMode === 'circle'
      ? '环形'
      : layoutMode === 'radial'
        ? '中心'
        : layoutMode === 'genealogy'
          ? '世系'
          : '力导';
  const used = new Set(existing.map((s) => s.name));
  for (let i = 1; i <= 99; i++) {
    const candidate = `${modeLabel}快照 ${i}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${modeLabel}快照 ${existing.length + 1}`;
}

export function formatSnapshotTime(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function getLayoutModeLabel(mode: GraphLayoutMode): string {
  if (mode === 'circle') return '环形';
  if (mode === 'radial') return '中心';
  if (mode === 'genealogy') return '世系';
  return '力导';
}
