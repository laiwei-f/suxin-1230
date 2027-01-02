import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Download,
  Edit3,
  Eye,
  EyeOff,
  GitFork,
  Link2,
  Maximize2,
  Minus,
  Network,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import {
  entityMatchesName,
  formatCalendarLabel,
  formatLifeDate,
  getEntityAliasNames,
  guessBookDomainMode,
  isAliasRelation,
} from '../lib/entityUtils';
import {
  BookData,
  EntityCategory,
  EntityDomainMode,
  EntityExperienceItem,
  EntityPlaceAffiliationItem,
  EntityPlaceChangeItem,
  EntityRelationItem,
  UserEntityMark,
} from '../types/reader';
import {
  createEmptyEntityDraft,
  draftFromUserEntityMark,
  EntityComposerDraft,
  EntityComposerModal,
} from './EntityComposerModal';
import { MarkdownContent } from './MarkdownContent';

type LayoutMode = 'force' | 'circle' | 'radial';

interface CharacterGraphBoardProps {
  books: BookData[];
  entityMarks: UserEntityMark[];
  selectedBookId: string;
  onChangeBookId: (bookId: string) => void;
  onSaveEntityMark?: (input: {
    id?: string;
    bookId: string;
    chapterId: string;
    paragraphId: string;
    category: EntityCategory;
    domainMode?: EntityDomainMode;
    name: string;
    subLabel: string;
    role: string;
    bio: string;
    calendar?: UserEntityMark['calendar'];
    calendarDetail?: string;
    birthEra?: string;
    birthYear?: string;
    birthMonth?: string;
    birthDay?: string;
    deathEra?: string;
    deathYear?: string;
    deathMonth?: string;
    deathDay?: string;
    courtesyName?: string;
    applyToBook?: boolean;
    experiences?: EntityExperienceItem[];
    relations?: EntityRelationItem[];
    placeChanges?: EntityPlaceChangeItem[];
    placeAffiliations?: EntityPlaceAffiliationItem[];
  }) => Promise<unknown> | void;
  onJumpToParagraph: (
    bookId: string,
    chapterId: string,
    paragraphId: string,
    entityTarget?: { id: string; name: string; category: EntityCategory }
  ) => void;
}

interface GraphNode {
  id: string;
  name: string;
  role: string;
  subLabel: string;
  courtesyName: string;
  aliasNames: string[];
  bio: string;
  source: 'user' | 'builtin' | 'ghost';
  userMark?: UserEntityMark;
  degree: number;
  chapterId?: string;
  paragraphId?: string;
  birthText: string;
  deathText: string;
  calLabel: string;
  experiences: EntityExperienceItem[];
}

interface GraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  label: string;
  types: string[];
  notes: { fromName: string; toName: string; type: string; note: string }[];
  bidirectional: boolean;
  color: string;
  categoryKey: RelationTone;
  curveIndex: number;
  curveTotal: number;
}

type RelationTone = 'family' | 'ally' | 'rival' | 'hierarchy' | 'default';

const RELATION_TONE_META: Record<RelationTone, { label: string; color: string; bg: string; text: string }> = {
  family: {
    label: '亲族 / 情感',
    color: '#cd7195',
    bg: 'bg-[#fbf4f7] dark:bg-[#2a1a21]',
    text: 'text-[#a64b6f] dark:text-[#e3a3bc]',
  },
  ally: {
    label: '师友 / 同盟',
    color: '#10B981',
    bg: 'bg-emerald-50 dark:bg-emerald-950/50',
    text: 'text-emerald-700 dark:text-emerald-300',
  },
  rival: {
    label: '敌对 / 冲突',
    color: '#D97706',
    bg: 'bg-amber-50 dark:bg-amber-950/50',
    text: 'text-amber-700 dark:text-amber-300',
  },
  hierarchy: {
    label: '君臣 / 隶属',
    color: '#3B82F6',
    bg: 'bg-blue-50 dark:bg-blue-950/50',
    text: 'text-blue-700 dark:text-blue-300',
  },
  default: {
    label: '其他关联',
    color: '#6366F1',
    bg: 'bg-indigo-50 dark:bg-indigo-950/50',
    text: 'text-indigo-700 dark:text-indigo-300',
  },
};

function classifyRelationTone(types: string[]): RelationTone {
  const joined = types.join(' ');
  if (/(父|母|兄|弟|姐|妹|妻|夫|子|女|亲|族|叔|伯|姑|舅|姨|祖|孙|婚|眷|恋|爱|情侣|未婚|配偶|养父|养母|义父|义子)/.test(joined)) {
    return 'family';
  }
  if (/(敌|仇|对手|宿敌|叛|政敌|竞争|情敌|刺客|追杀|反目)/.test(joined)) {
    return 'rival';
  }
  if (/(师|徒|友|同门|同伴|盟|搭档|伙伴|挚友|知己|恩人|救命|同事|同学|队友)/.test(joined)) {
    return 'ally';
  }
  if (/(君|王|臣|主|仆|侍|属|上司|下属|部下|长官|首领|护卫|管家|家臣|效忠|幕僚|官)/.test(joined)) {
    return 'hierarchy';
  }
  return 'default';
}

const NODE_W = 148;
const NODE_H = 54;
const MIN_ZOOM = 0.28;
const MAX_ZOOM = 2.4;

function loadSavedPositions(bookId: string): Record<string, { x: number; y: number }> {
  try {
    const raw = localStorage.getItem(`suxin_char_graph_pos_${bookId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePositions(bookId: string, pos: Record<string, { x: number; y: number }>) {
  try {
    localStorage.setItem(`suxin_char_graph_pos_${bookId}`, JSON.stringify(pos));
  } catch {
    // ignore storage quota errors
  }
}

function clearSavedPositions(bookId: string) {
  try {
    localStorage.removeItem(`suxin_char_graph_pos_${bookId}`);
  } catch {
    // ignore
  }
}

/** Iteratively separate any overlapping padded node rectangles so cards never stack. */
function resolveNodeOverlaps(
  nodes: GraphNode[],
  pos: Record<string, { x: number; y: number }>,
  padX = 48,
  padY = 44
) {
  const minW = NODE_W + padX;
  const minH = NODE_H + padY;
  const n = nodes.length;
  for (let iter = 0; iter < 50; iter++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      const a = pos[nodes[i].id];
      if (!a) continue;
      for (let j = i + 1; j < n; j++) {
        const b = pos[nodes[j].id];
        if (!b) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (absX < minW && absY < minH) {
          if (absX < 0.1 && absY < 0.1) {
            dx = (j % 2 === 0 ? 1 : -1) * 1;
            dy = 1;
          }
          const ox = minW - absX;
          const oy = minH - absY;
          if (ox < oy) {
            const sx = dx >= 0 ? 1 : -1;
            const shift = ox / 2 + 1;
            a.x -= sx * shift;
            b.x += sx * shift;
          } else {
            const sy = dy >= 0 ? 1 : -1;
            const shift = oy / 2 + 1;
            a.y -= sy * shift;
            b.y += sy * shift;
          }
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  for (const node of nodes) {
    if (pos[node.id]) {
      pos[node.id] = { x: Math.round(pos[node.id].x), y: Math.round(pos[node.id].y) };
    }
  }
}

/** Compute deterministic force-directed coordinates centered at (0, 0). */
function computeForceLayout(nodes: GraphNode[], edges: GraphEdge[]): Record<string, { x: number; y: number }> {
  const n = nodes.length;
  const pos: Record<string, { x: number; y: number }> = {};
  if (n === 0) return pos;
  if (n === 1) {
    pos[nodes[0].id] = { x: 0, y: 0 };
    return pos;
  }

  // Initial golden-angle spiral sorted by degree (hubs near center)
  const sorted = [...nodes].sort((a, b) => b.degree - a.degree || a.name.localeCompare(b.name, 'zh-CN'));
  const baseRadius = Math.max(170, Math.sqrt(n) * 115);
  sorted.forEach((node, i) => {
    if (i === 0 && node.degree > 0) {
      pos[node.id] = { x: 0, y: 0 };
    } else {
      const angle = i * 2.399963229728653;
      const r = baseRadius * Math.sqrt((i + 0.5) / n);
      pos[node.id] = {
        x: Math.cos(angle) * r,
        y: Math.sin(angle) * r * 0.78,
      };
    }
  });

  const vel: Record<string, { vx: number; vy: number }> = {};
  for (const node of nodes) vel[node.id] = { vx: 0, vy: 0 };

  const edgePairs = edges.filter((e) => pos[e.sourceId] && pos[e.targetId] && e.sourceId !== e.targetId);
  const idealDist = Math.max(210, Math.min(300, 180 + n * 4));
  const repulsion = idealDist * idealDist * 1.45;
  const iterations = Math.min(180, Math.max(90, 220 - n * 2));

  for (let step = 0; step < iterations; step++) {
    const temp = 1 - step / iterations;
    // Repulsion between all node pairs
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      const pa = pos[a.id];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        const pb = pos[b.id];
        let dx = pa.x - pb.x;
        let dy = pa.y - pb.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          dx = (i % 2 === 0 ? 1 : -1) * 0.5;
          dy = 0.5;
          distSq = 0.5;
        }
        const dist = Math.sqrt(distSq);
        // Stronger anisotropic horizontal spacing because cards are wider than tall
        const rx = dx / dist;
        const ry = (dy / dist) * 1.3;
        const minGapX = NODE_W + 38;
        const minGapY = NODE_H + 38;
        let force = repulsion / (distSq + 800);
        if (Math.abs(dx) < minGapX && Math.abs(dy) < minGapY) {
          force += 18;
        }
        const fx = rx * force;
        const fy = ry * force;
        vel[a.id].vx += fx;
        vel[a.id].vy += fy;
        vel[b.id].vx -= fx;
        vel[b.id].vy -= fy;
      }
    }

    // Spring attraction along edges
    for (const e of edgePairs) {
      const pa = pos[e.sourceId];
      const pb = pos[e.targetId];
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const displacement = dist - idealDist;
      const k = 0.045;
      const fx = (dx / dist) * displacement * k;
      const fy = (dy / dist) * displacement * k;
      vel[e.sourceId].vx += fx;
      vel[e.sourceId].vy += fy;
      vel[e.targetId].vx -= fx;
      vel[e.targetId].vy -= fy;
    }

    // Gentle gravity toward center (stronger for connected hubs)
    for (const node of nodes) {
      const p = pos[node.id];
      const grav = node.degree > 0 ? 0.015 : 0.008;
      vel[node.id].vx -= p.x * grav;
      vel[node.id].vy -= p.y * grav * 1.1;

      const damping = 0.72 * (0.45 + 0.55 * temp);
      vel[node.id].vx *= damping;
      vel[node.id].vy *= damping;

      const maxStep = 28 * (0.25 + 0.75 * temp);
      const vLen = Math.hypot(vel[node.id].vx, vel[node.id].vy);
      if (vLen > maxStep) {
        vel[node.id].vx = (vel[node.id].vx / vLen) * maxStep;
        vel[node.id].vy = (vel[node.id].vy / vLen) * maxStep;
      }

      p.x += vel[node.id].vx;
      p.y += vel[node.id].vy;
    }
  }

  resolveNodeOverlaps(nodes, pos, 54, 48);

  // Round and center bounding box around (0, 0)
  const xs = Object.values(pos).map((p) => p.x);
  const ys = Object.values(pos).map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  for (const node of nodes) {
    pos[node.id] = {
      x: Math.round(pos[node.id].x - cx),
      y: Math.round(pos[node.id].y - cy),
    };
  }
  return pos;
}

function computeCircleLayout(nodes: GraphNode[]): Record<string, { x: number; y: number }> {
  const pos: Record<string, { x: number; y: number }> = {};
  const n = nodes.length;
  if (n === 0) return pos;
  if (n === 1) {
    pos[nodes[0].id] = { x: 0, y: 0 };
    return pos;
  }
  const sorted = [...nodes].sort((a, b) => b.degree - a.degree || a.name.localeCompare(b.name, 'zh-CN'));
  const radius = Math.max(200, (n * 115) / (2 * Math.PI));
  const rx = radius * 1.18;
  const ry = radius * 0.88;
  sorted.forEach((node, i) => {
    const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
    pos[node.id] = {
      x: Math.round(Math.cos(angle) * rx),
      y: Math.round(Math.sin(angle) * ry),
    };
  });
  resolveNodeOverlaps(nodes, pos, 44, 40);
  return pos;
}

function computeRadialLayout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  centerNodeId?: string | null
): Record<string, { x: number; y: number }> {
  const pos: Record<string, { x: number; y: number }> = {};
  if (nodes.length === 0) return pos;
  const hub =
    (centerNodeId && nodes.find((n) => n.id === centerNodeId)) ||
    [...nodes].sort((a, b) => b.degree - a.degree)[0];
  if (!hub) return pos;

  // BFS layers from hub
  const adj = new Map<string, Set<string>>();
  for (const n of nodes) adj.set(n.id, new Set());
  for (const e of edges) {
    adj.get(e.sourceId)?.add(e.targetId);
    adj.get(e.targetId)?.add(e.sourceId);
  }

  const dist = new Map<string, number>();
  dist.set(hub.id, 0);
  const queue = [hub.id];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const d = dist.get(cur)!;
    for (const nxt of adj.get(cur) || []) {
      if (!dist.has(nxt)) {
        dist.set(nxt, d + 1);
        queue.push(nxt);
      }
    }
  }

  const layers = new Map<number, GraphNode[]>();
  const disconnected: GraphNode[] = [];
  for (const n of nodes) {
    const d = dist.get(n.id);
    if (d === undefined) {
      disconnected.push(n);
    } else {
      if (!layers.has(d)) layers.set(d, []);
      layers.get(d)!.push(n);
    }
  }

  pos[hub.id] = { x: 0, y: 0 };
  const maxLayer = Math.max(...Array.from(layers.keys()), 0);
  for (let d = 1; d <= maxLayer; d++) {
    const ring = layers.get(d) || [];
    const r = Math.max(220 * d, (ring.length * 105) / (2 * Math.PI));
    ring.forEach((node, i) => {
      const angle = (i / ring.length) * Math.PI * 2 - Math.PI / 2;
      pos[node.id] = {
        x: Math.round(Math.cos(angle) * r * 1.15),
        y: Math.round(Math.sin(angle) * r * 0.86),
      };
    });
  }

  if (disconnected.length > 0) {
    const outerR = Math.max(260 * (maxLayer + 1), (disconnected.length * 105) / (2 * Math.PI));
    disconnected.forEach((node, i) => {
      const angle = (i / disconnected.length) * Math.PI * 2 - Math.PI / 2;
      pos[node.id] = {
        x: Math.round(Math.cos(angle) * outerR * 1.15),
        y: Math.round(Math.sin(angle) * outerR * 0.86),
      };
    });
  }
  resolveNodeOverlaps(nodes, pos, 48, 44);
  return pos;
}

type NodeSide = 'left' | 'right' | 'top' | 'bottom';

interface EdgeRoute {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  lx: number;
  ly: number;
  d: string;
}

function buildRoundedElbowPath(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  horizontalFirst: boolean,
  midOffset = 0
): { d: string; lx: number; ly: number } {
  const dx = bx - ax;
  const dy = by - ay;

  if (horizontalFirst) {
    if (Math.abs(dy) <= 2) {
      return {
        d: `M ${ax} ${ay} L ${bx} ${ay}`,
        lx: Math.round((ax + bx) / 2),
        ly: ay,
      };
    }
    const dirX = dx >= 0 ? 1 : -1;
    const dirY = dy >= 0 ? 1 : -1;
    const minX = Math.min(ax, bx);
    const maxX = Math.max(ax, bx);
    const rawMidX = (ax + bx) / 2 + midOffset;
    const cx = Math.round(
      maxX - minX >= 20 ? Math.max(minX + 10, Math.min(maxX - 10, rawMidX)) : (ax + bx) / 2
    );
    const r = Math.max(
      0,
      Math.round(Math.min(10, Math.abs(dy) / 2, Math.abs(cx - ax), Math.abs(bx - cx)))
    );
    if (r < 2) {
      return {
        d: `M ${ax} ${ay} L ${cx} ${ay} L ${cx} ${by} L ${bx} ${by}`,
        lx: cx,
        ly: Math.round((ay + by) / 2),
      };
    }
    return {
      d: [
        `M ${ax} ${ay}`,
        `L ${cx - dirX * r} ${ay}`,
        `Q ${cx} ${ay} ${cx} ${ay + dirY * r}`,
        `L ${cx} ${by - dirY * r}`,
        `Q ${cx} ${by} ${cx + dirX * r} ${by}`,
        `L ${bx} ${by}`,
      ].join(' '),
      lx: cx,
      ly: Math.round((ay + by) / 2),
    };
  }

  // Vertical-first orthogonal elbow
  if (Math.abs(dx) <= 2) {
    return {
      d: `M ${ax} ${ay} L ${ax} ${by}`,
      lx: ax,
      ly: Math.round((ay + by) / 2),
    };
  }
  const dirX = dx >= 0 ? 1 : -1;
  const dirY = dy >= 0 ? 1 : -1;
  const minY = Math.min(ay, by);
  const maxY = Math.max(ay, by);
  const rawMidY = (ay + by) / 2 + midOffset;
  const cy = Math.round(
    maxY - minY >= 20 ? Math.max(minY + 10, Math.min(maxY - 10, rawMidY)) : (ay + by) / 2
  );
  const r = Math.max(
    0,
    Math.round(Math.min(10, Math.abs(dx) / 2, Math.abs(cy - ay), Math.abs(by - cy)))
  );
  if (r < 2) {
    return {
      d: `M ${ax} ${ay} L ${ax} ${cy} L ${bx} ${cy} L ${bx} ${by}`,
      lx: Math.round((ax + bx) / 2),
      ly: cy,
    };
  }
  return {
    d: [
      `M ${ax} ${ay}`,
      `L ${ax} ${cy - dirY * r}`,
      `Q ${ax} ${cy} ${ax + dirX * r} ${cy}`,
      `L ${bx - dirX * r} ${cy}`,
      `Q ${bx} ${cy} ${bx} ${cy + dirY * r}`,
      `L ${bx} ${by}`,
    ].join(' '),
    lx: Math.round((ax + bx) / 2),
    ly: cy,
  };
}

type RouteShape = 'HZ' | 'VZ' | 'LHV' | 'LVH';

interface OrthoSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface RectBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function rectsOverlap(a: RectBox, b: RectBox): boolean {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

function segmentIntersectsRect(s: OrthoSeg, r: RectBox): boolean {
  const minX = Math.min(s.x1, s.x2);
  const maxX = Math.max(s.x1, s.x2);
  const minY = Math.min(s.y1, s.y2);
  const maxY = Math.max(s.y1, s.y2);
  return maxX > r.x1 && minX < r.x2 && maxY > r.y1 && minY < r.y2;
}

function segmentsCross(a: OrthoSeg, b: OrthoSeg): boolean {
  const aHorz = Math.abs(a.y1 - a.y2) < 1;
  const bHorz = Math.abs(b.y1 - b.y2) < 1;
  if (aHorz === bHorz) return false;
  const h = aHorz ? a : b;
  const v = aHorz ? b : a;
  const hMinX = Math.min(h.x1, h.x2);
  const hMaxX = Math.max(h.x1, h.x2);
  const vMinY = Math.min(v.y1, v.y2);
  const vMaxY = Math.max(v.y1, v.y2);
  return v.x1 > hMinX + 4 && v.x1 < hMaxX - 4 && h.y1 > vMinY + 4 && h.y1 < vMaxY - 4;
}

function buildLCornerPath(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  horizontalFirst: boolean
): { d: string; segs: OrthoSeg[]; lx: number; ly: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const dirX = dx >= 0 ? 1 : -1;
  const dirY = dy >= 0 ? 1 : -1;
  const r = Math.max(0, Math.round(Math.min(12, Math.abs(dx) / 2, Math.abs(dy) / 2)));

  if (horizontalFirst) {
    const segs: OrthoSeg[] = [
      { x1: ax, y1: ay, x2: bx, y2: ay },
      { x1: bx, y1: ay, x2: bx, y2: by },
    ];
    const useHorzLabel = Math.abs(dx) >= Math.abs(dy) * 0.9;
    const lx = useHorzLabel ? Math.round((ax + bx) / 2) : bx;
    const ly = useHorzLabel ? ay : Math.round((ay + by) / 2);
    if (r < 2) {
      return { d: `M ${ax} ${ay} L ${bx} ${ay} L ${bx} ${by}`, segs, lx, ly };
    }
    return {
      d: `M ${ax} ${ay} L ${bx - dirX * r} ${ay} Q ${bx} ${ay} ${bx} ${ay + dirY * r} L ${bx} ${by}`,
      segs,
      lx,
      ly,
    };
  }

  const segs: OrthoSeg[] = [
    { x1: ax, y1: ay, x2: ax, y2: by },
    { x1: ax, y1: by, x2: bx, y2: by },
  ];
  const useHorzLabel = Math.abs(dx) >= Math.abs(dy) * 0.9;
  const lx = useHorzLabel ? Math.round((ax + bx) / 2) : ax;
  const ly = useHorzLabel ? by : Math.round((ay + by) / 2);
  if (r < 2) {
    return { d: `M ${ax} ${ay} L ${ax} ${by} L ${bx} ${by}`, segs, lx, ly };
  }
  return {
    d: `M ${ax} ${ay} L ${ax} ${by - dirY * r} Q ${ax} ${by} ${ax + dirX * r} ${by} L ${bx} ${by}`,
    segs,
    lx,
    ly,
  };
}

function getSidePairForShape(
  dx: number,
  dy: number,
  shape: RouteShape
): { sideA: NodeSide; sideB: NodeSide } {
  const hOut: NodeSide = dx >= 0 ? 'right' : 'left';
  const hIn: NodeSide = dx >= 0 ? 'left' : 'right';
  const vOut: NodeSide = dy >= 0 ? 'bottom' : 'top';
  const vIn: NodeSide = dy >= 0 ? 'top' : 'bottom';
  if (shape === 'HZ') return { sideA: hOut, sideB: hIn };
  if (shape === 'VZ') return { sideA: vOut, sideB: vIn };
  if (shape === 'LHV') return { sideA: hOut, sideB: vIn };
  return { sideA: vOut, sideB: hIn };
}

function getPortPoint(pos: { x: number; y: number }, side: NodeSide, offset: number, w: number, h: number) {
  if (side === 'left') return { x: Math.round(pos.x - w / 2), y: Math.round(pos.y + offset) };
  if (side === 'right') return { x: Math.round(pos.x + w / 2), y: Math.round(pos.y + offset) };
  if (side === 'top') return { x: Math.round(pos.x + offset), y: Math.round(pos.y - h / 2) };
  return { x: Math.round(pos.x + offset), y: Math.round(pos.y + h / 2) };
}

function buildSegmentsForShape(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  shape: RouteShape
): { d: string; segs: OrthoSeg[]; lx: number; ly: number } {
  if (shape === 'LHV') return buildLCornerPath(ax, ay, bx, by, true);
  if (shape === 'LVH') return buildLCornerPath(ax, ay, bx, by, false);

  const horizontalFirst = shape === 'HZ';
  const { d, lx, ly } = buildRoundedElbowPath(ax, ay, bx, by, horizontalFirst, 0);
  let segs: OrthoSeg[];
  if (horizontalFirst) {
    if (Math.abs(by - ay) <= 2) {
      segs = [{ x1: ax, y1: ay, x2: bx, y2: ay }];
    } else {
      const cx = Math.round((ax + bx) / 2);
      segs = [
        { x1: ax, y1: ay, x2: cx, y2: ay },
        { x1: cx, y1: ay, x2: cx, y2: by },
        { x1: cx, y1: by, x2: bx, y2: by },
      ];
    }
  } else if (Math.abs(bx - ax) <= 2) {
    segs = [{ x1: ax, y1: ay, x2: ax, y2: by }];
  } else {
    const cy = Math.round((ay + by) / 2);
    segs = [
      { x1: ax, y1: ay, x2: ax, y2: cy },
      { x1: ax, y1: cy, x2: bx, y2: cy },
      { x1: bx, y1: cy, x2: bx, y2: by },
    ];
  }
  return { d, segs, lx, ly };
}

/** Pick the least crowded label spot along the edge's longest flat orthogonal segment. */
function pickLabelPosition(
  segs: OrthoSeg[],
  labelText: string,
  nodeBoxes: RectBox[],
  placedLabels: RectBox[],
  excludeIdxA: RectBox | null,
  excludeIdxB: RectBox | null
): { lx: number; ly: number; box: RectBox } {
  const halfW = Math.max(22, Math.min(64, (labelText.length * 11 + 14) / 2));
  const halfH = 10;

  const ranked = [...segs].sort(
    (s1, s2) =>
      Math.hypot(s2.x2 - s2.x1, s2.y2 - s2.y1) - Math.hypot(s1.x2 - s1.x1, s1.y2 - s1.y1)
  );
  const candidatesT = [0.5, 0.35, 0.65, 0.25, 0.75];

  let best: { lx: number; ly: number; box: RectBox; cost: number } | null = null;
  for (let sIdx = 0; sIdx < Math.min(2, ranked.length); sIdx++) {
    const s = ranked[sIdx];
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    if (len < 28 && sIdx > 0) continue;
    for (const t of candidatesT) {
      const lx = Math.round(s.x1 + (s.x2 - s.x1) * t);
      const ly = Math.round(s.y1 + (s.y2 - s.y1) * t);
      const box: RectBox = {
        x1: lx - halfW - 3,
        y1: ly - halfH - 3,
        x2: lx + halfW + 3,
        y2: ly + halfH + 3,
      };
      let cost = sIdx * 12 + Math.abs(t - 0.5) * 20;
      for (const nb of nodeBoxes) {
        if (nb === excludeIdxA || nb === excludeIdxB) continue;
        if (rectsOverlap(box, nb)) cost += 400;
      }
      for (const lb of placedLabels) {
        if (rectsOverlap(box, lb)) cost += 260;
      }
      if (!best || cost < best.cost) best = { lx, ly, box, cost };
      if (cost === 0) return { lx, ly, box };
    }
  }
  return best
    ? { lx: best.lx, ly: best.ly, box: best.box }
    : {
        lx: Math.round((segs[0].x1 + segs[0].x2) / 2),
        ly: Math.round((segs[0].y1 + segs[0].y2) / 2),
        box: { x1: 0, y1: 0, x2: 0, y2: 0 },
      };
}

/**
 * Smart crossing-minimizing orthogonal router:
 * - Processes shortest edges first so neighboring cards keep crisp direct rails.
 * - Evaluates Z-shape (HZ/VZ) and single-elbow L-shape (LHV/LVH) candidates against
 *   intermediate card rectangles, already-routed segments, and label collisions.
 * - Spreads shared-side ports sorted by neighbor coordinate without swapping rails.
 */
function computeOrthogonalEdgeRoutes(
  edges: GraphEdge[],
  positions: Record<string, { x: number; y: number }>,
  w: number,
  h: number
): Map<string, EdgeRoute> {
  const routes = new Map<string, EdgeRoute>();
  const nodeBoxMap = new Map<string, RectBox>();
  for (const [id, p] of Object.entries(positions)) {
    nodeBoxMap.set(id, {
      x1: p.x - w / 2 - 4,
      y1: p.y - h / 2 - 4,
      x2: p.x + w / 2 + 4,
      y2: p.y + h / 2 + 4,
    });
  }
  const allNodeBoxes = Array.from(nodeBoxMap.values());

  // Shortest edges first so nearby pairs get clean direct lines
  const sortedEdges = [...edges]
    .filter((e) => positions[e.sourceId] && positions[e.targetId])
    .sort((e1, e2) => {
      const d1 = Math.hypot(
        positions[e1.targetId].x - positions[e1.sourceId].x,
        positions[e1.targetId].y - positions[e1.sourceId].y
      );
      const d2 = Math.hypot(
        positions[e2.targetId].x - positions[e2.sourceId].x,
        positions[e2.targetId].y - positions[e2.sourceId].y
      );
      return d1 - d2;
    });

  const sideUsage = new Map<string, number>();
  const routedSegs: OrthoSeg[] = [];
  const chosenShapes = new Map<string, { shape: RouteShape; sideA: NodeSide; sideB: NodeSide }>();

  const bumpSide = (nodeId: string, side: NodeSide) => {
    const key = `${nodeId}:${side}`;
    sideUsage.set(key, (sideUsage.get(key) || 0) + 1);
  };

  for (const edge of sortedEdges) {
    const pa = positions[edge.sourceId];
    const pb = positions[edge.targetId];
    const dx = pb.x - pa.x;
    const dy = pb.y - pa.y;
    const boxA = nodeBoxMap.get(edge.sourceId)!;
    const boxB = nodeBoxMap.get(edge.targetId)!;

    const shapes: RouteShape[] = ['HZ', 'VZ'];
    if (Math.abs(dx) >= w * 0.52 && Math.abs(dy) >= h * 0.9) {
      shapes.push('LHV', 'LVH');
    }

    let bestShape: RouteShape = Math.abs(dx) >= Math.abs(dy) * 0.8 ? 'HZ' : 'VZ';
    let bestCost = Infinity;
    let bestSegs: OrthoSeg[] = [];

    for (const shape of shapes) {
      const { sideA, sideB } = getSidePairForShape(dx, dy, shape);
      const p1 = getPortPoint(pa, sideA, 0, w, h);
      const p2 = getPortPoint(pb, sideB, 0, w, h);
      const { segs } = buildSegmentsForShape(p1.x, p1.y, p2.x, p2.y, shape);

      let cost = 0;
      // Strongly avoid passing through intermediate cards
      for (const s of segs) {
        for (const nb of allNodeBoxes) {
          if (nb === boxA || nb === boxB) continue;
          if (segmentIntersectsRect(s, nb)) cost += 1200;
        }
        // Avoid crossing already-routed edges
        for (const prev of routedSegs) {
          if (segmentsCross(s, prev)) cost += 220;
        }
      }
      // Prefer less-crowded ports on cards
      cost += (sideUsage.get(`${edge.sourceId}:${sideA}`) || 0) * 45;
      cost += (sideUsage.get(`${edge.targetId}:${sideB}`) || 0) * 45;
      // Mild preference for single-bend L-shapes when clean, and matching dominant axis
      if (shape === 'LHV' || shape === 'LVH') cost -= 18;
      if (shape === 'HZ' && Math.abs(dx) < Math.abs(dy) * 0.65) cost += 24;
      if (shape === 'VZ' && Math.abs(dy) < Math.abs(dx) * 0.65) cost += 24;

      if (cost < bestCost) {
        bestCost = cost;
        bestShape = shape;
        bestSegs = segs;
      }
    }

    const { sideA, sideB } = getSidePairForShape(dx, dy, bestShape);
    chosenShapes.set(edge.id, { shape: bestShape, sideA, sideB });
    bumpSide(edge.sourceId, sideA);
    bumpSide(edge.targetId, sideB);
    routedSegs.push(...bestSegs);
  }

  // Pass 2: distribute ports evenly along each node side sorted by opposite node coordinate
  const sideBuckets = new Map<string, { edgeId: string; isSource: boolean; otherCoord: number }[]>();
  const pushPort = (nodeId: string, side: NodeSide, edgeId: string, isSource: boolean, otherCoord: number) => {
    const key = `${nodeId}:${side}`;
    let list = sideBuckets.get(key);
    if (!list) {
      list = [];
      sideBuckets.set(key, list);
    }
    list.push({ edgeId, isSource, otherCoord });
  };

  for (const edge of sortedEdges) {
    const meta = chosenShapes.get(edge.id)!;
    const pa = positions[edge.sourceId];
    const pb = positions[edge.targetId];
    pushPort(
      edge.sourceId,
      meta.sideA,
      edge.id,
      true,
      meta.sideA === 'left' || meta.sideA === 'right' ? pb.y : pb.x
    );
    pushPort(
      edge.targetId,
      meta.sideB,
      edge.id,
      false,
      meta.sideB === 'left' || meta.sideB === 'right' ? pa.y : pa.x
    );
  }

  const finalAnchors = new Map<string, { ax?: number; ay?: number; bx?: number; by?: number }>();
  for (const [key, list] of sideBuckets.entries()) {
    const sep = key.lastIndexOf(':');
    const nodeId = key.slice(0, sep);
    const side = key.slice(sep + 1) as NodeSide;
    const pos = positions[nodeId];
    if (!pos) continue;

    list.sort((s1, s2) => s1.otherCoord - s2.otherCoord);
    const k = list.length;
    const isVertSide = side === 'left' || side === 'right';
    const maxSpan = isVertSide ? Math.min(18, (k - 1) * 9) : Math.min(54, (k - 1) * 20);
    list.forEach((slot, idx) => {
      const offset = k <= 1 ? 0 : -maxSpan + (2 * maxSpan * idx) / (k - 1);
      const pt = getPortPoint(pos, side, offset, w, h);
      const rec = finalAnchors.get(slot.edgeId) || {};
      if (slot.isSource) {
        rec.ax = pt.x;
        rec.ay = pt.y;
      } else {
        rec.bx = pt.x;
        rec.by = pt.y;
      }
      finalAnchors.set(slot.edgeId, rec);
    });
  }

  const placedLabels: RectBox[] = [];
  for (const edge of sortedEdges) {
    const meta = chosenShapes.get(edge.id)!;
    const anc = finalAnchors.get(edge.id);
    if (!anc || anc.ax === undefined || anc.ay === undefined || anc.bx === undefined || anc.by === undefined) {
      continue;
    }
    const { d, segs } = buildSegmentsForShape(anc.ax, anc.ay, anc.bx, anc.by, meta.shape);
    const displayLabel = edge.label.length > 9 ? `${edge.label.slice(0, 8)}…` : edge.label;
    const labelPos = pickLabelPosition(
      segs,
      displayLabel,
      allNodeBoxes,
      placedLabels,
      nodeBoxMap.get(edge.sourceId) || null,
      nodeBoxMap.get(edge.targetId) || null
    );
    placedLabels.push(labelPos.box);
    routes.set(edge.id, {
      ax: anc.ax,
      ay: anc.ay,
      bx: anc.bx,
      by: anc.by,
      lx: labelPos.lx,
      ly: labelPos.ly,
      d,
    });
  }

  return routes;
}

export const CharacterGraphBoard: React.FC<CharacterGraphBoardProps> = ({
  books,
  entityMarks,
  selectedBookId,
  onChangeBookId,
  onSaveEntityMark,
  onJumpToParagraph,
}) => {
  const activeBook = useMemo(
    () => books.find((b) => b.id === selectedBookId) || books[0],
    [books, selectedBookId]
  );

  const [layoutMode, setLayoutMode] = useState<LayoutMode>('force');
  const [searchQuery, setSearchQuery] = useState('');
  const [relationFilter, setRelationFilter] = useState<string>('all');
  const [showIsolated, setShowIsolated] = useState(true);
  const [showGhostNodes, setShowGhostNodes] = useState(true);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [hasCustomPos, setHasCustomPos] = useState(false);

  const [zoom, setZoom] = useState(0.95);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [composerDraft, setComposerDraft] = useState<EntityComposerDraft | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{
    kind: 'pan' | 'node';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  // Build full raw graph from book's person entity marks (plus built-in entities & ghost references)
  const rawGraph = useMemo(() => {
    if (!activeBook) {
      return { nodes: [] as GraphNode[], edges: [] as GraphEdge[], relationTypes: [] as string[] };
    }

    const personMarks = entityMarks.filter(
      (m) => m.bookId === activeBook.id && m.category === 'person'
    );

    const nodesMap = new Map<string, GraphNode>();
    const nameToNodeId = new Map<string, string>();

    const registerName = (name: string, id: string, preferOverride = false) => {
      const key = name.trim().toLowerCase();
      if (!key) return;
      if (preferOverride || !nameToNodeId.has(key)) {
        nameToNodeId.set(key, id);
      }
    };

    // 1. User person cards
    for (const mark of personMarks) {
      const id = `u:${mark.id}`;
      const aliasNames = getEntityAliasNames(mark);
      const birthText = formatLifeDate(
        mark.birthYear,
        mark.birthMonth,
        mark.birthDay,
        mark.birthEra,
        mark.calendar
      );
      const deathText = formatLifeDate(
        mark.deathYear,
        mark.deathMonth,
        mark.deathDay,
        mark.deathEra,
        mark.calendar
      );
      const calLabel = formatCalendarLabel(mark.calendar, mark.calendarDetail);
      nodesMap.set(id, {
        id,
        name: mark.name.trim(),
        role: mark.role || '',
        subLabel: mark.subLabel || '',
        courtesyName: mark.courtesyName || '',
        aliasNames,
        bio: mark.bio || '',
        source: 'user',
        userMark: mark,
        degree: 0,
        chapterId: mark.chapterId,
        paragraphId: mark.paragraphId,
        birthText,
        deathText,
        calLabel,
        experiences: mark.experiences || [],
      });
      registerName(mark.name, id, true);
      for (const alias of aliasNames) {
        registerName(alias, id, false);
      }
    }

    // 2. Built-in person entities (only if no user card already covers that name)
    for (const ent of Object.values(activeBook.entities || {})) {
      if (ent.category && ent.category !== 'person') continue;
      const key = ent.name.trim().toLowerCase();
      if (!key || nameToNodeId.has(key)) continue;
      const id = `b:${ent.id}`;
      nodesMap.set(id, {
        id,
        name: ent.name.trim(),
        role: ent.role || '',
        subLabel: ent.eraOrDates || '',
        courtesyName: '',
        aliasNames: [],
        bio: ent.bio || '',
        source: 'builtin',
        degree: 0,
        birthText: '',
        deathText: '',
        calLabel: '',
        experiences: [],
      });
      registerName(ent.name, id, true);
    }

    const resolveTargetNodeId = (targetName: string): string | null => {
      const trimmed = targetName.trim();
      if (!trimmed) return null;
      const exact = nameToNodeId.get(trimmed.toLowerCase());
      if (exact) return exact;
      const aliasMark = personMarks.find((m) => entityMatchesName(m, trimmed));
      if (aliasMark) return `u:${aliasMark.id}`;
      return null;
    };

    // 3. Collect edges from non-alias relations (optionally creating ghost nodes)
    const edgePairMap = new Map<
      string,
      {
        aId: string;
        bId: string;
        dirAB: boolean;
        dirBA: boolean;
        types: Set<string>;
        notes: { fromName: string; toName: string; type: string; note: string }[];
      }
    >();
    const allRelationTypes = new Set<string>();

    for (const mark of personMarks) {
      const sourceId = `u:${mark.id}`;
      for (const rel of mark.relations || []) {
        if (isAliasRelation(rel)) continue;
        const targetRaw = (rel.target || '').trim();
        if (!targetRaw) continue;
        const relType = (rel.type || '').trim() || '关联';
        allRelationTypes.add(relType);

        let targetId = resolveTargetNodeId(targetRaw);
        if (!targetId) {
          if (!showGhostNodes) continue;
          const ghostId = `g:${targetRaw.toLowerCase()}`;
          if (!nodesMap.has(ghostId)) {
            nodesMap.set(ghostId, {
              id: ghostId,
              name: targetRaw,
              role: '未建卡',
              subLabel: '',
              courtesyName: '',
              aliasNames: [],
              bio: '',
              source: 'ghost',
              degree: 0,
              birthText: '',
              deathText: '',
              calLabel: '',
              experiences: [],
            });
            registerName(targetRaw, ghostId, false);
          }
          targetId = ghostId;
        }
        if (targetId === sourceId) continue;

        const [aId, bId] = sourceId < targetId ? [sourceId, targetId] : [targetId, sourceId];
        const pairKey = `${aId}__${bId}`;
        if (!edgePairMap.has(pairKey)) {
          edgePairMap.set(pairKey, {
            aId,
            bId,
            dirAB: false,
            dirBA: false,
            types: new Set(),
            notes: [],
          });
        }
        const entry = edgePairMap.get(pairKey)!;
        if (sourceId === aId) entry.dirAB = true;
        else entry.dirBA = true;
        entry.types.add(relType);
        const targetNode = nodesMap.get(targetId);
        entry.notes.push({
          fromName: mark.name.trim(),
          toName: targetNode?.name || targetRaw,
          type: relType,
          note: (rel.note || '').trim(),
        });
      }
    }

    const edges: GraphEdge[] = [];
    for (const [pairKey, entry] of edgePairMap.entries()) {
      const types = Array.from(entry.types);
      const tone = classifyRelationTone(types);
      edges.push({
        id: pairKey,
        sourceId: entry.aId,
        targetId: entry.bId,
        label: types.slice(0, 2).join(' / ') + (types.length > 2 ? '…' : ''),
        types,
        notes: entry.notes,
        bidirectional: entry.dirAB && entry.dirBA,
        color: RELATION_TONE_META[tone].color,
        categoryKey: tone,
        curveIndex: 0,
        curveTotal: 1,
      });
    }

    for (const e of edges) {
      const a = nodesMap.get(e.sourceId);
      const b = nodesMap.get(e.targetId);
      if (a) a.degree += 1;
      if (b) b.degree += 1;
    }

    return {
      nodes: Array.from(nodesMap.values()),
      edges,
      relationTypes: Array.from(allRelationTypes),
    };
  }, [activeBook, entityMarks, showGhostNodes]);

  // Apply relation filter & isolated toggle
  const visibleGraph = useMemo(() => {
    const filteredEdges =
      relationFilter === 'all'
        ? rawGraph.edges
        : rawGraph.edges.filter((e) => e.types.includes(relationFilter));

    const connectedIds = new Set<string>();
    for (const e of filteredEdges) {
      connectedIds.add(e.sourceId);
      connectedIds.add(e.targetId);
    }

    const filteredNodes = rawGraph.nodes.filter((n) => {
      if (relationFilter !== 'all' && !connectedIds.has(n.id)) return false;
      if (!showIsolated && !connectedIds.has(n.id)) return false;
      return true;
    });

    const nodeIdSet = new Set(filteredNodes.map((n) => n.id));
    const finalEdges = filteredEdges.filter(
      (e) => nodeIdSet.has(e.sourceId) && nodeIdSet.has(e.targetId)
    );
    return { nodes: filteredNodes, edges: finalEdges };
  }, [rawGraph, relationFilter, showIsolated]);

  // Compute / restore node positions whenever book or layout changes
  const computeLayout = useCallback(
    (mode: LayoutMode, nodes: GraphNode[], edges: GraphEdge[], hubId?: string | null) => {
      if (mode === 'circle') return computeCircleLayout(nodes);
      if (mode === 'radial') return computeRadialLayout(nodes, edges, hubId);
      return computeForceLayout(nodes, edges);
    },
    []
  );

  // Reset selections when switching book
  useEffect(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setHoveredNodeId(null);
    setRelationFilter('all');
    setSearchQuery('');
  }, [activeBook?.id]);

  // Initialize / update node positions cleanly
  useEffect(() => {
    if (!activeBook) return;
    const saved = loadSavedPositions(activeBook.id);
    const hasAnySaved = visibleGraph.nodes.some((n) => saved[n.id]);
    const autoPos = computeLayout(layoutMode, visibleGraph.nodes, visibleGraph.edges, selectedNodeId);
    if (hasAnySaved && layoutMode === 'force') {
      const merged: Record<string, { x: number; y: number }> = {};
      for (const n of visibleGraph.nodes) {
        merged[n.id] = saved[n.id] || autoPos[n.id] || { x: 0, y: 0 };
      }
      setPositions(merged);
      setHasCustomPos(true);
    } else {
      setPositions(autoPos);
      setHasCustomPos(false);
    }
    // Fit view gently after switching book or layout
    const raf = requestAnimationFrame(() => {
      fitToViewport(autoPos, visibleGraph.nodes);
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBook?.id, layoutMode, relationFilter, showIsolated, showGhostNodes]);

  // Also ensure newly added nodes get placed without scrambling existing dragged positions
  useEffect(() => {
    if (visibleGraph.nodes.length === 0) return;
    setPositions((prev) => {
      const missing = visibleGraph.nodes.filter((n) => !prev[n.id]);
      if (missing.length === 0) return prev;
      const auto = computeLayout(layoutMode, visibleGraph.nodes, visibleGraph.edges, selectedNodeId);
      const next = { ...prev };
      for (const n of missing) {
        next[n.id] = auto[n.id] || { x: 0, y: 0 };
      }
      return next;
    });
  }, [visibleGraph.nodes, visibleGraph.edges, layoutMode, computeLayout, selectedNodeId]);

  const fitToViewport = useCallback(
    (posMap: Record<string, { x: number; y: number }>, nodes: GraphNode[]) => {
      const el = viewportRef.current;
      if (!el || nodes.length === 0) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) return;
      const pts = nodes.map((n) => posMap[n.id] || { x: 0, y: 0 });
      const minX = Math.min(...pts.map((p) => p.x)) - NODE_W / 2 - 48;
      const maxX = Math.max(...pts.map((p) => p.x)) + NODE_W / 2 + 48;
      const minY = Math.min(...pts.map((p) => p.y)) - NODE_H / 2 - 48;
      const maxY = Math.max(...pts.map((p) => p.y)) + NODE_H / 2 + 48;
      const bw = Math.max(200, maxX - minX);
      const bh = Math.max(160, maxY - minY);
      const scale = Math.min(1.15, Math.max(MIN_ZOOM, Math.min(rect.width / bw, rect.height / bh)));
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      setZoom(Number(scale.toFixed(2)));
      setPan({ x: -cx * scale, y: -cy * scale });
    },
    []
  );

  const handleRelayout = () => {
    if (!activeBook) return;
    clearSavedPositions(activeBook.id);
    const fresh = computeLayout(layoutMode, visibleGraph.nodes, visibleGraph.edges, selectedNodeId);
    setPositions(fresh);
    setHasCustomPos(false);
    fitToViewport(fresh, visibleGraph.nodes);
  };

  // Search matching (matches name, courtesyName, aliases, or role)
  const searchMatchedIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    const matched = new Set<string>();
    for (const n of visibleGraph.nodes) {
      const hay = [n.name, n.courtesyName, n.role, ...n.aliasNames].join(' ').toLowerCase();
      if (hay.includes(q)) matched.add(n.id);
    }
    return matched;
  }, [searchQuery, visibleGraph.nodes]);

  // Focus & neighbor highlighting
  const focusNodeId = hoveredNodeId || selectedNodeId;
  const focusNeighborIds = useMemo(() => {
    if (!focusNodeId) return null;
    const set = new Set<string>([focusNodeId]);
    for (const e of visibleGraph.edges) {
      if (e.sourceId === focusNodeId) set.add(e.targetId);
      if (e.targetId === focusNodeId) set.add(e.sourceId);
    }
    return set;
  }, [focusNodeId, visibleGraph.edges]);

  const selectedNode = useMemo(
    () => (selectedNodeId ? visibleGraph.nodes.find((n) => n.id === selectedNodeId) || null : null),
    [selectedNodeId, visibleGraph.nodes]
  );

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? visibleGraph.edges.find((e) => e.id === selectedEdgeId) || null : null),
    [selectedEdgeId, visibleGraph.edges]
  );

  const selectedNodeRelations = useMemo(() => {
    if (!selectedNode) return [];
    const out: {
      edgeId: string;
      otherNode: GraphNode;
      types: string[];
      notes: { fromName: string; toName: string; type: string; note: string }[];
      color: string;
    }[] = [];
    for (const e of visibleGraph.edges) {
      if (e.sourceId !== selectedNode.id && e.targetId !== selectedNode.id) continue;
      const otherId = e.sourceId === selectedNode.id ? e.targetId : e.sourceId;
      const otherNode = visibleGraph.nodes.find((n) => n.id === otherId);
      if (!otherNode) continue;
      out.push({ edgeId: e.id, otherNode, types: e.types, notes: e.notes, color: e.color });
    }
    return out;
  }, [selectedNode, visibleGraph.edges, visibleGraph.nodes]);

  // Pointer interactions: pan canvas & drag nodes
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      kind: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    };
  };

  const handleNodePointerDown = (e: React.PointerEvent<SVGGElement>, nodeId: string) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const p = positions[nodeId] || { x: 0, y: 0 };
    viewportRef.current?.setPointerCapture(e.pointerId);
    dragRef.current = {
      kind: 'node',
      nodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: p.x,
      origY: p.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (Math.hypot(dx, dy) > 3) drag.moved = true;

    if (drag.kind === 'pan') {
      setPan({ x: drag.origX + dx, y: drag.origY + dy });
    } else if (drag.kind === 'node' && drag.nodeId) {
      const nextX = Math.round(drag.origX + dx / zoom);
      const nextY = Math.round(drag.origY + dy / zoom);
      setPositions((prev) => ({
        ...prev,
        [drag.nodeId!]: { x: nextX, y: nextY },
      }));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (drag.kind === 'node' && drag.nodeId) {
      if (drag.moved && activeBook) {
        setHasCustomPos(true);
        setPositions((prev) => {
          savePositions(activeBook.id, prev);
          return prev;
        });
      } else {
        setSelectedNodeId((prev) => (prev === drag.nodeId ? null : drag.nodeId!));
        setSelectedEdgeId(null);
      }
    } else if (drag.kind === 'pan' && !drag.moved) {
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
    }
    dragRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
    const el = viewportRef.current;
    if (!el) {
      setZoom(nextZoom);
      return;
    }
    const rect = el.getBoundingClientRect();
    const mx = e.clientX - rect.left - rect.width / 2;
    const my = e.clientY - rect.top - rect.height / 2;
    const ratio = nextZoom / zoom;
    setPan({
      x: mx - (mx - pan.x) * ratio,
      y: my - (my - pan.y) * ratio,
    });
    setZoom(Number(nextZoom.toFixed(2)));
  };

  const edgeRoutes = useMemo(
    () => computeOrthogonalEdgeRoutes(visibleGraph.edges, positions, NODE_W, NODE_H),
    [visibleGraph.edges, positions]
  );

  const handleExportSvg = () => {
    if (!svgRef.current || !activeBook || visibleGraph.nodes.length === 0) return;
    const pts = visibleGraph.nodes.map((n) => positions[n.id] || { x: 0, y: 0 });
    const minX = Math.min(...pts.map((p) => p.x)) - NODE_W / 2 - 48;
    const maxX = Math.max(...pts.map((p) => p.x)) + NODE_W / 2 + 48;
    const minY = Math.min(...pts.map((p) => p.y)) - NODE_H / 2 - 48;
    const maxY = Math.max(...pts.map((p) => p.y)) + NODE_H / 2 + 48;
    const w = Math.max(400, Math.round(maxX - minX));
    const h = Math.max(300, Math.round(maxY - minY));

    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const edgeSvg = visibleGraph.edges
      .map((e) => {
        const route = edgeRoutes.get(e.id);
        if (!route) return '';
        const dash = e.bidirectional ? '' : ' stroke-dasharray="4 3"';
        const lw = Math.max(42, Math.min(126, e.label.length * 11 + 14));
        return `<path d="${route.d}" fill="none" stroke="${e.color}" stroke-width="1.25" stroke-opacity="0.72" stroke-linecap="round" stroke-linejoin="round"${dash} />
          <circle cx="${route.ax}" cy="${route.ay}" r="2.5" fill="#ffffff" stroke="${e.color}" stroke-width="1.25" />
          <circle cx="${route.bx}" cy="${route.by}" r="${e.bidirectional ? 2.5 : 2.2}" fill="${e.bidirectional ? '#ffffff' : e.color}" stroke="${e.color}" stroke-width="1.25" />
          <rect x="${route.lx - lw / 2}" y="${route.ly - 9}" width="${lw}" height="18" rx="5" fill="#ffffff" stroke="${e.color}" stroke-opacity="0.45" />
          <text x="${route.lx}" y="${route.ly + 3.5}" text-anchor="middle" font-size="10" fill="${e.color}" font-family="sans-serif">${esc(e.label)}</text>`;
      })
      .join('\n');

    const nodeSvg = visibleGraph.nodes
      .map((n) => {
        const p = positions[n.id] || { x: 0, y: 0 };
        const x = p.x - NODE_W / 2;
        const y = p.y - NODE_H / 2;
        const stroke = n.source === 'ghost' ? '#94A3B8' : '#6366F1';
        const dash = n.source === 'ghost' ? ' stroke-dasharray="4 3"' : '';
        return `<g>
          <rect x="${x}" y="${y}" width="${NODE_W}" height="${NODE_H}" rx="12" fill="#ffffff" stroke="${stroke}" stroke-width="1.5"${dash} />
          <text x="${p.x}" y="${p.y - (n.role ? 4 : -4)}" text-anchor="middle" font-size="14" font-weight="600" fill="#0F172A" font-family="serif">${esc(n.name)}</text>
          ${n.role ? `<text x="${p.x}" y="${p.y + 14}" text-anchor="middle" font-size="11" fill="#64748B" font-family="sans-serif">${esc(n.role.slice(0, 12))}</text>` : ''}
        </g>`;
      })
      .join('\n');

    const svgDoc = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${w} ${h}" width="${w}" height="${h}">
  <rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="#FAFBFD" />
  <g>${edgeSvg}</g>
  <g>${nodeSvg}</g>
</svg>`;

    const blob = new Blob([svgDoc], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeBook.title}-人物行迹图.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openEditComposer = (node: GraphNode) => {
    if (!activeBook) return;
    if (node.userMark) {
      setComposerDraft(draftFromUserEntityMark(node.userMark));
      return;
    }
    const firstCh = activeBook.chapters[0];
    const firstPara = firstCh?.paragraphs[0];
    setComposerDraft(
      createEmptyEntityDraft({
        paragraphId: firstPara?.id || '',
        name: node.name,
        category: 'person',
        domainMode: guessBookDomainMode(activeBook),
      })
    );
  };

  const composerPersonSuggestions = useMemo(
    () => Array.from(new Set(rawGraph.nodes.map((n) => n.name).filter(Boolean))),
    [rawGraph.nodes]
  );

  const composerPlaceSuggestions = useMemo(() => {
    if (!activeBook) return [];
    return Array.from(
      new Set(
        entityMarks
          .filter((m) => m.bookId === activeBook.id && m.category === 'place')
          .map((m) => m.name.trim())
          .filter(Boolean)
      )
    );
  }, [activeBook, entityMarks]);

  const composerPeriodSuggestions = useMemo(() => {
    if (!activeBook) return [];
    return Array.from(
      new Set(
        entityMarks
          .filter((m) => m.bookId === activeBook.id && m.category === 'period')
          .map((m) => m.name.trim())
          .filter(Boolean)
      )
    );
  }, [activeBook, entityMarks]);

  const isolatedCount = useMemo(
    () => rawGraph.nodes.filter((n) => n.degree === 0).length,
    [rawGraph.nodes]
  );
  const ghostCount = useMemo(
    () => rawGraph.nodes.filter((n) => n.source === 'ghost').length,
    [rawGraph.nodes]
  );

  const personCardCount = useMemo(
    () => entityMarks.filter((m) => m.bookId === activeBook?.id && m.category === 'person').length,
    [entityMarks, activeBook?.id]
  );

  return (
    <div className="h-full w-full flex flex-col bg-[#F8FAFC] dark:bg-slate-950 overflow-hidden">
      {/* Top Toolbar */}
      <div className="shrink-0 px-4 py-2.5 bg-white/95 dark:bg-slate-900/95 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 pr-1">
            <span className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Network className="w-4 h-4" />
            </span>
            <h1 className="text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
              人物行迹
            </h1>
          </div>

          <select
            value={activeBook?.id || ''}
            onChange={(e) => onChangeBookId(e.target.value)}
            className="h-8 max-w-[200px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
          >
            {books.map((b) => (
              <option key={b.id} value={b.id}>
                《{b.title}》
              </option>
            ))}
          </select>

          <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700/70">
            {(
              [
                { id: 'force', label: '力导' },
                { id: 'circle', label: '环形' },
                { id: 'radial', label: '中心' },
              ] as { id: LayoutMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLayoutMode(opt.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  layoutMode === opt.id
                    ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {rawGraph.relationTypes.length > 0 && (
            <select
              value={relationFilter}
              onChange={(e) => setRelationFilter(e.target.value)}
              className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            >
              <option value="all">全部关系 ({rawGraph.edges.length})</option>
              {rawGraph.relationTypes.map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>
          )}

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="定位人物或别名…"
              className="h-8 w-36 sm:w-44 pl-7 pr-6 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isolatedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowIsolated((v) => !v)}
              title="显示或隐藏尚未建立关系连线的人物"
              className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                showIsolated
                  ? 'border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {showIsolated ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>独立人物</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowGhostNodes((v) => !v)}
            title="显示关系中被提及但尚未单独建卡的人物"
            className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition-colors ${
              showGhostNodes
                ? 'border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                : 'border-slate-200 dark:border-slate-700 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>未建卡{ghostCount > 0 ? ` (${ghostCount})` : ''}</span>
          </button>

          {onSaveEntityMark && activeBook && (
            <button
              type="button"
              onClick={() => {
                const firstCh = activeBook.chapters[0];
                const firstPara = firstCh?.paragraphs[0];
                setComposerDraft(
                  createEmptyEntityDraft({
                    paragraphId: firstPara?.id || '',
                    category: 'person',
                    domainMode: guessBookDomainMode(activeBook),
                  })
                );
              }}
              className="h-8 px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium inline-flex items-center gap-1 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新建人物</span>
            </button>
          )}

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-0.5 hidden sm:block" />

          <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom((z) => Number(Math.max(MIN_ZOOM, z * 0.85).toFixed(2)))}
              className="h-8 w-7 flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"
              title="缩小"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-mono-num text-slate-600 dark:text-slate-300 w-11 text-center select-none">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Number(Math.min(MAX_ZOOM, z * 1.15).toFixed(2)))}
              className="h-8 w-7 flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"
              title="放大"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => fitToViewport(positions, visibleGraph.nodes)}
            title="适应画布"
            className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleRelayout}
            title={hasCustomPos ? '清除手动拖拽位置并重新排布' : '重新自动排布'}
            className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs inline-flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">重排</span>
          </button>

          <button
            type="button"
            disabled={visibleGraph.nodes.length === 0}
            onClick={handleExportSvg}
            title="导出 SVG 人物关系图"
            className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs inline-flex items-center gap-1 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">导出</span>
          </button>
        </div>
      </div>

      {/* Main Canvas + Inspector */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Interactive Graph Canvas */}
        <div
          ref={viewportRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onWheel={handleWheel}
          className="flex-1 min-w-0 h-full relative select-none overflow-hidden cursor-grab active:cursor-grabbing bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:24px_24px]"
        >
          {visibleGraph.nodes.length === 0 ? (
            <div className="absolute inset-0 flex items-center justify-center p-6 pointer-events-none">
              <div className="pointer-events-auto max-w-md w-full rounded-2xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 shadow-sm p-6 text-center space-y-3">
                <div className="w-11 h-11 mx-auto rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-500 flex items-center justify-center">
                  <GitFork className="w-5 h-5" />
                </div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {personCardCount === 0
                    ? `《${activeBook?.title || '本书'}》暂无人物卡`
                    : '当前筛选下没有可显示的人物'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {personCardCount === 0
                    ? '在阅读正文时选中人物点击「标词条」，或直接点击下方新建人物并填写「人物关系」，这里会自动生成交互式人物关系图。'
                    : '可切换关系筛选或开启「独立人物 / 未建卡」显示更多节点。'}
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  {onSaveEntityMark && activeBook && personCardCount === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const firstCh = activeBook.chapters[0];
                        const firstPara = firstCh?.paragraphs[0];
                        setComposerDraft(
                          createEmptyEntityDraft({
                            paragraphId: firstPara?.id || '',
                            category: 'person',
                            domainMode: guessBookDomainMode(activeBook),
                          })
                        );
                      }}
                      className="h-9 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>新建第一张人物卡</span>
                    </button>
                  )}
                  {relationFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setRelationFilter('all')}
                      className="h-9 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      显示全部关系
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <svg ref={svgRef} className="w-full h-full block">
              <g
                transform={`translate(${pan.x}, ${pan.y}) translate(${
                  viewportRef.current ? viewportRef.current.clientWidth / 2 : 500
                }, ${
                  viewportRef.current ? viewportRef.current.clientHeight / 2 : 340
                }) scale(${zoom})`}
              >
                {/* Relationship Edges (annotation-style rounded orthogonal leader lines) */}
                {visibleGraph.edges.map((edge) => {
                  const route = edgeRoutes.get(edge.id);
                  if (!route) return null;

                  const isEdgeSelected = selectedEdgeId === edge.id;
                  const isEdgeConnectedToFocus =
                    focusNodeId !== null &&
                    (edge.sourceId === focusNodeId || edge.targetId === focusNodeId);
                  const isDimmed =
                    (focusNodeId !== null && !isEdgeConnectedToFocus && !isEdgeSelected) ||
                    (searchMatchedIds !== null &&
                      !searchMatchedIds.has(edge.sourceId) &&
                      !searchMatchedIds.has(edge.targetId));

                  const isActive = isEdgeSelected || isEdgeConnectedToFocus;
                  const displayLabel =
                    edge.label.length > 9 ? `${edge.label.slice(0, 8)}…` : edge.label;
                  const labelW = Math.max(40, Math.min(126, displayLabel.length * 11 + 14));

                  return (
                    <g
                      key={edge.id}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setSelectedEdgeId((prev) => (prev === edge.id ? null : edge.id));
                        setSelectedNodeId(null);
                      }}
                      className="cursor-pointer transition-opacity duration-150"
                      style={{ opacity: isDimmed ? 0.14 : 1 }}
                    >
                      {/* Wide transparent hit path */}
                      <path
                        d={route.d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={14}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      {/* Editorial hairline rounded orthogonal leader path */}
                      <path
                        d={route.d}
                        fill="none"
                        stroke={edge.color}
                        strokeWidth={isActive ? 1.8 : 1.25}
                        strokeOpacity={isActive ? 0.94 : 0.7}
                        strokeDasharray={edge.bidirectional ? undefined : '4 3'}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      {/* Flush endpoint dots matching reading canvas annotation leader lines */}
                      <circle
                        cx={route.ax}
                        cy={route.ay}
                        r={isActive ? 2.8 : 2.5}
                        className="fill-white dark:fill-slate-900"
                        stroke={edge.color}
                        strokeWidth={1.25}
                        strokeOpacity={isActive ? 1 : 0.9}
                      />
                      <circle
                        cx={route.bx}
                        cy={route.by}
                        r={edge.bidirectional ? (isActive ? 2.8 : 2.5) : isActive ? 2.5 : 2.2}
                        className={edge.bidirectional ? 'fill-white dark:fill-slate-900' : undefined}
                        fill={edge.bidirectional ? undefined : edge.color}
                        fillOpacity={edge.bidirectional ? undefined : isActive ? 1 : 0.9}
                        stroke={edge.bidirectional ? edge.color : undefined}
                        strokeWidth={edge.bidirectional ? 1.25 : undefined}
                        strokeOpacity={edge.bidirectional ? (isActive ? 1 : 0.9) : undefined}
                      />

                      {/* Relation label chip seated on flat mid-segment */}
                      <g transform={`translate(${route.lx}, ${route.ly})`}>
                        <rect
                          x={-labelW / 2}
                          y={-9}
                          width={labelW}
                          height={18}
                          rx={5}
                          className="fill-white dark:fill-slate-900"
                          stroke={edge.color}
                          strokeOpacity={isActive ? 0.85 : 0.4}
                          strokeWidth={isActive ? 1.25 : 0.9}
                        />
                        <text
                          y={3.3}
                          textAnchor="middle"
                          fontSize={10}
                          fontWeight={isActive ? 600 : 500}
                          fill={edge.color}
                          className="select-none pointer-events-none"
                        >
                          {displayLabel}
                        </text>
                      </g>
                    </g>
                  );
                })}

                {/* Character Nodes */}
                {visibleGraph.nodes.map((node) => {
                  const p = positions[node.id] || { x: 0, y: 0 };
                  const isSelected = selectedNodeId === node.id;
                  const isHovered = hoveredNodeId === node.id;
                  const isNeighbor = focusNeighborIds?.has(node.id) ?? false;
                  const isSearchHit = searchMatchedIds?.has(node.id) ?? false;
                  const isDimmed =
                    (focusNodeId !== null && !isNeighbor && !isSelected) ||
                    (searchMatchedIds !== null && !isSearchHit);

                  const isGhost = node.source === 'ghost';
                  const isBuiltin = node.source === 'builtin';
                  const initial = node.name.slice(0, 1) || '人';

                  return (
                    <g
                      key={node.id}
                      transform={`translate(${p.x - NODE_W / 2}, ${p.y - NODE_H / 2})`}
                      onPointerDown={(ev) => handleNodePointerDown(ev, node.id)}
                      onMouseEnter={() => setHoveredNodeId(node.id)}
                      onMouseLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
                      className="cursor-grab active:cursor-grabbing transition-opacity duration-150"
                      style={{ opacity: isDimmed ? 0.2 : 1 }}
                    >
                      {/* Outer focus halo */}
                      {(isSelected || isSearchHit) && (
                        <rect
                          x={-4}
                          y={-4}
                          width={NODE_W + 8}
                          height={NODE_H + 8}
                          rx={15}
                          fill="none"
                          stroke={isSearchHit ? '#F59E0B' : '#6366F1'}
                          strokeWidth={2}
                          strokeOpacity={0.65}
                        />
                      )}

                      {/* Card surface */}
                      <rect
                        width={NODE_W}
                        height={NODE_H}
                        rx={12}
                        className={
                          isGhost
                            ? 'fill-slate-50/95 dark:fill-slate-900/80 stroke-slate-300 dark:stroke-slate-700'
                            : isSelected || isHovered
                              ? 'fill-indigo-50/95 dark:fill-indigo-950/75 stroke-indigo-500 dark:stroke-indigo-400'
                              : isBuiltin
                                ? 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-600'
                                : 'fill-white dark:fill-slate-900 stroke-indigo-200 dark:stroke-indigo-800/80'
                        }
                        strokeWidth={isSelected || isHovered ? 1.8 : 1.3}
                        strokeDasharray={isGhost ? '4 3' : undefined}
                      />

                      {/* Monogram avatar badge */}
                      <circle
                        cx={24}
                        cy={NODE_H / 2}
                        r={13}
                        className={
                          isGhost
                            ? 'fill-slate-200/80 dark:fill-slate-800'
                            : isBuiltin
                              ? 'fill-slate-100 dark:fill-slate-800'
                              : 'fill-indigo-100 dark:fill-indigo-900/70'
                        }
                      />
                      <text
                        x={24}
                        y={NODE_H / 2 + 4.5}
                        textAnchor="middle"
                        fontSize={12}
                        fontWeight={600}
                        className={
                          isGhost
                            ? 'fill-slate-500 dark:fill-slate-400'
                            : isBuiltin
                              ? 'fill-slate-600 dark:fill-slate-300'
                              : 'fill-indigo-700 dark:fill-indigo-300'
                        }
                      >
                        {initial}
                      </text>

                      {/* Primary name */}
                      <text
                        x={44}
                        y={node.role ? 23 : NODE_H / 2 + 4.5}
                        fontSize={13}
                        fontWeight={600}
                        className="fill-slate-900 dark:fill-slate-100 font-classical"
                      >
                        {node.name.length > 6 ? `${node.name.slice(0, 6)}…` : node.name}
                      </text>

                      {/* Subtitle role / alias count */}
                      {node.role && (
                        <text
                          x={44}
                          y={39}
                          fontSize={10.5}
                          className="fill-slate-500 dark:fill-slate-400"
                        >
                          {node.role.length > 7 ? `${node.role.slice(0, 7)}…` : node.role}
                        </text>
                      )}

                      {/* Compact degree indicator */}
                      {node.degree > 0 && (
                        <g transform={`translate(${NODE_W - 14}, 12)`}>
                          <circle
                            r={8}
                            className="fill-indigo-50 dark:fill-indigo-950 stroke-indigo-200 dark:stroke-indigo-800"
                            strokeWidth={0.9}
                          />
                          <text
                            y={3.2}
                            textAnchor="middle"
                            fontSize={9}
                            fontWeight={600}
                            className="fill-indigo-600 dark:fill-indigo-300 font-mono-num"
                          >
                            {node.degree}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>
          )}

          {/* Subtle Bottom Legend */}
          {visibleGraph.nodes.length > 0 && (
            <div className="pointer-events-none absolute left-3 bottom-3 hidden sm:flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 rounded-xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-xs border border-slate-200/70 dark:border-slate-800 text-[10.5px] text-slate-500 dark:text-slate-400">
              {(Object.entries(RELATION_TONE_META) as [RelationTone, { label: string; color: string }][]).map(
                ([key, meta]) => (
                  <span key={key} className="inline-flex items-center gap-1">
                    <span
                      className="w-2.5 h-0.5 rounded-full inline-block"
                      style={{ backgroundColor: meta.color }}
                    />
                    <span>{meta.label}</span>
                  </span>
                )
              )}
              <span className="text-slate-300 dark:text-slate-700">|</span>
              <span>实线：双向 · 虚线：单向</span>
              <span>拖拽节点可保存布局</span>
            </div>
          )}
        </div>

        {/* Right Inspector Panel */}
        {(selectedNode || selectedEdge) && (
          <aside className="w-80 shrink-0 h-full bg-white dark:bg-slate-900 border-l border-slate-200/80 dark:border-slate-800 flex flex-col overflow-hidden z-10 shadow-lg">
            {selectedNode ? (
              <>
                <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      <User className="w-3 h-3 text-indigo-500" />
                      <span>
                        {selectedNode.source === 'ghost'
                          ? '关系提及（未建卡）'
                          : selectedNode.source === 'builtin'
                            ? '内置人物卡'
                            : '人物卡'}
                      </span>
                      {selectedNode.calLabel && (
                        <>
                          <span>·</span>
                          <span>{selectedNode.calLabel}</span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-baseline gap-1.5 mt-0.5">
                      <h2 className="text-base font-bold font-classical text-slate-900 dark:text-slate-100">
                        {selectedNode.name}
                      </h2>
                      {selectedNode.courtesyName && (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {selectedNode.courtesyName}
                        </span>
                      )}
                    </div>
                    {selectedNode.role && selectedNode.source !== 'ghost' && (
                      <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400 mt-0.5">
                        {selectedNode.role}
                      </p>
                    )}
                    {(selectedNode.birthText || selectedNode.deathText || selectedNode.subLabel) && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num mt-1">
                        {selectedNode.birthText || selectedNode.deathText
                          ? [
                              selectedNode.birthText ? `生 ${selectedNode.birthText}` : '',
                              selectedNode.deathText ? `逝 ${selectedNode.deathText}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : selectedNode.subLabel}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(null)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  {/* Linked Aliases */}
                  {selectedNode.aliasNames.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                        <Link2 className="w-3 h-3" />
                        <span>关联名 / 别名</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedNode.aliasNames.map((a) => (
                          <span
                            key={a}
                            className="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium"
                          >
                            {a}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Bio */}
                  {selectedNode.bio && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        人物简介
                      </div>
                      <MarkdownContent
                        content={selectedNode.bio}
                        size="sm"
                        className="text-slate-600 dark:text-slate-300"
                      />
                    </div>
                  )}

                  {/* Relationships */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      人物关系（{selectedNodeRelations.length}）
                    </div>
                    {selectedNodeRelations.length === 0 ? (
                      <p className="text-xs text-slate-400">暂未添加人物关系连线。</p>
                    ) : (
                      <div className="space-y-1.5">
                        {selectedNodeRelations.map((item) => (
                          <button
                            key={item.edgeId}
                            type="button"
                            onClick={() => setSelectedNodeId(item.otherNode.id)}
                            className="w-full text-left rounded-xl bg-slate-50/90 dark:bg-slate-800/60 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/40 border border-slate-200/70 dark:border-slate-700/70 px-2.5 py-2 transition-colors space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                {item.otherNode.name}
                              </span>
                              <span
                                className="px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 text-white"
                                style={{ backgroundColor: item.color }}
                              >
                                {item.types.join(' / ')}
                              </span>
                            </div>
                            {item.notes.some((n) => n.note) && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug line-clamp-2">
                                {item.notes
                                  .filter((n) => n.note)
                                  .map((n) => n.note)
                                  .join('；')}
                              </p>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Experiences / Trajectory */}
                  {selectedNode.experiences.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        人物行迹（{selectedNode.experiences.length}）
                      </div>
                      <ol className="space-y-2 border-l-2 border-indigo-200 dark:border-indigo-900 pl-3 ml-1">
                        {selectedNode.experiences.map((ex, idx) => (
                          <li key={idx} className="relative text-xs">
                            <span className="w-2 h-2 rounded-full bg-indigo-500 absolute -left-[17px] top-1.5" />
                            <div className="flex flex-wrap items-center gap-x-1.5 text-[10.5px] text-slate-400 font-mono-num">
                              {ex.time && <span>{ex.time}</span>}
                              {ex.place && (
                                <span className="text-orange-600 dark:text-orange-400 font-sans">
                                  @{ex.place}
                                </span>
                              )}
                            </div>
                            <p className="text-slate-700 dark:text-slate-200 leading-relaxed mt-0.5">
                              {ex.event}
                            </p>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="p-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
                  {onSaveEntityMark && (
                    <button
                      type="button"
                      onClick={() => openEditComposer(selectedNode)}
                      className="flex-1 h-8 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium inline-flex items-center justify-center gap-1"
                    >
                      {selectedNode.source === 'ghost' ? (
                        <>
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>新建人物卡</span>
                        </>
                      ) : (
                        <>
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>编辑词条</span>
                        </>
                      )}
                    </button>
                  )}
                  {activeBook && selectedNode.chapterId && selectedNode.paragraphId && (
                    <button
                      type="button"
                      onClick={() =>
                        onJumpToParagraph(
                          activeBook.id,
                          selectedNode.chapterId!,
                          selectedNode.paragraphId!,
                          selectedNode.userMark
                            ? {
                                id: selectedNode.userMark.id,
                                name: selectedNode.userMark.name,
                                category: 'person',
                              }
                            : undefined
                        )
                      }
                      className="flex-1 h-8 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center justify-center gap-1"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>定位原文</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </>
            ) : selectedEdge ? (
              <>
                <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-400 flex items-center gap-1">
                      <Sparkles className="w-3 h-3" />
                      <span>{selectedEdge.bidirectional ? '双向人物关系' : '单向人物关系'}</span>
                    </div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-1">
                      {visibleGraph.nodes.find((n) => n.id === selectedEdge.sourceId)?.name}
                      <span className="mx-1.5 text-slate-400">
                        {selectedEdge.bidirectional ? '↔' : '→'}
                      </span>
                      {visibleGraph.nodes.find((n) => n.id === selectedEdge.targetId)?.name}
                    </h2>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {selectedEdge.types.map((t) => (
                        <span
                          key={t}
                          className="px-2 py-0.5 rounded text-[11px] font-medium text-white"
                          style={{ backgroundColor: selectedEdge.color }}
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedEdgeId(null)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                  {selectedEdge.notes.map((entry, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 p-3 space-y-1 text-xs"
                    >
                      <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {entry.fromName}
                        </span>
                        <span>→</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {entry.toName}
                        </span>
                        <span className="ml-auto text-[11px] font-medium" style={{ color: selectedEdge.color }}>
                          {entry.type}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                        {entry.note || '无附加说明'}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="p-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedNodeId(selectedEdge.sourceId);
                      setSelectedEdgeId(null);
                    }}
                    className="flex-1 h-8 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 truncate px-2"
                  >
                    查看 {visibleGraph.nodes.find((n) => n.id === selectedEdge.sourceId)?.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedNodeId(selectedEdge.targetId);
                      setSelectedEdgeId(null);
                    }}
                    className="flex-1 h-8 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 truncate px-2"
                  >
                    查看 {visibleGraph.nodes.find((n) => n.id === selectedEdge.targetId)?.name}
                  </button>
                </div>
              </>
            ) : null}
          </aside>
        )}
      </div>

      {/* Inline Entity Composer Modal */}
      {composerDraft && activeBook && onSaveEntityMark && (
        <EntityComposerModal
          draft={composerDraft}
          bookTitle={activeBook.title}
          chapterTitle={activeBook.chapters[0]?.chapterTitle || ''}
          contextText=""
          personSuggestions={composerPersonSuggestions}
          placeSuggestions={composerPlaceSuggestions}
          periodSuggestions={composerPeriodSuggestions}
          relationTypeSuggestions={rawGraph.relationTypes}
          onChange={setComposerDraft}
          onClose={() => setComposerDraft(null)}
          onSave={async (d) => {
            if (!d.name.trim()) return;
            await onSaveEntityMark({
              id: d.markId,
              bookId: activeBook.id,
              chapterId: d.chapterId || activeBook.chapters[0]?.id || '',
              paragraphId: d.paragraphId || activeBook.chapters[0]?.paragraphs[0]?.id || '',
              category: d.category,
              domainMode: d.domainMode,
              name: d.name.trim(),
              subLabel: d.subLabel.trim(),
              role: d.role.trim(),
              bio: d.bio.trim(),
              calendar: d.calendar,
              calendarDetail: d.calendarDetail.trim(),
              birthEra: d.birthEra.trim(),
              birthYear: d.birthYear.trim(),
              birthMonth: d.birthMonth.trim(),
              birthDay: d.birthDay.trim(),
              deathEra: d.deathEra.trim(),
              deathYear: d.deathYear.trim(),
              deathMonth: d.deathMonth.trim(),
              deathDay: d.deathDay.trim(),
              courtesyName: d.courtesyName.trim(),
              applyToBook: d.applyToBook,
              experiences: d.experiences,
              relations: d.relations,
              placeChanges: d.placeChanges,
              placeAffiliations: d.placeAffiliations,
            });
            setComposerDraft(null);
          }}
        />
      )}
    </div>
  );
};
