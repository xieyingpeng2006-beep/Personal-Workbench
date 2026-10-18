/** A rounded-rectangle lens field. R/G encode signed X/Y refraction; B marks the rim. */
export function lensVector(x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const px = x - width / 2, py = y - height / 2;
  const qx = Math.abs(px) - (width / 2 - r), qy = Math.abs(py) - (height / 2 - r);
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), outside = Math.hypot(ox, oy);
  const distance = outside + Math.min(Math.max(qx, qy), 0) - r;
  const band = Math.max(1, Math.min(24, Math.min(width, height) * .145));
  const t = Math.max(0, Math.min(1, 1 + distance / band));
  // Smoothly meet an undistorted centre; strong curvature is confined to the rim.
  const strength = t * t * (3 - 2 * t);
  let nx = 0, ny = 0;
  if (outside > 0) { nx = ox / outside * Math.sign(px); ny = oy / outside * Math.sign(py); }
  else if (qx > qy) nx = Math.sign(px);
  else ny = Math.sign(py);
  return { x: nx * strength, y: ny * strength, rim: strength };
}

export function glassScales(distortion: number, aberration: number, shortSide: number) {
  const d = Math.max(0, Math.min(5, Number.isFinite(distortion) ? distortion : 3));
  const a = Math.max(0, Math.min(3, Number.isFinite(aberration) ? aberration : 1));
  const base = d * Math.min(30, Math.max(1, shortSide * .24));
  // scale * (channel - .5): a 2px scale difference gives at most 1px channel separation.
  return { red: base + 2 * a, green: base, blue: base - 2 * a };
}

/** Created only on geometry/DPR changes; this canvas never captures the page or runs a frame loop. */
export function createLensMap(width: number, height: number, radius: number, dpr: number): string {
  const canvas = document.createElement("canvas");
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  canvas.width = Math.max(1, Math.ceil(width * ratio));
  canvas.height = Math.max(1, Math.ceil(height * ratio));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法生成玻璃折射位移图");
  const image = ctx.createImageData(canvas.width, canvas.height);
  // Most of a capsule is the flat, neutral field. Fill that once and calculate
  // only its rim, at the original DPR. Packing is endian-independent.
  const neutral = new Uint32Array(new Uint8Array([128, 128, 0, 255]).buffer)[0];
  new Uint32Array(image.data.buffer, image.data.byteOffset, image.data.byteLength / 4).fill(neutral);
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const band = Math.max(1, Math.min(24, Math.min(width, height) * .145));
  for (let y = 0; y < canvas.height; y++) {
    const cy = (y + .5) / ratio;
    const inset = cy < band || cy > height - band ? width / 2
      : cy >= r && cy <= height - r ? band : r + band;
    const left = Math.min(canvas.width, Math.ceil(inset * ratio));
    const right = Math.max(left, Math.floor((width - inset) * ratio));
    for (let x = 0; x < canvas.width; x++) {
      if (x === left && right > left) { x = right - 1; continue; }
      const v = lensVector((x + .5) / ratio, (y + .5) / ratio, width, height, radius);
      const i = (y * canvas.width + x) * 4;
      image.data[i] = Math.round((.5 + v.x * .5) * 255);
      image.data[i + 1] = Math.round((.5 + v.y * .5) * 255);
      image.data[i + 2] = Math.round(v.rim * 255);
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}
