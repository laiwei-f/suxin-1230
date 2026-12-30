import React, { useEffect, useState } from 'react';
import { Flag, Heart, Trash2, X } from 'lucide-react';
import { ChapterMarker, isChapterMarkerActive } from '../types/reader';

interface ChapterMarkerModalProps {
  open: boolean;
  chapterTitle: string;
  volumeLabel?: string;
  initialMarker?: ChapterMarker;
  onClose: () => void;
  onSave: (marker: ChapterMarker) => void;
}

const MAX_SUMMARY_LEN = 1000;

export const ChapterMarkerModal: React.FC<ChapterMarkerModalProps> = ({
  open,
  chapterTitle,
  volumeLabel,
  initialMarker,
  onClose,
  onSave,
}) => {
  const [keyPlot, setKeyPlot] = useState(false);
  const [interested, setInterested] = useState(false);
  const [summary, setSummary] = useState('');

  useEffect(() => {
    if (!open) return;
    setKeyPlot(Boolean(initialMarker?.keyPlot));
    setInterested(Boolean(initialMarker?.interested));
    setSummary(initialMarker?.summary || '');
  }, [open, initialMarker]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const hasExisting = isChapterMarkerActive(initialMarker);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      keyPlot,
      interested,
      summary: summary.trim().slice(0, MAX_SUMMARY_LEN),
    });
    onClose();
  };

  const handleClear = () => {
    onSave({ keyPlot: false, interested: false, summary: '' });
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="min-w-0">
            {volumeLabel && (
              <div className="text-[11px] text-slate-400 dark:text-slate-500 mb-0.5 truncate">
                {volumeLabel}
              </div>
            )}
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
              {chapterTitle} · 章节标记
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setKeyPlot((v) => !v)}
              aria-pressed={keyPlot}
              className={`h-9 px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
                keyPlot
                  ? 'border-amber-500 bg-amber-500 text-white shadow-xs'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:border-amber-300 hover:text-amber-600 dark:hover:text-amber-400'
              }`}
            >
              <Flag className={`w-3.5 h-3.5 ${keyPlot ? 'fill-current' : ''}`} />
              <span>关键剧情</span>
            </button>

            <button
              type="button"
              onClick={() => setInterested((v) => !v)}
              aria-pressed={interested}
              className={`h-9 px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
                interested
                  ? 'border-rose-500 bg-rose-500 text-white shadow-xs'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:border-rose-300 hover:text-rose-600 dark:hover:text-rose-400'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${interested ? 'fill-current' : ''}`} />
              <span>感兴趣</span>
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <label
                htmlFor="chapter-marker-summary"
                className="font-medium text-slate-600 dark:text-slate-300"
              >
                章节简介 / 看点
              </label>
              <span className="font-mono-num text-slate-400">
                {summary.length} / {MAX_SUMMARY_LEN}
              </span>
            </div>
            <textarea
              id="chapter-marker-summary"
              rows={4}
              maxLength={MAX_SUMMARY_LEN}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  onSave({
                    keyPlot,
                    interested,
                    summary: summary.trim().slice(0, MAX_SUMMARY_LEN),
                  });
                  onClose();
                }
              }}
              placeholder="输入本章核心剧情、名场面或后续伏笔（悬浮在目录章节上时自动显示）…"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3 py-2.5 text-xs text-slate-800 dark:text-slate-100 leading-relaxed placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-900/60">
          {hasExisting ? (
            <button
              type="button"
              onClick={handleClear}
              className="h-8 px-2.5 rounded-xl text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>清除标记</span>
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
            >
              取消
            </button>
            <button
              type="submit"
              className="h-8 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
            >
              保存
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
