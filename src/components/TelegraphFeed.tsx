import { useMemo } from 'react';
import { useGameStore } from '../store/useGameStore';
import type { TelegraphCategory } from '../types/engine';

const FILTER_TABS: { id: 'ALL' | TelegraphCategory; label: string }[] = [
  { id: 'ALL', label: '全部' },
  { id: 'URGENT', label: '特急' },
  { id: 'NAVAL', label: '海情' },
  { id: 'LAND', label: '陆情' },
  { id: 'LOGISTICS', label: '后勤' },
];

export function TelegraphFeed() {
  const telegraphLog = useGameStore((s) => s.telegraphLog);
  const activeFilter = useGameStore((s) => s.activeTelegraphFilter);
  const setFilter = useGameStore((s) => s.setTelegraphFilter);

  const filtered = useMemo(() => {
    if (activeFilter === 'ALL') return telegraphLog;
    if (activeFilter === 'URGENT') {
      return telegraphLog.filter((m) => m.category === 'URGENT' || m.priority === 'URGENT');
    }
    return telegraphLog.filter((m) => m.category === activeFilter);
  }, [telegraphLog, activeFilter]);

  return (
    <aside className="flex flex-col h-full bg-terminal-bg overflow-hidden">
      {/* Header */}
      <div className="h-9 shrink-0 px-3 border-b border-terminal-border bg-terminal-panel flex items-center justify-between text-[11px]">
        <span className="text-terminal-amber font-bold tracking-[0.12em]">军用电报机记录</span>
        <span className="text-terminal-muted text-[10px] tabular-nums">
          共 {filtered.length} 封
        </span>
      </div>

      {/* Filter Tabs */}
      <div className="shrink-0 grid grid-cols-5 border-b border-terminal-border bg-terminal-panel/60 text-[11px]">
        {FILTER_TABS.map((tab) => {
          const active = activeFilter === tab.id;
          return (
            <button
              key={tab.id}
              id={`telegraph-tab-${tab.id}`}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`py-1.5 border-r last:border-r-0 border-terminal-border transition-colors ${
                active
                  ? tab.id === 'URGENT'
                    ? 'bg-terminal-alert/15 text-terminal-alert font-bold'
                    : 'bg-terminal-panelAlt text-terminal-amber font-bold'
                  : 'text-terminal-muted hover:text-terminal-text'
              }`}
            >
              [{tab.label}]
            </button>
          );
        })}
      </div>

      {/* Message Stream (Newest on top) */}
      <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-terminal-border/70">
        {filtered.length === 0 ? (
          <div className="p-6 text-center text-xs text-terminal-muted">
            当前筛选分类暂无电报记录
          </div>
        ) : (
          filtered.map((msg, idx) => {
            const colorClass =
              msg.priority === 'URGENT'
                ? 'text-terminal-alert'
                : msg.priority === 'AMBER'
                  ? 'text-terminal-amber'
                  : 'text-terminal-text';
            return (
              <article
                key={msg.id}
                className={`px-3 py-2.5 text-[11px] leading-relaxed ${
                  idx === 0 ? 'telegraph-new' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] text-terminal-muted tabular-nums mb-0.5">
                  <span className={colorClass}>{msg.tag}</span>
                  <span>{msg.timestamp.slice(5)}</span>
                </div>
                <p className={`${msg.priority === 'URGENT' ? 'text-terminal-alert' : 'text-terminal-text/95'}`}>
                  {msg.text}
                </p>
              </article>
            );
          })
        )}
      </div>

      {/* Status Footer */}
      <div className="h-8 shrink-0 px-3 border-t border-terminal-border bg-terminal-panel flex items-center justify-between text-[10px] text-terminal-muted">
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-1.5 h-1.5 bg-terminal-land radio-pulse" />
          加密电台在线 · 0ms 回执
        </span>
        <span>最新置顶</span>
      </div>
    </aside>
  );
}
