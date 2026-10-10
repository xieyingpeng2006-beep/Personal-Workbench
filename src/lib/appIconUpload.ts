export function validAppIcon(value: unknown): value is string {
  return typeof value === "string" && value.length <= 100_000 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

/** Store a bounded, decoded PNG rather than a file path or active SVG markup. */
export function readAppIcon(file: File, signal: AbortSignal): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024)
    return Promise.reject(Error("请选择不超过 2 MiB 的 PNG、JPG 或 WebP 图标"));
  return new Promise((resolve, reject) => {
    const image = new Image(), url = URL.createObjectURL(file);
    let finished = false;
    const finish = (error?: Error, data?: string) => {
      if (finished) return;
      finished = true; clearTimeout(timer); signal.removeEventListener("abort", abort);
      image.onload = null; image.onerror = null; image.removeAttribute("src"); URL.revokeObjectURL(url);
      if (error) reject(error); else resolve(data!);
    };
    const abort = () => finish(Error("已取消图标读取"));
    const timer = setTimeout(() => finish(Error("图标读取超时")), 10000);
    image.onload = () => {
      try {
        if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth > 4096 || image.naturalHeight > 4096)
          throw Error("图标尺寸须在 4096×4096 以内");
        const canvas = document.createElement("canvas"); canvas.width = canvas.height = 96;
        const context = canvas.getContext("2d"); if (!context) throw Error("无法处理图标");
        const scale = 96 / Math.max(image.naturalWidth, image.naturalHeight);
        const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
        context.drawImage(image, (96 - width) / 2, (96 - height) / 2, width, height);
        const data = canvas.toDataURL("image/png"); if (!validAppIcon(data)) throw Error("图标转换失败");
        finish(undefined, data);
      } catch (error) { finish(error instanceof Error ? error : Error(String(error))); }
    };
    image.onerror = () => finish(Error("无法解码图标，请重新选择"));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort(); else image.src = url;
  });
}
