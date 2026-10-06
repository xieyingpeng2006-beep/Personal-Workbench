import { useEffect } from "react";
import { Icon } from "../lib/icons";

export function SearchPalette(props: {
  query: string; setQuery: (q: string) => void;
  results: { type: string; icon: string; title: string; sub: string; action: () => void }[];
  onClose: () => void; inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const { query, setQuery, results, onClose, inputRef } = props;
  useEffect(() => { inputRef.current?.focus(); }, [inputRef]);
  return (
    <div className="palette-mask" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette">
        <div className="palette-input">
          <Icon name="search" size={18} />
          <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索日程 / 待办 / 资金…" />
          <span className="kbd">Esc</span>
        </div>
        <div className="palette-results">
          {results.length === 0 ? (
            <div className="empty">{query ? "无匹配结果" : "输入关键词开始搜索（支持标题 / 备注 / 金额 / 分类）"}</div>
          ) : (
            results.map((r, i) => (
              <button className="palette-item" key={i} onClick={r.action}>
                <Icon name={r.icon} size={18} />
                <div className="palette-item-main">
                  <div className="palette-item-title">{r.title}</div>
                  <div className="palette-item-sub">{r.sub}</div>
                </div>
                <span className="palette-item-type">{r.type}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function ShortcutPanel({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ["Ctrl / ⌘ + K", "全局搜索"],
    ["Ctrl / ⌘ + Shift + M", "快速记账"],
    ["?", "快捷键面板"],
    ["Esc", "关闭面板 / 弹窗"],
  ];
  return (
    <div className="palette-mask" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette help">
        <h3>快捷键</h3>
        {rows.map(([k, d], i) => (
          <div className="help-row" key={i}><span className="kbd">{k}</span><span>{d}</span></div>
        ))}
      </div>
    </div>
  );
}
