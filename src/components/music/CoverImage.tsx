import { useEffect, useRef, useState } from "react";

/** Decode independently; stale loads and unmounted owners cannot publish. */
function useDecodedArtwork(url: string, identity: string) {
  const [loaded, setLoaded] = useState<{ identity: string; url: string; phase: "ready" | "error" } | null>(null);
  const current = useRef({url,identity});current.current = {url,identity};
  useEffect(() => {
    if (!url) return;
    let active = true;
    const publish = (phase: "ready" | "error") => {
      if(active && current.current.url===url && current.current.identity===identity)setLoaded({identity,url,phase});
    };
    const image = new Image();
    image.onload = () => {
      void (typeof image.decode === "function" ? image.decode() : Promise.resolve()).then(() => {
        publish("ready");
      }).catch(() => publish("error"));
    };
    image.onerror = () => publish("error");
    image.src = url;
    return () => { active = false; image.onload = null; image.onerror = null; image.removeAttribute("src"); };
  }, [url, identity]);
  const phase = !url ? "empty" : loaded?.identity === identity && loaded.url === url ? loaded.phase : "loading";
  const fail = () => { if(current.current.url===url && current.current.identity===identity)setLoaded({identity,url,phase:"error"}); };
  return {phase,fail};
}

export function CoverImage({ url, identity }: { url: string; identity: string }) {
  const {phase,fail}=useDecodedArtwork(url,identity);
  return <>
    <div className={"mp-disc-holes mp-cover-placeholder "+phase} data-artwork-state={phase} aria-hidden={phase==="ready"} role={phase==="loading"?"status":undefined}>
      <span className="mp-cover-mark" aria-hidden="true">♫</span><span className="mp-cover-caption">{phase==="loading"?"封面加载中":phase==="error"?"封面暂不可用":"暂无封面"}</span>
    </div>
    {phase==="ready" && <img className="mp-cover-ready" src={url} alt="专辑封面" decoding="async" onError={fail} />}
  </>;
}

export function AlbumBackdrop({url,identity}:{url:string;identity:string}) {
  const {phase}=useDecodedArtwork(url,identity);
  return <div className="mp-bg" data-artwork-state={phase} aria-hidden="true" style={{backgroundImage:phase==="ready"?`url(${JSON.stringify(url)})`:undefined}}/>;
}
