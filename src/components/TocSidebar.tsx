import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Flag,
  Heart,
  Library,
  LocateFixed,
  Pencil,
  Search,
} from 'lucide-react';
import {
  BookData,
  ChapterData,
  ChapterMarker,
  isChapterMarkerActive,
} from '../types/reader';

interface TocSidebarProps {
  books: BookData[];
  currentBookId: string;
  currentChapterId: string;
  lastChapterByBook?: Record<string, string>;
  onSelectChapter: (bookId: string, chapterId: string) => void;
  onOpenBookshelf: () => void;
  annotationCountsByChapter: Record<string, number>;
  chapterMarkers?: Record<string, ChapterMarker>;
  onEditChapterMarker?: (bookId: string, chapter: ChapterData) => void;
  revealToken?: number;
}

interface HoverPreviewState {
  chapter: ChapterData;
  marker: ChapterMarker;
  top: number;
  right: number;
}

const CHUNK_THRESHOLD = 120;
const CHUNK_SIZE = 100;
const SEARCH_RESULT_LIMIT = 150;

const VOLUME_HEADING_RE =
  /^(?:第\s*[一二三四五六七八九十百千零〇\d]+\s*[卷部册辑]|卷\s*[一二三四五六七八九十百千零〇\d上中下前后]|序卷|终卷|正文卷|外传卷?|番外卷?|前传)(?:[\s·:：—\-（(「『【]|$)/;

const CHAPTER_NUM_RE = /^第\s*(\d+)\s*章/;

function isVolumeHeadingTitle(title: string): boolean {
  const trimmed = title.trim();
  if (!trimmed || trimmed.length > 32) return false;
  return VOLUME_HEADING_RE.test(trimmed);
}

interface ChapterChunk {
  key: string;
  label: string;
  items: ChapterData[];
}

function buildChapterChunks(parentKey: string, chapters: ChapterData[]): ChapterChunk[] {
  const chunks: ChapterChunk[] = [];
  for (let i = 0; i < chapters.length; i += CHUNK_SIZE) {
    const slice = chapters.slice(i, i + CHUNK_SIZE);
    const startIdx = i + 1;
    const endIdx = i + slice.length;

    let firstNum: string | null = null;
    let lastNum: string | null = null;
    for (const ch of slice) {
      const m = ch.chapterTitle.trim().match(CHAPTER_NUM_RE);
      if (m) {
        if (firstNum === null) firstNum = m[1];
        lastNum = m[1];
      }
    }

    const label =
      firstNum !== null && lastNum !== null && Number(lastNum) >= Number(firstNum)
        ? firstNum === lastNum
          ? `第 ${firstNum} 章`
          : `第 ${firstNum}–${lastNum} 章`
        : `第 ${startIdx}–${endIdx} 节`;

    chunks.push({
      key: `${parentKey}__${startIdx}_${endIdx}`,
      label,
      items: slice,
    });
  }
  return chunks;
}

interface DerivedVolumeGroup {
  key: string;
  title: string;
  isFrontMatter?: boolean;
  chapters: ChapterData[];
}

function splitIntoVolumeGroups(
  parentKey: string,
  chapters: ChapterData[]
): DerivedVolumeGroup[] | null {
  if (chapters.length === 0) return null;
  let volHeadingCount = 0;
  for (const ch of chapters) {
    if (isVolumeHeadingTitle(ch.chapterTitle)) volHeadingCount++;
  }
  if (volHeadingCount === 0) return null;

  const groups: DerivedVolumeGroup[] = [];
  let frontMatter: ChapterData[] = [];
  let current: DerivedVolumeGroup | null = null;

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const trimmed = ch.chapterTitle.trim();
    if (isVolumeHeadingTitle(trimmed)) {
      if (frontMatter.length > 0) {
        groups.push({
          key: `${parentKey}__front`,
          title: '书前信息',
          isFrontMatter: true,
          chapters: frontMatter,
        });
        frontMatter = [];
      }
      current = {
        key: `${parentKey}__vol_${i}_${ch.id}`,
        title: trimmed,
        chapters: [ch],
      };
      groups.push(current);
    } else if (current) {
      current.chapters.push(ch);
    } else {
      frontMatter.push(ch);
    }
  }

  if (frontMatter.length > 0) {
    groups.push({
      key: `${parentKey}__front`,
      title: '书前信息',
      isFrontMatter: true,
      chapters: frontMatter,
    });
  }

  return groups;
}

function countMarkerTypes(
  chapters: ChapterData[],
  chapterMarkers?: Record<string, ChapterMarker>
): { keyPlot: number; interested: number } {
  if (!chapterMarkers) return { keyPlot: 0, interested: 0 };
  let keyPlot = 0;
  let interested = 0;
  for (const ch of chapters) {
    const m = chapterMarkers[ch.id];
    if (!m) continue;
    if (m.keyPlot) keyPlot++;
    if (m.interested) interested++;
  }
  return { keyPlot, interested };
}

export const TocSidebar: React.FC<TocSidebarProps> = ({
  books,
  currentBookId,
  currentChapterId,
  lastChapterByBook,
  onSelectChapter,
  onOpenBookshelf,
  annotationCountsByChapter,
  chapterMarkers,
  onEditChapterMarker,
  revealToken = 0,
}) => {
  const [tocFilter, setTocFilter] = useState('');
  const [filterKeyPlot, setFilterKeyPlot] = useState(false);
  const [filterInterested, setFilterInterested] = useState(false);
  const [matchAllMarkers, setMatchAllMarkers] = useState(false);
  const [autoTrack, setAutoTrack] = useState(true);
  const [localRevealToken, setLocalRevealToken] = useState(0);
  const [isActiveVisible, setIsActiveVisible] = useState(true);
  const [hoverPreview, setHoverPreview] = useState<HoverPreviewState | null>(null);
  const [collapsedVols, setCollapsedVols] = useState<Record<string, boolean>>({});
  const [collapsedSecs, setCollapsedSecs] = useState<Record<string, boolean>>({});
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const activeBtnRef = useRef<HTMLButtonElement | null>(null);
  const visibilityRafRef = useRef<number | null>(null);
  const prevRevealTokenRef = useRef(revealToken);
  const prevLocalRevealTokenRef = useRef(0);
  const pendingScrollModeRef = useRef<'center' | 'nearest' | null>('center');
  const pendingSmoothScrollRef = useRef(false);
  const lastTrackedTargetRef = useRef<string>('');

  const activeBook = useMemo(
    () => books.find((b) => b.id === currentBookId) || books[0],
    [books, currentBookId]
  );

  // Build structural tree once per book/search change (independent of active chapter for O(1) switches)
  const tocModel = useMemo(() => {
    if (!activeBook) {
      return {
        mode: 'empty' as const,
        searchMatches: [] as ChapterData[],
        derivedVolumes: [] as DerivedVolumeGroup[],
        flatChapters: [] as ChapterData[],
        flatKey: '',
        tree: [] as {
          volumeId: string;
          volumeTitle: string;
          sections: { sectionTitle: string; chapters: ChapterData[] }[];
        }[],
      };
    }

    const q = tocFilter.trim().toLowerCase();
    if (filterKeyPlot || filterInterested) {
      const markerMatches = activeBook.chapters.filter((ch) => {
        const marker = chapterMarkers?.[ch.id];
        if (!marker) return false;
        const matchesMarker =
          filterKeyPlot && filterInterested
            ? matchAllMarkers
              ? marker.keyPlot && marker.interested
              : marker.keyPlot || marker.interested
            : filterKeyPlot
              ? marker.keyPlot
              : marker.interested;
        if (!matchesMarker) return false;
        if (!q) return true;
        return (
          ch.chapterTitle.toLowerCase().includes(q) ||
          ch.sectionTitle.toLowerCase().includes(q) ||
          ch.volumeTitle.toLowerCase().includes(q) ||
          marker.summary.toLowerCase().includes(q)
        );
      });
      return {
        mode: 'marked' as const,
        searchMatches: markerMatches,
        derivedVolumes: [] as DerivedVolumeGroup[],
        flatChapters: [] as ChapterData[],
        flatKey: '',
        tree: [],
      };
    }

    if (q) {
      const searchMatches = activeBook.chapters.filter((ch) => {
        const summary = chapterMarkers?.[ch.id]?.summary || '';
        return (
          ch.chapterTitle.toLowerCase().includes(q) ||
          ch.sectionTitle.toLowerCase().includes(q) ||
          ch.volumeTitle.toLowerCase().includes(q) ||
          summary.toLowerCase().includes(q)
        );
      });
      return {
        mode: 'search' as const,
        searchMatches,
        derivedVolumes: [] as DerivedVolumeGroup[],
        flatChapters: [] as ChapterData[],
        flatKey: '',
        tree: [],
      };
    }

    const volMap = new Map<
      string,
      {
        volumeId: string;
        volumeTitle: string;
        sections: Map<string, { sectionTitle: string; chapters: ChapterData[] }>;
      }
    >();

    for (const ch of activeBook.chapters) {
      if (!volMap.has(ch.volumeId)) {
        volMap.set(ch.volumeId, {
          volumeId: ch.volumeId,
          volumeTitle: ch.volumeTitle,
          sections: new Map(),
        });
      }
      const vol = volMap.get(ch.volumeId)!;
      if (!vol.sections.has(ch.sectionTitle)) {
        vol.sections.set(ch.sectionTitle, {
          sectionTitle: ch.sectionTitle,
          chapters: [],
        });
      }
      vol.sections.get(ch.sectionTitle)!.chapters.push(ch);
    }

    const tree = Array.from(volMap.values()).map((v) => ({
      ...v,
      sections: Array.from(v.sections.values()),
    }));

    // Detect single redundant wrapper (e.g. 正文卷 -> 书名) typical of flat EPUB/TXT imports
    const isSingleFlatWrapper =
      tree.length === 1 &&
      tree[0].sections.length === 1 &&
      (tree[0].volumeTitle === '正文卷' ||
        tree[0].sections[0].sectionTitle === activeBook.title ||
        tree[0].sections[0].sectionTitle === activeBook.title.slice(0, 100));

    if (isSingleFlatWrapper) {
      const sec = tree[0].sections[0];
      const flatKey = `${tree[0].volumeId}__${sec.sectionTitle}`;
      const derivedVolumes = splitIntoVolumeGroups(flatKey, sec.chapters);
      if (derivedVolumes) {
        return {
          mode: 'derivedVolumes' as const,
          searchMatches: [] as ChapterData[],
          derivedVolumes,
          flatChapters: [] as ChapterData[],
          flatKey,
          tree,
        };
      }
      return {
        mode: 'flat' as const,
        searchMatches: [] as ChapterData[],
        derivedVolumes: [] as DerivedVolumeGroup[],
        flatChapters: sec.chapters,
        flatKey,
        tree,
      };
    }

    return {
      mode: 'tree' as const,
      searchMatches: [] as ChapterData[],
      derivedVolumes: [] as DerivedVolumeGroup[],
      flatChapters: [] as ChapterData[],
      flatKey: '',
      tree,
    };
  }, [activeBook, filterKeyPlot, filterInterested, matchAllMarkers, chapterMarkers, tocFilter]);

  const markerCounts = useMemo(
    () => (activeBook ? countMarkerTypes(activeBook.chapters, chapterMarkers) : { keyPlot: 0, interested: 0 }),
    [activeBook, chapterMarkers]
  );

  // Dismiss hover popover whenever context changes
  useEffect(() => {
    setHoverPreview(null);
  }, [currentBookId, filterKeyPlot, filterInterested, matchAllMarkers, tocFilter]);

  // Locate ancestor volume/section/chunk keys for a given chapter inside the full unfiltered tree
  const activeAncestors = useMemo(() => {
    const result: {
      volumeId?: string;
      secKey?: string;
      derivedVolKey?: string;
      chunkKey?: string;
    } = {};
    if (!activeBook || !currentChapterId) return result;

    const findChunkKey = (parentKey: string, chapters: ChapterData[]) => {
      if (chapters.length <= CHUNK_THRESHOLD) return undefined;
      const idx = chapters.findIndex((c) => c.id === currentChapterId);
      if (idx === -1) return undefined;
      const chunkStart = Math.floor(idx / CHUNK_SIZE) * CHUNK_SIZE;
      const startIdx = chunkStart + 1;
      const endIdx = Math.min(chunkStart + CHUNK_SIZE, chapters.length);
      return `${parentKey}__${startIdx}_${endIdx}`;
    };

    if (tocModel.mode === 'derivedVolumes') {
      const volGrp = tocModel.derivedVolumes.find((v) =>
        v.chapters.some((c) => c.id === currentChapterId)
      );
      if (volGrp) {
        result.derivedVolKey = volGrp.key;
        result.chunkKey = findChunkKey(volGrp.key, volGrp.chapters);
      }
    } else if (tocModel.mode === 'flat') {
      result.chunkKey = findChunkKey(tocModel.flatKey, tocModel.flatChapters);
    } else if (tocModel.mode === 'tree') {
      for (const vol of tocModel.tree) {
        for (const sec of vol.sections) {
          if (sec.chapters.some((c) => c.id === currentChapterId)) {
            const secKey = `${vol.volumeId}__${sec.sectionTitle}`;
            result.volumeId = vol.volumeId;
            result.secKey = secKey;
            result.chunkKey = findChunkKey(secKey, sec.chapters);
            return result;
          }
        }
      }
    }

    return result;
  }, [activeBook, currentChapterId, tocModel]);

  // Clear search filter on jump back or manual locate, expand ancestors, and queue scroll
  useEffect(() => {
    const isExternalJump = revealToken !== prevRevealTokenRef.current;
    prevRevealTokenRef.current = revealToken;
    const isManualLocate = localRevealToken !== prevLocalRevealTokenRef.current;
    prevLocalRevealTokenRef.current = localRevealToken;
    const isJumpReveal = isExternalJump || isManualLocate;

    const activeHiddenInFilteredList =
      (tocModel.mode === 'search' || tocModel.mode === 'marked') &&
      !tocModel.searchMatches.some((ch) => ch.id === currentChapterId);

    if (isJumpReveal && activeHiddenInFilteredList) {
      pendingScrollModeRef.current = 'center';
      pendingSmoothScrollRef.current = isManualLocate;
      setTocFilter('');
      setFilterKeyPlot(false);
      setFilterInterested(false);
      return;
    }

    if (isManualLocate && (tocModel.mode === 'search' || tocModel.mode === 'marked')) {
      pendingScrollModeRef.current = 'center';
      pendingSmoothScrollRef.current = true;
      return;
    }

    if (tocModel.mode === 'search' || tocModel.mode === 'marked') {
      return;
    }

    const targetKey = `${activeBook?.id || currentBookId}::${currentChapterId}::${revealToken}::${localRevealToken}`;
    if (targetKey === lastTrackedTargetRef.current && !isJumpReveal) {
      return;
    }
    lastTrackedTargetRef.current = targetKey;

    const forceReveal = isJumpReveal || pendingScrollModeRef.current === 'center';
    if (!forceReveal && !autoTrack) {
      return;
    }

    pendingScrollModeRef.current = isJumpReveal || revealToken > 0 || autoTrack || forceReveal ? 'center' : 'nearest';
    if (isManualLocate) {
      pendingSmoothScrollRef.current = true;
    }

    if (activeAncestors.volumeId) {
      const volId = activeAncestors.volumeId;
      setCollapsedVols((prev) => (prev[volId] ? { ...prev, [volId]: false } : prev));
    }
    if (activeAncestors.secKey) {
      const secKey = activeAncestors.secKey;
      setCollapsedSecs((prev) => (prev[secKey] ? { ...prev, [secKey]: false } : prev));
    }
    if (activeAncestors.derivedVolKey || activeAncestors.chunkKey) {
      setExpandedGroups((prev) => {
        let next = prev;
        if (activeAncestors.derivedVolKey && prev[activeAncestors.derivedVolKey] === false) {
          next = { ...next, [activeAncestors.derivedVolKey]: true };
        }
        if (activeAncestors.chunkKey && prev[activeAncestors.chunkKey] === false) {
          next = { ...next, [activeAncestors.chunkKey]: true };
        }
        return next;
      });
    }
  }, [
    activeAncestors,
    activeBook?.id,
    autoTrack,
    currentBookId,
    currentChapterId,
    localRevealToken,
    revealToken,
    tocModel.mode,
    tocModel.searchMatches,
  ]);

  // Measure whether the active chapter button is currently visible inside the TOC viewport
  const updateActiveVisibility = () => {
    const container = scrollContainerRef.current;
    const btn = activeBtnRef.current;
    if (!container || !currentChapterId) {
      setIsActiveVisible(true);
      return;
    }
    if (!btn) {
      setIsActiveVisible(false);
      return;
    }
    const cRect = container.getBoundingClientRect();
    const bRect = btn.getBoundingClientRect();
    if (cRect.height <= 0) {
      setIsActiveVisible(true);
      return;
    }
    const visible = bRect.bottom > cRect.top + 8 && bRect.top < cRect.bottom - 8;
    setIsActiveVisible(visible);
  };

  useEffect(() => {
    const rafId = requestAnimationFrame(updateActiveVisibility);
    return () => cancelAnimationFrame(rafId);
  }, [
    currentBookId,
    currentChapterId,
    tocModel,
    expandedGroups,
    collapsedVols,
    collapsedSecs,
    activeBook?.chapters.length,
  ]);

  useEffect(() => {
    return () => {
      if (visibilityRafRef.current !== null) {
        cancelAnimationFrame(visibilityRafRef.current);
      }
    };
  }, []);

  const handleLocateCurrentChapter = () => {
    setHoverPreview(null);
    setLocalRevealToken((v) => v + 1);
  };

  const handleToggleTrackButton = () => {
    if (!autoTrack) {
      setAutoTrack(true);
      handleLocateCurrentChapter();
      return;
    }
    if (!isActiveVisible) {
      handleLocateCurrentChapter();
      return;
    }
    setAutoTrack(false);
  };

  // After ancestors expand & active button mounts, scroll strictly inside the TOC list container
  useEffect(() => {
    const mode = pendingScrollModeRef.current;
    if (!mode) return;
    const container = scrollContainerRef.current;
    const btn = activeBtnRef.current;
    if (!container || !btn) return;

    const useSmooth = pendingSmoothScrollRef.current;
    const rafId = requestAnimationFrame(() => {
      const liveContainer = scrollContainerRef.current;
      const liveBtn = activeBtnRef.current;
      if (!liveContainer || !liveBtn) return;

      const cRect = liveContainer.getBoundingClientRect();
      const bRect = liveBtn.getBoundingClientRect();
      if (cRect.height <= 0) return;

      const isOutOfView = bRect.top < cRect.top + 8 || bRect.bottom > cRect.bottom - 8;
      if (mode === 'center' && (isOutOfView || useSmooth)) {
        const targetTop =
          liveContainer.scrollTop +
          bRect.top -
          cRect.top -
          (cRect.height - bRect.height) / 2;
        liveContainer.scrollTo({
          top: Math.max(0, targetTop),
          behavior: useSmooth ? 'smooth' : 'auto',
        });
      } else if (mode === 'nearest') {
        if (bRect.top < cRect.top + 8) {
          liveContainer.scrollTop += bRect.top - cRect.top - 12;
        } else if (bRect.bottom > cRect.bottom - 8) {
          liveContainer.scrollTop += bRect.bottom - cRect.bottom + 12;
        }
      }
      pendingScrollModeRef.current = null;
      pendingSmoothScrollRef.current = false;
      requestAnimationFrame(updateActiveVisibility);
    });

    return () => cancelAnimationFrame(rafId);
  }, [
    currentBookId,
    currentChapterId,
    revealToken,
    localRevealToken,
    tocModel.mode,
    expandedGroups,
    collapsedVols,
    collapsedSecs,
    activeBook?.chapters.length,
  ]);

  const renderChapterBtn = (ch: ChapterData, labelOverride?: string) => {
    if (!activeBook) return null;
    const isActive = ch.id === currentChapterId;
    const noteCount = annotationCountsByChapter[ch.id] || 0;
    const marker = chapterMarkers?.[ch.id];
    const isMarked = isChapterMarkerActive(marker);
    const hasSummaryOnly = Boolean(isMarked && !marker?.keyPlot && !marker?.interested);

    return (
      <div
        key={ch.id}
        onMouseEnter={(e) => {
          if (!isMarked || !marker) return;
          const rect = e.currentTarget.getBoundingClientRect();
          setHoverPreview({
            chapter: ch,
            marker,
            top: rect.top,
            right: rect.right,
          });
        }}
        onMouseLeave={() => {
          setHoverPreview((prev) => (prev?.chapter.id === ch.id ? null : prev));
        }}
        className={`group/toc flex items-start gap-1 rounded-xl transition-colors ${
          isActive
            ? 'bg-[#EEF4FF] dark:bg-blue-950/60'
            : marker?.keyPlot
              ? 'hover:bg-amber-50/70 dark:hover:bg-amber-950/30'
              : marker?.interested
                ? 'hover:bg-rose-50/70 dark:hover:bg-rose-950/30'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
        }`}
      >
        <button
          ref={isActive ? activeBtnRef : undefined}
          type="button"
          data-toc-chapter-id={ch.id}
          title={isMarked ? undefined : (labelOverride ?? ch.chapterTitle)}
          onClick={() => {
            setHoverPreview(null);
            onSelectChapter(activeBook.id, ch.id);
          }}
          className={`flex-1 min-w-0 flex items-start justify-between gap-1.5 pl-2.5 ${
            onEditChapterMarker ? 'pr-0.5' : 'pr-2.5'
          } py-2 text-xs text-left ${
            isActive
              ? 'text-[#1D4ED8] dark:text-blue-300 font-semibold'
              : 'text-slate-600 dark:text-slate-400 group-hover/toc:text-slate-900 dark:group-hover/toc:text-slate-200'
          }`}
        >
          <span className="min-w-0 leading-snug break-words">{labelOverride ?? ch.chapterTitle}</span>
          {(isMarked || noteCount > 0) && (
            <span className="flex items-center gap-1 shrink-0 pt-0.5">
              {marker?.keyPlot && (
                <Flag className="w-3 h-3 text-amber-500 fill-current shrink-0" />
              )}
              {marker?.interested && (
                <Heart className="w-3 h-3 text-rose-500 fill-current shrink-0" />
              )}
              {hasSummaryOnly && (
                <FileText className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
              )}
              {noteCount > 0 && (
                <span className="text-[11px] font-mono-num text-[#3B82F6] dark:text-blue-400 shrink-0 leading-none">
                  {noteCount}
                </span>
              )}
            </span>
          )}
        </button>

        {onEditChapterMarker && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setHoverPreview(null);
              onEditChapterMarker(activeBook.id, ch);
            }}
            title={isMarked ? '编辑剧情标记与简介' : '标记剧情 / 添加简介'}
            aria-label={isMarked ? '编辑章节标记' : '标记章节'}
            className="mt-1.5 mr-1 p-1 rounded-lg shrink-0 text-slate-400 opacity-0 group-hover/toc:opacity-100 focus:opacity-100 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-700/60 transition-all"
          >
            <Pencil className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  };

  const renderGroupMarkerBadges = (chapters: ChapterData[]) => {
    const counts = countMarkerTypes(chapters, chapterMarkers);
    if (counts.keyPlot === 0 && counts.interested === 0) return null;
    return (
      <>
        {counts.keyPlot > 0 && (
          <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-500">
            <Flag className="w-2.5 h-2.5 fill-current" />
            <span>{counts.keyPlot}</span>
          </span>
        )}
        {counts.interested > 0 && (
          <span className="inline-flex items-center gap-0.5 text-[10px] text-rose-500">
            <Heart className="w-2.5 h-2.5 fill-current" />
            <span>{counts.interested}</span>
          </span>
        )}
      </>
    );
  };

  const renderChapterListWithChunking = (parentKey: string, chapters: ChapterData[]) => {
    if (chapters.length <= CHUNK_THRESHOLD) {
      return chapters.map((ch) => renderChapterBtn(ch));
    }

    const chunks = buildChapterChunks(parentKey, chapters);
    return chunks.map((grp) => {
      const hasActive = grp.items.some((c) => c.id === currentChapterId);
      const explicit = expandedGroups[grp.key];
      const isOpen = explicit !== undefined ? explicit : hasActive;
      return (
        <div key={grp.key} className="space-y-0.5">
          <button
            type="button"
            onClick={() =>
              setExpandedGroups((prev) => ({
                ...prev,
                [grp.key]: !isOpen,
              }))
            }
            className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-[11px] font-medium transition-colors text-left ${
              hasActive
                ? 'text-[#1D4ED8] dark:text-blue-300 bg-blue-50/50 dark:bg-blue-950/30'
                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
            }`}
          >
            {isOpen ? (
              <ChevronDown className="w-3 h-3 shrink-0" />
            ) : (
              <ChevronRight className="w-3 h-3 shrink-0" />
            )}
            <span className="truncate font-mono-num">{grp.label}</span>
            <span className="ml-auto flex items-center gap-1.5 text-[10px] font-mono-num tabular-nums shrink-0">
              {renderGroupMarkerBadges(grp.items)}
              <span className="text-slate-400">{grp.items.length}</span>
            </span>
          </button>
          {isOpen && (
            <div className="pl-2 space-y-0.5">
              {grp.items.map((ch) => renderChapterBtn(ch))}
            </div>
          )}
        </div>
      );
    });
  };

  return (
    <aside className="w-60 xl:w-64 shrink-0 h-full flex flex-col bg-white/95 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 rounded-2xl overflow-hidden">
      {/* Compact Book Switcher & TOC Search */}
      <div className="p-3.5 border-b border-slate-100 dark:border-slate-800 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <select
            value={activeBook?.id || ''}
            onChange={(e) => {
              const target = books.find((b) => b.id === e.target.value);
              if (!target) return;
              const savedChapterId = lastChapterByBook?.[target.id];
              const resumeChapter =
                (savedChapterId && target.chapters.find((c) => c.id === savedChapterId)) ||
                target.chapters[0];
              if (resumeChapter) {
                onSelectChapter(target.id, resumeChapter.id);
              }
            }}
            className="flex-1 min-w-0 h-8 px-2.5 rounded-xl bg-[#F4F6FA] dark:bg-slate-800 border border-transparent hover:border-slate-200 dark:hover:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500 truncate"
          >
            {books.map((b) => (
              <option key={b.id} value={b.id}>
                《{b.title}》
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onOpenBookshelf}
            title="打开我的书架"
            className="h-8 w-8 rounded-xl bg-[#F4F6FA] dark:bg-slate-800 hover:bg-[#EEF4FF] hover:text-[#1D4ED8] text-slate-500 flex items-center justify-center shrink-0 transition-colors"
          >
            <Library className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={tocFilter}
                onChange={(e) => setTocFilter(e.target.value)}
                placeholder={
                  filterKeyPlot && filterInterested
                    ? '筛选关键剧情与感兴趣…'
                    : filterKeyPlot
                      ? '筛选关键剧情…'
                      : filterInterested
                        ? '筛选感兴趣章节…'
                        : '定位章节或简介…'
                }
                className="w-full h-8 pl-8 pr-3 rounded-xl bg-[#F7F8FA] dark:bg-slate-800/80 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
            <button
              type="button"
              onClick={handleToggleTrackButton}
              aria-pressed={autoTrack}
              aria-label="锁定追踪本章"
              title={
                !autoTrack
                  ? '开启锁定追踪并定位到本章'
                  : !isActiveVisible
                    ? '立即定位到当前章（锁定追踪中）'
                    : '锁定追踪本章已开启（点击关闭自动跟随）'
              }
              className={`h-8 w-8 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
                autoTrack
                  ? 'bg-[#EEF4FF] dark:bg-blue-950/60 border-blue-200/80 dark:border-blue-800/70 text-[#1D4ED8] dark:text-blue-400 hover:bg-blue-100/80 dark:hover:bg-blue-900/60'
                  : 'bg-[#F7F8FA] dark:bg-slate-800/80 border-transparent text-slate-400 hover:text-[#1D4ED8] dark:hover:text-blue-400 hover:bg-[#EEF4FF]/70 dark:hover:bg-slate-800'
              }`}
            >
              <LocateFixed className="w-3.5 h-3.5" />
            </button>
          </div>

          {onEditChapterMarker && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFilterKeyPlot((v) => !v)}
                  aria-pressed={filterKeyPlot}
                  className={`flex-1 h-7 px-2 rounded-lg border text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors ${
                    filterKeyPlot
                      ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'
                      : 'border-transparent bg-[#F7F8FA] dark:bg-slate-800/70 text-slate-500 dark:text-slate-400 hover:text-amber-600 dark:hover:text-amber-400'
                  }`}
                >
                  <Flag
                    className={`w-3 h-3 shrink-0 ${
                      filterKeyPlot || markerCounts.keyPlot > 0
                        ? 'text-amber-500 fill-current'
                        : ''
                    }`}
                  />
                  <span className="truncate">关键剧情</span>
                  {markerCounts.keyPlot > 0 && (
                    <span className="font-mono-num tabular-nums opacity-85">
                      {markerCounts.keyPlot}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setFilterInterested((v) => !v)}
                  aria-pressed={filterInterested}
                  className={`flex-1 h-7 px-2 rounded-lg border text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors ${
                    filterInterested
                      ? 'border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400'
                      : 'border-transparent bg-[#F7F8FA] dark:bg-slate-800/70 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400'
                  }`}
                >
                  <Heart
                    className={`w-3 h-3 shrink-0 ${
                      filterInterested || markerCounts.interested > 0
                        ? 'text-rose-500 fill-current'
                        : ''
                    }`}
                  />
                  <span className="truncate">感兴趣</span>
                  {markerCounts.interested > 0 && (
                    <span className="font-mono-num tabular-nums opacity-85">
                      {markerCounts.interested}
                    </span>
                  )}
                </button>
              </div>

              {filterKeyPlot && filterInterested && (
                <div className="flex items-center justify-between px-1 text-[10px] text-slate-400 dark:text-slate-500">
                  <span>已同时选中两项</span>
                  <div className="inline-flex items-center rounded-md bg-[#F4F6FA] dark:bg-slate-800 p-0.5 gap-0.5">
                    <button
                      type="button"
                      onClick={() => setMatchAllMarkers(false)}
                      aria-pressed={!matchAllMarkers}
                      className={`px-1.5 py-0.5 rounded text-[10px] transition-colors ${
                        !matchAllMarkers
                          ? 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-100 font-medium shadow-xs'
                          : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
                      }`}
                    >
                      满足任一
                    </button>
                    <button
                      type="button"
                      onClick={() => setMatchAllMarkers(true)}
                      aria-pressed={matchAllMarkers}
                      className={`px-1.5 py-0.5 rounded text-[10px] transition-colors ${
                        matchAllMarkers
                          ? 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-100 font-medium shadow-xs'
                          : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
                      }`}
                    >
                      同时满足
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Hierarchical Chapter Tree */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={scrollContainerRef}
          onScroll={() => {
            if (hoverPreview) setHoverPreview(null);
            if (visibilityRafRef.current === null) {
              visibilityRafRef.current = requestAnimationFrame(() => {
                visibilityRafRef.current = null;
                updateActiveVisibility();
              });
            }
          }}
          className="flex-1 overflow-y-auto p-2.5 space-y-1"
        >
        {tocModel.mode === 'empty' && (
          <div className="py-10 text-center text-xs text-slate-400">
            未找到匹配篇目
          </div>
        )}

        {tocModel.mode === 'marked' && (
          tocModel.searchMatches.length === 0 ? (
            <div className="py-10 px-3 text-center text-xs text-slate-400 leading-relaxed">
              {tocFilter.trim()
                ? '没有匹配的已标记章节'
                : filterKeyPlot && filterInterested
                  ? matchAllMarkers
                    ? '暂无同时标记「关键剧情」与「感兴趣」的章节，可切换为「满足任一」查看'
                    : '暂无「关键剧情」或「感兴趣」章节，悬停目录章节点击编辑图标或在正文标题旁添加标记'
                  : filterKeyPlot
                    ? '暂无「关键剧情」章节，悬停目录章节点击编辑图标或在正文标题旁添加标记'
                    : '暂无「感兴趣」章节，悬停目录章节点击编辑图标或在正文标题旁添加标记'}
            </div>
          ) : (
            <div className="space-y-0.5">
              {tocModel.searchMatches.map((ch) => renderChapterBtn(ch))}
            </div>
          )
        )}

        {tocModel.mode === 'search' && (
          tocModel.searchMatches.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              未找到匹配篇目
            </div>
          ) : (
            <div className="space-y-0.5">
              {tocModel.searchMatches
                .slice(0, SEARCH_RESULT_LIMIT)
                .map((ch) => renderChapterBtn(ch))}
              {tocModel.searchMatches.length > SEARCH_RESULT_LIMIT && (
                <div className="px-2.5 py-1.5 text-[11px] text-slate-400">
                  仅展示前 {SEARCH_RESULT_LIMIT} 条匹配结果，请缩小关键词范围
                </div>
              )}
            </div>
          )
        )}

        {tocModel.mode === 'derivedVolumes' && (
          tocModel.derivedVolumes.map((volGrp) => {
            const hasActive = volGrp.chapters.some((c) => c.id === currentChapterId);
            const explicit = expandedGroups[volGrp.key];
            const isOpen = explicit !== undefined ? explicit : hasActive;
            const noteTotal = volGrp.chapters.reduce(
              (acc, ch) => acc + (annotationCountsByChapter[ch.id] || 0),
              0
            );
            return (
              <div key={volGrp.key} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedGroups((prev) => ({
                      ...prev,
                      [volGrp.key]: !isOpen,
                    }))
                  }
                  className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-xs transition-colors text-left ${
                    hasActive
                      ? 'font-semibold text-[#1D4ED8] dark:text-blue-300 bg-blue-50/55 dark:bg-blue-950/35'
                      : volGrp.isFrontMatter
                        ? 'font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        : 'font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {isOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-75" />
                  )}
                  <span className="truncate">{volGrp.title}</span>
                  <span className="ml-auto flex items-center gap-1.5 shrink-0 font-mono-num tabular-nums">
                    {renderGroupMarkerBadges(volGrp.chapters)}
                    {noteTotal > 0 && (
                      <span className="text-[10px] text-[#3B82F6] dark:text-blue-400">
                        {noteTotal}
                      </span>
                    )}
                    <span className="text-[10px] text-slate-400">
                      {volGrp.chapters.length}
                    </span>
                  </span>
                </button>

                {isOpen && (
                  <div className="pl-2.5 space-y-0.5">
                    {renderChapterListWithChunking(volGrp.key, volGrp.chapters)}
                  </div>
                )}
              </div>
            );
          })
        )}

        {tocModel.mode === 'flat' && (
          <div className="space-y-0.5">
            {renderChapterListWithChunking(tocModel.flatKey, tocModel.flatChapters)}
          </div>
        )}

        {tocModel.mode === 'tree' && (
          tocModel.tree.map((vol) => {
            const isVolCollapsed = collapsedVols[vol.volumeId];
            const volHasActive = vol.volumeId === activeAncestors.volumeId;
            const volAllChapters = vol.sections.flatMap((sec) => sec.chapters);
            return (
              <div key={vol.volumeId} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedVols((prev) => ({
                      ...prev,
                      [vol.volumeId]: !prev[vol.volumeId],
                    }))
                  }
                  className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-xs font-semibold transition-colors text-left ${
                    volHasActive
                      ? 'text-[#1D4ED8] dark:text-blue-300 bg-blue-50/45 dark:bg-blue-950/30'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {isVolCollapsed ? (
                    <ChevronRight className="w-3.5 h-3.5 opacity-70 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" />
                  )}
                  <span className="truncate">{vol.volumeTitle}</span>
                  <span className="ml-auto flex items-center gap-1.5 font-mono-num tabular-nums shrink-0">
                    {renderGroupMarkerBadges(volAllChapters)}
                  </span>
                </button>

                {!isVolCollapsed && (
                  <div className="pl-2.5 space-y-0.5">
                    {vol.sections.map((sec) => {
                      const secKey = `${vol.volumeId}__${sec.sectionTitle}`;
                      const isSecCollapsed = collapsedSecs[secKey];
                      const secHasActive = secKey === activeAncestors.secKey;
                      return (
                        <div key={secKey} className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              setCollapsedSecs((prev) => ({
                                ...prev,
                                [secKey]: !prev[secKey],
                              }))
                            }
                            className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-xs font-medium transition-colors text-left ${
                              secHasActive
                                ? 'text-[#1D4ED8] dark:text-blue-300 bg-blue-50/35 dark:bg-blue-950/25'
                                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            {isSecCollapsed ? (
                              <ChevronRight className="w-3 h-3 opacity-70 shrink-0" />
                            ) : (
                              <ChevronDown className="w-3 h-3 opacity-70 shrink-0" />
                            )}
                            <span className="truncate">{sec.sectionTitle}</span>
                            <span className="ml-auto flex items-center gap-1.5 text-[10px] font-mono-num tabular-nums shrink-0">
                              {renderGroupMarkerBadges(sec.chapters)}
                              <span className="text-slate-400">{sec.chapters.length}</span>
                            </span>
                          </button>

                          {!isSecCollapsed && (
                            <div className="pl-3.5 space-y-0.5">
                              {renderChapterListWithChunking(secKey, sec.chapters)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

        {!isActiveVisible && activeBook && currentChapterId && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3">
            <button
              type="button"
              onClick={handleLocateCurrentChapter}
              className="pointer-events-auto h-7 px-3 rounded-full bg-white/95 dark:bg-slate-800/95 backdrop-blur-md border border-blue-200/90 dark:border-blue-700/80 text-[11px] font-medium text-[#1D4ED8] dark:text-blue-300 shadow-lg hover:bg-[#EEF4FF] dark:hover:bg-blue-950/80 inline-flex items-center gap-1.5 transition-all"
            >
              <LocateFixed className="w-3 h-3 shrink-0" />
              <span>回到本章</span>
            </button>
          </div>
        )}
      </div>

      {hoverPreview &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{
              left: `${Math.min(
                Math.max(12, hoverPreview.right + 12),
                window.innerWidth - 332
              )}px`,
              top: `${Math.min(
                Math.max(12, hoverPreview.top - 8),
                window.innerHeight - 240
              )}px`,
            }}
            className={`pointer-events-none fixed z-[80] w-[320px] max-h-[340px] overflow-hidden rounded-2xl bg-white/98 dark:bg-slate-900/98 backdrop-blur-md border shadow-2xl p-4 space-y-2.5 ${
              hoverPreview.marker.keyPlot
                ? 'border-amber-300/90 dark:border-amber-700/80'
                : hoverPreview.marker.interested
                  ? 'border-rose-300/90 dark:border-rose-700/80'
                  : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            {(hoverPreview.chapter.volumeTitle !== '正文卷' ||
              (hoverPreview.chapter.sectionTitle &&
                hoverPreview.chapter.sectionTitle !== activeBook?.title)) && (
              <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                {[hoverPreview.chapter.volumeTitle, hoverPreview.chapter.sectionTitle]
                  .filter((s) => s && s !== '正文卷' && s !== hoverPreview.chapter.chapterTitle)
                  .join(' · ')}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              {hoverPreview.marker.keyPlot && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800/70 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  <Flag className="w-3 h-3 fill-current" />
                  <span>关键剧情</span>
                </span>
              )}
              {hoverPreview.marker.interested && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200/80 dark:border-rose-800/70 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  <Heart className="w-3 h-3 fill-current" />
                  <span>感兴趣</span>
                </span>
              )}
              {!hoverPreview.marker.keyPlot && !hoverPreview.marker.interested && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  <FileText className="w-3 h-3" />
                  <span>章节简介</span>
                </span>
              )}
            </div>

            <div className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
              {hoverPreview.chapter.chapterTitle}
            </div>

            {hoverPreview.marker.summary.trim() ? (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap break-words line-clamp-[10]">
                {hoverPreview.marker.summary.trim()}
              </p>
            ) : (
              <p className="text-xs text-slate-400 dark:text-slate-500 italic">
                暂无简介，点击目录项右侧编辑图标可添加看点
              </p>
            )}
          </div>,
          document.body
        )}
    </aside>
  );
};
