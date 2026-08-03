import { useState, useMemo } from "react";
import type { Product } from "@/types";
import { useCart } from "@/contexts/CartContext";
import {
  ChevronRight, ChevronDown, Heart, Minus, PackageCheck,
  Plus, Search, SlidersHorizontal, Truck, X,
} from "lucide-react";

const categories = ["All products", "Beverages", "Cooking Essentials", "Dairy", "Pantry", "Rice & Grains", "Snacks"];
const money = (n: number) => `Rs. ${n.toLocaleString("en-LK", { minimumFractionDigits: 2 })}`;

type Props = {
  products: Product[];
  onProductClick: (p: Product) => void;
  onDeliveryPolicy: () => void;
  onSupplierAssurance: () => void;
};

export default function CatalogView({ products, onProductClick, onDeliveryPolicy, onSupplierAssurance }: Props) {
  const { add, decrease, items: cart, getProductQty } = useCart();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All products");
  const [sort, setSort] = useState("Featured");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [specialOffersOnly, setSpecialOffersOnly] = useState(false);
  const [favorites, setFavorites] = useState<number[]>([]);
  const [mobileFilters, setMobileFilters] = useState(false);
  const [visibleCount, setVisibleCount] = useState(8);

  const visible = useMemo(() => {
    const result = products.filter(p =>
      (category === "All products" || p.category === category) &&
      p.name.toLowerCase().includes(query.toLowerCase()) &&
      (!inStockOnly || p.stock > 0) &&
      (!specialOffersOnly || Boolean(p.oldPrice || (p.badge && p.badge.toLowerCase().includes("off"))))
    );
    return [...result].sort((a, b) =>
      sort === "Price: low to high" ? a.price - b.price :
      sort === "Price: high to low" ? b.price - a.price : 0
    );
  }, [products, query, category, sort, inStockOnly, specialOffersOnly]);

  const displayed = useMemo(() => visible.slice(0, visibleCount), [visible, visibleCount]);

  return (
    <>
      <div className="breadcrumbs"><span>Home</span><ChevronRight size={14} /><b>Wholesale catalog</b></div>

      <section className="hero">
        <div>
          <span className="eyebrow">WHOLESALE MARKETPLACE</span>
          <h1>Stock your business.<br /><em>Grow with confidence.</em></h1>
          <p>Trusted products, transparent trade pricing, and reliable islandwide delivery — all in one place.</p>
          <div className="heroStats">
            <span><b>100K+</b><small>Products</small></span>
            <span><b>24-48h</b><small>Dispatch</small></span>
            <span><b>1,200+</b><small>Trade buyers</small></span>
          </div>
        </div>
        <div className="heroArt">
          <div className="heroImage" />
          <div className="floatingCard" style={{ cursor: "pointer" }} onClick={onSupplierAssurance}>
            <PackageCheck size={22} /><span><b>Verified suppliers</b><small>Quality you can trust</small></span>
          </div>
        </div>
      </section>

      <section className="catalog">
        <aside className={mobileFilters ? "show" : ""}>
          <div className="asideTitle"><h3>Categories</h3><button onClick={() => setMobileFilters(false)}><X /></button></div>
          <div className="categoryList">
            {categories.map(c => (
              <button key={c} className={category === c ? "active" : ""} onClick={() => { setCategory(c); setMobileFilters(false); }}>
                <span>{c}</span>
                <small>{c === "All products" ? products.length : products.filter(p => p.category === c).length}</small>
              </button>
            ))}
          </div>
          <div className="filterGroup">
            <h3>Availability</h3>
            <label><input type="checkbox" checked={inStockOnly} onChange={e => setInStockOnly(e.target.checked)} /> In stock <small>{products.filter(p => p.stock > 0).length}</small></label>
            <label><input type="checkbox" checked={specialOffersOnly} onChange={e => setSpecialOffersOnly(e.target.checked)} /> Special offers <small>{products.filter(p => Boolean(p.oldPrice || (p.badge && p.badge.toLowerCase().includes("off")))).length}</small></label>
          </div>
          <div className="buyerCard">
            <Truck size={23} /><b>Free islandwide delivery</b><p>On orders over Rs. 50,000</p>
            <a href="#" onClick={e => { e.preventDefault(); onDeliveryPolicy(); }}>View delivery policy <ChevronRight size={14} /></a>
          </div>
        </aside>

        <div className="productArea">
          <div className="catalogHead">
            <div>
              <span>TRADE CATALOG</span>
              <h2>{category}</h2>
              <p>{visible.length === products.length ? "104,268 products available" : `${visible.length} matching products`}</p>
            </div>
            <div className="sortControls">
              <button className="filterButton" onClick={() => setMobileFilters(true)}><SlidersHorizontal size={17} /> Filters</button>
              <label>Sort by <select value={sort} onChange={e => setSort(e.target.value)}>
                <option>Featured</option><option>Price: low to high</option><option>Price: high to low</option>
              </select></label>
            </div>
          </div>

          {displayed.length > 0 ? (
            <div className="productGrid">
              {displayed.map(p => (
                <article className="productCard" key={p.id}>
                  <div className="productImage" style={{ backgroundImage: `url("${p.image}")`, cursor: "pointer" }} role="img" aria-label={p.name} onClick={() => onProductClick(p)}>
                    {p.badge && <span className={p.badge.includes("off") ? "sale badge" : "badge"}>{p.badge}</span>}
                    <button className={favorites.includes(p.id) ? "favorite active" : "favorite"} aria-label="Favorite" onClick={e => { e.stopPropagation(); setFavorites(f => f.includes(p.id) ? f.filter(x => x !== p.id) : [...f, p.id]); }}>
                      <Heart size={18} />
                    </button>
                    <div className="quickAdd"><button onClick={e => { e.stopPropagation(); add(p.id); }}><Plus size={15} /> Add to cart</button></div>
                  </div>
                  <div className="productInfo">
                    <span className="productCategory">{p.category}</span>
                    <h3 style={{ cursor: "pointer" }} onClick={() => onProductClick(p)}>{p.name}</h3>
                    <p>{p.pack}</p>
                    <div className="stock"><i /> In stock - {p.stock} cases</div>
                    <div className="priceRow">
                      <div><b>{money(p.price)}</b>{p.oldPrice && <del>{money(p.oldPrice)}</del>}<small>per case</small></div>
                      {getProductQty(p.id) ? (
                        <div className="stepper">
                          <button onClick={() => decrease(p.id)}><Minus size={15} /></button>
                          <b>{getProductQty(p.id)}</b>
                          <button onClick={() => add(p.id)}><Plus size={15} /></button>
                        </div>
                      ) : (
                        <button className="addButton" onClick={() => add(p.id)}><Plus size={17} /> Add</button>
                      )}
                    </div>
                    <small className="minimum">Minimum order: {p.min} {p.min === 1 ? "case" : "cases"}</small>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty">
              <Search /><h3>No products found</h3><p>Try another search or category.</p>
              <button onClick={() => { setQuery(""); setCategory("All products"); setInStockOnly(false); setSpecialOffersOnly(false); }}>Clear filters</button>
            </div>
          )}
          {visible.length > displayed.length ? (
            <button className="loadMore" onClick={() => setVisibleCount(c => c + 4)}>Load more products ({visible.length - displayed.length} remaining)</button>
          ) : (
            <p style={{ textAlign: "center", fontSize: 12, color: "#8a95a4", marginTop: 24 }}>Showing all {visible.length} available products.</p>
          )}
        </div>
      </section>
    </>
  );
}
