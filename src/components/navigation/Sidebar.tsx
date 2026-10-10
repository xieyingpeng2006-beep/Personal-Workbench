import { Icon } from "../../lib/icons";
import { NAV_GROUPS, VIEW_TITLES } from "../../lib/constants";
import { appCategories } from "../../lib/apps";
import { categoryIcon } from "../../lib/appIcons";
import { AppBrandIcon } from "../AppBrandIcon";
import { AppsController } from "../../hooks/useApps";
import { useNavigation } from "../../hooks/useNavigation";

const ICON_OF: Record<string, string> = {
  today: "today", schedule: "cal", todo: "check", finance: "wallet", plan: "plan", review: "chart",
};

export function Sidebar({ navigation, applications, onManageApps, onOpenPlayer }: {
  navigation: ReturnType<typeof useNavigation>; applications: AppsController;
  onManageApps: () => void; onOpenPlayer: () => void;
}) {
  const { view, setView, catOpen, setCatOpen, navSection, setNavSection, auxiliaryOpen,
    selectNavSection, setNavOpen, setCompactExpanded, compactNav, setAgentOpen } = navigation;
  const { apps, launch } = applications;
  const closeAuxiliary = () => {
    setNavOpen(previous => ({ ...previous, [navSection]: false }));
    setCompactExpanded(false);
  };
  return <aside className={"sidebar-shell" + (auxiliaryOpen ? " auxiliary-open" : "") + (compactNav ? " compact" : "")}>
    <nav className="sidebar primary-rail island-surface" aria-label="主入口">
      <div className="brand-logo" title="个人工作台"><Icon name="today" size={24} /></div>
      {NAV_GROUPS.map(group => <button key={group.label} className="rail-entry"
        title={group.label} aria-label={group.label} aria-expanded={navSection === group.label && auxiliaryOpen}
        aria-controls="navigation-auxiliary" aria-current={navSection === group.label ? "true" : undefined}
        onClick={() => selectNavSection(group.label)}>
        <Icon name={group.icon} size={23} /><span className="visually-hidden">{group.label}</span>
      </button>)}
      <button className="rail-entry" title="Agent" aria-label="Agent" aria-current={view === "agent" ? "page" : undefined}
        onClick={() => { setNavSection("Agent"); setView("agent"); setAgentOpen(false); }}>
        <img src="/whale/avatar.png" alt="" /><span className="visually-hidden">Agent</span>
      </button>
      <button className="rail-entry" title="设置" aria-label="设置" aria-current={view === "settings" ? "page" : undefined}
        onClick={() => { setNavSection("设置"); setView("settings"); }}>
        <Icon name="gear" size={23} /><span className="visually-hidden">设置</span>
      </button>
      <button className="rail-entry" title="音乐播放器" aria-label="音乐播放器" onClick={onOpenPlayer}>
        <Icon name="play" size={23} /><span className="visually-hidden">音乐播放器</span>
      </button>
      <div className="rail-storage" title="本地存储"><span className="sync-dot ok" /><span className="visually-hidden">本地存储</span></div>
    </nav>
    {auxiliaryOpen && <section id="navigation-auxiliary" className="auxiliary-rail island-surface" aria-label={`${navSection}功能`}>
      <div className="auxiliary-heading"><div><div className="brand-name">{navSection}</div><div className="brand-sub">个人工作台</div></div>
        {navSection === "应用" && <button className="icon-btn" title="管理应用" aria-label="管理应用" onClick={onManageApps}><Icon name="edit" size={18} /></button>}
        <button className="icon-btn" title="收起辅助轨" aria-label="收起辅助轨" onClick={closeAuxiliary}><Icon name="arrow-l" size={18} /></button>
      </div>
      <nav className="nav" aria-label={`${navSection}子项`}>
        {navSection === "工作台" && NAV_GROUPS[0].items.map(key => <button key={key}
          className={"nav-item" + (view === key ? " active" : "")} aria-current={view === key ? "page" : undefined}
          onClick={() => { setView(key); if (compactNav) setCompactExpanded(false); }}>
          <Icon name={ICON_OF[key]} size={19} />{VIEW_TITLES[key]}
        </button>)}
        {navSection === "常用应用" && (apps.some(app => app.star) ? apps.filter(app => app.star).map(app =>
          <button className="nav-item app-item" key={app.id} title={app.note || app.target} onClick={() => launch(app)}><AppBrandIcon app={app} size={19} /><span className="app-label">{app.name}</span><span className="app-star" aria-hidden="true"><Icon name="star" size={11}/></span></button>)
          : <p className="auxiliary-empty">在「应用」的管理窗口中点 ★ 加入常用</p>)}
        {navSection === "应用" && appCategories(apps).map((category, index) => {
          const open = catOpen[category] !== false;
          const items = apps.filter(app => app.category === category);
          return <div className="nav-category" key={category}>
            <button className="nav-cat" aria-expanded={open} aria-controls={`app-category-${index}`}
              onClick={() => setCatOpen(previous => ({ ...previous, [category]: !open }))}>
              <span className="nav-cat-label"><Icon name={categoryIcon(category)} size={18}/>{category}</span><span className="nav-cat-n">{items.length}</span><Icon name={open ? "arrow-l" : "arrow-r"} size={13} />
            </button>
            {open && <div className="nav-third-level" id={`app-category-${index}`}>{items.map(app =>
              <button className="nav-item sub app-item" key={app.id} title={app.note || app.target} onClick={() => launch(app)}>
                <AppBrandIcon app={app} size={18} /><span className="app-label">{app.name}</span>
              </button>)}</div>}
          </div>;
        })}
        {navSection === "应用" && !apps.length && <p className="auxiliary-empty">点上方铅笔添加应用</p>}
      </nav>
      <button className="auxiliary-player btn" onClick={onOpenPlayer}><Icon name="play" size={16} />打开播放器</button>
    </section>}
  </aside>;
}
