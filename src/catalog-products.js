// Product details belong to a catalog entry and are shared by this browser's projects.
const key = (id) => 'ev-catalog-product:' + id;

export function readCatalogProduct(id) { try { return JSON.parse(localStorage.getItem(key(id))); } catch { return null; } }

export function loadCatalogProducts(catalog) {
  for (const [id, model] of Object.entries(catalog)) {
    const product = readCatalogProduct(id);
    if (!product) continue;
    if (typeof product.link === 'string') model.link = product.link;
    if (typeof product.brand === 'string') model.brand = product.brand;
    if (product.price === null || Number.isFinite(product.price)) model.price = product.price;
  }
}

export function saveCatalogProduct(id, product) {
  localStorage.setItem(key(id), JSON.stringify(product));
}
