// The server only supplies a relative storefront product path.
const path = globalThis.document.getElementById("product")?.getAttribute("href");
if (path && /^\/\?product=[1-9]\d{0,15}&source=facebook$/.test(path)) {
  globalThis.location.replace(path);
}
