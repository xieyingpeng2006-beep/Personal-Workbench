import { Icon } from "../../lib/icons";
import { APP_ICON_PATH, APP_NAME, FEATURE_ICONS, NAV_GROUPS } from "../../lib/constants";
import { useLocale, viewTitle } from "../../lib/locale";
import { appCategories, categoryApps, favoriteApps } from "../../lib/apps";
import { categoryIcon } from "../../lib/appIcons";
import { SortableApps } from "./SortableApps";
import { TodaySkyIcon } from "./TodaySkyIcon";
import { AppsController } from "../../hooks/useApps";
import { useNavigation } from "../../hooks/useNavigation";

const ICON_OF: Record<string, string> = {
  today: "today", schedule: "cal", timeline: "clock", todo: "check", finance: "wallet", journal: "book", plan: "plan", review: FEATURE_ICONS.review,
};

export function Sidebar({ navigation, applications, onManageApps, onOpenPlayer }: {
  navigation: ReturnType<typeof useNavigation>; applications: AppsController;
  onManageApps: () => void; onOpenPlayer: () => void;
}) {
  const { view, setView, catOpen, setCatOpen, navSection, setNavSection, auxiliaryOpen,
    selectNavSection, setNavOpen, setCompactExpanded, compactNav, setAgentOpen, openUsage } = navigation;
  const { apps, launch } = applications;
  const { locale, t } = useLocale();
  const groupLabels: Record<string, string> = { 工作台: "Workspace", 常用应用: "Favorites", 应用: "Apps" };
  const groupTitle = (label: string) => t(label, groupLabels[label] ?? label);
  const closeAuxiliary = () => {
    setNavOpen(previous => ({ ...previous, [navSection]: false }));
    setCompactExpanded(false);
  };
  return <aside className={"sidebar-shell" + (auxiliaryOpen ? " auxiliary-open" : "") + (compactNav ? " compact" : "")}>
    <nav className="sidebar primary-rail island-surface" aria-label={t("主入口", "Main navigation")}>
      <img className="brand-logo" src={APP_ICON_PATH} alt={APP_NAME} title={APP_NAME} />
      {NAV_GROUPS.map(group => <button key={group.label} className="rail-entry"
        title={groupTitle(group.label)} aria-label={groupTitle(group.label)} aria-expanded={navSection === group.label && auxiliaryOpen}
        aria-controls="navigation-auxiliary" aria-current={navSection === group.label ? "true" : undefined}
        onClick={() => selectNavSection(group.label)}>
        <Icon name={group.icon} size={23} /><span className="visually-hidden">{groupTitle(group.label)}</span>
      </button>)}
      <button className="rail-entry" title="Agent" aria-label="Agent" aria-current={view === "agent" ? "page" : undefined}
        onClick={() => { if (setView("agent")) { setNavSection("Agent"); setAgentOpen(false); } }}>
        <img src="/whale/avatar.png" alt="" /><span className="visually-hidden">Agent</span>
      </button>
      <button className="rail-entry" title={viewTitle("usage", locale)} aria-label={viewTitle("usage", locale)} aria-current={view === "usage" ? "page" : undefined}
        onClick={() => { if (view !== "usage") openUsage(); }}>
        <Icon name={FEATURE_ICONS.usage} size={23} /><span className="visually-hidden">{viewTitle("usage", locale)}</span>
      </button>
      <button className="rail-entry" title={t("音乐播放器", "Music player")} aria-label={t("音乐播放器", "Music player")} onClick={onOpenPlayer}>
        <Icon name={FEATURE_ICONS.music} size={23} /><span className="visually-hidden">{t("音乐播放器", "Music player")}</span>
      </button>
      <button className="rail-entry" title={viewTitle("settings", locale)} aria-label={viewTitle("settings", locale)} aria-current={view === "settings" ? "page" : undefined}
        onClick={() => { if (setView("settings")) setNavSection("设置"); }}>
        <Icon name="gear" size={23} /><span className="visually-hidden">{viewTitle("settings", locale)}</span>
      </button>
      <div className="rail-storage" title={t("本地存储", "Local storage")}><span className="sync-dot ok" /><span className="visually-hidden">{t("本地存储", "Local storage")}</span></div>
    </nav>
    {auxiliaryOpen && <section id="navigation-auxiliary" className="auxiliary-rail island-surface" aria-label={t(`${navSection}功能`, `${groupTitle(navSection)} features`)}>
      <div className="auxiliary-heading"><div><div className="brand-name">{groupTitle(navSection)}</div><div className="brand-sub">{APP_NAME}</div></div>
        {((navSection === "应用" && apps.some(app => Number.isFinite(app.appOrder)))
          || (navSection === "常用应用" && apps.some(app => app.star && Number.isFinite(app.favoriteOrder)))) &&
          <button className="icon-btn" title={t("恢复默认排序（拼音 / 英文首字母）", "Restore alphabetical order")} aria-label={t("恢复默认排序", "Restore default order")}
            onClick={() => applications.resetOrder(navSection === "应用" ? "apps" : "favorites")}><Icon name="refresh" size={16} /></button>}
        {navSection === "应用" && <button className="icon-btn" title={t("管理应用", "Manage apps")} aria-label={t("管理应用", "Manage apps")} onClick={onManageApps}><Icon name="edit" size={18} /></button>}
        <button className="icon-btn" title={t("收起辅助轨", "Collapse sidebar")} aria-label={t("收起辅助轨", "Collapse sidebar")} onClick={closeAuxiliary}><Icon name="arrow-l" size={18} /></button>
      </div>
      <nav className="nav" aria-label={t(`${navSection}子项`, `${groupTitle(navSection)} items`)}>
        {navSection === "工作台" && NAV_GROUPS[0].items.map(key => <button key={key}
          className={"nav-item" + (view === key ? " active" : "")} aria-current={view === key ? "page" : undefined}
          onClick={() => { setView(key); if (compactNav) setCompactExpanded(false); }}>
          {key === "today" ? <TodaySkyIcon size={19} active={view === key} /> : <Icon name={ICON_OF[key]} size={19} />}{viewTitle(key, locale)}
        </button>)}
        {navSection === "常用应用" && (apps.some(app => app.star) ? <SortableApps items={favoriteApps(apps)} favorites
          onLaunch={launch} onReorder={(id, overId) => applications.reorder(id, overId, "favorites")} />
          : <p className="auxiliary-empty">{t("在「应用」的管理窗口中点 ★ 加入常用", "Star apps in Manage apps to add favorites.")}</p>)}
        {navSection === "应用" && appCategories(apps).map((category, index) => {
          const open = catOpen[category] !== false;
          const items = categoryApps(apps, category);
          return <div className="nav-category" key={category}>
            <button className="nav-cat" aria-expanded={open} aria-controls={`app-category-${index}`}
              onClick={() => setCatOpen(previous => ({ ...previous, [category]: !open }))}>
              <span className="nav-cat-label"><Icon name={categoryIcon(category)} size={18}/>{category}</span><span className="nav-cat-n">{items.length}</span><Icon name={open ? "arrow-l" : "arrow-r"} size={13} />
            </button>
            {open && <div className="nav-third-level" id={`app-category-${index}`}><SortableApps items={items}
              onLaunch={launch} onReorder={(id, overId) => applications.reorder(id, overId, { category })} /></div>}
          </div>;
        })}
        {navSection === "应用" && !apps.length && <p className="auxiliary-empty">{t("点上方铅笔添加应用", "Select the pencil to add an app.")}</p>}
      </nav>
      <button className="auxiliary-player btn" onClick={onOpenPlayer}><Icon name={FEATURE_ICONS.music} size={16} />{t("打开播放器", "Open music player")}</button>
    </section>}
  </aside>;
}
