interface PlayerOwner { dispose(): void; prepareReplacement?(): void }
const ownerKey = Symbol.for("personal-workbench.audio-owner");
const registry = globalThis as typeof globalThis & { [ownerKey]?: PlayerOwner };

/** Dispose before constructing the replacement, including module re-evaluation. */
export function replacePlayerOwner<T extends PlayerOwner>(create: () => T): T {
  registry[ownerKey]?.prepareReplacement?.();
  registry[ownerKey]?.dispose();
  delete registry[ownerKey];
  const owner = create();
  registry[ownerKey] = owner;
  return owner;
}
export function releasePlayerOwner(owner: PlayerOwner): void {
  owner.dispose();
  // A late disposal of an older module must not release the newer owner.
  if (registry[ownerKey] === owner) delete registry[ownerKey];
}
