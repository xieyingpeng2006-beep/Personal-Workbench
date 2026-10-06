import { Icon } from "../../lib/icons";
import { NAV_GROUPS, NAV_STANDALONE, VIEW_TITLES } from "../../lib/constants";
import { appCategories } from "../../lib/apps";
import { AppsController } from "../../hooks/useApps";
import { useNavigation } from "../../hooks/useNavigation";

const ICON_OF: Record<string, string> = {
  today: "today", schedule: "cal", todo: "check", finance: "wallet",
  plan: "plan", review: "chart", agent: "chat", settings: "gear",
};

export function Sidebar({ navigation, applications, onManageApps, onOpenPlayer }: {
  navigation: ReturnType<typeof useNavigation>; applications: AppsController;
  onManageApps: () => void; onOpenPlayer: () => void;
}) {
  const { view, setView, navOpen, setNavOpen, catOpen, setCatOpen, musicOpen, setMusicOpen, agentOpen, setAgentOpen } = navigation;
  const { apps, launch } = applications;
  const appCats = appCategories(apps);
  return (
<aside className="sidebar">
        <div className="brand">
          <div className="brand-logo"><Icon name="today" size={20} /></div>
          <div>
            <div className="brand-name">个人工作台</div>
            <div className="brand-sub">日程 · 待办 · 资金 · 复盘</div>
          </div>
        </div>
        <nav className="nav">
          {NAV_GROUPS.map((g) => {
            const isOpen = navOpen[g.label] ?? g.defaultOpen ?? false;
            const pinned = apps.filter((a) => a.star);
            const isApps = g.label === "应用";
            const isPinned = g.label === "常用应用";
            return (
              <div className="nav-group" key={g.label}>
                <button className="nav-group-head" onClick={() => setNavOpen((o) => ({ ...o, [g.label]: !isOpen }))}>
                  <Icon name={g.icon} size={15} />
                  <span>{g.label}</span>
                  {isApps && (
                    <span className="nav-group-tools">
                      <i className="icon-btn mini" onClick={(e) => { e.stopPropagation(); onManageApps(); }} title="管理应用"><Icon name="edit" size={12} /></i>
                    </span>
                  )}
                  <Icon name={isOpen ? "arrow-l" : "arrow-r"} size={13} />
                </button>
                {isOpen && (isPinned ? (
                  pinned.length ? pinned.map((a) => (
                    <button className="nav-item sub app-item" key={a.id} title={a.note || a.target}
                      onClick={() => launch(a)}>
                      <Icon name="star" size={11} />
                      {a.name}
                    </button>
                  )) : (
                    <div className="nav-cat"><span style={{ opacity: 0.6 }}>在「管理应用」里点 ★ 加入常用</span></div>
                  )
                ) : isApps ? (
                  appCats.length === 0 ? (
                    <div className="nav-cat"><span style={{ opacity: 0.6 }}>点上方铅笔添加应用</span></div>
                  ) : appCats.map((cat) => (
                    <div key={cat}>
                      <button className="nav-cat" onClick={() => setCatOpen((o) => ({ ...o, [cat]: o[cat] === false }))}>
                        <span>{cat}</span>
                        <span className="nav-cat-n">{apps.filter((a) => a.category === cat).length}</span>
                        <Icon name={catOpen[cat] === false ? "arrow-r" : "arrow-l"} size={12} />
                      </button>
                      {catOpen[cat] !== false && apps.filter((a) => a.category === cat).map((a) => (
                        <button className="nav-item sub app-item" key={a.id} title={a.note || a.target}
                          onClick={() => launch(a)}>
                          <Icon name="arrow-r" size={11} />
                          {a.name}
                        </button>
                      ))}
                    </div>
                  ))
                ) : (
                  g.items.map((k) => (
                    <button key={k} className={"nav-item sub" + (view === k ? " active" : "")} onClick={() => setView(k)}>
                      <Icon name={ICON_OF[k]} size={18} />
                      {VIEW_TITLES[k]}
                    </button>
                  ))
                ))}
              </div>
            );
          })}

          {/* 独立按键：Agent / 设置（Word APP7 需求1） */}
          {NAV_STANDALONE.map((n) => (
            n.key === "agent" ? (
              <button key={n.key} className={"nav-item" + (view === "agent" || agentOpen ? " active" : "")}
                onClick={() => { setView("agent"); if (agentOpen) setAgentOpen(false); }} title="鲸鱼娘 Agent">
                <img src="/whale/avatar.png" className="nav-avatar" alt="" />
                {VIEW_TITLES[n.key]}
              </button>
            ) : (
              <button key={n.key} className={"nav-item" + (view === n.key ? " active" : "")} onClick={() => setView(n.key)}>
                <Icon name={n.icon} size={20} />
                {VIEW_TITLES[n.key]}
              </button>
            )
          ))}
        </nav>

        <div className="music-widget">
          <button className="music-head" onClick={() => setMusicOpen((v) => !v)}>
            <Icon name="star" size={14} />
            <span>音乐播放器</span>
            <Icon name={musicOpen ? "arrow-l" : "arrow-r"} size={12} />
          </button>
          {musicOpen && (
            <div className="music-body">
              <button className="btn btn-sm btn-primary" style={{ width: "100%" }} onClick={() => onOpenPlayer()}>
                <Icon name="play" size={14} />打开播放器
              </button>
              <div className="music-row">
                {apps.filter((a) => a.category === "音乐").slice(0, 4).map((a) => (
                  <button key={a.id} className="music-app-chip" title={a.target}
                    onClick={() => launch(a)}>
                    {a.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <button className="sidebar-agent" onClick={() => { setView("agent"); if (agentOpen) setAgentOpen(false); }} title="鲸鱼娘 Agent">
          <img src="/whale/avatar.png" alt="鲸鱼娘" />
          <div className="sa-text">
            <div className="sa-name">鲸鱼娘 Agent</div>
            <div className="sa-sub">{view === "agent" ? "对话页已打开" : "点击唤醒鲸鱼娘"}</div>
          </div>
        </button>
        <div className="sidebar-foot">
          <div className="sync-row"><span className="sync-dot ok" /><span>本地存储</span></div>
        </div>
      </aside>
  );
}
