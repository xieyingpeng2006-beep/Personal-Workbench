export async function createPdf(title: string, content: string): Promise<Uint8Array> {
  const [{ PDFDocument, rgb }, { default: fontkit }] = await Promise.all([import("pdf-lib"), import("@pdf-lib/fontkit")]);
  const response = await fetch(new URL("/fonts/NotoSansSC-Regular.ttf", window.location.href));
  if (!response.ok) throw Error("中文 PDF 字体加载失败");
  const doc = await PDFDocument.create(); doc.registerFontkit(fontkit); doc.setTitle(title); doc.setCreator("个人工作台");
  // Full embedding avoids missing composite CJK glyphs in fontkit subset output.
  const font = await doc.embedFont(new Uint8Array(await response.arrayBuffer()), { subset: false });
  const supported = new Set(font.getCharacterSet());
  let page = doc.addPage([595.28, 841.89]), y = 790;
  for (const paragraph of content.split(/\r?\n/)) {
    const heading = paragraph.match(/^(#{1,3})\s+(.*)$/), size = heading ? 18 - heading[1].length : 11;
    const lineHeight = size * 1.7;
    let line = "", width = 0;
    const draw = () => { if (y < 55) { if (doc.getPageCount() >= 200) throw Error("PDF 超过 200 页，请拆分文档"); page = doc.addPage([595.28, 841.89]); y = 790; } if (line) page.drawText(line, { x: 48, y, size, font, color: rgb(.12, .19, .26) }); y -= lineHeight; line = ""; width = 0; };
    for (const char of (heading ? heading[2] : paragraph).replace(/\t/g, "    ")) {
      if (/\p{Cc}/u.test(char)) continue;
      if (!supported.has(char.codePointAt(0)!)) throw Error(`PDF 字体不支持字符 ${char}，请替换后重试`);
      const next = font.widthOfTextAtSize(char, size);
      if (width + next > 499 && line) draw();
      line += char; width += next;
    }
    draw(); y -= 5;
  }
  return doc.save();
}
