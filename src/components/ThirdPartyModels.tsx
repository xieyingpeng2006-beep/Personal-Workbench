import { useEffect, useState } from "react";
import { loadCustomModels, validModelId, writeCustomModels } from "../lib/agentModels";

export function ThirdPartyModels({ onSelect }: { onSelect: (id: string) => void }) {
  const [models, setModels] = useState(() => loadCustomModels("custom"));
  const [editing, setEditing] = useState<string | null>(null);
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const reload = () => setModels(loadCustomModels("custom"));
    window.addEventListener("wb-agent-model-catalog-changed", reload);
    window.addEventListener("storage", reload);
    return () => {
      window.removeEventListener("wb-agent-model-catalog-changed", reload);
      window.removeEventListener("storage", reload);
    };
  }, []);

  const edit = (modelId: string | null, modelName = "") => {
    setEditing(modelId);
    setId(modelId ?? "");
    setName(modelName);
    setMessage("");
  };
  const save = () => {
    const modelId = id.trim();
    if (!validModelId(modelId, "custom")) return;
    const rows = loadCustomModels("custom");
    if (rows.some(row => row.id === modelId && row.id !== editing)) {
      setMessage("该模型 ID 已保存。");
      return;
    }
    if (editing && !rows.some(row => row.id === editing)) {
      setMessage("该模型已被移除，请重新添加。");
      return;
    }
    const next = { id: modelId, name: name.trim() || modelId };
    const updated = editing ? rows.map(row => row.id === editing ? next : row) : [...rows, next];
    if (updated.length > 32) {
      setMessage("最多保存 32 个自定义模型。");
      return;
    }
    try {
      writeCustomModels("custom", updated);
      edit(null);
      onSelect(modelId);
      setMessage("模型已保存，可在 Chat / Work 中选择。");
    } catch {
      setMessage("模型保存失败，输入已保留。");
    }
  };
  const remove = (modelId: string) => {
    try {
      writeCustomModels("custom", loadCustomModels("custom").filter(row => row.id !== modelId));
      if (editing === modelId) edit(null);
      setMessage("已从保存的模型中移除。");
    } catch {
      setMessage("模型删除失败。");
    }
  };

  return <section className="uc-custom-models" aria-label="已保存模型">
    <div className="uc-row"><h3>已保存模型</h3>
      <button type="button" className="btn btn-soft btn-sm" aria-expanded={editing !== null}
        onClick={() => edit(editing === null ? "" : null)}>{editing === null ? "添加模型" : "收起"}</button>
    </div>
    {models.length ? <ul className="uc-model-list">
      {models.map(model => <li className="uc-inset uc-model-row" key={model.id}>
        <div className="uc-model-identity"><strong>{model.name}</strong>{model.name !== model.id && <small>{model.id}</small>}</div>
        <div className="uc-actions">
          <button type="button" className="btn btn-soft btn-sm" aria-label={`选作测试模型 ${model.name}`} onClick={() => onSelect(model.id)}>选作测试</button>
          <button type="button" className="btn btn-ghost btn-sm" aria-label={`编辑模型 ${model.name}`} onClick={() => edit(model.id, model.name)}>编辑</button>
          <button type="button" className="btn btn-ghost btn-sm" aria-label={`删除模型 ${model.name}`} onClick={() => remove(model.id)}>删除</button>
        </div>
      </li>)}
    </ul> : <p className="uc-muted">尚未保存模型。保存后可在 Chat / Work 中选择。</p>}
    {editing !== null && <form className="agent-provider-fields" onSubmit={event => { event.preventDefault(); save(); }}>
      <label>模型 ID<input className="input" value={id} maxLength={128} spellCheck={false} onChange={event => setId(event.target.value)} /></label>
      <label>显示名称（可选）<input className="input" value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>
      <div className="uc-actions">
        <button className="btn btn-primary btn-sm" disabled={!validModelId(id.trim(), "custom")}>保存模型</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => edit(null)}>取消</button>
      </div>
    </form>}
    {message && <p className="uc-muted uc-form-status" role="status">{message}</p>}
  </section>;
}
