export const PET_WIDTH = 300;
export type PetPosition = { x: number; y: number };
// Intentionally memory-only: navigation preserves manual placement; a new app resets it.
let manualPosition: PetPosition | null = null;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export function clampPetPosition(p: PetPosition, width = window.innerWidth, height = window.innerHeight): PetPosition {
  return { x: clamp(p.x, 8, width - PET_WIDTH - 20), y: clamp(p.y, 64, height - 200) };
}
export function getPetPosition(width = window.innerWidth, height = window.innerHeight): PetPosition {
  return clampPetPosition(manualPosition ?? { x: width - PET_WIDTH - 28, y: Math.round(height * .55 - PET_WIDTH * 9 / 32) }, width, height);
}
export function setPetPosition(p: PetPosition | null) { manualPosition = p ? { ...p } : null; }
