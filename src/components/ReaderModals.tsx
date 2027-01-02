import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, BookOpenCheck, Hourglass, Link2, MapPin, Search, Sparkles, Tag, User, Users, X } from 'lucide-react';
import { getAiAnnotationKind } from '../lib/annotationAnchor';
import { stripMarkdownPreview } from './MarkdownContent';
import {
  formatCalendarLabel,
  formatLifeDate,
  getEntityAliasNames,
  getEntityAllNames,
  getPersonStatusNote,
  isAliasRelation,
  normalizeDomainMode,
} from '../lib/entityUtils';
import {
  AnnotationItem,
  BookData,
  ChapterData,
  EntityCategory,
  EntityDomainMode,
  UserEntityMark,
} from '../types/reader';

type SearchScope = 'all' | 'book' | 'chapter' | 'range';

const MAX_PASSAGE_RESULTS = 40;
const MAX_NOTE_RESULTS = 20;

/* 1. Global Search Modal */
export const GlobalSearchModal: React.FC<{
  open: boolean;
  onClose: () => void;
  books: BookData[];
  annotations: AnnotationItem[];
  currentBookId?: string;
  currentChapterId?: string;
  entityMarks?: UserEntityMark[];
  onJumpToParagraph: (
    bookId: string,
    chapterId: string,
    paragraphId: string,
    annotationId?: string
  ) => void;
}> = ({
  open,
  onClose,
  books,
  annotations,
  currentBookId,
  currentChapterId,
  entityMarks = [],
  onJumpToParagraph,
}) => {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [targetBookId, setTargetBookId] = useState(currentBookId || books[0]?.id || '');
  const [targetChapterId, setTargetChapterId] = useState(currentChapterId || '');
  const [rangeStartIdx, setRangeStartIdx] = useState(0);
  const [rangeEndIdx, setRangeEndIdx] = useState(0);
  const [includeAliases, setIncludeAliases] = useState(true);
  const deferredQuery = useDeferredValue(query);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const nextBook =
      books.find((b) => b.id === currentBookId) ||
      books.find((b) => b.id === targetBookId) ||
      books[0];
    if (!nextBook) return;
    if (nextBook.id !== targetBookId) {
      setTargetBookId(nextBook.id);
    }
    const chIdx = nextBook.chapters.findIndex((c) => c.id === currentChapterId);
    if (chIdx >= 0) {
      setTargetChapterId(nextBook.chapters[chIdx].id);
      if (rangeStartIdx === 0 && rangeEndIdx === 0) {
        setRangeStartIdx(chIdx);
        setRangeEndIdx(Math.min(nextBook.chapters.length - 1, chIdx + 9));
      }
    } else if (nextBook.chapters[0]) {
      setTargetChapterId(nextBook.chapters[0].id);
      if (rangeEndIdx === 0) {
        setRangeStartIdx(0);
        setRangeEndIdx(Math.min(nextBook.chapters.length - 1, 9));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currentBookId, currentChapterId]);

  const activeBook = useMemo(
    () => books.find((b) => b.id === targetBookId) || books[0],
    [books, targetBookId]
  );

  const safeRange = useMemo(() => {
    const maxIdx = Math.max(0, (activeBook?.chapters.length || 1) - 1);
    const s = Math.min(Math.max(0, rangeStartIdx), maxIdx);
    const e = Math.min(Math.max(0, rangeEndIdx), maxIdx);
    return { lo: Math.min(s, e), hi: Math.max(s, e) };
  }, [activeBook?.chapters.length, rangeEndIdx, rangeStartIdx]);

  const scopedBooksAndChapters = useMemo(() => {
    if (scope === 'all') {
      return books.map((book) => ({ book, chapters: book.chapters }));
    }
    if (!activeBook) return [];
    if (scope === 'book') {
      return [{ book: activeBook, chapters: activeBook.chapters }];
    }
    if (scope === 'chapter') {
      const ch =
        activeBook.chapters.find((c) => c.id === targetChapterId) || activeBook.chapters[0];
      return ch ? [{ book: activeBook, chapters: [ch] }] : [];
    }
    return [
      {
        book: activeBook,
        chapters: activeBook.chapters.slice(safeRange.lo, safeRange.hi + 1),
      },
    ];
  }, [activeBook, books, safeRange.hi, safeRange.lo, scope, targetChapterId]);

  const aliasExpansion = useMemo(() => {
    const rawQ = deferredQuery.trim();
    const qLower = rawQ.toLowerCase();
    if (!qLower || entityMarks.length === 0) return { extraTerms: [] as string[], ownerNames: [] as string[] };

    const allowedBookIds =
      scope === 'all' ? null : new Set(scopedBooksAndChapters.map((x) => x.book.id));
    const extras = new Set<string>();
    const owners = new Set<string>();

    for (const mark of entityMarks) {
      if (allowedBookIds && !allowedBookIds.has(mark.bookId)) continue;
      const allNames = getEntityAllNames(mark);
      if (allNames.length <= 1) continue;
      const matched = allNames.some((n) => n.toLowerCase() === qLower);
      if (!matched) continue;
      owners.add(mark.name.trim());
      for (const n of allNames) {
        if (n.toLowerCase() !== qLower) extras.add(n);
      }
    }

    return {
      extraTerms: Array.from(extras),
      ownerNames: Array.from(owners),
    };
  }, [deferredQuery, entityMarks, scope, scopedBooksAndChapters]);

  const activeTerms = useMemo(() => {
    const base = deferredQuery.trim();
    if (!base) return [] as { raw: string; lower: string; isAlias: boolean }[];
    const list = [{ raw: base, lower: base.toLowerCase(), isAlias: false }];
    if (includeAliases) {
      for (const alias of aliasExpansion.extraTerms) {
        list.push({ raw: alias, lower: alias.toLowerCase(), isAlias: true });
      }
    }
    return list;
  }, [aliasExpansion.extraTerms, deferredQuery, includeAliases]);

  const results = useMemo(() => {
    if (activeTerms.length === 0) {
      return { passages: [], notes: [], passagesTruncated: false, notesTruncated: false };
    }

    const allowedChapterSet =
      scope === 'all'
        ? null
        : new Set(
            scopedBooksAndChapters.flatMap(({ book, chapters }) =>
              chapters.map((ch) => `${book.id}::${ch.id}`)
            )
          );

    const passages: {
      bookId: string;
      bookTitle: string;
      chapterId: string;
      chapterTitle: string;
      paragraphId: string;
      indexLabel: string;
      excerpt: string;
      matchedAlias?: string;
    }[] = [];
    let passagesTruncated = false;

    outer: for (const { book, chapters } of scopedBooksAndChapters) {
      for (const ch of chapters) {
        const chTitleLower = ch.chapterTitle.toLowerCase();
        for (const p of ch.paragraphs) {
          const origLower = p.originalText.toLowerCase();
          const transLower = p.translation.toLowerCase();
          const hit = activeTerms.find(
            (term) =>
              origLower.includes(term.lower) ||
              transLower.includes(term.lower) ||
              chTitleLower.includes(term.lower)
          );
          if (hit) {
            if (passages.length >= MAX_PASSAGE_RESULTS) {
              passagesTruncated = true;
              break outer;
            }
            passages.push({
              bookId: book.id,
              bookTitle: book.title,
              chapterId: ch.id,
              chapterTitle: ch.chapterTitle,
              paragraphId: p.id,
              indexLabel: p.indexLabel,
              excerpt: p.originalText,
              matchedAlias: hit.isAlias ? hit.raw : undefined,
            });
          }
        }
      }
    }

    const matchedNotes = annotations.filter((a) => {
      if (allowedChapterSet && !allowedChapterSet.has(`${a.bookId}::${a.chapterId}`)) {
        return false;
      }
      const quoteLower = a.quote.toLowerCase();
      const noteLower = a.note.toLowerCase();
      return activeTerms.some(
        (term) =>
          quoteLower.includes(term.lower) ||
          noteLower.includes(term.lower) ||
          a.tags.some((t) => t.toLowerCase().includes(term.lower))
      );
    });

    return {
      passages,
      notes: matchedNotes.slice(0, MAX_NOTE_RESULTS),
      passagesTruncated,
      notesTruncated: matchedNotes.length > MAX_NOTE_RESULTS,
    };
  }, [activeTerms, annotations, scope, scopedBooksAndChapters]);

  if (!open) return null;

  const scopedChapterCount = scopedBooksAndChapters.reduce(
    (sum, item) => sum + item.chapters.length,
    0
  );

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px] flex items-start justify-center pt-14 sm:pt-20 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-w-2xl w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        <div className="p-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-3">
          <Search className="w-4 h-4 text-blue-600 shrink-0 ml-1" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索典籍原文、白话译文或个人批注（支持关联人物别名）…"
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Scope Controls */}
        <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/60 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-200/65 dark:bg-slate-800">
              {(
                [
                  { id: 'all', label: '全部书目' },
                  { id: 'book', label: '当前图书' },
                  { id: 'chapter', label: '当前章节' },
                  { id: 'range', label: '指定章节范围' },
                ] as { id: SearchScope; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setScope(item.id);
                    if (item.id === 'range' && activeBook && activeBook.chapters.length > 0) {
                      const curIdx = activeBook.chapters.findIndex((c) => c.id === targetChapterId);
                      if (curIdx >= 0 && rangeStartIdx === 0 && rangeEndIdx === 0) {
                        setRangeStartIdx(curIdx);
                        setRangeEndIdx(Math.min(activeBook.chapters.length - 1, curIdx + 9));
                      }
                    }
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    scope === item.id
                      ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-300 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {scope !== 'all' && (
              <span className="text-[11px] text-slate-400 font-mono-num tabular-nums">
                范围：{scopedChapterCount} 章
              </span>
            )}
          </div>

          {scope !== 'all' && activeBook && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={activeBook.id}
                onChange={(e) => {
                  const next = books.find((b) => b.id === e.target.value);
                  if (!next) return;
                  setTargetBookId(next.id);
                  setTargetChapterId(next.chapters[0]?.id || '');
                  setRangeStartIdx(0);
                  setRangeEndIdx(Math.max(0, Math.min(next.chapters.length - 1, 9)));
                }}
                className="h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:border-blue-500 max-w-[180px] truncate"
              >
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    《{b.title}》
                  </option>
                ))}
              </select>

              {scope === 'chapter' && (
                <select
                  value={targetChapterId || activeBook.chapters[0]?.id || ''}
                  onChange={(e) => setTargetChapterId(e.target.value)}
                  className="flex-1 min-w-[160px] h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-none focus:border-blue-500 truncate"
                >
                  {activeBook.chapters.map((ch, idx) => (
                    <option key={ch.id} value={ch.id}>
                      {idx + 1}. {ch.chapterTitle}
                    </option>
                  ))}
                </select>
              )}

              {scope === 'range' && (
                <div className="flex-1 min-w-[240px] flex items-center gap-1.5">
                  <select
                    value={safeRange.lo}
                    onChange={(e) => setRangeStartIdx(Number(e.target.value))}
                    aria-label="起始章节"
                    className="flex-1 min-w-0 h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-none focus:border-blue-500 truncate"
                  >
                    {activeBook.chapters.map((ch, idx) => (
                      <option key={ch.id} value={idx}>
                        {idx + 1}. {ch.chapterTitle}
                      </option>
                    ))}
                  </select>
                  <span className="text-[11px] text-slate-400 shrink-0">至</span>
                  <select
                    value={safeRange.hi}
                    onChange={(e) => setRangeEndIdx(Number(e.target.value))}
                    aria-label="结束章节"
                    className="flex-1 min-w-0 h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-none focus:border-blue-500 truncate"
                  >
                    {activeBook.chapters.map((ch, idx) => (
                      <option key={ch.id} value={idx}>
                        {idx + 1}. {ch.chapterTitle}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {aliasExpansion.extraTerms.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0 text-indigo-600 dark:text-indigo-300">
                <Link2 className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {includeAliases ? '已同步检索关联名称：' : '检测到关联名称：'}
                  {aliasExpansion.extraTerms.join('、')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIncludeAliases((v) => !v)}
                aria-pressed={includeAliases}
                className={`px-2 py-0.5 rounded-md border text-[10.5px] font-medium shrink-0 transition-colors ${
                  includeAliases
                    ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 hover:text-indigo-600'
                }`}
              >
                {includeAliases ? '已含别名' : '仅搜原词'}
              </button>
            </div>
          )}
        </div>

        <div className="max-h-[58vh] overflow-y-auto p-4 space-y-4">
          {!query.trim() ? (
            <div className="py-10 text-center text-xs text-slate-400">
              {scope === 'range'
                ? `输入关键词，将在第 ${safeRange.lo + 1}–${safeRange.hi + 1} 章范围内检索`
                : scope === 'chapter'
                  ? '输入关键词，将在当前选中章节内检索'
                  : scope === 'book'
                    ? `输入关键词，将在《${activeBook?.title || ''}》全书内检索`
                    : '输入关键词即可检索全部典籍与个人批注（支持关联人物的别名同步查找）'}
            </div>
          ) : results.passages.length === 0 && results.notes.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              在当前查找范围内未找到与“{query}”相关的内容
            </div>
          ) : (
            <>
              {results.passages.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold text-slate-400 px-1 flex items-center justify-between">
                    <span>典籍原文匹配 ({results.passages.length}{results.passagesTruncated ? '+' : ''})</span>
                    {results.passagesTruncated && (
                      <span className="font-normal">仅显示前 {MAX_PASSAGE_RESULTS} 条，可缩小章节范围</span>
                    )}
                  </div>
                  {results.passages.map((r) => (
                    <button
                      key={`${r.bookId}-${r.chapterId}-${r.paragraphId}`}
                      type="button"
                      onClick={() => {
                        onJumpToParagraph(r.bookId, r.chapterId, r.paragraphId);
                        onClose();
                      }}
                      className="w-full text-left p-3 rounded-xl border border-slate-200/70 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700 hover:bg-blue-50/40 dark:hover:bg-blue-950/30 transition-colors space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-blue-600 dark:text-blue-400 truncate">
                            {r.bookTitle} · {r.chapterTitle} ({r.indexLabel})
                          </span>
                          {r.matchedAlias && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-[10px] font-medium text-indigo-600 dark:text-indigo-300 shrink-0">
                              别名：{r.matchedAlias}
                            </span>
                          )}
                        </div>
                        <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </div>
                      <p className="text-xs font-classical text-slate-700 dark:text-slate-300 line-clamp-2">
                        {r.excerpt}
                      </p>
                    </button>
                  ))}
                </div>
              )}

              {results.notes.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold text-slate-400 px-1 flex items-center justify-between">
                    <span>个人批注匹配 ({results.notes.length}{results.notesTruncated ? '+' : ''})</span>
                    {results.notesTruncated && (
                      <span className="font-normal">仅显示前 {MAX_NOTE_RESULTS} 条</span>
                    )}
                  </div>
                  {results.notes.map((n) => {
                    const aiKind = getAiAnnotationKind(n);
                    return (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          onJumpToParagraph(n.bookId, n.chapterId, n.paragraphId, n.id);
                          onClose();
                        }}
                        className={`w-full text-left p-3 rounded-xl border transition-colors space-y-1 ${
                          aiKind
                            ? 'border-violet-200/80 dark:border-violet-800/60 border-dashed bg-violet-50/45 dark:bg-violet-950/25 hover:border-violet-400'
                            : 'border-amber-200/70 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20 hover:border-amber-400'
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          {aiKind && (
                            <span className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-violet-700 dark:text-violet-300 shrink-0">
                              <Sparkles className="w-2.5 h-2.5" />
                              {aiKind === 'define' ? 'AI 释义' : 'AI 札记'}
                            </span>
                          )}
                          <p className="text-xs font-medium text-slate-800 dark:text-slate-100 line-clamp-1">
                            “{n.quote}”
                          </p>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                          {stripMarkdownPreview(n.note)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

/* 2. Chapter Scholarly Commentaries Modal */
export const ScholarsModal: React.FC<{
  open: boolean;
  onClose: () => void;
  book: BookData;
  chapter: ChapterData;
}> = ({ open, onClose, book, chapter }) => {
  if (!open) return null;

  const scholarEntries: {
    paraLabel: string;
    source: string;
    author: string;
    title: string;
    content: string;
  }[] = [];

  for (const p of chapter.paragraphs) {
    if (p.scholarNotes) {
      for (const sn of p.scholarNotes) {
        scholarEntries.push({
          paraLabel: p.indexLabel,
          source: sn.source,
          author: sn.author,
          title: sn.title,
          content: sn.content,
        });
      }
    }
    for (const seg of p.segments || []) {
      if (seg.type === 'comment' && seg.commentId && book.inlineComments[seg.commentId]) {
        const c = book.inlineComments[seg.commentId];
        scholarEntries.push({
          paraLabel: p.indexLabel,
          source: c.author,
          author: c.author,
          title: '随文辑注',
          content: c.content,
        });
      }
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/35 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-w-2xl w-full max-h-[80vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <BookOpenCheck className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                名家辑注汇编 · {chapter.chapterTitle}
              </h3>
              <p className="text-[11px] text-slate-400">
                共收录本篇随文注疏与历代评点 {scholarEntries.length} 则
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {scholarEntries.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              本篇暂无预置名家注疏，可使用右侧“AI 精读”生成学者视角解析。
            </div>
          ) : (
            scholarEntries.map((item, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-1.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-blue-700 dark:text-blue-400">
                    {item.source} · {item.title}
                  </span>
                  <span className="font-mono-num text-slate-400">第 {item.paraLabel} 段</span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {item.content}
                </p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

/* 3. Book Entities (Person & Place) & Timeline Modal */
export const EntitiesModal: React.FC<{
  open: boolean;
  onClose: () => void;
  book: BookData;
  userEntityMarks: UserEntityMark[];
  onAskAiAboutEntity: (name: string, category?: EntityCategory) => void;
  onJumpToParagraph: (
    bookId: string,
    chapterId: string,
    paragraphId: string,
    entityTarget?: { id: string; name: string; category: EntityCategory }
  ) => void;
}> = ({ open, onClose, book, userEntityMarks, onAskAiAboutEntity, onJumpToParagraph }) => {
  const [filterCat, setFilterCat] = useState<'all' | EntityCategory>('all');

  if (!open) return null;

  const bookUserMarks = userEntityMarks.filter((m) => m.bookId === book.id);
  const builtinEntities = Object.values(book.entities);
  const builtinLocMap = new Map<string, { chapterId: string; paragraphId: string }>();
  for (const ch of book.chapters) {
    for (const p of ch.paragraphs) {
      for (const seg of p.segments || []) {
        if (seg.type === 'entity' && seg.entityId && !builtinLocMap.has(seg.entityId)) {
          builtinLocMap.set(seg.entityId, { chapterId: ch.id, paragraphId: p.id });
        }
      }
    }
  }

  const combined = [
    ...bookUserMarks.map((m) => ({
      id: m.id,
      source: 'user' as const,
      category: m.category,
      domainMode: normalizeDomainMode(m.domainMode) as EntityDomainMode,
      name: m.name,
      subLabel: m.category === 'person' ? getPersonStatusNote(m) : m.subLabel,
      role: m.role,
      bio: m.bio,
      calendarLabel: formatCalendarLabel(m.calendar, m.calendarDetail),
      courtesyName: m.courtesyName || '',
      birthText: formatLifeDate(m.birthYear, m.birthMonth, m.birthDay, m.birthEra, m.calendar),
      deathText: formatLifeDate(m.deathYear, m.deathMonth, m.deathDay, m.deathEra, m.calendar),
      chapterId: m.chapterId,
      paragraphId: m.paragraphId,
      expCount: (m.experiences || []).length,
      relCount: (m.relations || []).filter((r) => !isAliasRelation(r)).length,
      aliasNames: getEntityAliasNames(m),
      chgCount: (m.placeChanges || []).length,
      affParents: (m.placeAffiliations || []).map((a) => a.parent).filter(Boolean),
    })),
    ...builtinEntities.map((e) => {
      const loc = builtinLocMap.get(e.id);
      return {
        id: e.id,
        source: 'builtin' as const,
        category: (e.category || 'person') as EntityCategory,
        domainMode: 'classic' as EntityDomainMode,
        name: e.name,
        subLabel: e.eraOrDates || '',
        role: e.role,
        bio: e.bio,
        calendarLabel: '',
        courtesyName: '',
        birthText: '',
        deathText: '',
        chapterId: loc?.chapterId || '',
        paragraphId: loc?.paragraphId || '',
        expCount: 0,
        relCount: 0,
        aliasNames: [] as string[],
        chgCount: 0,
        affParents: [] as string[],
      };
    }),
  ].filter((item) => (filterCat === 'all' ? true : item.category === filterCat));

  const personCount =
    bookUserMarks.filter((m) => m.category === 'person').length +
    builtinEntities.filter((e) => (e.category || 'person') === 'person').length;
  const placeCount =
    bookUserMarks.filter((m) => m.category === 'place').length +
    builtinEntities.filter((e) => e.category === 'place').length;
  const termCount =
    bookUserMarks.filter((m) => m.category === 'term').length +
    builtinEntities.filter((e) => e.category === 'term').length;
  const periodCount =
    bookUserMarks.filter((m) => m.category === 'period').length +
    builtinEntities.filter((e) => e.category === 'period').length;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/35 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-w-3xl w-full max-h-[84vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
              <Users className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                名物词条 · 《{book.title}》
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                划选正文可随时标记人物、地点、专有名词或时段，点击右侧回溯可定位到原文段落
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Clean Segmented Control Filter Bar */}
        <div className="px-5 py-2.5 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between bg-slate-50/50 dark:bg-slate-900/50">
          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setFilterCat('all')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap tabular-nums ${
                filterCat === 'all'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              全部 ({personCount + placeCount + termCount + periodCount})
            </button>
            <button
              type="button"
              onClick={() => setFilterCat('person')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap tabular-nums ${
                filterCat === 'person'
                  ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                  : 'text-slate-500 hover:text-indigo-600'
              }`}
            >
              <User className="w-3 h-3" />
              <span>人物 ({personCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setFilterCat('place')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap tabular-nums ${
                filterCat === 'place'
                  ? 'bg-white dark:bg-slate-700 text-orange-600 dark:text-orange-300 shadow-xs'
                  : 'text-slate-500 hover:text-orange-600'
              }`}
            >
              <MapPin className="w-3 h-3" />
              <span>地点 ({placeCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setFilterCat('term')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap tabular-nums ${
                filterCat === 'term'
                  ? 'bg-white dark:bg-slate-700 text-teal-600 dark:text-teal-300 shadow-xs'
                  : 'text-slate-500 hover:text-teal-600'
              }`}
            >
              <Tag className="w-3 h-3" />
              <span>专有名词 ({termCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setFilterCat('period')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap tabular-nums ${
                filterCat === 'period'
                  ? 'bg-white dark:bg-slate-700 text-sky-600 dark:text-sky-300 shadow-xs'
                  : 'text-slate-500 hover:text-sky-600'
              }`}
            >
              <Hourglass className="w-3 h-3" />
              <span>时段 ({periodCount})</span>
            </button>
          </div>

          <span className="text-[11px] text-slate-400 tabular-nums hidden sm:inline">
            共 {combined.length} 条
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 content-start">
          {combined.length === 0 ? (
            <div className="col-span-full py-12 text-center text-xs text-slate-400">
              当前分类暂无词条；在阅读正文划选文本，点击“标人物 / 标地点 / 标名词 / 标时段”即可添加。
            </div>
          ) : (
            combined.map((ent) => {
              const isPlace = ent.category === 'place';
              const isTerm = ent.category === 'term';
              const isPeriod = ent.category === 'period';
              const metaParts = [
                isPlace ? '地点' : isTerm ? '专有名词' : isPeriod ? '时段' : '人物',
                ent.source === 'user' ? (ent.domainMode === 'fiction' ? '小说' : '古籍') : '内置',
                ent.source === 'user' ? '自建' : '',
                ent.calendarLabel,
              ].filter(Boolean);

              return (
                <div
                  key={`${ent.source}-${ent.id}`}
                  className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 p-3 flex flex-col justify-between gap-2 transition-colors"
                >
                  <div className="space-y-1.5 min-w-0">
                    {/* Top Hairline Metadata */}
                    <div className="flex items-center justify-between gap-1.5 text-[11px]">
                      <div className="flex items-center gap-1.5 min-w-0 truncate">
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
                            isPlace
                              ? 'bg-orange-50 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400'
                              : isTerm
                                ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400'
                                : isPeriod
                                  ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400'
                                  : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          {isPlace ? (
                            <MapPin className="w-2.5 h-2.5" />
                          ) : isTerm ? (
                            <Tag className="w-2.5 h-2.5" />
                          ) : isPeriod ? (
                            <Hourglass className="w-2.5 h-2.5" />
                          ) : (
                            <User className="w-2.5 h-2.5" />
                          )}
                        </span>
                        <span className="text-slate-400 dark:text-slate-500 truncate">
                          {metaParts.join(' · ')}
                        </span>
                      </div>
                      {ent.subLabel && (
                        <span className="tabular-nums font-mono-num text-[10px] text-slate-400 shrink-0 max-w-[92px] truncate">
                          {ent.subLabel}
                        </span>
                      )}
                    </div>

                    {/* Title & Courtesy/Alias */}
                    <div className="flex flex-wrap items-baseline gap-1.5">
                      <span className="text-sm font-bold font-classical text-slate-900 dark:text-slate-100 leading-snug">
                        {ent.name}
                      </span>
                      {ent.courtesyName && (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {ent.courtesyName}
                        </span>
                      )}
                    </div>

                    {ent.role && (
                      <div
                        className={`text-[11px] font-medium truncate ${
                          isPlace
                            ? 'text-orange-700 dark:text-orange-400'
                            : isTerm
                              ? 'text-teal-700 dark:text-teal-400'
                              : isPeriod
                                ? 'text-sky-700 dark:text-sky-400'
                                : 'text-blue-600 dark:text-blue-400'
                        }`}
                      >
                        {ent.role}
                      </div>
                    )}

                    {!isPlace && !isTerm && !isPeriod && (ent.birthText || ent.deathText) && (
                      <div className="text-[11px] tabular-nums font-mono-num text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-2">
                        {ent.birthText && <span>生 {ent.birthText}</span>}
                        {ent.deathText && <span>逝 {ent.deathText}</span>}
                      </div>
                    )}

                    <p className="text-[11.5px] text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">
                      {ent.bio ? stripMarkdownPreview(ent.bio) : '暂无备注'}
                    </p>
                    {!isPlace && !isTerm && !isPeriod && ent.aliasNames.length > 0 && (
                      <div className="text-[10.5px] text-indigo-600/85 dark:text-indigo-300/85 flex items-center gap-1 min-w-0">
                        <Link2 className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate">
                          关联名：{ent.aliasNames.join('、')}
                        </span>
                      </div>
                    )}
                    {!isPlace && !isTerm && !isPeriod && (ent.expCount > 0 || ent.relCount > 0) && (
                      <div className="text-[10.5px] text-indigo-600/85 dark:text-indigo-300/85 tabular-nums flex flex-wrap gap-x-2">
                        {ent.expCount > 0 && <span>经历 {ent.expCount} 条</span>}
                        {ent.relCount > 0 && <span>关系 {ent.relCount} 条</span>}
                      </div>
                    )}
                    {isPlace && (ent.affParents.length > 0 || ent.chgCount > 0) && (
                      <div className="text-[10.5px] text-orange-600/85 dark:text-orange-300/85 tabular-nums flex flex-wrap gap-x-2">
                        {ent.affParents.length > 0 && (
                          <span className="truncate">
                            隶属：{ent.affParents.slice(0, 2).join('、')}
                          </span>
                        )}
                        {ent.chgCount > 0 && <span>变迁 {ent.chgCount} 条</span>}
                      </div>
                    )}
                  </div>

                  {/* Crisp Hairline Footer */}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onAskAiAboutEntity(ent.name, ent.category);
                      }}
                      className="font-medium text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 flex items-center gap-1 transition-colors whitespace-nowrap"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>{isPlace ? '考证地理' : isTerm ? '考证词条' : isPeriod ? '考证时段' : 'AI 考据'}</span>
                    </button>

                    {ent.chapterId && ent.paragraphId && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onJumpToParagraph(book.id, ent.chapterId, ent.paragraphId, {
                            id: ent.id,
                            name: ent.name,
                            category: ent.category,
                          });
                        }}
                        className="font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 flex items-center gap-0.5 transition-colors whitespace-nowrap"
                      >
                        <span>回溯原文</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
