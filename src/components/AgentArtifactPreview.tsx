import { useEffect, useRef, useState } from "react";
import { processAttachment } from "../lib/agentAttachments";
import { generateArtifact, type WorkArtifact } from "../lib/agentWork";

function PdfPreview({ bytes }: { bytes: Uint8Array }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [error, setError] = useState("");
  const [rendered, setRendered] = useState(false);
  useEffect(() => {
    let active = true;
    let dispose = () => {};
    setRendered(false); setError("");
    void (async () => {
      const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
      if (!active) return;
      pdf.GlobalWorkerOptions.workerSrc = worker.default;
      const task = pdf.getDocument({ data: bytes.slice() });
      dispose = () => { void task.destroy(); };
      const doc = await task.promise;
      if (!active) return;
      setPages(doc.numPages);
      const sheet = await doc.getPage(page);
      if (!active || !canvas.current) return;
      const original = sheet.getViewport({ scale:1 });
      const viewport = sheet.getViewport({ scale: Math.min(2, 1200 / original.width) });
      canvas.current.width = viewport.width; canvas.current.height = viewport.height;
      await sheet.render({ canvas:canvas.current, viewport }).promise;
      if (active) setRendered(true);
      sheet.cleanup();
    })().catch(() => { if (active) setError("PDF 页面无法预览，可另存为后打开"); });
    return () => { active = false; dispose(); };
  }, [bytes, page]);
  return <><div className="agent-pdf-pages"><button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(n => n - 1)}>上一页</button><span>{page} / {pages || "…"}</span><button className="btn btn-sm" disabled={page >= pages} onClick={() => setPage(n => n + 1)}>下一页</button></div>{!rendered && !error && <p role="status">正在绘制 PDF 页面…</p>}{error ? <p role="alert">{error}</p> : <canvas className="agent-preview-pdf" data-rendered={rendered} ref={canvas} aria-label={`PDF 第 ${page} 页`}/>}</>;
}

type Preview = { kind:"image" | "audio" | "video"; url:string } | {kind:"pdf";bytes:Uint8Array} | {kind:"text";text:string;note?:string} | {kind:"slides";slides:{title:string;body:string}[]} | {kind:"table";rows:unknown[][]};
export function AgentArtifactPreview({ artifacts, selected, select, close, save }: { artifacts:WorkArtifact[]; selected:WorkArtifact; select:(id:string)=>void; close:()=>void; save:(artifact:WorkArtifact)=>Promise<void> }) {
  const panel = useRef<HTMLElement>(null);
  const closeRef = useRef(close); closeRef.current = close;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll:true });
    const escape = (e:KeyboardEvent) => { if(e.key === "Escape") { e.preventDefault(); closeRef.current(); } };
    const el = panel.current; el?.addEventListener("keydown",escape);
    return () => { el?.removeEventListener("keydown",escape); if(previous?.isConnected) previous.focus({preventScroll:true}); };
  }, []);
  useEffect(() => {
    let active = true, url = "";
    setPreview(null); setError("");
    void (async () => {
      const ext = selected.name.split(".").pop()?.toLowerCase() || "";
      const media:Record<string,string>={png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",gif:"image/gif",mp3:"audio/mpeg",wav:"audio/wav",flac:"audio/flac",ogg:"audio/ogg",m4a:"audio/mp4",mp4:"video/mp4",webm:"video/webm"};
      const bytes = await generateArtifact(selected);
      if (!active) return;
      if (ext === "pdf") setPreview({kind:"pdf",bytes});
      else if (media[ext]) {
        url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:media[ext]}));
        setPreview({kind:media[ext].split("/")[0] as "image" | "audio" | "video",url});
      } else if (selected.format === "pptx" && selected.content) {
        const slides=JSON.parse(selected.content);
        if (!Array.isArray(slides) || slides.some(s=>typeof s?.title!=="string" || typeof s?.body!=="string")) throw Error("幻灯片内容无效");
        setPreview({kind:"slides",slides});
      } else if (selected.format === "xlsx" && selected.content) {
        const rows=JSON.parse(selected.content);
        if (!Array.isArray(rows) || rows.some(r=>!Array.isArray(r))) throw Error("表格内容无效");
        setPreview({kind:"table",rows:rows.slice(0,300).map(r=>r.slice(0,30))});
      } else {
        const parsed=await processAttachment(new File([new Uint8Array(bytes)],selected.name));
        if (active) setPreview({kind:"text",text:parsed.text || "此格式暂不支持预览，可另存为后使用对应应用打开。",note:parsed.note});
      }
    })().catch(() => { if (active) setError("产物预览未能加载，原文件仍可另存为"); });
    return () => { active=false; if(url) URL.revokeObjectURL(url); };
  }, [selected]);
  return <aside ref={panel} tabIndex={-1} className="agent-artifact-preview" aria-label="产物预览">
    <header><strong title={selected.name}>{selected.name}</strong><button className="btn btn-sm btn-ghost" disabled={saving} onClick={() => { setSaving(true); void save(selected).finally(()=>setSaving(false)); }}>另存为</button><button className="icon-btn" aria-label="关闭产物预览" onClick={close}>×</button></header>
    <select className="input" aria-label="预览产物" value={selected.id} onChange={e => select(e.target.value)}>{artifacts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
    <div className="agent-preview-body">
      {error ? <p role="alert">{error}</p> : !preview ? <p role="status">正在加载预览…</p> : preview.kind === "pdf" ? <PdfPreview key={selected.id} bytes={preview.bytes}/> : preview.kind === "image" ? <img className="agent-preview-image" src={preview.url} alt={selected.name}/> : preview.kind === "audio" ? <audio controls preload="metadata" src={preview.url}/> : preview.kind === "video" ? <video controls preload="metadata" src={preview.url}/> : preview.kind === "slides" ? <><p className="agent-preview-note">幻灯片内容预览 · 完整排版请另存为后打开</p>{preview.slides.map((s,i)=><article className="agent-preview-slide" key={i}><small>{i+1}</small><h3>{s.title}</h3><p>{s.body}</p></article>)}</> : preview.kind === "table" ? <><p className="agent-preview-note">表格内容预览 · 最多展示 300 行、30 列</p><div className="agent-preview-table"><table><tbody>{preview.rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{String(cell ?? "")}</td>)}</tr>)}</tbody></table></div></> : preview.kind === "text" ? <><p className="agent-preview-note">{preview.note}</p><pre className="agent-preview-text">{preview.text}</pre></> : null}
    </div>
  </aside>;
}
