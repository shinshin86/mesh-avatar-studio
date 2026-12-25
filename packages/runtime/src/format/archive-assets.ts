interface ArchiveAssetStore {
  has(name: string): boolean;
  readBytes(name: string): Uint8Array;
  readJson(name: string): unknown;
}

// Preserve the public URL record while letting the engine recognize the original package.
const stores = new WeakMap<Record<string, string>, ArchiveAssetStore>();

export function registerArchiveAssets(assets: Record<string, string>, store: ArchiveAssetStore) {
  stores.set(assets, store);
}

export function getArchiveAssets(assets?: Record<string, string>) {
  return assets && stores.get(assets);
}
