import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  GitFork,
  Layers,
  Link2,
  Maximize2,
  Minus,
  Network,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import {
  BookGraphLayoutStore,
  buildNextSnapshotName,
  createSnapshotId,
  formatSnapshotTime,
  getLayoutModeLabel,
  GraphEdgeRouteOverride,
  GraphEdgeRouteShape,
  GraphEdgeStyle,
  GraphLayoutMode,
  GraphLayoutSnapshot,
  GraphLayoutState,
  GraphNodeSide,
  hydrateBookGraphLayoutStoreFromDesktop,
  loadBookGraphLayoutStore,
  roundPositions,
  sanitizeEdgeOverrides,
  saveBookGraphLayoutStore,
} from '../lib/characterGraphLayouts';
import {
  entityMatchesName,
  formatCalendarLabel,
  formatLifeDate,
  formatRelationSentence,
  getEntityAliasNames,
  guessBookDomainMode,
  inferInverseRelationType,
  isAliasRelation,
  isCombinedPairRelationType,
  isEquivalenceRelationType,
  isSymmetricRelationType,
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

type LayoutMode = GraphLayoutMode;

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
  mergedMembers?: GraphNode[];
}

interface GraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  label: string;
  sourceEndLabel?: string;
  targetEndLabel?: string;
  sourceEndInferred?: boolean;
  targetEndInferred?: boolean;
  centerLabel?: string;
  isEquivalence: boolean;
  types: string[];
  notes: { fromName: string; toName: string; type: string; note: string }[];
  summarySentences: string[];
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

const GENEALOGY_JUNIOR_RE =
  /(子|儿|女|儿女|子女|孙|曾孙|玄孙|重孙|外孙|侄|外甥|甥|徒|弟子|学生|门生|门客|下属|属下|臣|部下|仆|侍|随从|婢|奴|晚辈|后辈)/;
const GENEALOGY_SENIOR_RE =
  /(父|母|父亲|母亲|爸|妈|祖父|祖母|外祖|爷|奶|太祖|高祖|曾祖|叔|伯|姑|舅|姨|岳父|岳母|公公|婆婆|师父|师傅|老师|恩师|导师|师尊|君|主|主人|上司|领导|长官|前辈|长辈|监护)/;

function classifyGenealogyRole(rawLabel?: string): 'senior' | 'junior' | 'same' {
  if (!rawLabel) return 'same';
  const cleaned = rawLabel.split(/[\/／、\s]+/)[0]?.trim() || '';
  if (!cleaned) return 'same';
  if (isCombinedPairRelationType(cleaned) || isSymmetricRelationType(cleaned) || isEquivalenceRelationType(cleaned)) {
    return 'same';
  }
  if (/^(兄|弟|姐|妹|长兄|长姐|表兄|表弟|表姐|表妹|堂兄|堂弟|堂姐|堂妹|师兄|师弟|师姐|师妹)$/.test(cleaned)) {
    return 'same';
  }
  if (/^师$/.test(cleaned) || GENEALOGY_SENIOR_RE.test(cleaned)) {
    // Guard against compound junior labels containing "师" like "师弟" (handled above) or "母" in "岳母" (still senior)
    return 'senior';
  }
  if (GENEALOGY_JUNIOR_RE.test(cleaned)) {
    return 'junior';
  }
  return 'same';
}

function computeGenealogyLayout(
  nodes: GraphNode[],
  edges: GraphEdge[]
): Record<string, { x: number; y: number }> {
  const pos: Record<string, { x: number; y: number }> = {};
  if (nodes.length === 0) return pos;

  const connectedIds = new Set<string>();
  const rankConstraints: { upper: string; lower: string }[] = [];
  const samePairs: [string, string][] = [];
  const adj = new Map<string, Set<string>>();
  for (const n of nodes) adj.set(n.id, new Set());

  for (const e of edges) {
    connectedIds.add(e.sourceId);
    connectedIds.add(e.targetId);
    adj.get(e.sourceId)?.add(e.targetId);
    adj.get(e.targetId)?.add(e.sourceId);

    if (e.isEquivalence) {
      samePairs.push([e.sourceId, e.targetId]);
      continue;
    }

    const srcRole = e.sourceEndInferred ? undefined : e.sourceEndLabel;
    const tgtRole = e.targetEndInferred ? undefined : e.targetEndLabel;
    const srcKind = classifyGenealogyRole(srcRole ?? e.sourceEndLabel);
    const tgtKind = classifyGenealogyRole(tgtRole ?? e.targetEndLabel);

    // Remember: "sourceEndLabel" means sourceId IS targetId's [sourceEndLabel].
    if (srcKind === 'senior' || tgtKind === 'junior') {
      rankConstraints.push({ upper: e.sourceId, lower: e.targetId });
    } else if (srcKind === 'junior' || tgtKind === 'senior') {
      rankConstraints.push({ upper: e.targetId, lower: e.sourceId });
    } else {
      samePairs.push([e.sourceId, e.targetId]);
    }
  }

  const connectedNodes = nodes.filter((n) => connectedIds.has(n.id));
  const isolatedNodes = nodes.filter((n) => !connectedIds.has(n.id));

  const level = new Map<string, number>();
  for (const n of connectedNodes) level.set(n.id, 0);

  // Iterative relaxation with bounds so cycles never diverge
  for (let pass = 0; pass < 24; pass++) {
    let changed = false;
    for (const c of rankConstraints) {
      const lu = level.get(c.upper) ?? 0;
      const ll = level.get(c.lower) ?? 0;
      if (ll <= lu) {
        const nextL = Math.min(8, lu + 1);
        if (nextL !== ll) {
          level.set(c.lower, nextL);
          changed = true;
        }
      }
    }
    // Gently pull same-tier pairs (spouses / siblings / equiv) toward equal rank if neither is pushed lower
    if (pass % 2 === 1) {
      for (const [a, b] of samePairs) {
        const la = level.get(a) ?? 0;
        const lb = level.get(b) ?? 0;
        if (Math.abs(la - lb) > 0) {
          const avg = Math.max(la, lb);
          // Only pull up the higher one when it doesn't have an explicit senior constraint? Keep conservative.
          if (la < lb) {
            level.set(a, avg);
            changed = true;
          } else {
            level.set(b, avg);
            changed = true;
          }
        }
      }
    }
    if (!changed) break;
  }

  // Group into tiers
  const tierMap = new Map<number, GraphNode[]>();
  for (const n of connectedNodes) {
    const lv = level.get(n.id) ?? 0;
    if (!tierMap.has(lv)) tierMap.set(lv, []);
    tierMap.get(lv)!.push(n);
  }
  const tierKeys = Array.from(tierMap.keys()).sort((a, b) => a - b);

  // Initial sort by degree descending inside each tier
  for (const k of tierKeys) {
    tierMap.get(k)!.sort((a, b) => b.degree - a.degree || a.name.localeCompare(b.name, 'zh-CN'));
  }

  // Barycenter sweeps to reduce crossings
  const orderIdx = new Map<string, number>();
  const syncOrder = () => {
    for (const k of tierKeys) {
      tierMap.get(k)!.forEach((n, i) => orderIdx.set(n.id, i));
    }
  };
  syncOrder();

  for (let sweep = 0; sweep < 4; sweep++) {
    const keys = sweep % 2 === 0 ? tierKeys : [...tierKeys].reverse();
    for (const k of keys) {
      const row = tierMap.get(k)!;
      const scores = new Map<string, number>();
      row.forEach((n, fallbackIdx) => {
        const neighbors = Array.from(adj.get(n.id) || []);
        const valid = neighbors
          .filter((nb) => level.get(nb) !== k && orderIdx.has(nb))
          .map((nb) => orderIdx.get(nb)!);
        if (valid.length > 0) {
          scores.set(n.id, valid.reduce((s, v) => s + v, 0) / valid.length);
        } else {
          scores.set(n.id, fallbackIdx);
        }
      });
      row.sort((a, b) => (scores.get(a.id) ?? 0) - (scores.get(b.id) ?? 0));
      row.forEach((n, i) => orderIdx.set(n.id, i));
    }
  }

  const xGap = NODE_W + 68;
  const yGap = NODE_H + 112;
  const totalTiers = tierKeys.length;
  const yStart = -((Math.max(1, totalTiers) - 1) * yGap) / 2;

  tierKeys.forEach((k, ti) => {
    const row = tierMap.get(k)!;
    const rowWidth = (row.length - 1) * xGap;
    const y = Math.round(yStart + ti * yGap);
    row.forEach((n, ci) => {
      pos[n.id] = {
        x: Math.round(-rowWidth / 2 + ci * xGap),
        y,
      };
    });
  });

  if (isolatedNodes.length > 0) {
    const cols = Math.max(3, Math.ceil(Math.sqrt(isolatedNodes.length * 1.6)));
    const gridW = (Math.min(cols, isolatedNodes.length) - 1) * (NODE_W + 40);
    const baseY = connectedNodes.length > 0 ? Math.round(yStart + totalTiers * yGap + 40) : 0;
    isolatedNodes.forEach((n, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      pos[n.id] = {
        x: Math.round(-gridW / 2 + col * (NODE_W + 40)),
        y: Math.round(baseY + row * (NODE_H + 40)),
      };
    });
  }

  resolveNodeOverlaps(nodes, pos, 44, 48);
  return pos;
}

interface ClusterHull {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  stroke: string;
  textColor: string;
}

const CLUSTER_PALETTE = [
  { fill: 'rgba(99, 102, 241, 0.04)', stroke: 'rgba(99, 102, 241, 0.24)', text: '#6366F1' },
  { fill: 'rgba(205, 113, 149, 0.045)', stroke: 'rgba(205, 113, 149, 0.26)', text: '#B85C80' },
  { fill: 'rgba(16, 185, 129, 0.04)', stroke: 'rgba(16, 185, 129, 0.22)', text: '#059669' },
  { fill: 'rgba(217, 119, 6, 0.04)', stroke: 'rgba(217, 119, 6, 0.22)', text: '#B45309' },
];

function computeClusterHulls(
  nodes: GraphNode[],
  edges: GraphEdge[],
  positions: Record<string, { x: number; y: number }>,
  nodeW: number,
  nodeH: number
): ClusterHull[] {
  if (nodes.length < 3) return [];
  const adj = new Map<string, Set<string>>();
  const nodeMap = new Map<string, GraphNode>();
  for (const n of nodes) {
    adj.set(n.id, new Set());
    nodeMap.set(n.id, n);
  }
  for (const e of edges) {
    adj.get(e.sourceId)?.add(e.targetId);
    adj.get(e.targetId)?.add(e.sourceId);
  }

  const visited = new Set<string>();
  const comps: GraphNode[][] = [];
  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    const queue = [n.id];
    visited.add(n.id);
    const group: GraphNode[] = [];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const cn = nodeMap.get(cur);
      if (cn) group.push(cn);
      for (const nxt of adj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    if (group.length >= 3) {
      comps.push(group);
    }
  }

  comps.sort((a, b) => b.length - a.length);
  return comps.map((group, idx) => {
    const pts = group.map((n) => positions[n.id] || { x: 0, y: 0 });
    const minX = Math.min(...pts.map((p) => p.x)) - nodeW / 2 - 42;
    const maxX = Math.max(...pts.map((p) => p.x)) + nodeW / 2 + 42;
    const minY = Math.min(...pts.map((p) => p.y)) - nodeH / 2 - 44;
    const maxY = Math.max(...pts.map((p) => p.y)) + nodeH / 2 + 34;
    const hub = [...group].sort((a, b) => b.degree - a.degree)[0];
    const pal = CLUSTER_PALETTE[idx % CLUSTER_PALETTE.length];
    const hubShort = hub.name.length > 5 ? `${hub.name.slice(0, 5)}…` : hub.name;
    return {
      id: `cluster-${hub.id}-${group.length}`,
      label: `${hubShort}等 · ${group.length} 人`,
      x: Math.round(minX),
      y: Math.round(minY),
      width: Math.round(maxX - minX),
      height: Math.round(maxY - minY),
      fill: pal.fill,
      stroke: pal.stroke,
      textColor: pal.text,
    };
  });
}

interface CrossingGap {
  x: number;
  y: number;
  overIsHorz: boolean;
}

function computeOrthoCrossings(
  edges: GraphEdge[],
  routes: Map<string, EdgeRoute>
): Map<string, CrossingGap[]> {
  type Seg = {
    edgeIdx: number;
    edgeId: string;
    isHorz: boolean;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  };
  const segs: Seg[] = [];
  edges.forEach((edge, edgeIdx) => {
    const route = routes.get(edge.id);
    if (!route || route.points.length < 2) return;
    for (let i = 0; i < route.points.length - 1; i++) {
      const a = route.points[i];
      const b = route.points[i + 1];
      if (Math.abs(a.y - b.y) < 1 && Math.abs(b.x - a.x) > 12) {
        segs.push({ edgeIdx, edgeId: edge.id, isHorz: true, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
      } else if (Math.abs(a.x - b.x) < 1 && Math.abs(b.y - a.y) > 12) {
        segs.push({ edgeIdx, edgeId: edge.id, isHorz: false, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
      }
    }
  });

  const out = new Map<string, CrossingGap[]>();
  const margin = 9;
  for (let i = 0; i < segs.length; i++) {
    const s1 = segs[i];
    for (let j = i + 1; j < segs.length; j++) {
      const s2 = segs[j];
      if (s1.edgeId === s2.edgeId || s1.isHorz === s2.isHorz) continue;
      const h = s1.isHorz ? s1 : s2;
      const v = s1.isHorz ? s2 : s1;
      const hMin = Math.min(h.x1, h.x2);
      const hMax = Math.max(h.x1, h.x2);
      const vMin = Math.min(v.y1, v.y2);
      const vMax = Math.max(v.y1, v.y2);
      const cx = (v.x1 + v.x2) / 2;
      const cy = (h.y1 + h.y2) / 2;
      if (cx > hMin + margin && cx < hMax - margin && cy > vMin + margin && cy < vMax - margin) {
        const topSeg = s1.edgeIdx > s2.edgeIdx ? s1 : s2;
        const list = out.get(topSeg.edgeId) || [];
        if (!list.some((g) => Math.hypot(g.x - cx, g.y - cy) < 6)) {
          list.push({ x: Math.round(cx), y: Math.round(cy), overIsHorz: topSeg.isHorz });
          out.set(topSeg.edgeId, list);
        }
      }
    }
  }
  return out;
}

function evalCubicBezier(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  p3: { x: number; y: number },
  t: number
) {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return {
    x: Math.round(a * p0.x + b * p1.x + c * p2.x + d * p3.x),
    y: Math.round(a * p0.y + b * p1.y + c * p2.y + d * p3.y),
  };
}

function sideNormal(side: NodeSide): { x: number; y: number } {
  if (side === 'left') return { x: -1, y: 0 };
  if (side === 'right') return { x: 1, y: 0 };
  if (side === 'top') return { x: 0, y: -1 };
  return { x: 0, y: 1 };
}

function computeCurveEdgeRoutes(
  edges: GraphEdge[],
  positions: Record<string, { x: number; y: number }>,
  nodeW: number,
  nodeH: number,
  overrides?: Record<string, GraphEdgeRouteOverride>
): Map<string, EdgeRoute> {
  const map = new Map<string, EdgeRoute>();
  for (const edge of edges) {
    const posA = positions[edge.sourceId];
    const posB = positions[edge.targetId];
    if (!posA || !posB) continue;
    const ov = overrides?.[edge.id];
    const dx = posB.x - posA.x;
    const dy = posB.y - posA.y;
    let sideA: NodeSide =
      ov?.sideA ||
      (Math.abs(dx) >= Math.abs(dy) * 0.9 ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top');
    let sideB: NodeSide =
      ov?.sideB ||
      (Math.abs(dx) >= Math.abs(dy) * 0.9 ? (dx >= 0 ? 'left' : 'right') : dy >= 0 ? 'top' : 'bottom');
    const startOffset = ov?.startOffset ?? 0;
    const endOffset = ov?.endOffset ?? 0;

    const p0 = getPortPoint(posA, sideA, startOffset, nodeW, nodeH);
    const p3 = getPortPoint(posB, sideB, endOffset, nodeW, nodeH);
    const nA = sideNormal(sideA);
    const nB = sideNormal(sideB);
    const dist = Math.hypot(p3.x - p0.x, p3.y - p0.y);
    const tension = Math.max(42, Math.min(180, dist * 0.36));

    // Slight gentle curve bowing if ports face directly horizontally/vertically
    const p1 = { x: Math.round(p0.x + nA.x * tension), y: Math.round(p0.y + nA.y * tension) };
    const p2 = { x: Math.round(p3.x + nB.x * tension), y: Math.round(p3.y + nB.y * tension) };
    const mid = evalCubicBezier(p0, p1, p2, p3, 0.5);
    const srcPt = evalCubicBezier(p0, p1, p2, p3, 0.2);
    const tgtPt = evalCubicBezier(p0, p1, p2, p3, 0.8);

    const d = `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`;
    map.set(edge.id, {
      ax: p0.x,
      ay: p0.y,
      bx: p3.x,
      by: p3.y,
      lx: mid.x,
      ly: mid.y,
      shape: ov?.shape || 'HZ',
      sideA,
      sideB,
      startOffset,
      endOffset,
      points: [p0, p3],
      isCustom: Boolean(ov),
      handles: [],
      sourceLabelPos: srcPt,
      targetLabelPos: tgtPt,
      d,
    });
  }
  return map;
}

/**
 * Places newly visible nodes (e.g. isolated cards when toggling "独立人物" on)
 * neatly around the outer perimeter of an already-saved cluster without moving
 * any existing positioned node.
 */
function placeMissingNodesAroundExisting(
  existing: Record<string, { x: number; y: number }>,
  visibleNodes: GraphNode[],
  missingNodes: GraphNode[],
  nodeW: number,
  nodeH: number
): Record<string, { x: number; y: number }> {
  const next: Record<string, { x: number; y: number }> = { ...existing };
  if (missingNodes.length === 0) return next;

  const anchorPts = visibleNodes
    .map((n) => existing[n.id])
    .filter((p): p is { x: number; y: number } => Boolean(p));
  const fallbackPts = anchorPts.length > 0 ? anchorPts : Object.values(existing);

  if (fallbackPts.length === 0) {
    let idx = 0;
    const cols = Math.max(2, Math.ceil(Math.sqrt(missingNodes.length)));
    const cellW = nodeW + 48;
    const cellH = nodeH + 44;
    for (const n of missingNodes) {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      next[n.id] = {
        x: Math.round((col - (cols - 1) / 2) * cellW),
        y: Math.round((row - (Math.ceil(missingNodes.length / cols) - 1) / 2) * cellH),
      };
      idx += 1;
    }
    return next;
  }

  const minX = Math.min(...fallbackPts.map((p) => p.x)) - nodeW / 2;
  const maxX = Math.max(...fallbackPts.map((p) => p.x)) + nodeW / 2;
  const minY = Math.min(...fallbackPts.map((p) => p.y)) - nodeH / 2;
  const maxY = Math.max(...fallbackPts.map((p) => p.y)) + nodeH / 2;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const halfSpanX = Math.max(nodeW, (maxX - minX) / 2);
  const halfSpanY = Math.max(nodeH, (maxY - minY) / 2);

  const gapX = 48;
  const gapY = 44;
  const cellW = nodeW + gapX;
  const cellH = nodeH + gapY;
  const pad = 84;

  const sortedMissing = [...missingNodes].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const occupiedBoxes: RectBox[] = Object.values(existing).map((p) => ({
    x1: p.x - nodeW / 2 - 12,
    y1: p.y - nodeH / 2 - 12,
    x2: p.x + nodeW / 2 + 12,
    y2: p.y + nodeH / 2 + 12,
  }));

  // Build candidate slots expanding smoothly in rectangular rings around the saved cluster
  const slots: { x: number; y: number }[] = [];
  let ring = 0;
  while (slots.length < sortedMissing.length + 24 && ring < 12) {
    const leftX = Math.round(cx - halfSpanX - pad - nodeW / 2 - ring * cellW);
    const rightX = Math.round(cx + halfSpanX + pad + nodeW / 2 + ring * cellW);
    const topY = Math.round(cy - halfSpanY - pad - nodeH / 2 - ring * cellH);
    const bottomY = Math.round(cy + halfSpanY + pad + nodeH / 2 + ring * cellH);

    const cols = Math.max(2, Math.floor((rightX - leftX) / cellW) + 1);
    const rows = Math.max(1, Math.floor((bottomY - topY) / cellH) - 1);

    const ringCandidates: { x: number; y: number }[] = [];
    for (let c = 0; c < cols; c++) {
      const tx = Math.round(cx + (c - (cols - 1) / 2) * cellW);
      ringCandidates.push({ x: tx, y: topY });
    }
    for (let r = 0; r < rows; r++) {
      const ty = Math.round(cy + (r - (rows - 1) / 2) * cellH);
      ringCandidates.push({ x: rightX, y: ty });
      ringCandidates.push({ x: leftX, y: ty });
    }
    for (let c = 0; c < cols; c++) {
      const tx = Math.round(cx + (c - (cols - 1) / 2) * cellW);
      ringCandidates.push({ x: tx, y: bottomY });
    }

    for (const pt of ringCandidates) {
      const box: RectBox = {
        x1: pt.x - nodeW / 2 - 8,
        y1: pt.y - nodeH / 2 - 8,
        x2: pt.x + nodeW / 2 + 8,
        y2: pt.y + nodeH / 2 + 8,
      };
      if (occupiedBoxes.some((b) => rectsOverlap(box, b))) continue;
      occupiedBoxes.push(box);
      slots.push(pt);
    }
    ring += 1;
  }

  sortedMissing.forEach((n, idx) => {
    const slot = slots[idx] || {
      x: Math.round(cx + (idx % 6) * cellW),
      y: Math.round(maxY + pad + nodeH / 2 + Math.floor(idx / 6) * cellH),
    };
    next[n.id] = slot;
  });

  return next;
}

type NodeSide = GraphNodeSide;

interface EdgeDragHandle {
  segIdx: number;
  x: number;
  y: number;
  axis: 'x' | 'y';
  shape: GraphEdgeRouteShape;
  sideA: NodeSide;
  sideB: NodeSide;
  isPrimary: boolean;
}

interface EdgeRoute {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  lx: number;
  ly: number;
  shape: GraphEdgeRouteShape;
  sideA: NodeSide;
  sideB: NodeSide;
  startOffset: number;
  endOffset: number;
  railCoord?: number;
  points: { x: number; y: number }[];
  isCustom: boolean;
  handles: EdgeDragHandle[];
  sourceLabelPos?: { x: number; y: number };
  targetLabelPos?: { x: number; y: number };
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

function buildRoundedPolylinePath(
  rawPoints: { x: number; y: number }[],
  maxRadius = 10
): string {
  if (rawPoints.length === 0) return '';
  // 1. Deduplicate consecutive identical points
  const pts: { x: number; y: number }[] = [];
  for (const p of rawPoints) {
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.5) {
      pts.push({ x: Math.round(p.x), y: Math.round(p.y) });
    }
  }
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  // 2. Drop collinear middle points
  const clean: { x: number; y: number }[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = clean[clean.length - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const sameX = Math.abs(a.x - b.x) < 1 && Math.abs(b.x - c.x) < 1;
    const sameY = Math.abs(a.y - b.y) < 1 && Math.abs(b.y - c.y) < 1;
    if (!sameX && !sameY) clean.push(b);
  }
  clean.push(pts[pts.length - 1]);
  if (clean.length === 2) {
    return `M ${clean[0].x} ${clean[0].y} L ${clean[1].x} ${clean[1].y}`;
  }

  const parts: string[] = [`M ${clean[0].x} ${clean[0].y}`];
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    const next = clean[i + 1];
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    const r = Math.max(0, Math.min(maxRadius, len1 / 2, len2 / 2));
    if (r < 2) {
      parts.push(`L ${curr.x} ${curr.y}`);
    } else {
      const ix = Math.round(curr.x - (dx1 / len1) * r);
      const iy = Math.round(curr.y - (dy1 / len1) * r);
      const ox = Math.round(curr.x + (dx2 / len2) * r);
      const oy = Math.round(curr.y + (dy2 / len2) * r);
      parts.push(`L ${ix} ${iy} Q ${curr.x} ${curr.y} ${ox} ${oy}`);
    }
  }
  const last = clean[clean.length - 1];
  parts.push(`L ${last.x} ${last.y}`);
  return parts.join(' ');
}

function buildSegmentsForShape(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  shape: RouteShape,
  railCoord?: number
): { d: string; segs: OrthoSeg[]; lx: number; ly: number } {
  if (shape === 'LHV' && railCoord === undefined) return buildLCornerPath(ax, ay, bx, by, true);
  if (shape === 'LVH' && railCoord === undefined) return buildLCornerPath(ax, ay, bx, by, false);

  const horizontalFirst = shape === 'HZ' || shape === 'LHV';
  if (horizontalFirst) {
    if (Math.abs(by - ay) <= 2 && railCoord === undefined) {
      const segs: OrthoSeg[] = [{ x1: ax, y1: ay, x2: bx, y2: ay }];
      return {
        d: `M ${ax} ${ay} L ${bx} ${ay}`,
        segs,
        lx: Math.round((ax + bx) / 2),
        ly: ay,
      };
    }
    const cx = Math.round(railCoord !== undefined ? railCoord : (ax + bx) / 2);
    const pts = [
      { x: ax, y: ay },
      { x: cx, y: ay },
      { x: cx, y: by },
      { x: bx, y: by },
    ];
    const segs: OrthoSeg[] = [
      { x1: ax, y1: ay, x2: cx, y2: ay },
      { x1: cx, y1: ay, x2: cx, y2: by },
      { x1: cx, y1: by, x2: bx, y2: by },
    ].filter((s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 1);
    if (segs.length === 0) segs.push({ x1: ax, y1: ay, x2: bx, y2: by });
    return {
      d: buildRoundedPolylinePath(pts, 10),
      segs,
      lx: cx,
      ly: Math.round((ay + by) / 2),
    };
  }

  if (Math.abs(bx - ax) <= 2 && railCoord === undefined) {
    const segs: OrthoSeg[] = [{ x1: ax, y1: ay, x2: ax, y2: by }];
    return {
      d: `M ${ax} ${ay} L ${ax} ${by}`,
      segs,
      lx: ax,
      ly: Math.round((ay + by) / 2),
    };
  }
  const cy = Math.round(railCoord !== undefined ? railCoord : (ay + by) / 2);
  const pts = [
    { x: ax, y: ay },
    { x: ax, y: cy },
    { x: bx, y: cy },
    { x: bx, y: by },
  ];
  const segs: OrthoSeg[] = [
    { x1: ax, y1: ay, x2: ax, y2: cy },
    { x1: ax, y1: cy, x2: bx, y2: cy },
    { x1: bx, y1: cy, x2: bx, y2: by },
  ].filter((s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 1);
  if (segs.length === 0) segs.push({ x1: ax, y1: ay, x2: bx, y2: by });
  return {
    d: buildRoundedPolylinePath(pts, 10),
    segs,
    lx: Math.round((ax + bx) / 2),
    ly: cy,
  };
}

function snapWorldPointToCardSide(
  wx: number,
  wy: number,
  pos: { x: number; y: number },
  w: number,
  h: number
): { side: NodeSide; offset: number } {
  const dx = wx - pos.x;
  const dy = wy - pos.y;
  const nx = Math.abs(dx) / (w / 2);
  const ny = Math.abs(dy) / (h / 2);
  if (nx >= ny) {
    const side: NodeSide = dx >= 0 ? 'right' : 'left';
    const maxOff = Math.max(8, Math.round(h / 2 - 10));
    const offset = Math.round(Math.max(-maxOff, Math.min(maxOff, dy)));
    return { side, offset };
  }
  const side: NodeSide = dy >= 0 ? 'bottom' : 'top';
  const maxOff = Math.max(12, Math.round(w / 2 - 16));
  const offset = Math.round(Math.max(-maxOff, Math.min(maxOff, dx)));
  return { side, offset };
}

function pointsToSegments(pts: { x: number; y: number }[]): OrthoSeg[] {
  const segs: OrthoSeg[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (Math.hypot(b.x - a.x, b.y - a.y) > 0.5) {
      segs.push({ x1: Math.round(a.x), y1: Math.round(a.y), x2: Math.round(b.x), y2: Math.round(b.y) });
    }
  }
  return segs;
}

function cleanOrthogonalPoints(raw: { x: number; y: number }[]): { x: number; y: number }[] {
  const dedup: { x: number; y: number }[] = [];
  for (const p of raw) {
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.5) {
      dedup.push({ x: Math.round(p.x), y: Math.round(p.y) });
    }
  }
  if (dedup.length <= 2) return dedup;
  const out: { x: number; y: number }[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1];
    const b = dedup[i];
    const c = dedup[i + 1];
    const sameX = Math.abs(a.x - b.x) < 1 && Math.abs(b.x - c.x) < 1;
    const sameY = Math.abs(a.y - b.y) < 1 && Math.abs(b.y - c.y) < 1;
    if (!sameX && !sameY) out.push(b);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

function segsToPoints(segs: OrthoSeg[], ax: number, ay: number, bx: number, by: number): { x: number; y: number }[] {
  if (segs.length === 0) return [{ x: ax, y: ay }, { x: bx, y: by }];
  const pts: { x: number; y: number }[] = [{ x: Math.round(segs[0].x1), y: Math.round(segs[0].y1) }];
  for (const s of segs) {
    pts.push({ x: Math.round(s.x2), y: Math.round(s.y2) });
  }
  return cleanOrthogonalPoints(pts);
}

/** Keeps an edge's interior orthogonal bend points locked at 90° when either card moves. */
function syncWaypointsWithAnchors(
  waypoints: { x: number; y: number }[],
  sideA: NodeSide,
  pA: { x: number; y: number },
  sideB: NodeSide,
  pB: { x: number; y: number }
): { x: number; y: number }[] {
  if (waypoints.length === 0) return [pA, pB];
  const next = waypoints.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  const firstHorz = sideA === 'left' || sideA === 'right';
  const lastHorz = sideB === 'left' || sideB === 'right';

  if (next.length === 1) {
    if (firstHorz && !lastHorz) {
      next[0] = { x: pB.x, y: pA.y };
    } else if (!firstHorz && lastHorz) {
      next[0] = { x: pA.x, y: pB.y };
    }
    return cleanOrthogonalPoints([pA, ...next, pB]);
  }

  if (firstHorz) {
    next[0].y = pA.y;
  } else {
    next[0].x = pA.x;
  }

  const lastIdx = next.length - 1;
  if (lastHorz) {
    next[lastIdx].y = pB.y;
  } else {
    next[lastIdx].x = pB.x;
  }

  return cleanOrthogonalPoints([pA, ...next, pB]);
}

/**
 * Dynamically adapts a card's attachment side and offset when an adjacent orthogonal rail
 * moves past or directly over the card body (preventing lines from passing through the card).
 */
function adaptPortForAdjacentRail(
  neighborPt: { x: number; y: number },
  nodePos: { x: number; y: number },
  w: number,
  h: number,
  dragAxis: 'x' | 'y'
): { side: NodeSide; offset: number } {
  const left = nodePos.x - w / 2;
  const right = nodePos.x + w / 2;
  const top = nodePos.y - h / 2;
  const bottom = nodePos.y + h / 2;
  const maxOffX = Math.max(12, Math.round(w / 2 - 16));
  const maxOffY = Math.max(8, Math.round(h / 2 - 10));

  if (dragAxis === 'x') {
    if (neighborPt.x >= right - 4) {
      return {
        side: 'right',
        offset: Math.round(Math.max(-maxOffY, Math.min(maxOffY, neighborPt.y - nodePos.y))),
      };
    }
    if (neighborPt.x <= left + 4) {
      return {
        side: 'left',
        offset: Math.round(Math.max(-maxOffY, Math.min(maxOffY, neighborPt.y - nodePos.y))),
      };
    }
    return {
      side: neighborPt.y < nodePos.y ? 'top' : 'bottom',
      offset: Math.round(Math.max(-maxOffX, Math.min(maxOffX, neighborPt.x - nodePos.x))),
    };
  }

  if (neighborPt.y >= bottom - 4) {
    return {
      side: 'bottom',
      offset: Math.round(Math.max(-maxOffX, Math.min(maxOffX, neighborPt.x - nodePos.x))),
    };
  }
  if (neighborPt.y <= top + 4) {
    return {
      side: 'top',
      offset: Math.round(Math.max(-maxOffX, Math.min(maxOffX, neighborPt.x - nodePos.x))),
    };
  }
  return {
    side: neighborPt.x < nodePos.x ? 'left' : 'right',
    offset: Math.round(Math.max(-maxOffY, Math.min(maxOffY, neighborPt.y - nodePos.y))),
  };
}

/**
 * Computes the updated orthogonal route when dragging ANY segment (first, middle, or last)
 * from an immutable drag-start polyline snapshot, dynamically adapting card ports so the
 * leader line never tunnels through a card.
 */
function dragOrthogonalSegment(params: {
  origPts: { x: number; y: number }[];
  origSegIdx: number;
  dragAxis: 'x' | 'y';
  newCoord: number;
  posA: { x: number; y: number };
  posB: { x: number; y: number };
  origSideA: NodeSide;
  origSideB: NodeSide;
  origStartOffset: number;
  origEndOffset: number;
  w: number;
  h: number;
}): {
  sideA: NodeSide;
  sideB: NodeSide;
  startOffset: number;
  endOffset: number;
  waypoints: { x: number; y: number }[];
} {
  const {
    origPts,
    origSegIdx,
    dragAxis,
    newCoord,
    posA,
    posB,
    origSideA,
    origSideB,
    origStartOffset,
    origEndOffset,
    w,
    h,
  } = params;

  const coord = Math.round(newCoord);
  let sideA = origSideA;
  let sideB = origSideB;
  let startOffset = origStartOffset;
  let endOffset = origEndOffset;

  const maxOffX = Math.max(12, Math.round(w / 2 - 16));
  const maxOffY = Math.max(8, Math.round(h / 2 - 10));
  const clampX = (v: number) => Math.round(Math.max(-maxOffX, Math.min(maxOffX, v)));
  const clampY = (v: number) => Math.round(Math.max(-maxOffY, Math.min(maxOffY, v)));

  let pts = origPts.map((p) => ({ x: p.x, y: p.y }));
  let segIdx = origSegIdx;

  // Single straight segment: expand cleanly into a 3-segment detour rail
  if (pts.length === 2) {
    const p0 = pts[0];
    const p1 = pts[1];
    if (dragAxis === 'x') {
      pts = [p0, { x: coord, y: p0.y }, { x: coord, y: p1.y }, p1];
    } else {
      pts = [p0, { x: p0.x, y: coord }, { x: p1.x, y: coord }, p1];
    }
    segIdx = 1;
    // Dynamically adapt both ends if the bowed rail crosses either card
    const adjA = adaptPortForAdjacentRail(pts[1], posA, w, h, dragAxis);
    const adjB = adaptPortForAdjacentRail(pts[2], posB, w, h, dragAxis);
    sideA = adjA.side;
    startOffset = adjA.offset;
    sideB = adjB.side;
    endOffset = adjB.offset;
    const pA = getPortPoint(posA, sideA, startOffset, w, h);
    const pB = getPortPoint(posB, sideB, endOffset, w, h);
    if (dragAxis === 'x') {
      pts[0] = pA;
      pts[1] = { x: coord, y: pA.y };
      pts[2] = { x: coord, y: pB.y };
      pts[3] = pB;
    } else {
      pts[0] = pA;
      pts[1] = { x: pA.x, y: coord };
      pts[2] = { x: pB.x, y: coord };
      pts[3] = pB;
    }
    const clean = cleanOrthogonalPoints(pts);
    return { sideA, sideB, startOffset, endOffset, waypoints: clean.slice(1, -1) };
  }

  const lastSeg = pts.length - 2;

  if (segIdx > 0 && segIdx < lastSeg) {
    // Interior segment: shift both corners on dragAxis
    if (dragAxis === 'x') {
      pts[segIdx].x = coord;
      pts[segIdx + 1].x = coord;
    } else {
      pts[segIdx].y = coord;
      pts[segIdx + 1].y = coord;
    }
    // Dynamically adapt start port if dragging the rail next to card A
    if (segIdx === 1) {
      const adapted = adaptPortForAdjacentRail(pts[1], posA, w, h, dragAxis);
      sideA = adapted.side;
      startOffset = adapted.offset;
      const pA = getPortPoint(posA, sideA, startOffset, w, h);
      pts[0] = pA;
      if (dragAxis === 'x') {
        pts[1].y = pA.y;
      } else {
        pts[1].x = pA.x;
      }
      // If the rail lands directly over card A (top/bottom for x-drag, left/right for y-drag),
      // keep the corner flush at the card port.
      if (dragAxis === 'x' && (sideA === 'top' || sideA === 'bottom')) {
        pts[1].x = pA.x;
      } else if (dragAxis === 'y' && (sideA === 'left' || sideA === 'right')) {
        pts[1].y = pA.y;
      }
    }
    // Dynamically adapt end port if dragging the rail next to card B
    if (segIdx === lastSeg - 1) {
      const adapted = adaptPortForAdjacentRail(pts[lastSeg], posB, w, h, dragAxis);
      sideB = adapted.side;
      endOffset = adapted.offset;
      const pB = getPortPoint(posB, sideB, endOffset, w, h);
      pts[pts.length - 1] = pB;
      if (dragAxis === 'x') {
        pts[lastSeg].y = pB.y;
      } else {
        pts[lastSeg].x = pB.x;
      }
      if (dragAxis === 'x' && (sideB === 'top' || sideB === 'bottom')) {
        pts[lastSeg].x = pB.x;
      } else if (dragAxis === 'y' && (sideB === 'left' || sideB === 'right')) {
        pts[lastSeg].y = pB.y;
      }
    }
  } else if (segIdx === 0) {
    // First segment attached directly to card A: slide port smoothly along card edge,
    // or insert a crisp elbow off the adjacent side when pulled beyond the card span!
    if (dragAxis === 'y') {
      const top = posA.y - h / 2;
      const bottom = posA.y + h / 2;
      pts[1].y = coord;
      if (coord >= top + 10 && coord <= bottom - 10) {
        sideA = pts[1].x >= posA.x ? 'right' : 'left';
        startOffset = clampY(coord - posA.y);
        pts[0] = getPortPoint(posA, sideA, startOffset, w, h);
        pts[1].y = pts[0].y;
      } else {
        sideA = coord < top + 10 ? 'top' : 'bottom';
        startOffset = clampX(pts[1].x - posA.x);
        const pA = getPortPoint(posA, sideA, startOffset, w, h);
        pts = [pA, { x: pA.x, y: coord }, ...pts.slice(1)];
      }
    } else {
      const left = posA.x - w / 2;
      const right = posA.x + w / 2;
      pts[1].x = coord;
      if (coord >= left + 16 && coord <= right - 16) {
        sideA = pts[1].y >= posA.y ? 'bottom' : 'top';
        startOffset = clampX(coord - posA.x);
        pts[0] = getPortPoint(posA, sideA, startOffset, w, h);
        pts[1].x = pts[0].x;
      } else {
        sideA = coord < left + 16 ? 'left' : 'right';
        startOffset = clampY(pts[1].y - posA.y);
        const pA = getPortPoint(posA, sideA, startOffset, w, h);
        pts = [pA, { x: coord, y: pA.y }, ...pts.slice(1)];
      }
    }
    // If this was a 2-segment L-corner, dragging seg 0 may also touch card B's corner
    if (origPts.length === 3) {
      const last = pts.length - 1;
      const adaptedB = adaptPortForAdjacentRail(pts[last - 1], posB, w, h, dragAxis);
      if (
        (dragAxis === 'y' && (adaptedB.side === 'top' || adaptedB.side === 'bottom')) ||
        (dragAxis === 'x' && (adaptedB.side === 'left' || adaptedB.side === 'right'))
      ) {
        // Only adapt B when the dragged leg actually crosses past card B's body
        const crossedB =
          dragAxis === 'y'
            ? (origSideB === 'top' && coord > posB.y + h / 2 - 4) ||
              (origSideB === 'bottom' && coord < posB.y - h / 2 + 4)
            : (origSideB === 'left' && coord > posB.x + w / 2 - 4) ||
              (origSideB === 'right' && coord < posB.x - w / 2 + 4);
        if (crossedB) {
          sideB = adaptedB.side;
          endOffset = adaptedB.offset;
          const pB = getPortPoint(posB, sideB, endOffset, w, h);
          pts[last] = pB;
          if (dragAxis === 'y') pts[last - 1].x = pB.x;
          else pts[last - 1].y = pB.y;
        }
      }
    }
  } else if (segIdx === lastSeg) {
    // Last segment attached directly to card B
    const n = pts.length;
    if (dragAxis === 'y') {
      const top = posB.y - h / 2;
      const bottom = posB.y + h / 2;
      pts[n - 2].y = coord;
      if (coord >= top + 10 && coord <= bottom - 10) {
        sideB = pts[n - 2].x >= posB.x ? 'right' : 'left';
        endOffset = clampY(coord - posB.y);
        pts[n - 1] = getPortPoint(posB, sideB, endOffset, w, h);
        pts[n - 2].y = pts[n - 1].y;
      } else {
        sideB = coord < top + 10 ? 'top' : 'bottom';
        endOffset = clampX(pts[n - 2].x - posB.x);
        const pB = getPortPoint(posB, sideB, endOffset, w, h);
        pts = [...pts.slice(0, n - 1), { x: pB.x, y: coord }, pB];
      }
    } else {
      const left = posB.x - w / 2;
      const right = posB.x + w / 2;
      pts[n - 2].x = coord;
      if (coord >= left + 16 && coord <= right - 16) {
        sideB = pts[n - 2].y >= posB.y ? 'bottom' : 'top';
        endOffset = clampX(coord - posB.x);
        pts[n - 1] = getPortPoint(posB, sideB, endOffset, w, h);
        pts[n - 2].x = pts[n - 1].x;
      } else {
        sideB = coord < left + 16 ? 'left' : 'right';
        endOffset = clampY(pts[n - 2].y - posB.y);
        const pB = getPortPoint(posB, sideB, endOffset, w, h);
        pts = [...pts.slice(0, n - 1), { x: coord, y: pB.y }, pB];
      }
    }
  }

  const clean = cleanOrthogonalPoints(pts);
  return {
    sideA,
    sideB,
    startOffset,
    endOffset,
    waypoints: clean.slice(1, -1),
  };
}

/** Emits a draggable handle on EVERY orthogonal segment long enough to grab cleanly. */
function buildHandlesForEdge(
  segs: OrthoSeg[],
  shape: GraphEdgeRouteShape,
  sideA: NodeSide,
  sideB: NodeSide,
  avoidBox?: RectBox
): EdgeDragHandle[] {
  const handles: EdgeDragHandle[] = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    const isEndSeg = i === 0 || i === segs.length - 1;
    // Always show handles on interior segments >= 20px, and end segments >= 26px
    if (segs.length > 1 && len < (isEndSeg ? 26 : 20)) continue;

    const isVert = Math.abs(s.x2 - s.x1) < Math.abs(s.y2 - s.y1);
    let hx = Math.round((s.x1 + s.x2) / 2);
    let hy = Math.round((s.y1 + s.y2) / 2);

    // If this segment carries a center label pill at the midpoint, nudge handle along the same
    // segment so both the pill text and the drag handle remain crisp and clickable.
    if (avoidBox && len >= 96) {
      const hBox: RectBox = { x1: hx - 12, y1: hy - 12, x2: hx + 12, y2: hy + 12 };
      if (rectsOverlap(hBox, avoidBox)) {
        const altPts = [0.28, 0.72, 0.18, 0.82];
        for (const t of altPts) {
          const cx = Math.round(s.x1 + (s.x2 - s.x1) * t);
          const cy = Math.round(s.y1 + (s.y2 - s.y1) * t);
          const cBox: RectBox = { x1: cx - 12, y1: cy - 12, x2: cx + 12, y2: cy + 12 };
          if (!rectsOverlap(cBox, avoidBox)) {
            hx = cx;
            hy = cy;
            break;
          }
        }
      }
    }

    handles.push({
      segIdx: i,
      x: hx,
      y: hy,
      axis: isVert ? 'x' : 'y',
      shape: isVert ? 'HZ' : 'VZ',
      sideA,
      sideB,
      isPrimary: i > 0 && i < segs.length - 1,
    });
  }
  return handles;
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

function pointAlongSegments(
  segs: OrthoSeg[],
  distFromEdge: number,
  fromEnd: boolean
): { x: number; y: number; isHorz: boolean; totalLen: number } {
  const lengths = segs.map((s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1));
  const totalLen = lengths.reduce((sum, l) => sum + l, 0);
  if (segs.length === 0 || totalLen <= 0.1) {
    const s = segs[0] || { x1: 0, y1: 0, x2: 0, y2: 0 };
    return { x: Math.round(s.x1), y: Math.round(s.y1), isHorz: true, totalLen: 0 };
  }
  const target = Math.max(0, Math.min(totalLen, fromEnd ? totalLen - distFromEdge : distFromEdge));
  let acc = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const len = lengths[i];
    if (acc + len >= target || i === segs.length - 1) {
      const t = len > 0.001 ? Math.max(0, Math.min(1, (target - acc) / len)) : 0;
      return {
        x: Math.round(s.x1 + (s.x2 - s.x1) * t),
        y: Math.round(s.y1 + (s.y2 - s.y1) * t),
        isHorz: Math.abs(s.y2 - s.y1) < Math.abs(s.x2 - s.x1),
        totalLen,
      };
    }
    acc += len;
  }
  const last = segs[segs.length - 1];
  return {
    x: Math.round(last.x2),
    y: Math.round(last.y2),
    isHorz: Math.abs(last.y2 - last.y1) < Math.abs(last.x2 - last.x1),
    totalLen,
  };
}

/** Place a compact role micro-label hugging either the source or target end of the edge. */
function pickEndLabelPosition(
  segs: OrthoSeg[],
  labelText: string,
  fromEnd: boolean,
  hasOppositeEndLabel: boolean,
  nodeBoxes: RectBox[],
  placedLabels: RectBox[]
): { x: number; y: number; box: RectBox } {
  const pillW = Math.max(26, Math.min(82, labelText.length * 10 + 12));
  const halfW = pillW / 2;
  const halfH = 8.5;

  const probe = pointAlongSegments(segs, 18, fromEnd);
  const totalLen = probe.totalLen;
  const maxDist = Math.max(12, totalLen * (hasOppositeEndLabel ? 0.42 : 0.7));
  const prefDist = probe.isHorz ? halfW + 18 : 24;
  const candidates = [
    Math.min(maxDist, prefDist),
    Math.min(maxDist, prefDist + 14),
    Math.min(maxDist, Math.max(12, prefDist - 6)),
    Math.min(maxDist, prefDist + 28),
  ];

  let best: { x: number; y: number; box: RectBox; cost: number } | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const pt = pointAlongSegments(segs, candidates[i], fromEnd);
    const box: RectBox = {
      x1: pt.x - halfW - 2,
      y1: pt.y - halfH - 2,
      x2: pt.x + halfW + 2,
      y2: pt.y + halfH + 2,
    };
    let cost = i * 8;
    for (const nb of nodeBoxes) {
      if (rectsOverlap(box, nb)) cost += 350;
    }
    for (const lb of placedLabels) {
      if (rectsOverlap(box, lb)) cost += 260;
    }
    if (!best || cost < best.cost) {
      best = { x: pt.x, y: pt.y, box, cost };
    }
    if (cost === 0) return { x: pt.x, y: pt.y, box };
  }
  return best
    ? { x: best.x, y: best.y, box: best.box }
    : { x: probe.x, y: probe.y, box: { x1: 0, y1: 0, x2: 0, y2: 0 } };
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
  h: number,
  edgeOverrides: Record<string, GraphEdgeRouteOverride> = {}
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

  // Process manually overridden edges first so auto-routed edges dodge user-adjusted rails,
  // then shortest edges first so nearby pairs keep crisp direct lines.
  const sortedEdges = [...edges]
    .filter((e) => positions[e.sourceId] && positions[e.targetId])
    .sort((e1, e2) => {
      const ov1 = edgeOverrides[e1.id] ? 0 : 1;
      const ov2 = edgeOverrides[e2.id] ? 0 : 1;
      if (ov1 !== ov2) return ov1 - ov2;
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
  const chosenShapes = new Map<
    string,
    { shape: RouteShape; sideA: NodeSide; sideB: NodeSide; railCoord?: number; isCustom: boolean }
  >();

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
    const ov = edgeOverrides[edge.id];

    if (ov && (ov.waypoints?.length || ov.shape || ov.sideA || ov.sideB || ov.railCoord !== undefined)) {
      const fallbackShape: RouteShape = Math.abs(dx) >= Math.abs(dy) * 0.8 ? 'HZ' : 'VZ';
      const shape: RouteShape = ov.shape || fallbackShape;
      const defaults = getSidePairForShape(dx, dy, shape);
      const sideA: NodeSide = ov.sideA || defaults.sideA;
      const sideB: NodeSide = ov.sideB || defaults.sideB;
      const p1 = getPortPoint(pa, sideA, ov.startOffset || 0, w, h);
      const p2 = getPortPoint(pb, sideB, ov.endOffset || 0, w, h);
      let segs: OrthoSeg[];
      if (ov.waypoints && ov.waypoints.length > 0) {
        const pts = syncWaypointsWithAnchors(ov.waypoints, sideA, p1, sideB, p2);
        segs = pointsToSegments(pts);
      } else {
        segs = buildSegmentsForShape(p1.x, p1.y, p2.x, p2.y, shape, ov.railCoord).segs;
      }
      chosenShapes.set(edge.id, { shape, sideA, sideB, railCoord: ov.railCoord, isCustom: true });
      bumpSide(edge.sourceId, sideA);
      bumpSide(edge.targetId, sideB);
      routedSegs.push(...segs);
      continue;
    }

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
    chosenShapes.set(edge.id, { shape: bestShape, sideA, sideB, isCustom: Boolean(ov) });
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

  const finalAnchors = new Map<
    string,
    { ax?: number; ay?: number; bx?: number; by?: number; startOffset: number; endOffset: number }
  >();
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
      const ov = edgeOverrides[slot.edgeId];
      const explicitOffset = slot.isSource ? ov?.startOffset : ov?.endOffset;
      const offset =
        explicitOffset !== undefined
          ? explicitOffset
          : k <= 1
            ? 0
            : -maxSpan + (2 * maxSpan * idx) / (k - 1);
      const pt = getPortPoint(pos, side, offset, w, h);
      const rec = finalAnchors.get(slot.edgeId) || { startOffset: 0, endOffset: 0 };
      if (slot.isSource) {
        rec.ax = pt.x;
        rec.ay = pt.y;
        rec.startOffset = Math.round(offset);
      } else {
        rec.bx = pt.x;
        rec.by = pt.y;
        rec.endOffset = Math.round(offset);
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
    const ov = edgeOverrides[edge.id];
    let d: string;
    let segs: OrthoSeg[];
    let points: { x: number; y: number }[];
    if (ov?.waypoints && ov.waypoints.length > 0) {
      points = syncWaypointsWithAnchors(
        ov.waypoints,
        meta.sideA,
        { x: anc.ax, y: anc.ay },
        meta.sideB,
        { x: anc.bx, y: anc.by }
      );
      d = buildRoundedPolylinePath(points, 10);
      segs = pointsToSegments(points);
    } else {
      const built = buildSegmentsForShape(
        anc.ax,
        anc.ay,
        anc.bx,
        anc.by,
        meta.shape,
        meta.railCoord
      );
      d = built.d;
      segs = built.segs;
      points = segsToPoints(segs, anc.ax, anc.ay, anc.bx, anc.by);
    }

    let lx = Math.round((anc.ax + anc.bx) / 2);
    let ly = Math.round((anc.ay + anc.by) / 2);
    let centerAvoidBox: RectBox | undefined;
    let sourceLabelPos: { x: number; y: number } | undefined;
    let targetLabelPos: { x: number; y: number } | undefined;

    if (edge.centerLabel) {
      const displayCenter =
        edge.centerLabel.length > 9 ? `${edge.centerLabel.slice(0, 8)}…` : edge.centerLabel;
      const centerPos = pickLabelPosition(
        segs,
        displayCenter,
        allNodeBoxes,
        placedLabels,
        nodeBoxMap.get(edge.sourceId) || null,
        nodeBoxMap.get(edge.targetId) || null
      );
      lx = centerPos.lx;
      ly = centerPos.ly;
      centerAvoidBox = centerPos.box;
      placedLabels.push(centerPos.box);
    }

    if (edge.sourceEndLabel) {
      const sText =
        edge.sourceEndLabel.length > 6 ? `${edge.sourceEndLabel.slice(0, 5)}…` : edge.sourceEndLabel;
      const posA = pickEndLabelPosition(
        segs,
        sText,
        false,
        Boolean(edge.targetEndLabel),
        allNodeBoxes,
        placedLabels
      );
      sourceLabelPos = { x: posA.x, y: posA.y };
      placedLabels.push(posA.box);
    }

    if (edge.targetEndLabel) {
      const tText =
        edge.targetEndLabel.length > 6 ? `${edge.targetEndLabel.slice(0, 5)}…` : edge.targetEndLabel;
      const posB = pickEndLabelPosition(
        segs,
        tText,
        true,
        Boolean(edge.sourceEndLabel),
        allNodeBoxes,
        placedLabels
      );
      targetLabelPos = { x: posB.x, y: posB.y };
      placedLabels.push(posB.box);
    }

    const handles = buildHandlesForEdge(segs, meta.shape, meta.sideA, meta.sideB, centerAvoidBox);

    routes.set(edge.id, {
      ax: anc.ax,
      ay: anc.ay,
      bx: anc.bx,
      by: anc.by,
      lx,
      ly,
      shape: meta.shape,
      sideA: meta.sideA,
      sideB: meta.sideB,
      startOffset: anc.startOffset,
      endOffset: anc.endOffset,
      railCoord: meta.railCoord,
      points,
      isCustom: meta.isCustom,
      handles,
      sourceLabelPos,
      targetLabelPos,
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
  const [edgeStyle, setEdgeStyle] = useState<GraphEdgeStyle>('ortho');
  const [mergeEquivalent, setMergeEquivalent] = useState(false);
  const [showClusters, setShowClusters] = useState(true);
  const [quietLabels, setQuietLabels] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [isolatedTrayOpen, setIsolatedTrayOpen] = useState(true);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [edgeOverrides, setEdgeOverrides] = useState<Record<string, GraphEdgeRouteOverride>>({});
  const [hasCustomPos, setHasCustomPos] = useState(false);

  const [layoutStore, setLayoutStore] = useState<BookGraphLayoutStore>({ snapshots: [] });
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [snapshotMenuOpen, setSnapshotMenuOpen] = useState(false);
  const [newSnapshotName, setNewSnapshotName] = useState('');
  const [renamingSnapshotId, setRenamingSnapshotId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteSnapshotId, setConfirmDeleteSnapshotId] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [zoom, setZoom] = useState(0.95);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [composerDraft, setComposerDraft] = useState<EntityComposerDraft | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const snapshotMenuRef = useRef<HTMLDivElement>(null);
  const viewMenuRef = useRef<HTMLDivElement>(null);
  const skipNextAutoLayoutRef = useRef(false);
  const initializedBookRef = useRef<string | null>(null);
  const dirtyInSessionRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const savedFlashTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{
    kind: 'pan' | 'node' | 'edge-rail' | 'edge-port';
    nodeId?: string;
    edgeId?: string;
    railAxis?: 'x' | 'y';
    railShape?: GraphEdgeRouteShape;
    railSegIdx?: number;
    railOrigPts?: { x: number; y: number }[];
    railOrigSideA?: NodeSide;
    railOrigSideB?: NodeSide;
    railOrigStartOffset?: number;
    railOrigEndOffset?: number;
    railSourceId?: string;
    railTargetId?: string;
    portEnd?: 'source' | 'target';
    portNodeId?: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToastMessage(msg);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMessage(null);
    }, 2200);
  }, []);

  const flashSaved = useCallback(() => {
    if (savedFlashTimerRef.current !== null) window.clearTimeout(savedFlashTimerRef.current);
    setJustSaved(true);
    savedFlashTimerRef.current = window.setTimeout(() => {
      savedFlashTimerRef.current = null;
      setJustSaved(false);
    }, 1600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (savedFlashTimerRef.current !== null) window.clearTimeout(savedFlashTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!snapshotMenuOpen && !viewMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (snapshotMenuOpen && snapshotMenuRef.current && !snapshotMenuRef.current.contains(ev.target as Node)) {
        setSnapshotMenuOpen(false);
        setRenamingSnapshotId(null);
        setConfirmDeleteSnapshotId(null);
      }
      if (viewMenuOpen && viewMenuRef.current && !viewMenuRef.current.contains(ev.target as Node)) {
        setViewMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setSnapshotMenuOpen(false);
        setViewMenuOpen(false);
        setRenamingSnapshotId(null);
        setConfirmDeleteSnapshotId(null);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [snapshotMenuOpen, viewMenuOpen]);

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
    // Convention: on `fromId`'s card, `{ target: toId, type }` means "`fromId` 是 `toId` 的 `type`",
    // so `type` strictly describes `fromId`'s role and hugs `fromId`'s end of the edge.
    const edgePairMap = new Map<
      string,
      {
        aId: string;
        bId: string;
        dirAB: boolean;
        dirBA: boolean;
        rolesOnA: Set<string>;
        rolesOnB: Set<string>;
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
            rolesOnA: new Set(),
            rolesOnB: new Set(),
            types: new Set(),
            notes: [],
          });
        }
        const entry = edgePairMap.get(pairKey)!;
        if (sourceId === aId) {
          entry.dirAB = true;
          entry.rolesOnA.add(relType);
        } else {
          entry.dirBA = true;
          entry.rolesOnB.add(relType);
        }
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
      const bidirectional = entry.dirAB && entry.dirBA;
      // Always orient unidirectional edges from real author card -> real target card
      const flip = !bidirectional && entry.dirBA && !entry.dirAB;
      const sourceId = flip ? entry.bId : entry.aId;
      const targetId = flip ? entry.aId : entry.bId;
      const rolesOnSource = Array.from(flip ? entry.rolesOnB : entry.rolesOnA);
      const rolesOnTarget = Array.from(flip ? entry.rolesOnA : entry.rolesOnB);

      const isEquivalence = types.length > 0 && types.every((t) => isEquivalenceRelationType(t));
      const directionalSrc = rolesOnSource.filter(
        (t) =>
          !isEquivalenceRelationType(t) &&
          !isSymmetricRelationType(t) &&
          !isCombinedPairRelationType(t)
      );
      const directionalTgt = rolesOnTarget.filter(
        (t) =>
          !isEquivalenceRelationType(t) &&
          !isSymmetricRelationType(t) &&
          !isCombinedPairRelationType(t)
      );
      const sharedCenterTypes = types.filter(
        (t) =>
          isEquivalenceRelationType(t) ||
          isSymmetricRelationType(t) ||
          isCombinedPairRelationType(t)
      );

      let sourceEndLabel: string | undefined;
      let targetEndLabel: string | undefined;
      let sourceEndInferred = false;
      let targetEndInferred = false;
      let centerLabel: string | undefined;

      if (isEquivalence) {
        centerLabel = `≡ ${types[0] || '同一人物'}`;
      } else if (directionalSrc.length > 0 || directionalTgt.length > 0) {
        sourceEndLabel =
          directionalSrc.length > 0 ? directionalSrc.slice(0, 2).join('/') : undefined;
        targetEndLabel =
          directionalTgt.length > 0 ? directionalTgt.slice(0, 2).join('/') : undefined;

        // Auto-pair asymmetric bidirectional roles when only one card recorded a directional type
        if (!sourceEndLabel && directionalTgt.length > 0) {
          const inferred = inferInverseRelationType(directionalTgt[0]);
          if (inferred) {
            sourceEndLabel = inferred;
            sourceEndInferred = true;
          }
        } else if (!targetEndLabel && directionalSrc.length > 0) {
          const inferred = inferInverseRelationType(directionalSrc[0]);
          if (inferred) {
            targetEndLabel = inferred;
            targetEndInferred = true;
          }
        }

        if (sharedCenterTypes.length > 0) {
          centerLabel =
            sharedCenterTypes.slice(0, 2).join(' / ') +
            (sharedCenterTypes.length > 2 ? '…' : '');
        }
      } else {
        centerLabel = types.slice(0, 2).join(' / ') + (types.length > 2 ? '…' : '');
      }

      const sentenceSet = new Set<string>();
      for (const n of entry.notes) {
        sentenceSet.add(formatRelationSentence(n.fromName, n.toName, n.type));
      }

      edges.push({
        id: pairKey,
        sourceId,
        targetId,
        label: types.slice(0, 2).join(' / ') + (types.length > 2 ? '…' : ''),
        sourceEndLabel,
        targetEndLabel,
        sourceEndInferred,
        targetEndInferred,
        centerLabel,
        isEquivalence,
        types,
        notes: entry.notes,
        summarySentences: Array.from(sentenceSet),
        bidirectional,
        color: isEquivalence ? '#64748B' : RELATION_TONE_META[tone].color,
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

  // Apply relation filter, isolated toggle, and optional equivalence stacked-card merging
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

    if (!mergeEquivalent) {
      return { nodes: filteredNodes, edges: finalEdges };
    }

    const equivEdges = finalEdges.filter((e) => e.isEquivalence);
    if (equivEdges.length === 0) {
      return { nodes: filteredNodes, edges: finalEdges };
    }

    // Union-Find over equivalence edges
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      let root = x;
      while (parent.has(root) && parent.get(root) !== root) {
        root = parent.get(root)!;
      }
      let cur = x;
      while (cur !== root) {
        const next = parent.get(cur) || root;
        parent.set(cur, root);
        cur = next;
      }
      return root;
    };
    const union = (a: string, b: string) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(rb, ra);
    };
    for (const n of filteredNodes) parent.set(n.id, n.id);
    for (const e of equivEdges) union(e.sourceId, e.targetId);

    const groups = new Map<string, GraphNode[]>();
    for (const n of filteredNodes) {
      const root = find(n.id);
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root)!.push(n);
    }

    const sourceRank = (s: GraphNode['source']) => (s === 'user' ? 3 : s === 'builtin' ? 2 : 1);
    const repByNodeId = new Map<string, string>();
    const mergedNodes: GraphNode[] = [];
    const nodeMap = new Map<string, GraphNode>();

    for (const members of groups.values()) {
      const sorted = [...members].sort(
        (a, b) =>
          sourceRank(b.source) - sourceRank(a.source) ||
          b.degree - a.degree ||
          a.name.localeCompare(b.name, 'zh-CN')
      );
      const rep = sorted[0];
      const others = sorted.slice(1);
      for (const m of sorted) repByNodeId.set(m.id, rep.id);
      const aliasSet = new Set<string>(rep.aliasNames);
      for (const o of others) {
        if (o.name && o.name !== rep.name) aliasSet.add(o.name);
        for (const a of o.aliasNames) {
          if (a && a !== rep.name) aliasSet.add(a);
        }
      }
      const cloned: GraphNode = {
        ...rep,
        aliasNames: Array.from(aliasSet),
        degree: 0,
        ...(others.length > 0 ? { mergedMembers: others } : {}),
      };
      mergedNodes.push(cloned);
      nodeMap.set(cloned.id, cloned);
    }

    // Remap and coalesce parallel edges
    type MergedEdgeAcc = {
      sourceId: string;
      targetId: string;
      types: Set<string>;
      notes: GraphEdge['notes'];
      sentences: Set<string>;
      bidirectional: boolean;
      srcLabels: Set<string>;
      tgtLabels: Set<string>;
      srcInferred: boolean;
      tgtInferred: boolean;
      centerLabels: Set<string>;
      color: string;
      categoryKey: RelationTone;
    };
    const mergedEdgeMap = new Map<string, MergedEdgeAcc>();

    for (const e of finalEdges) {
      if (e.isEquivalence) continue;
      const ra = repByNodeId.get(e.sourceId) || e.sourceId;
      const rb = repByNodeId.get(e.targetId) || e.targetId;
      if (ra === rb) continue;
      const swapped = ra > rb;
      const sId = swapped ? rb : ra;
      const tId = swapped ? ra : rb;
      const key = `${sId}__${tId}`;
      const existing = mergedEdgeMap.get(key);
      const eSrcLbl = swapped ? e.targetEndLabel : e.sourceEndLabel;
      const eTgtLbl = swapped ? e.sourceEndLabel : e.targetEndLabel;
      const eSrcInf = swapped ? Boolean(e.targetEndInferred) : Boolean(e.sourceEndInferred);
      const eTgtInf = swapped ? Boolean(e.sourceEndInferred) : Boolean(e.targetEndInferred);

      if (!existing) {
        mergedEdgeMap.set(key, {
          sourceId: sId,
          targetId: tId,
          types: new Set(e.types),
          notes: [...e.notes],
          sentences: new Set(e.summarySentences),
          bidirectional: e.bidirectional,
          srcLabels: new Set(eSrcLbl ? [eSrcLbl] : []),
          tgtLabels: new Set(eTgtLbl ? [eTgtLbl] : []),
          srcInferred: eSrcInf,
          tgtInferred: eTgtInf,
          centerLabels: new Set(e.centerLabel ? [e.centerLabel] : []),
          color: e.color,
          categoryKey: e.categoryKey,
        });
      } else {
        e.types.forEach((t) => existing.types.add(t));
        existing.notes.push(...e.notes);
        e.summarySentences.forEach((s) => existing.sentences.add(s));
        existing.bidirectional = existing.bidirectional || e.bidirectional;
        if (eSrcLbl) {
          if (!eSrcInf || existing.srcLabels.size === 0) {
            if (!eSrcInf && existing.srcInferred) existing.srcLabels.clear();
            existing.srcLabels.add(eSrcLbl);
            existing.srcInferred = existing.srcInferred && eSrcInf;
          }
        }
        if (eTgtLbl) {
          if (!eTgtInf || existing.tgtLabels.size === 0) {
            if (!eTgtInf && existing.tgtInferred) existing.tgtLabels.clear();
            existing.tgtLabels.add(eTgtLbl);
            existing.tgtInferred = existing.tgtInferred && eTgtInf;
          }
        }
        if (e.centerLabel) existing.centerLabels.add(e.centerLabel);
      }
    }

    const mergedEdges: GraphEdge[] = Array.from(mergedEdgeMap.entries()).map(([id, acc]) => {
      const types = Array.from(acc.types);
      const srcArr = Array.from(acc.srcLabels);
      const tgtArr = Array.from(acc.tgtLabels);
      const centerArr = Array.from(acc.centerLabels);
      return {
        id,
        sourceId: acc.sourceId,
        targetId: acc.targetId,
        label: types.slice(0, 2).join(' / ') + (types.length > 2 ? '…' : ''),
        sourceEndLabel: srcArr.length > 0 ? srcArr.slice(0, 2).join('/') : undefined,
        targetEndLabel: tgtArr.length > 0 ? tgtArr.slice(0, 2).join('/') : undefined,
        sourceEndInferred: acc.srcInferred && srcArr.length > 0,
        targetEndInferred: acc.tgtInferred && tgtArr.length > 0,
        centerLabel: centerArr.length > 0 ? centerArr.slice(0, 2).join(' / ') : undefined,
        isEquivalence: false,
        types,
        notes: acc.notes,
        summarySentences: Array.from(acc.sentences),
        bidirectional: acc.bidirectional,
        color: acc.color,
        categoryKey: acc.categoryKey,
        curveIndex: 0,
        curveTotal: 1,
      };
    });

    for (const e of mergedEdges) {
      const a = nodeMap.get(e.sourceId);
      const b = nodeMap.get(e.targetId);
      if (a) a.degree += 1;
      if (b) b.degree += 1;
    }

    return { nodes: mergedNodes, edges: mergedEdges };
  }, [rawGraph, relationFilter, showIsolated, mergeEquivalent]);

  const equivalenceEdgeCount = useMemo(
    () => rawGraph.edges.filter((e) => e.isEquivalence).length,
    [rawGraph.edges]
  );

  const isolatedNodes = useMemo(
    () => rawGraph.nodes.filter((n) => n.degree === 0),
    [rawGraph.nodes]
  );

  // Compute / restore node positions whenever book or layout changes
  const computeLayout = useCallback(
    (mode: LayoutMode, nodes: GraphNode[], edges: GraphEdge[], hubId?: string | null) => {
      if (mode === 'circle') return computeCircleLayout(nodes);
      if (mode === 'radial') return computeRadialLayout(nodes, edges, hubId);
      if (mode === 'genealogy') return computeGenealogyLayout(nodes, edges);
      return computeForceLayout(nodes, edges);
    },
    []
  );

  const activeSnapshot = useMemo(
    () =>
      layoutStore.activeSnapshotId
        ? layoutStore.snapshots.find((s) => s.id === layoutStore.activeSnapshotId) || null
        : null,
    [layoutStore]
  );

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

  const applySavedState = useCallback(
    (
      state: GraphLayoutState,
      options: {
        currentMode: LayoutMode;
        currentFilter: string;
        currentIsolated: boolean;
        currentGhost: boolean;
        shouldFitIfNoSaved?: boolean;
      }
    ) => {
      const modeChanged = state.layoutMode !== options.currentMode;
      if (modeChanged) {
        skipNextAutoLayoutRef.current = true;
      }
      setLayoutMode(state.layoutMode);
      setRelationFilter(state.relationFilter);
      setShowIsolated(state.showIsolated);
      setShowGhostNodes(state.showGhostNodes);
      if (state.edgeStyle) setEdgeStyle(state.edgeStyle);
      if (typeof state.mergeEquivalent === 'boolean') setMergeEquivalent(state.mergeEquivalent);
      if (typeof state.showClusters === 'boolean') setShowClusters(state.showClusters);
      if (typeof state.quietLabels === 'boolean') setQuietLabels(state.quietLabels);
      setEdgeOverrides(sanitizeEdgeOverrides(state.edgeOverrides));

      const savedPos = state.positions || {};
      const hasAnySaved = Object.keys(savedPos).length > 0;
      if (hasAnySaved) {
        const missingNodes = rawGraph.nodes.filter((n) => !savedPos[n.id]);
        const merged = placeMissingNodesAroundExisting(
          savedPos,
          rawGraph.nodes,
          missingNodes,
          NODE_W,
          NODE_H
        );
        setPositions(merged);
        setZoom(state.zoom);
        setPan(state.pan);
        setHasCustomPos(true);
      } else {
        const autoPos = computeLayout(
          state.layoutMode,
          rawGraph.nodes,
          rawGraph.edges,
          selectedNodeId
        );
        setPositions(autoPos);
        setHasCustomPos(false);
        if (options.shouldFitIfNoSaved) {
          requestAnimationFrame(() => fitToViewport(autoPos, rawGraph.nodes));
        }
      }
      dirtyInSessionRef.current = false;
      setHasUnsavedChanges(false);
    },
    [computeLayout, fitToViewport, rawGraph.edges, rawGraph.nodes, selectedNodeId]
  );

  // Initialize book layout store & restore active snapshot / working layout when switching book
  useEffect(() => {
    if (!activeBook) return;
    if (initializedBookRef.current === activeBook.id) return;
    initializedBookRef.current = activeBook.id;

    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setHoveredNodeId(null);
    setSearchQuery('');
    setSnapshotMenuOpen(false);
    setRenamingSnapshotId(null);
    setConfirmDeleteSnapshotId(null);
    dirtyInSessionRef.current = false;
    setHasUnsavedChanges(false);

    const store = loadBookGraphLayoutStore(activeBook.id);
    setLayoutStore(store);

    const initialSnap = store.activeSnapshotId
      ? store.snapshots.find((s) => s.id === store.activeSnapshotId)
      : undefined;
    const stateToRestore = initialSnap || store.workingLayout;

    if (stateToRestore && Object.keys(stateToRestore.positions).length > 0) {
      applySavedState(stateToRestore, {
        currentMode: layoutMode,
        currentFilter: relationFilter,
        currentIsolated: showIsolated,
        currentGhost: showGhostNodes,
      });
    } else {
      if (layoutMode !== 'force') {
        skipNextAutoLayoutRef.current = true;
      }
      setLayoutMode('force');
      setRelationFilter('all');
      setShowIsolated(true);
      setShowGhostNodes(true);
      setEdgeOverrides({});
      const autoPos = computeLayout('force', rawGraph.nodes, rawGraph.edges, null);
      setPositions(autoPos);
      setHasCustomPos(false);
      requestAnimationFrame(() => fitToViewport(autoPos, visibleGraph.nodes));
    }

    // Hydrate from portable Tauri desktop storage if newer data exists
    const targetBookId = activeBook.id;
    void hydrateBookGraphLayoutStoreFromDesktop(targetBookId).then((diskStore) => {
      if (!diskStore || initializedBookRef.current !== targetBookId) return;
      if (dirtyInSessionRef.current) return;
      setLayoutStore(diskStore);
      const snap = diskStore.activeSnapshotId
        ? diskStore.snapshots.find((s) => s.id === diskStore.activeSnapshotId)
        : undefined;
      const restore = snap || diskStore.workingLayout;
      if (restore && Object.keys(restore.positions).length > 0) {
        applySavedState(restore, {
          currentMode: layoutMode,
          currentFilter: relationFilter,
          currentIsolated: showIsolated,
          currentGhost: showGhostNodes,
        });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBook?.id]);

  // Recompute auto layout ONLY when the user explicitly switches layout mode (force/circle/radial).
  // Toggling visibility filters (showIsolated / showGhostNodes / relationFilter) preserves all saved positions & edge routes!
  const isFirstAutoEffectRef = useRef(true);
  useEffect(() => {
    if (isFirstAutoEffectRef.current) {
      isFirstAutoEffectRef.current = false;
      return;
    }
    if (skipNextAutoLayoutRef.current) {
      skipNextAutoLayoutRef.current = false;
      return;
    }
    if (!activeBook) return;
    const autoPos = computeLayout(layoutMode, visibleGraph.nodes, visibleGraph.edges, selectedNodeId);
    setPositions(autoPos);
    setEdgeOverrides({});
    setHasCustomPos(false);
    dirtyInSessionRef.current = true;
    setHasUnsavedChanges(true);
    const raf = requestAnimationFrame(() => {
      fitToViewport(autoPos, visibleGraph.nodes);
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutMode]);

  // Place newly revealed or added nodes around the saved cluster WITHOUT scrambling existing positions
  useEffect(() => {
    if (visibleGraph.nodes.length === 0) return;
    setPositions((prev) => {
      const missing = visibleGraph.nodes.filter((n) => !prev[n.id]);
      if (missing.length === 0) return prev;
      if (Object.keys(prev).length === 0) {
        return computeLayout(layoutMode, visibleGraph.nodes, visibleGraph.edges, selectedNodeId);
      }
      return placeMissingNodesAroundExisting(prev, visibleGraph.nodes, missing, NODE_W, NODE_H);
    });
  }, [visibleGraph.nodes, visibleGraph.edges, layoutMode, computeLayout, selectedNodeId]);

  const buildCurrentLayoutState = useCallback((): GraphLayoutState => {
    const cleanOverrides = sanitizeEdgeOverrides(edgeOverrides);
    return {
      layoutMode,
      relationFilter,
      showIsolated,
      showGhostNodes,
      edgeStyle,
      mergeEquivalent,
      showClusters,
      quietLabels,
      zoom: Number(zoom.toFixed(2)),
      pan: { x: Math.round(pan.x), y: Math.round(pan.y) },
      positions: roundPositions(positions),
      ...(Object.keys(cleanOverrides).length > 0 ? { edgeOverrides: cleanOverrides } : {}),
      updatedAt: Date.now(),
    };
  }, [
    edgeOverrides,
    edgeStyle,
    layoutMode,
    mergeEquivalent,
    pan.x,
    pan.y,
    positions,
    quietLabels,
    relationFilter,
    showClusters,
    showGhostNodes,
    showIsolated,
    zoom,
  ]);

  const persistStore = useCallback(
    (next: BookGraphLayoutStore) => {
      if (!activeBook) return;
      setLayoutStore(next);
      saveBookGraphLayoutStore(activeBook.id, next);
    },
    [activeBook]
  );

  const handleSaveCurrentLayout = useCallback(() => {
    if (!activeBook) return;
    const state = buildCurrentLayoutState();
    if (activeSnapshot) {
      const updatedSnapshots = layoutStore.snapshots.map((s) =>
        s.id === activeSnapshot.id
          ? {
              ...s,
              ...state,
              nodeCount: visibleGraph.nodes.length,
            }
          : s
      );
      persistStore({
        workingLayout: state,
        activeSnapshotId: activeSnapshot.id,
        snapshots: updatedSnapshots,
      });
      showToast(`已保存到快照「${activeSnapshot.name}」`);
    } else {
      persistStore({
        workingLayout: state,
        activeSnapshotId: null,
        snapshots: layoutStore.snapshots,
      });
      showToast('已保存当前布局');
    }
    dirtyInSessionRef.current = false;
    setHasUnsavedChanges(false);
    setHasCustomPos(true);
    flashSaved();
  }, [
    activeBook,
    activeSnapshot,
    buildCurrentLayoutState,
    flashSaved,
    layoutStore.snapshots,
    persistStore,
    showToast,
    visibleGraph.nodes.length,
  ]);

  const handleCreateSnapshot = useCallback(
    (rawName?: string) => {
      if (!activeBook) return;
      const trimmed = (rawName ?? newSnapshotName).trim();
      const name = (trimmed || buildNextSnapshotName(layoutStore.snapshots, layoutMode)).slice(0, 48);
      const state = buildCurrentLayoutState();
      const newSnap: GraphLayoutSnapshot = {
        ...state,
        id: createSnapshotId(),
        name,
        createdAt: state.updatedAt,
        nodeCount: visibleGraph.nodes.length,
      };
      const nextSnapshots = [newSnap, ...layoutStore.snapshots].slice(0, 30);
      persistStore({
        workingLayout: state,
        activeSnapshotId: newSnap.id,
        snapshots: nextSnapshots,
      });
      setNewSnapshotName('');
      dirtyInSessionRef.current = false;
      setHasUnsavedChanges(false);
      setHasCustomPos(true);
      flashSaved();
      showToast(`已创建快照「${newSnap.name}」`);
    },
    [
      activeBook,
      buildCurrentLayoutState,
      flashSaved,
      layoutMode,
      layoutStore.snapshots,
      newSnapshotName,
      persistStore,
      showToast,
      visibleGraph.nodes.length,
    ]
  );

  const handleLoadSnapshot = useCallback(
    (snap: GraphLayoutSnapshot) => {
      if (!activeBook) return;
      applySavedState(snap, {
        currentMode: layoutMode,
        currentFilter: relationFilter,
        currentIsolated: showIsolated,
        currentGhost: showGhostNodes,
      });
      persistStore({
        ...layoutStore,
        workingLayout: {
          layoutMode: snap.layoutMode,
          relationFilter: snap.relationFilter,
          showIsolated: snap.showIsolated,
          showGhostNodes: snap.showGhostNodes,
          ...(snap.edgeStyle ? { edgeStyle: snap.edgeStyle } : {}),
          ...(typeof snap.mergeEquivalent === 'boolean' ? { mergeEquivalent: snap.mergeEquivalent } : {}),
          ...(typeof snap.showClusters === 'boolean' ? { showClusters: snap.showClusters } : {}),
          ...(typeof snap.quietLabels === 'boolean' ? { quietLabels: snap.quietLabels } : {}),
          zoom: snap.zoom,
          pan: snap.pan,
          positions: snap.positions,
          ...(snap.edgeOverrides ? { edgeOverrides: snap.edgeOverrides } : {}),
          updatedAt: snap.updatedAt,
        },
        activeSnapshotId: snap.id,
      });
      setConfirmDeleteSnapshotId(null);
      setSnapshotMenuOpen(false);
      showToast(`已切换至快照「${snap.name}」`);
    },
    [
      activeBook,
      applySavedState,
      layoutMode,
      layoutStore,
      persistStore,
      relationFilter,
      showGhostNodes,
      showIsolated,
      showToast,
    ]
  );

  const handleOverwriteSnapshot = useCallback(
    (snap: GraphLayoutSnapshot) => {
      if (!activeBook) return;
      const state = buildCurrentLayoutState();
      const updatedSnapshots = layoutStore.snapshots.map((s) =>
        s.id === snap.id
          ? {
              ...s,
              ...state,
              nodeCount: visibleGraph.nodes.length,
            }
          : s
      );
      persistStore({
        workingLayout: state,
        activeSnapshotId: snap.id,
        snapshots: updatedSnapshots,
      });
      dirtyInSessionRef.current = false;
      setHasUnsavedChanges(false);
      setHasCustomPos(true);
      flashSaved();
      showToast(`已更新快照「${snap.name}」`);
    },
    [
      activeBook,
      buildCurrentLayoutState,
      flashSaved,
      layoutStore.snapshots,
      persistStore,
      showToast,
      visibleGraph.nodes.length,
    ]
  );

  const handleCommitRenameSnapshot = useCallback(
    (snapId: string) => {
      const nextName = renameDraft.trim().slice(0, 48);
      setRenamingSnapshotId(null);
      if (!nextName) return;
      const updatedSnapshots = layoutStore.snapshots.map((s) =>
        s.id === snapId ? { ...s, name: nextName, updatedAt: Date.now() } : s
      );
      persistStore({
        ...layoutStore,
        snapshots: updatedSnapshots,
      });
      showToast(`已重命名为「${nextName}」`);
    },
    [layoutStore, persistStore, renameDraft, showToast]
  );

  const handleDuplicateSnapshot = useCallback(
    (snap: GraphLayoutSnapshot) => {
      const now = Date.now();
      const copy: GraphLayoutSnapshot = {
        ...snap,
        id: createSnapshotId(),
        name: `${snap.name} 副本`.slice(0, 48),
        positions: roundPositions(snap.positions),
        ...(snap.edgeOverrides ? { edgeOverrides: sanitizeEdgeOverrides(snap.edgeOverrides) } : {}),
        createdAt: now,
        updatedAt: now,
      };
      const idx = layoutStore.snapshots.findIndex((s) => s.id === snap.id);
      const nextSnapshots = [...layoutStore.snapshots];
      nextSnapshots.splice(Math.max(0, idx + 1), 0, copy);
      persistStore({
        ...layoutStore,
        snapshots: nextSnapshots.slice(0, 30),
      });
      showToast(`已复制快照「${copy.name}」`);
    },
    [layoutStore, persistStore, showToast]
  );

  const handleDeleteSnapshot = useCallback(
    (snap: GraphLayoutSnapshot) => {
      const nextSnapshots = layoutStore.snapshots.filter((s) => s.id !== snap.id);
      const nextActiveId =
        layoutStore.activeSnapshotId === snap.id ? null : layoutStore.activeSnapshotId;
      persistStore({
        ...layoutStore,
        activeSnapshotId: nextActiveId,
        snapshots: nextSnapshots,
      });
      setConfirmDeleteSnapshotId(null);
      showToast(`已删除快照「${snap.name}」`);
    },
    [layoutStore, persistStore, showToast]
  );

  const handleRelayout = () => {
    if (!activeBook) return;
    const fresh = computeLayout(layoutMode, visibleGraph.nodes, visibleGraph.edges, selectedNodeId);
    setPositions(fresh);
    setEdgeOverrides({});
    setHasCustomPos(false);
    dirtyInSessionRef.current = true;
    setHasUnsavedChanges(true);
    fitToViewport(fresh, visibleGraph.nodes);
    showToast('已重新排布，满意后可点击「保存布局」或存为快照');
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

  const selectedNode = useMemo(() => {
    if (!selectedNodeId) return null;
    return (
      visibleGraph.nodes.find((n) => n.id === selectedNodeId) ||
      rawGraph.nodes.find((n) => n.id === selectedNodeId) ||
      null
    );
  }, [selectedNodeId, visibleGraph.nodes, rawGraph.nodes]);

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? visibleGraph.edges.find((e) => e.id === selectedEdgeId) || null : null),
    [selectedEdgeId, visibleGraph.edges]
  );

  const hoveredEdge = useMemo(
    () => (hoveredEdgeId ? visibleGraph.edges.find((e) => e.id === hoveredEdgeId) || null : null),
    [hoveredEdgeId, visibleGraph.edges]
  );

  const selectedNodeRelations = useMemo(() => {
    if (!selectedNode) return [];
    const out: {
      edgeId: string;
      otherNode: GraphNode;
      types: string[];
      notes: { fromName: string; toName: string; type: string; note: string }[];
      summarySentences: string[];
      isEquivalence: boolean;
      color: string;
    }[] = [];
    for (const e of visibleGraph.edges) {
      if (e.sourceId !== selectedNode.id && e.targetId !== selectedNode.id) continue;
      const otherId = e.sourceId === selectedNode.id ? e.targetId : e.sourceId;
      const otherNode = visibleGraph.nodes.find((n) => n.id === otherId);
      if (!otherNode) continue;
      out.push({
        edgeId: e.id,
        otherNode,
        types: e.types,
        notes: e.notes,
        summarySentences: e.summarySentences,
        isEquivalence: e.isEquivalence,
        color: e.color,
      });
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

  const handleEdgeRailPointerDown = (
    e: React.PointerEvent<SVGGElement>,
    edge: GraphEdge,
    route: EdgeRoute,
    handle: EdgeDragHandle
  ) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    setSelectedEdgeId(edge.id);
    setSelectedNodeId(null);
    viewportRef.current?.setPointerCapture(e.pointerId);
    dragRef.current = {
      kind: 'edge-rail',
      edgeId: edge.id,
      railAxis: handle.axis,
      railShape: handle.shape,
      railSegIdx: handle.segIdx,
      railOrigPts: route.points.map((p) => ({ x: p.x, y: p.y })),
      railOrigSideA: route.sideA,
      railOrigSideB: route.sideB,
      railOrigStartOffset: route.startOffset,
      railOrigEndOffset: route.endOffset,
      railSourceId: edge.sourceId,
      railTargetId: edge.targetId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: handle.x,
      origY: handle.y,
      moved: false,
    };
  };

  const handleEdgePortPointerDown = (
    e: React.PointerEvent<SVGCircleElement>,
    edgeId: string,
    portEnd: 'source' | 'target',
    portNodeId: string,
    px: number,
    py: number
  ) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    setSelectedEdgeId(edgeId);
    setSelectedNodeId(null);
    viewportRef.current?.setPointerCapture(e.pointerId);
    dragRef.current = {
      kind: 'edge-port',
      edgeId,
      portEnd,
      portNodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: px,
      origY: py,
      moved: false,
    };
  };

  const handleResetEdgeRoute = useCallback(
    (edgeId: string) => {
      setEdgeOverrides((prev) => {
        if (!(edgeId in prev)) return prev;
        const next = { ...prev };
        delete next[edgeId];
        return next;
      });
      dirtyInSessionRef.current = true;
      setHasUnsavedChanges(true);
      showToast('已恢复该连线自动路由');
    },
    [showToast]
  );

  const handleSetEdgeShape = useCallback(
    (edge: GraphEdge, shape: GraphEdgeRouteShape) => {
      const pa = positions[edge.sourceId];
      const pb = positions[edge.targetId];
      if (!pa || !pb) return;
      const defaults = getSidePairForShape(pb.x - pa.x, pb.y - pa.y, shape);
      setEdgeOverrides((prev) => {
        const cur = prev[edge.id] || {};
        return {
          ...prev,
          [edge.id]: {
            shape,
            sideA: defaults.sideA,
            sideB: defaults.sideB,
            ...(cur.startOffset !== undefined ? { startOffset: cur.startOffset } : {}),
            ...(cur.endOffset !== undefined ? { endOffset: cur.endOffset } : {}),
          },
        };
      });
      dirtyInSessionRef.current = true;
      setHasUnsavedChanges(true);
    },
    [positions]
  );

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
    } else if (
      drag.kind === 'edge-rail' &&
      drag.edgeId &&
      drag.railAxis &&
      drag.railShape &&
      drag.railOrigPts &&
      drag.railSegIdx !== undefined &&
      drag.railSourceId &&
      drag.railTargetId &&
      drag.railOrigSideA &&
      drag.railOrigSideB
    ) {
      const posA = positions[drag.railSourceId];
      const posB = positions[drag.railTargetId];
      if (!posA || !posB) return;
      const newCoord = Math.round(
        drag.railAxis === 'x' ? drag.origX + dx / zoom : drag.origY + dy / zoom
      );
      const result = dragOrthogonalSegment({
        origPts: drag.railOrigPts,
        origSegIdx: drag.railSegIdx,
        dragAxis: drag.railAxis,
        newCoord,
        posA,
        posB,
        origSideA: drag.railOrigSideA,
        origSideB: drag.railOrigSideB,
        origStartOffset: drag.railOrigStartOffset ?? 0,
        origEndOffset: drag.railOrigEndOffset ?? 0,
        w: NODE_W,
        h: NODE_H,
      });
      setEdgeOverrides((prev) => ({
        ...prev,
        [drag.edgeId!]: {
          shape: drag.railShape,
          sideA: result.sideA,
          sideB: result.sideB,
          startOffset: result.startOffset,
          endOffset: result.endOffset,
          waypoints: result.waypoints,
        },
      }));
    } else if (drag.kind === 'edge-port' && drag.edgeId && drag.portEnd && drag.portNodeId) {
      const nodePos = positions[drag.portNodeId];
      if (!nodePos) return;
      const wx = drag.origX + dx / zoom;
      const wy = drag.origY + dy / zoom;
      const snapped = snapWorldPointToCardSide(wx, wy, nodePos, NODE_W, NODE_H);
      const newPt = getPortPoint(nodePos, snapped.side, snapped.offset, NODE_W, NODE_H);
      setEdgeOverrides((prev) => {
        const cur = prev[drag.edgeId!] || {};
        const isSource = drag.portEnd === 'source';
        const prevSide = isSource ? cur.sideA : cur.sideB;
        const sideChangedOrient =
          prevSide !== undefined &&
          (prevSide === 'left' || prevSide === 'right') !==
            (snapped.side === 'left' || snapped.side === 'right');

        let nextWaypoints = cur.waypoints ? cur.waypoints.map((p) => ({ ...p })) : undefined;
        if (nextWaypoints && nextWaypoints.length > 0 && sideChangedOrient) {
          // Preserve the user's far rails by inserting an orthogonal corner next to the new port side
          const newHorz = snapped.side === 'left' || snapped.side === 'right';
          if (isSource) {
            const first = nextWaypoints[0];
            nextWaypoints = [
              newHorz ? { x: first.x, y: newPt.y } : { x: newPt.x, y: first.y },
              ...nextWaypoints,
            ];
          } else {
            const last = nextWaypoints[nextWaypoints.length - 1];
            nextWaypoints = [
              ...nextWaypoints,
              newHorz ? { x: last.x, y: newPt.y } : { x: newPt.x, y: last.y },
            ];
          }
          nextWaypoints = cleanOrthogonalPoints(nextWaypoints);
        }

        return {
          ...prev,
          [drag.edgeId!]: isSource
            ? {
                ...cur,
                sideA: snapped.side,
                startOffset: snapped.offset,
                ...(nextWaypoints ? { waypoints: nextWaypoints } : {}),
              }
            : {
                ...cur,
                sideB: snapped.side,
                endOffset: snapped.offset,
                ...(nextWaypoints ? { waypoints: nextWaypoints } : {}),
              },
        };
      });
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
        dirtyInSessionRef.current = true;
        setHasUnsavedChanges(true);
      } else {
        setSelectedNodeId((prev) => (prev === drag.nodeId ? null : drag.nodeId!));
        setSelectedEdgeId(null);
      }
    } else if (drag.kind === 'edge-rail' || drag.kind === 'edge-port') {
      if (drag.moved && activeBook) {
        dirtyInSessionRef.current = true;
        setHasUnsavedChanges(true);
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

  const clusterHulls = useMemo(
    () =>
      showClusters
        ? computeClusterHulls(visibleGraph.nodes, visibleGraph.edges, positions, NODE_W, NODE_H)
        : [],
    [showClusters, visibleGraph.nodes, visibleGraph.edges, positions]
  );

  const edgeRoutes = useMemo(
    () =>
      edgeStyle === 'curve'
        ? computeCurveEdgeRoutes(visibleGraph.edges, positions, NODE_W, NODE_H, edgeOverrides)
        : computeOrthogonalEdgeRoutes(visibleGraph.edges, positions, NODE_W, NODE_H, edgeOverrides),
    [edgeStyle, visibleGraph.edges, positions, edgeOverrides]
  );

  const orthoCrossings = useMemo(
    () =>
      edgeStyle === 'ortho'
        ? computeOrthoCrossings(visibleGraph.edges, edgeRoutes)
        : new Map<string, CrossingGap[]>(),
    [edgeStyle, visibleGraph.edges, edgeRoutes]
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

    const renderEndPillSvg = (
      x: number,
      y: number,
      raw: string,
      color: string,
      inferred?: boolean
    ) => {
      const txt = raw.length > 6 ? `${raw.slice(0, 5)}…` : raw;
      const pw = Math.max(26, Math.min(78, txt.length * 10 + 12));
      const dashAttr = inferred ? ' stroke-dasharray="2.5 2"' : '';
      const op = inferred ? '0.45' : '0.6';
      const fw = inferred ? '500' : '600';
      return `<rect x="${x - pw / 2}" y="${y - 8.5}" width="${pw}" height="17" rx="5" fill="#ffffff" stroke="${color}" stroke-opacity="${op}" stroke-width="1"${dashAttr} />
        <text x="${x}" y="${y + 3.2}" text-anchor="middle" font-size="9.5" font-weight="${fw}" fill="${color}" fill-opacity="${inferred ? '0.82' : '1'}" font-family="sans-serif">${esc(txt)}</text>`;
    };

    const edgeSvg = visibleGraph.edges
      .map((e) => {
        const route = edgeRoutes.get(e.id);
        if (!route) return '';
        const gaps = orthoCrossings.get(e.id) || [];
        const gapSvg =
          edgeStyle === 'ortho'
            ? gaps
                .map((g) =>
                  g.overIsHorz
                    ? `<line x1="${g.x - 7}" y1="${g.y}" x2="${g.x + 7}" y2="${g.y}" stroke="#FAFBFD" stroke-width="5.5" stroke-linecap="butt" />`
                    : `<line x1="${g.x}" y1="${g.y - 7}" x2="${g.x}" y2="${g.y + 7}" stroke="#FAFBFD" stroke-width="5.5" stroke-linecap="butt" />`
                )
                .join('\n')
            : '';
        const dash = e.bidirectional || e.isEquivalence ? '' : ' stroke-dasharray="4 3"';
        const lineSvg = e.isEquivalence
          ? `${gapSvg}<path d="${route.d}" fill="none" stroke="${e.color}" stroke-width="4" stroke-opacity="0.65" stroke-linecap="round" stroke-linejoin="round" />
             <path d="${route.d}" fill="none" stroke="#FAFBFD" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />`
          : `${gapSvg}<path d="${route.d}" fill="none" stroke="${e.color}" stroke-width="1.25" stroke-opacity="0.72" stroke-linecap="round" stroke-linejoin="round"${dash} />`;
        const dotsSvg = e.isEquivalence
          ? `<circle cx="${route.ax}" cy="${route.ay}" r="2.6" fill="#ffffff" stroke="${e.color}" stroke-width="1.4" />
             <circle cx="${route.bx}" cy="${route.by}" r="2.6" fill="#ffffff" stroke="${e.color}" stroke-width="1.4" />`
          : `<circle cx="${route.ax}" cy="${route.ay}" r="2.5" fill="#ffffff" stroke="${e.color}" stroke-width="1.25" />
             <circle cx="${route.bx}" cy="${route.by}" r="${e.bidirectional ? 2.5 : 2.3}" fill="${e.bidirectional ? '#ffffff' : e.color}" stroke="${e.color}" stroke-width="1.25" />`;
        const centerSvg = e.centerLabel
          ? (() => {
              const lw = Math.max(42, Math.min(126, e.centerLabel.length * 11 + 14));
              return `<rect x="${route.lx - lw / 2}" y="${route.ly - 9}" width="${lw}" height="18" rx="5" fill="#ffffff" stroke="${e.color}" stroke-opacity="0.45" />
                <text x="${route.lx}" y="${route.ly + 3.5}" text-anchor="middle" font-size="10" fill="${e.color}" font-family="sans-serif">${esc(e.centerLabel)}</text>`;
            })()
          : '';
        const srcEndSvg =
          e.sourceEndLabel && route.sourceLabelPos
            ? renderEndPillSvg(
                route.sourceLabelPos.x,
                route.sourceLabelPos.y,
                e.sourceEndLabel,
                e.color,
                e.sourceEndInferred
              )
            : '';
        const tgtEndSvg =
          e.targetEndLabel && route.targetLabelPos
            ? renderEndPillSvg(
                route.targetLabelPos.x,
                route.targetLabelPos.y,
                e.targetEndLabel,
                e.color,
                e.targetEndInferred
              )
            : '';
        return `${lineSvg}\n${dotsSvg}\n${centerSvg}\n${srcEndSvg}\n${tgtEndSvg}`;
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

    const clusterSvg = showClusters
      ? clusterHulls
          .map(
            (h) =>
              `<g><rect x="${h.x}" y="${h.y}" width="${h.width}" height="${h.height}" rx="22" fill="${h.fill}" stroke="${h.stroke}" stroke-width="1.2" stroke-dasharray="5 4" />
               <text x="${h.x + 14}" y="${h.y + 18}" font-size="11" font-weight="600" fill="${h.textColor}" fill-opacity="0.78" font-family="sans-serif">${esc(h.label)}</text></g>`
          )
          .join('\n')
      : '';

    const svgDoc = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${w} ${h}" width="${w}" height="${h}">
  <rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="#FAFBFD" />
  <g>${clusterSvg}</g>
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
                { id: 'genealogy', label: '世系' },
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

          {/* Compact Display / View Settings Popover */}
          <div ref={viewMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setViewMenuOpen((v) => !v)}
              title="视图与显示选项"
              className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                viewMenuOpen || mergeEquivalent || quietLabels || edgeStyle === 'curve'
                  ? 'border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">视图</span>
            </button>

            {viewMenuOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-64 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-40 p-3 space-y-3">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    连线样式
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setEdgeStyle('ortho');
                        dirtyInSessionRef.current = true;
                        setHasUnsavedChanges(true);
                      }}
                      className={`py-1 rounded-md text-xs font-medium transition-colors ${
                        edgeStyle === 'ortho'
                          ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      直角引导线
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEdgeStyle('curve');
                        dirtyInSessionRef.current = true;
                        setHasUnsavedChanges(true);
                      }}
                      className={`py-1 rounded-md text-xs font-medium transition-colors ${
                        edgeStyle === 'curve'
                          ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      平滑曲线
                    </button>
                  </div>
                </div>

                <div className="h-px bg-slate-100 dark:bg-slate-800" />

                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMergeEquivalent((v) => !v);
                      dirtyInSessionRef.current = true;
                      setHasUnsavedChanges(true);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors text-left"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                        合并同一人物
                      </div>
                      <div className="text-[10.5px] text-slate-400">
                        {equivalenceEdgeCount > 0
                          ? `已识别 ${equivalenceEdgeCount} 组等价关联，折叠为叠卡`
                          : '将「同一人物」卡片折叠为叠卡'}
                      </div>
                    </div>
                    <span
                      className={`w-8 h-4.5 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                        mergeEquivalent ? 'bg-indigo-600 justify-end' : 'bg-slate-200 dark:bg-slate-700 justify-start'
                      }`}
                    >
                      <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowClusters((v) => !v);
                      dirtyInSessionRef.current = true;
                      setHasUnsavedChanges(true);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors text-left"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                        分组底框
                      </div>
                      <div className="text-[10.5px] text-slate-400">
                        为 3 人以上的关联圈层绘制极淡底框
                      </div>
                    </div>
                    <span
                      className={`w-8 h-4.5 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                        showClusters ? 'bg-indigo-600 justify-end' : 'bg-slate-200 dark:bg-slate-700 justify-start'
                      }`}
                    >
                      <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setQuietLabels((v) => !v);
                      dirtyInSessionRef.current = true;
                      setHasUnsavedChanges(true);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors text-left"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                        精简标签
                      </div>
                      <div className="text-[10.5px] text-slate-400">
                        平时淡化双端称谓，悬停或选中时显示
                      </div>
                    </div>
                    <span
                      className={`w-8 h-4.5 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                        quietLabels ? 'bg-indigo-600 justify-end' : 'bg-slate-200 dark:bg-slate-700 justify-start'
                      }`}
                    >
                      <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs" />
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleSaveCurrentLayout}
            disabled={visibleGraph.nodes.length === 0}
            title={
              activeSnapshot
                ? `保存当前修改到快照「${activeSnapshot.name}」`
                : '保存当前画布布局'
            }
            className={`relative h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition-colors disabled:opacity-40 ${
              justSaved
                ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                : hasUnsavedChanges
                  ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50/90 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-900/60'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            {justSaved ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span className="hidden lg:inline">{justSaved ? '已保存' : '保存布局'}</span>
            {hasUnsavedChanges && !justSaved && (
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
            )}
          </button>

          <div ref={snapshotMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setSnapshotMenuOpen((v) => !v);
                setRenamingSnapshotId(null);
                setConfirmDeleteSnapshotId(null);
              }}
              title="管理多个布局快照"
              className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                snapshotMenuOpen || activeSnapshot
                  ? 'border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span className="max-w-[84px] truncate hidden sm:inline">
                {activeSnapshot ? activeSnapshot.name : '快照'}
              </span>
              {layoutStore.snapshots.length > 0 && (
                <span className="px-1 min-w-[16px] h-4 rounded text-[10px] font-mono-num bg-indigo-100/90 dark:bg-indigo-900/70 text-indigo-700 dark:text-indigo-300 inline-flex items-center justify-center">
                  {layoutStore.snapshots.length}
                </span>
              )}
              <ChevronDown className="w-3 h-3 opacity-70 shrink-0" />
            </button>

            {snapshotMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-80 sm:w-[340px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-40 overflow-hidden">
                <div className="px-3 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-indigo-500" />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      布局快照
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono-num">
                      {layoutStore.snapshots.length}/30
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSnapshotMenuOpen(false);
                      setRenamingSnapshotId(null);
                      setConfirmDeleteSnapshotId(null);
                    }}
                    className="p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* New snapshot form */}
                <form
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    handleCreateSnapshot();
                  }}
                  className="p-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={newSnapshotName}
                    onChange={(ev) => setNewSnapshotName(ev.target.value)}
                    placeholder={`输入名称（默认：${buildNextSnapshotName(layoutStore.snapshots, layoutMode)}）`}
                    maxLength={48}
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                  <button
                    type="submit"
                    disabled={visibleGraph.nodes.length === 0}
                    className="h-8 px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium inline-flex items-center gap-1 shrink-0 disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>存为快照</span>
                  </button>
                </form>

                {/* Snapshot list */}
                <div className="max-h-[300px] overflow-y-auto p-1.5 space-y-1">
                  {layoutStore.snapshots.length === 0 ? (
                    <div className="py-7 px-4 text-center space-y-1">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        暂无布局快照
                      </p>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
                        调整好节点位置、布局或筛选后，可保存多个快照方便随时切换对照。
                      </p>
                    </div>
                  ) : (
                    layoutStore.snapshots.map((snap) => {
                      const isActive = layoutStore.activeSnapshotId === snap.id;
                      const isRenaming = renamingSnapshotId === snap.id;
                      const isConfirmDelete = confirmDeleteSnapshotId === snap.id;
                      return (
                        <div
                          key={snap.id}
                          className={`group rounded-lg border px-2.5 py-2 transition-colors ${
                            isActive
                              ? 'border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/70 dark:bg-indigo-950/40'
                              : 'border-transparent hover:border-slate-200 dark:hover:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          {isRenaming ? (
                            <form
                              onSubmit={(ev) => {
                                ev.preventDefault();
                                handleCommitRenameSnapshot(snap.id);
                              }}
                              className="flex items-center gap-1.5"
                            >
                              <input
                                autoFocus
                                type="text"
                                value={renameDraft}
                                maxLength={48}
                                onChange={(ev) => setRenameDraft(ev.target.value)}
                                onKeyDown={(ev) => {
                                  if (ev.key === 'Escape') {
                                    ev.stopPropagation();
                                    setRenamingSnapshotId(null);
                                  }
                                }}
                                className="flex-1 min-w-0 h-7 px-2 rounded-md border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                              />
                              <button
                                type="submit"
                                className="h-7 px-2 rounded-md bg-indigo-600 text-white text-[11px] font-medium hover:bg-indigo-700 shrink-0"
                              >
                                确定
                              </button>
                            </form>
                          ) : (
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => handleLoadSnapshot(snap)}
                                className="flex-1 min-w-0 text-left space-y-0.5"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                      isActive
                                        ? 'bg-indigo-500'
                                        : 'bg-slate-300 dark:bg-slate-600'
                                    }`}
                                  />
                                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                    {snap.name}
                                  </span>
                                  {isActive && hasUnsavedChanges && (
                                    <span className="text-[10px] text-amber-600 dark:text-amber-400 shrink-0">
                                      未保存
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-3 text-[10.5px] text-slate-400 dark:text-slate-500">
                                  <span>{getLayoutModeLabel(snap.layoutMode)}</span>
                                  <span>·</span>
                                  <span className="font-mono-num">{snap.nodeCount} 人物</span>
                                  {snap.relationFilter !== 'all' && (
                                    <>
                                      <span>·</span>
                                      <span className="text-indigo-500 dark:text-indigo-400">
                                        {snap.relationFilter}
                                      </span>
                                    </>
                                  )}
                                  <span>·</span>
                                  <span className="font-mono-num">
                                    {formatSnapshotTime(snap.updatedAt)}
                                  </span>
                                </div>
                              </button>

                              {isConfirmDelete ? (
                                <div className="flex items-center gap-1 shrink-0 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSnapshot(snap)}
                                    className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-medium"
                                  >
                                    删除
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteSnapshotId(null)}
                                    className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"
                                  >
                                    取消
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100 transition-opacity pt-0.5">
                                  <button
                                    type="button"
                                    title="用当前画布覆盖此快照"
                                    onClick={() => handleOverwriteSnapshot(snap)}
                                    className="p-1 rounded text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/60"
                                  >
                                    <Save className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    title="重命名快照"
                                    onClick={() => {
                                      setRenamingSnapshotId(snap.id);
                                      setRenameDraft(snap.name);
                                      setConfirmDeleteSnapshotId(null);
                                    }}
                                    className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    title="复制快照"
                                    onClick={() => handleDuplicateSnapshot(snap)}
                                    className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                                  >
                                    <Copy className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    title="删除快照"
                                    onClick={() => setConfirmDeleteSnapshotId(snap.id)}
                                    className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="px-3 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 text-[10.5px] text-slate-400 dark:text-slate-500">
                  快照记录节点位置、排布模式、筛选条件与缩放视角
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleRelayout}
            title={hasCustomPos ? '重新自动排布（不会删除已保存快照）' : '重新自动排布'}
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
                {/* Soft Cluster / Family Group Hulls */}
                {showClusters &&
                  clusterHulls.map((hull) => (
                    <g key={hull.id} className="pointer-events-none">
                      <rect
                        x={hull.x}
                        y={hull.y}
                        width={hull.width}
                        height={hull.height}
                        rx={22}
                        fill={hull.fill}
                        stroke={hull.stroke}
                        strokeWidth={1.2}
                        strokeDasharray="5 4"
                      />
                      <text
                        x={hull.x + 14}
                        y={hull.y + 18}
                        fontSize={11}
                        fontWeight={600}
                        fill={hull.textColor}
                        fillOpacity={0.78}
                        className="select-none"
                      >
                        {hull.label}
                      </text>
                    </g>
                  ))}

                {/* Relationship Edges (annotation-style rounded orthogonal or smooth Bezier lines with dual-end role micro-labels) */}
                {visibleGraph.edges.map((edge) => {
                  const route = edgeRoutes.get(edge.id);
                  if (!route) return null;

                  const isEdgeSelected = selectedEdgeId === edge.id;
                  const isEdgeHovered = hoveredEdgeId === edge.id;
                  const isEdgeConnectedToFocus =
                    focusNodeId !== null &&
                    (edge.sourceId === focusNodeId || edge.targetId === focusNodeId);
                  const isDimmed =
                    (hoveredEdgeId !== null && !isEdgeHovered && !isEdgeSelected) ||
                    (hoveredEdgeId === null &&
                      focusNodeId !== null &&
                      !isEdgeConnectedToFocus &&
                      !isEdgeSelected) ||
                    (searchMatchedIds !== null &&
                      !searchMatchedIds.has(edge.sourceId) &&
                      !searchMatchedIds.has(edge.targetId));

                  const isActive = isEdgeSelected || isEdgeHovered || isEdgeConnectedToFocus;
                  const centerText = edge.centerLabel
                    ? edge.centerLabel.length > 9
                      ? `${edge.centerLabel.slice(0, 8)}…`
                      : edge.centerLabel
                    : null;
                  const centerW = centerText
                    ? Math.max(40, Math.min(126, centerText.length * 11 + 14))
                    : 0;

                  const srcEndText = edge.sourceEndLabel
                    ? edge.sourceEndLabel.length > 6
                      ? `${edge.sourceEndLabel.slice(0, 5)}…`
                      : edge.sourceEndLabel
                    : null;
                  const tgtEndText = edge.targetEndLabel
                    ? edge.targetEndLabel.length > 6
                      ? `${edge.targetEndLabel.slice(0, 5)}…`
                      : edge.targetEndLabel
                    : null;

                  return (
                    <g
                      key={edge.id}
                      onMouseEnter={() => setHoveredEdgeId(edge.id)}
                      onMouseLeave={() =>
                        setHoveredEdgeId((prev) => (prev === edge.id ? null : prev))
                      }
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setSelectedEdgeId((prev) => (prev === edge.id ? null : edge.id));
                        setSelectedNodeId(null);
                      }}
                      onDoubleClick={(ev) => {
                        ev.stopPropagation();
                        if (edgeOverrides[edge.id]) {
                          handleResetEdgeRoute(edge.id);
                        }
                      }}
                      className="cursor-pointer transition-opacity duration-150"
                      style={{ opacity: isDimmed ? 0.14 : 1 }}
                    >
                      {/* Wide transparent hit path */}
                      <path
                        d={route.d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={16}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />

                      {/* Clean crossing gap casing so perpendicular lines never visually tangle */}
                      {edgeStyle === 'ortho' &&
                        !isDimmed &&
                        (orthoCrossings.get(edge.id) || []).map((gap, gi) => (
                          <line
                            key={`gap-${gi}`}
                            x1={gap.overIsHorz ? gap.x - 7 : gap.x}
                            y1={gap.overIsHorz ? gap.y : gap.y - 7}
                            x2={gap.overIsHorz ? gap.x + 7 : gap.x}
                            y2={gap.overIsHorz ? gap.y : gap.y + 7}
                            className="stroke-[#F8FAFC] dark:stroke-slate-950 pointer-events-none"
                            strokeWidth={6}
                            strokeLinecap="butt"
                          />
                        ))}

                      {edge.isEquivalence ? (
                        <>
                          {/* Double-line equivalence connector for 同一人物 */}
                          <path
                            d={route.d}
                            fill="none"
                            stroke={edge.color}
                            strokeWidth={isActive ? 4.4 : 3.8}
                            strokeOpacity={isActive ? 0.9 : quietLabels ? 0.38 : 0.6}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                          <path
                            d={route.d}
                            fill="none"
                            className="stroke-[#F8FAFC] dark:stroke-slate-950"
                            strokeWidth={isActive ? 1.8 : 1.5}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </>
                      ) : (
                        /* Editorial hairline rounded orthogonal or smooth curve leader path */
                        <path
                          d={route.d}
                          fill="none"
                          stroke={edge.color}
                          strokeWidth={isActive ? 1.9 : 1.25}
                          strokeOpacity={isActive ? 0.96 : quietLabels ? 0.44 : 0.72}
                          strokeDasharray={edge.bidirectional ? undefined : '4 3'}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}

                      {/* Flush endpoint dots (source = hollow dot; target = hollow if bidirectional/equiv, solid if unidirectional) */}
                      <circle
                        cx={route.ax}
                        cy={route.ay}
                        r={isActive ? 2.9 : 2.5}
                        className="fill-white dark:fill-slate-900"
                        stroke={edge.color}
                        strokeWidth={1.3}
                        strokeOpacity={isActive ? 1 : 0.9}
                      />
                      <circle
                        cx={route.bx}
                        cy={route.by}
                        r={
                          edge.bidirectional || edge.isEquivalence
                            ? isActive
                              ? 2.9
                              : 2.5
                            : isActive
                              ? 2.8
                              : 2.4
                        }
                        className={
                          edge.bidirectional || edge.isEquivalence
                            ? 'fill-white dark:fill-slate-900'
                            : undefined
                        }
                        fill={edge.bidirectional || edge.isEquivalence ? undefined : edge.color}
                        fillOpacity={
                          edge.bidirectional || edge.isEquivalence ? undefined : isActive ? 1 : 0.95
                        }
                        stroke={
                          edge.bidirectional || edge.isEquivalence ? edge.color : undefined
                        }
                        strokeWidth={
                          edge.bidirectional || edge.isEquivalence ? 1.3 : undefined
                        }
                        strokeOpacity={
                          edge.bidirectional || edge.isEquivalence ? (isActive ? 1 : 0.9) : undefined
                        }
                      />

                      {/* Centered pill for symmetric, combined, or equivalence links */}
                      {centerText && (
                        <g transform={`translate(${route.lx}, ${route.ly})`}>
                          <rect
                            x={-centerW / 2}
                            y={-9}
                            width={centerW}
                            height={18}
                            rx={5}
                            className="fill-white dark:fill-slate-900"
                            stroke={edge.color}
                            strokeOpacity={isActive ? 0.9 : edge.isEquivalence ? 0.65 : 0.42}
                            strokeWidth={isActive ? 1.3 : edge.isEquivalence ? 1.15 : 0.9}
                          />
                          <text
                            y={3.3}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight={isActive || edge.isEquivalence ? 600 : 500}
                            fill={edge.color}
                            className="select-none pointer-events-none"
                          >
                            {centerText}
                          </text>
                        </g>
                      )}

                      {/* Dual-end micro-label hugging source node (sourceId's role) */}
                      {srcEndText && route.sourceLabelPos && (!quietLabels || isActive) && (() => {
                        const pw = Math.max(26, Math.min(78, srcEndText.length * 10 + 12));
                        const inferred = Boolean(edge.sourceEndInferred);
                        return (
                          <g
                            transform={`translate(${route.sourceLabelPos.x}, ${route.sourceLabelPos.y})`}
                            className="transition-opacity duration-150"
                          >
                            <rect
                              x={-pw / 2}
                              y={-8.5}
                              width={pw}
                              height={17}
                              rx={5}
                              className="fill-white dark:fill-slate-900"
                              stroke={edge.color}
                              strokeOpacity={
                                isActive ? (inferred ? 0.8 : 0.94) : inferred ? 0.45 : 0.6
                              }
                              strokeWidth={isActive ? 1.25 : 0.95}
                              strokeDasharray={inferred ? '2.5 2' : undefined}
                            />
                            <text
                              y={3.2}
                              textAnchor="middle"
                              fontSize={9.5}
                              fontWeight={inferred ? 500 : 600}
                              fill={edge.color}
                              fillOpacity={inferred ? (isActive ? 0.95 : 0.78) : 1}
                              className="select-none pointer-events-none"
                            >
                              {srcEndText}
                            </text>
                          </g>
                        );
                      })()}

                      {/* Dual-end micro-label hugging target node (targetId's role) */}
                      {tgtEndText && route.targetLabelPos && (!quietLabels || isActive) && (() => {
                        const pw = Math.max(26, Math.min(78, tgtEndText.length * 10 + 12));
                        const inferred = Boolean(edge.targetEndInferred);
                        return (
                          <g
                            transform={`translate(${route.targetLabelPos.x}, ${route.targetLabelPos.y})`}
                            className="transition-opacity duration-150"
                          >
                            <rect
                              x={-pw / 2}
                              y={-8.5}
                              width={pw}
                              height={17}
                              rx={5}
                              className="fill-white dark:fill-slate-900"
                              stroke={edge.color}
                              strokeOpacity={
                                isActive ? (inferred ? 0.8 : 0.94) : inferred ? 0.45 : 0.6
                              }
                              strokeWidth={isActive ? 1.25 : 0.95}
                              strokeDasharray={inferred ? '2.5 2' : undefined}
                            />
                            <text
                              y={3.2}
                              textAnchor="middle"
                              fontSize={9.5}
                              fontWeight={inferred ? 500 : 600}
                              fill={edge.color}
                              fillOpacity={inferred ? (isActive ? 0.95 : 0.78) : 1}
                              className="select-none pointer-events-none"
                            >
                              {tgtEndText}
                            </text>
                          </g>
                        );
                      })()}

                      {/* Draggable orthogonal segment handles (shown on hover or select) */}
                      {(isEdgeSelected || isEdgeHovered) &&
                        route.handles.map((h, hIdx) => {
                          const isVertMove = h.axis === 'y';
                          return (
                            <g
                              key={`rh-${hIdx}`}
                              transform={`translate(${h.x}, ${h.y})`}
                              onPointerDown={(ev) => handleEdgeRailPointerDown(ev, edge, route, h)}
                              className={isVertMove ? 'cursor-ns-resize' : 'cursor-ew-resize'}
                            >
                              <title>
                                {isVertMove
                                  ? '上下拖动调节该横线段位置（双击连线恢复自动）'
                                  : '左右拖动调节该竖线段位置（双击连线恢复自动）'}
                              </title>
                              {/* Wide invisible touch target */}
                              <circle cx={0} cy={0} r={12} fill="transparent" />
                              {/* Subtle pill handle */}
                              <rect
                                x={isVertMove ? -9 : -4.5}
                                y={isVertMove ? -4.5 : -9}
                                width={isVertMove ? 18 : 9}
                                height={isVertMove ? 9 : 18}
                                rx={4.5}
                                className="fill-white dark:fill-slate-900 shadow-sm"
                                stroke={edge.color}
                                strokeWidth={1.35}
                              />
                              <line
                                x1={isVertMove ? -4 : 0}
                                y1={isVertMove ? 0 : -4}
                                x2={isVertMove ? 4 : 0}
                                y2={isVertMove ? 0 : 4}
                                stroke={edge.color}
                                strokeWidth={1.2}
                                strokeLinecap="round"
                              />
                            </g>
                          );
                        })}

                      {/* Draggable endpoint port handles when edge is selected */}
                      {isEdgeSelected && (
                        <>
                          <circle
                            cx={route.ax}
                            cy={route.ay}
                            r={8}
                            fill="transparent"
                            className="cursor-grab active:cursor-grabbing"
                            onPointerDown={(ev) =>
                              handleEdgePortPointerDown(
                                ev,
                                edge.id,
                                'source',
                                edge.sourceId,
                                route.ax,
                                route.ay
                              )
                            }
                          >
                            <title>拖动可沿卡片边缘移动或切换出线边</title>
                          </circle>
                          <circle
                            cx={route.ax}
                            cy={route.ay}
                            r={5}
                            fill="none"
                            stroke={edge.color}
                            strokeWidth={1.2}
                            strokeDasharray="2 1.5"
                            className="pointer-events-none"
                          />
                          <circle
                            cx={route.bx}
                            cy={route.by}
                            r={8}
                            fill="transparent"
                            className="cursor-grab active:cursor-grabbing"
                            onPointerDown={(ev) =>
                              handleEdgePortPointerDown(
                                ev,
                                edge.id,
                                'target',
                                edge.targetId,
                                route.bx,
                                route.by
                              )
                            }
                          >
                            <title>拖动可沿卡片边缘移动或切换出线边</title>
                          </circle>
                          <circle
                            cx={route.bx}
                            cy={route.by}
                            r={5}
                            fill="none"
                            stroke={edge.color}
                            strokeWidth={1.2}
                            strokeDasharray="2 1.5"
                            className="pointer-events-none"
                          />
                        </>
                      )}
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

                      {/* Stacked back-plates when equivalence cards are merged */}
                      {node.mergedMembers && node.mergedMembers.length > 0 && (
                        <>
                          {node.mergedMembers.length > 1 && (
                            <rect
                              x={6}
                              y={-6}
                              width={NODE_W}
                              height={NODE_H}
                              rx={12}
                              className="fill-slate-100 dark:fill-slate-800 stroke-slate-300 dark:stroke-slate-600"
                              strokeWidth={1.1}
                            />
                          )}
                          <rect
                            x={3}
                            y={-3}
                            width={NODE_W}
                            height={NODE_H}
                            rx={12}
                            className="fill-indigo-50/90 dark:fill-slate-800/90 stroke-indigo-200 dark:stroke-slate-600"
                            strokeWidth={1.1}
                          />
                        </>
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
                      {/* Stacked merged count badge */}
                      {node.mergedMembers && node.mergedMembers.length > 0 && (
                        <g transform={`translate(${NODE_W - 14}, ${NODE_H - 11})`}>
                          <rect
                            x={-13}
                            y={-7.5}
                            width={26}
                            height={15}
                            rx={7.5}
                            className="fill-slate-700 dark:fill-slate-200"
                          />
                          <text
                            y={3}
                            textAnchor="middle"
                            fontSize={8.5}
                            fontWeight={600}
                            className="fill-white dark:fill-slate-900 font-mono-num"
                          >
                            +{node.mergedMembers.length}卡
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>
          )}

          {/* Subtle Toast Notice or Hover Edge Semantic Tooltip */}
          {toastMessage ? (
            <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 top-3 z-30 px-3 py-1.5 rounded-full bg-slate-900/90 dark:bg-slate-100/95 text-white dark:text-slate-900 text-xs font-medium shadow-md flex items-center gap-1.5 whitespace-nowrap">
              <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600 shrink-0" />
              <span>{toastMessage}</span>
            </div>
          ) : (
            hoveredEdge &&
            hoveredEdge.summarySentences.length > 0 && (
              <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 top-3 z-30 px-3.5 py-1.5 rounded-full bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-md flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 max-w-[90%]">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: hoveredEdge.color }}
                />
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  {hoveredEdge.summarySentences.join(' · ')}
                  {hoveredEdge.sourceEndInferred && hoveredEdge.sourceEndLabel
                    ? `（对端自动标注：${hoveredEdge.sourceEndLabel}）`
                    : hoveredEdge.targetEndInferred && hoveredEdge.targetEndLabel
                      ? `（对端自动标注：${hoveredEdge.targetEndLabel}）`
                      : ''}
                </span>
              </div>
            )
          )}

          {/* Collapsible Isolated Characters Tray (shown when hidden from canvas) */}
          {!showIsolated && relationFilter === 'all' && isolatedNodes.length > 0 && (
            <div className="absolute left-3 right-3 bottom-3 z-20 max-w-3xl rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200/90 dark:border-slate-700/80 shadow-md overflow-hidden">
              <div className="px-3 py-1.5 flex items-center justify-between gap-2 bg-slate-50/80 dark:bg-slate-800/60 border-b border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsolatedTrayOpen((v) => !v)}
                  className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-300"
                >
                  {isolatedTrayOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  ) : (
                    <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  <span>未建立关系人物</span>
                  <span className="px-1.5 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-700 text-[10px] font-mono-num text-slate-600 dark:text-slate-300">
                    {isolatedNodes.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowIsolated(true)}
                  className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                >
                  全部放入画布
                </button>
              </div>
              {isolatedTrayOpen && (
                <div className="px-3 py-2 flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {isolatedNodes.map((node) => {
                    const isPicked = selectedNodeId === node.id;
                    return (
                      <button
                        key={node.id}
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSelectedNodeId(node.id);
                          setSelectedEdgeId(null);
                        }}
                        className={`px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors inline-flex items-center gap-1 ${
                          isPicked
                            ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 dark:hover:bg-slate-700'
                        }`}
                      >
                        <span className="w-4 h-4 rounded-full bg-slate-100 dark:bg-slate-700 text-[9.5px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center justify-center shrink-0">
                          {node.name.slice(0, 1)}
                        </span>
                        <span className="truncate max-w-[96px]">{node.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Subtle Bottom Legend */}
          {visibleGraph.nodes.length > 0 && !(!showIsolated && relationFilter === 'all' && isolatedNodes.length > 0) && (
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
              <span>实线：双向已录 · 虚线：单侧记录 · 双线：同一人物</span>
              <span>虚框标签：自动补全对端称谓</span>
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
                  {/* Merged Equivalent Cards */}
                  {selectedNode.mergedMembers && selectedNode.mergedMembers.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                        <Layers className="w-3 h-3" />
                        <span>已合并的同一人物（{selectedNode.mergedMembers.length}）</span>
                      </div>
                      <div className="space-y-1.5">
                        {selectedNode.mergedMembers.map((m) => (
                          <div
                            key={m.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                                {m.name}
                              </div>
                              <div className="text-[10.5px] text-slate-400 truncate">
                                {m.source === 'ghost'
                                  ? '未建卡提及'
                                  : m.source === 'builtin'
                                    ? '内置人物卡'
                                    : m.role || '人物卡'}
                              </div>
                            </div>
                            {onSaveEntityMark && (
                              <button
                                type="button"
                                onClick={() => openEditComposer(m)}
                                className="shrink-0 px-2 py-0.5 rounded-md text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/60"
                              >
                                {m.source === 'ghost' ? '建卡' : '编辑'}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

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
                                {item.isEquivalence ? '同一人物' : item.types.join(' / ')}
                              </span>
                            </div>
                            {item.summarySentences.length > 0 && (
                              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                                {item.summarySentences.join('；')}
                              </p>
                            )}
                            {item.notes.some((n) => n.note) && (
                              <p className="text-[10.5px] text-slate-400 dark:text-slate-500 leading-snug line-clamp-2">
                                备注：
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
                      <span>
                        {selectedEdge.isEquivalence
                          ? '同一人物（等价关联）'
                          : selectedEdge.bidirectional
                            ? '双向人物关系'
                            : '单向人物关系'}
                      </span>
                    </div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-1">
                      {visibleGraph.nodes.find((n) => n.id === selectedEdge.sourceId)?.name}
                      <span className="mx-1.5 text-slate-400">
                        {selectedEdge.isEquivalence
                          ? '≡'
                          : selectedEdge.bidirectional
                            ? '↔'
                            : '→'}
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
                  {/* Manual Leader Line Routing Controls */}
                  {(() => {
                    const hasOv = Boolean(edgeOverrides[selectedEdge.id]);
                    const activeRoute = edgeRoutes.get(selectedEdge.id);
                    const shapes: { key: GraphEdgeRouteShape; label: string }[] = [
                      { key: 'HZ', label: '横-竖-横' },
                      { key: 'VZ', label: '竖-横-竖' },
                      { key: 'LHV', label: '横-竖折' },
                      { key: 'LVH', label: '竖-横折' },
                    ];
                    return (
                      <div className="rounded-xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200/75 dark:border-slate-700/75 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            引导线调整
                          </span>
                          {hasOv && (
                            <button
                              type="button"
                              onClick={() => handleResetEdgeRoute(selectedEdge.id)}
                              className="inline-flex items-center gap-1 text-[10.5px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>恢复自动</span>
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-4 gap-1">
                          {shapes.map((opt) => {
                            const isActiveShape = hasOv && activeRoute?.shape === opt.key;
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                onClick={() => handleSetEdgeShape(selectedEdge, opt.key)}
                                className={`h-6 rounded-md text-[10.5px] font-medium border transition-colors ${
                                  isActiveShape
                                    ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-indigo-300'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                        <p className="text-[10.5px] text-slate-400 leading-snug">
                          拖动线上的小滑块可微调折线位置，拖动两端虚圈可切换或沿卡片边移动连线端点。
                        </p>
                      </div>
                    );
                  })()}

                  {(selectedEdge.sourceEndInferred || selectedEdge.targetEndInferred) && (
                    <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/35 border border-indigo-200/70 dark:border-indigo-900/70 px-3 py-2 text-[11px] text-indigo-700 dark:text-indigo-300 leading-relaxed">
                      当前仅一侧人物卡录入了关系，图上虚框标签为自动补全的对端称谓（
                      {selectedEdge.sourceEndInferred
                        ? `${visibleGraph.nodes.find((n) => n.id === selectedEdge.sourceId)?.name || '该人物'}：${selectedEdge.sourceEndLabel}`
                        : `${visibleGraph.nodes.find((n) => n.id === selectedEdge.targetId)?.name || '该人物'}：${selectedEdge.targetEndLabel}`}
                      ），在另一张人物卡补录后会自动转为实框精确称谓。
                    </div>
                  )}
                  {selectedEdge.notes.map((entry, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 p-3 space-y-1 text-xs"
                    >
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {formatRelationSentence(entry.fromName, entry.toName, entry.type)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        记录于「{entry.fromName}」人物卡
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed pt-0.5">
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
