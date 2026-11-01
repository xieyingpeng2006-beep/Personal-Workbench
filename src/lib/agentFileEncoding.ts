export function bytesBase64(bytes: Uint8Array): string {
  let data = "";
  for (let i = 0; i < bytes.length; i += 16384) data += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(data);
}
