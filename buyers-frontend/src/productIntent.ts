// Keep the destination in this tab's URL. Only a canonical product can become a return path.
export function buyerProductIntent(params: URLSearchParams) {
  const ids = params.getAll("product");
  if (ids.length !== 1 || !/^[1-9]\d{0,15}$/.test(ids[0])) return null;
  const id = Number(ids[0]);
  return Number.isSafeInteger(id) ? id : null;
}

export function productReturnPath(reset = false) {
  const params = new URLSearchParams(window.location.search);
  const product = buyerProductIntent(params);
  const safe = new URLSearchParams();
  if (!reset && product) safe.set("auth", "login");
  if (product) {
    safe.set("product", String(product));
    if (params.get("source") === "facebook") safe.set("source", "facebook");
  }
  return (reset ? "/reset-password" : "/") + (safe.size ? "?" + safe.toString() : "");
}
