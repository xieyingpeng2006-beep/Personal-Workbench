import { existsSync, readdirSync, realpathSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// Each desktop platform loads a different format for the built-in pet.
const formats = {
  win32: { active: "anim/idle.webm", unused: "anim-webp", suffix: ".webp" },
  darwin: { active: "anim-webp/idle.webp", unused: "anim", suffix: ".webm" },
};
const format = formats[process.platform];
if (format) {
  const dist = realpathSync(resolve(import.meta.dirname, "../dist"));
  const pet = realpathSync(join(dist, "whale"));
  const unused = realpathSync(join(pet, format.unused));
  if (dirname(pet) !== dist || dirname(unused) !== pet || !existsSync(join(pet, format.active))) {
    throw new Error("Unexpected desktop pet asset layout");
  }

  for (const entry of readdirSync(unused, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(format.suffix)) {
      unlinkSync(join(unused, entry.name));
    }
  }
}
