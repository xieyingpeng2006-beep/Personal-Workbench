import { useState } from "react";
import { AppEntry } from "../lib/apps";
import { AppsController } from "../hooks/useApps";
import { Icon } from "../lib/icons";
import { Tag } from "./ui";

export function AppsManagerDialog({ open, applications, showToast, onClose }: {
  open: boolean; applications: AppsController; showToast: (message: string) => void; onClose: () => void;
}) {
  const { apps } = applications;
  const [nApp, setNApp] = useState({ name: "", category: "", target: "", note: "" });
  const [editApp, setEditApp] = useState<AppEntry | null>(null);
  return <>
      {open && (
        <div className="modal-mask show" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="管理应用">
            <h3>管理应用</h3>
            <div className="apps-manage-list">
              {apps.map((a, index) => (
                <div className="item" key={a.id}>
                  {editApp && editApp.id === a.id ? (
                    <div className="item-main" style={{ width: "100%" }}>
                      <div className="apps-edit-grid">
                        <input className="input" placeholder="名称" value={editApp.name} onChange={(e) => setEditApp({ ...editApp, name: e.target.value })} />
                        <input className="input" placeholder="分类" value={editApp.category} onChange={(e) => setEditApp({ ...editApp, category: e.target.value })} />
                        <input className="input" placeholder="网址或本地路径" value={editApp.target} onChange={(e) => setEditApp({ ...editApp, target: e.target.value })} />
                        <input className="input" placeholder="备注（可选）" value={editApp.note ?? ""} onChange={(e) => setEditApp({ ...editApp, note: e.target.value })} />
                      </div>
                      <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                        <button className="btn btn-sm btn-primary" onClick={() => {
                          if (!editApp.name.trim() || !editApp.target.trim()) { showToast("名称和启动目标不能为空"); return; }
                          applications.update({ ...editApp, name: editApp.name.trim(), category: editApp.category.trim() || "其他", target: editApp.target.trim(), note: (editApp.note ?? "").trim() }); setEditApp(null); showToast("已保存");
                        }}>保存</button>
                        <button className="btn btn-sm btn-soft" onClick={() => setEditApp(null)}>取消</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="item-main">
                        <div className="item-title">{a.name}{a.note ? <span className="app-note"> · {a.note}</span> : null}</div>
                        <div className="item-sub"><Tag cls="tag-soft">{a.category}</Tag><span style={{ opacity: 0.7 }}>{a.target}</span></div>
                      </div>
                      <button className={"icon-btn" + (a.star ? " starred" : "")} onClick={() => { applications.toggleStar(a.id); }} title={a.star ? "取消常用" : "设为常用（侧边栏常用应用）"}><Icon name="star" size={17} /></button>
                      <button className="icon-btn" disabled={index === 0} aria-label={`上移${a.name}`} title="上移" onClick={() => applications.move(a.id, -1)}><span aria-hidden="true">↑</span></button>
                      <button className="icon-btn" disabled={index === apps.length - 1} aria-label={`下移${a.name}`} title="下移" onClick={() => applications.move(a.id, 1)}><span aria-hidden="true">↓</span></button>
                      <button className="icon-btn" onClick={() => setEditApp({ ...a, note: a.note || "" })} title="编辑"><Icon name="edit" size={18} /></button>
                      <button className="icon-btn danger" onClick={() => { applications.remove(a.id); }}><Icon name="trash" size={18} /></button>
                    </>
                  )}
                </div>
              ))}
              {apps.length === 0 && <div style={{ opacity: 0.6, fontSize: 13, padding: "8px 2px" }}>还没有应用，在下方添加</div>}
            </div>
            <div className="apps-add-form">
              <input className="input" placeholder="应用名称" value={nApp.name} onChange={(e) => setNApp({ ...nApp, name: e.target.value })} />
              <input className="input" placeholder="分类：影视 / 音乐 / AI / 自定义" value={nApp.category} onChange={(e) => setNApp({ ...nApp, category: e.target.value })} />
              <input className="input" placeholder="网址（https://…）或本地程序路径" value={nApp.target} onChange={(e) => setNApp({ ...nApp, target: e.target.value })} />
              <input className="input" placeholder="备注（可选）" value={nApp.note || ""} onChange={(e) => setNApp({ ...nApp, note: e.target.value })} />
              <button className="btn btn-primary" onClick={() => {
                if (!nApp.name.trim() || !nApp.target.trim()) { showToast("请填写应用名称和启动目标"); return; }
                applications.add({ name: nApp.name.trim(), category: nApp.category.trim() || "其他", target: nApp.target.trim(), note: (nApp.note || "").trim() }); setNApp({ name: "", category: "", target: "", note: "" }); showToast("应用已添加");
              }}><Icon name="plus" size={16} />添加应用</button>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button className="btn btn-soft" onClick={() => onClose()}>完成</button>
            </div>
          </div>
        </div>
      )}
  </>;
}
