"use client";

import {
  Activity, ArrowDownRight, ArrowUpRight, BarChart3, Bell, Boxes, Check,
  ChevronDown, ChevronRight, CircleDollarSign, Clock3, Headphones, Heart,
  Eye, EyeOff, FileSpreadsheet, KeyRound, LayoutDashboard, LockKeyhole, LogOut, Menu, Minus, PackageCheck, Plus, RefreshCw, Search,
  ShieldCheck, ShoppingBag, ShoppingCart, SlidersHorizontal, Sparkles, Store,
  Truck, UserCheck, Users, X
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

type Product = {
  id: number; name: string; category: string; pack: string; price: number;
  oldPrice?: number; stock: number; image: string; badge?: string; min: number;
};
type DemoUser = { role: "buyer" | "admin"; name: string; email: string };

const defaultProducts: Product[] = [
  { id: 1, name: "Ceylon Premium Tea Bags", category: "Beverages", pack: "100 bags x 12 boxes", price: 12850, oldPrice: 14200, stock: 124, image: "https://images.unsplash.com/photo-1594631252845-29fc4cc8cde9?auto=format&fit=crop&w=700&q=85", badge: "Best seller", min: 2 },
  { id: 2, name: "Pure Coconut Oil", category: "Cooking Essentials", pack: "1L x 12 bottles", price: 18600, stock: 68, image: "https://images.unsplash.com/photo-1621939514649-280e2ee25f60?auto=format&fit=crop&w=700&q=85", badge: "New", min: 1 },
  { id: 3, name: "Roasted Cashew Nuts", category: "Snacks", pack: "250g x 24 packs", price: 22400, oldPrice: 24800, stock: 42, image: "https://images.unsplash.com/photo-1563292769-4e05b684851a?auto=format&fit=crop&w=700&q=85", badge: "10% off", min: 1 },
  { id: 4, name: "Basmati Rice - Extra Long", category: "Rice & Grains", pack: "5kg x 4 bags", price: 15900, stock: 210, image: "https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=700&q=85", min: 3 },
  { id: 5, name: "Italian Style Pasta", category: "Pantry", pack: "500g x 20 packs", price: 11800, stock: 86, image: "https://images.unsplash.com/photo-1551462147-ff29053bfc14?auto=format&fit=crop&w=700&q=85", badge: "Popular", min: 2 },
  { id: 6, name: "Dairy Milk Powder", category: "Dairy", pack: "1kg x 12 packs", price: 27600, stock: 31, image: "https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=700&q=85", min: 1 },
  { id: 7, name: "Natural Bee Honey", category: "Cooking Essentials", pack: "500ml x 12 jars", price: 19800, stock: 55, image: "https://images.unsplash.com/photo-1587049352846-4a222e784d38?auto=format&fit=crop&w=700&q=85", badge: "New", min: 1 },
  { id: 8, name: "Assorted Cream Biscuits", category: "Snacks", pack: "400g x 24 packs", price: 13600, stock: 102, image: "https://images.unsplash.com/photo-1558961363-fa8fdf82db35?auto=format&fit=crop&w=700&q=85", min: 2 }
];

const categories = ["All products", "Beverages", "Cooking Essentials", "Dairy", "Pantry", "Rice & Grains", "Snacks"];

const money = (n: number) => `Rs. ${n.toLocaleString("en-LK", { minimumFractionDigits: 2 })}`;

// Issue 2 fix: known demo accounts allowlist — only these can be restored from sessionStorage.
const DEMO_ACCOUNTS: Record<string, DemoUser> = {
  "admin@alphatrade.lk": { role: "admin", name: "System Admin", email: "admin@alphatrade.lk" },
  "buyer@alphatrade.lk": { role: "buyer", name: "M. Fazrin", email: "buyer@alphatrade.lk" },
};

type PortalStats = { activeBuyers: number; pendingBuyers: number; totalOrders: number; grossOrderValue: number; totalProducts: number; inStockProducts: number };
type RetentionRow = { periodDays: number; rate: number; snapshotDate: string };
type OrderRow = { id: string; date: string; amount: number; status: string; items: number; buyer?: string };
type UserRetentionRow = { id: number; business: string; contact: string; status: string; lastActive: string; orders: number; retention7: number; retention30: number; retention90: number };
type PortalData = { retention: RetentionRow[]; userRetention: UserRetentionRow[]; orders: OrderRow[]; stats: PortalStats | null };

export default function Home() {
  const [auth, setAuth] = useState<DemoUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [products, setProducts] = useState<Product[]>(defaultProducts);
  const [portalData, setPortalData] = useState<PortalData>({ retention: [], userRetention: [], orders: [], stats: null });
  const [view, setView] = useState<"catalog" | "buyer" | "admin">("catalog");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All products");
  const [sort, setSort] = useState("Featured");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [specialOffersOnly, setSpecialOffersOnly] = useState(false);
  const [cart, setCart] = useState<Record<number, number>>({});
  const [favorites, setFavorites] = useState<number[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [mobileFilters, setMobileFilters] = useState(false);
  const [toast, setToast] = useState("");
  const [isFetching, setIsFetching] = useState(false);
  const [visibleCount, setVisibleCount] = useState(8);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showDeliveryPolicy, setShowDeliveryPolicy] = useState(false);
  const [showSupplierAssurance, setShowSupplierAssurance] = useState(false);
  const [trackingOrder, setTrackingOrder] = useState<any | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 2700);
    return () => clearTimeout(timer);
  }, [toast]);

  // Restore session — Issue 2: validate against allowlist, reject anything else.
  useEffect(() => {
    const stored = sessionStorage.getItem("alpha-demo-user");
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as { email?: string };
        const known = parsed?.email ? DEMO_ACCOUNTS[parsed.email] : undefined;
        if (known) {
          setAuth(known);
        } else {
          // Reject tampered or unknown stored values.
          sessionStorage.removeItem("alpha-demo-user");
        }
      } catch {
        sessionStorage.removeItem("alpha-demo-user");
      }
    }
    setAuthReady(true);
  }, []);

  // Issue 11 fix: fetch portal data only after auth is established.
  const portalToken = process.env.NEXT_PUBLIC_PORTAL_READ_TOKEN ?? "";
  useEffect(() => {
    if (!authReady || !auth) return;
    setIsFetching(true);
    fetch("/api/portal", { headers: portalToken ? { "x-alpha-demo-token": portalToken } : {} })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(data => {
        if (Array.isArray(data.products) && data.products.length) {
          setProducts(data.products.map((p: Product) => ({
            ...p,
            id: Number(p.id),
            price: Number(p.price),
            oldPrice: p.oldPrice ? Number(p.oldPrice) : undefined,
            stock: Number(p.stock),
            min: Number(p.min)
          })));
        }
        setPortalData({
          retention: Array.isArray(data.retention) ? data.retention : [],
          userRetention: Array.isArray(data.userRetention) ? data.userRetention : [],
          orders: Array.isArray(data.orders) ? data.orders : [],
          stats: data.stats ?? null,
        });
      })
      .catch(() => undefined)
      .finally(() => setIsFetching(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, auth]);

  // Issue 6 fix: include `products` in deps so catalog updates when DB data loads.
  const visible = useMemo(() => {
    const result = products.filter(p =>
      (category === "All products" || p.category === category) &&
      p.name.toLowerCase().includes(query.toLowerCase()) &&
      (!inStockOnly || p.stock > 0) &&
      (!specialOffersOnly || Boolean(p.oldPrice || (p.badge && p.badge.toLowerCase().includes("off"))))
    );
    return [...result].sort((a, b) => sort === "Price: low to high" ? a.price - b.price : sort === "Price: high to low" ? b.price - a.price : 0);
  }, [products, query, category, sort, inStockOnly, specialOffersOnly]);

  const displayedProducts = useMemo(() => visible.slice(0, visibleCount), [visible, visibleCount]);

  const cartCount = Object.values(cart).reduce((a, b) => a + b, 0);
  const cartTotal = Object.entries(cart).reduce((sum, [id, qty]) => sum + (products.find(p => p.id === +id)?.price || 0) * qty, 0);

  function add(id: number) { 
    setCart(c => ({ ...c, [id]: (c[id] || 0) + 1 })); 
    const p = products.find(x => x.id === id);
    if (p) setToast(`${p.name} added to cart.`);
  }
  function decrease(id: number) {
    setCart(c => {
      const next = { ...c };
      if ((next[id] || 0) <= 1) delete next[id]; else next[id]--;
      return next;
    });
  }

  function submitOrder() {
    if (cartCount === 0) return;
    const newId = "AT-" + Math.floor(10000 + Math.random() * 90000);
    const newOrder: OrderRow = {
      id: newId,
      date: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
      buyer: auth?.name || "Fazrin Trading",
      items: cartCount,
      amount: cartTotal,
      status: "processing"
    };

    const initialOrders = portalData.orders.length > 0 ? portalData.orders : [
      { id: "AT-10486", date: "29 Jul 2026", items: 14, amount: 74200, status: "processing", buyer: "Metro Super" },
      { id: "AT-10482", date: "29 Jul 2026", items: 12, amount: 86450, status: "processing", buyer: "Fazrin Trading" },
      { id: "AT-10431", date: "24 Jul 2026", items: 8, amount: 54900, status: "delivered", buyer: "Fazrin Trading" },
      { id: "AT-10412", date: "22 Jul 2026", items: 21, amount: 164800, status: "shipped", buyer: "Lanka Retail Hub" },
      { id: "AT-10388", date: "18 Jul 2026", items: 16, amount: 112300, status: "delivered", buyer: "Fazrin Trading" }
    ];

    setPortalData(prev => ({
      ...prev,
      orders: [newOrder, ...initialOrders]
    }));

    setCart({});
    setCartOpen(false);
    setToast(`Order #${newId} submitted successfully!`);
  }

  function login(user: DemoUser) {
    setAuth(user);
    setView(user.role);
    sessionStorage.setItem("alpha-demo-user", JSON.stringify(user));
  }
  function logout() {
    setAuth(null);
    setView("catalog");
    sessionStorage.removeItem("alpha-demo-user");
  }

  if (!authReady) return <div className="authLoading"><span className="brandMark">A</span></div>;
  if (!auth) return <LoginScreen onLogin={login} />;

  return (
    <main>
      <div className="announcement">
        {auth.role === "buyer" ? <>
          <span className="announcementText" />
          <span className="announcementHelp"><Headphones size={14} /> Need help? +94 77 123 4567</span>
        </> : <>
          <span><ShieldCheck size={14} /> Alpha Trade Center administration console</span>
          <span className="announcementHelp"><Activity size={14} /> All systems operational</span>
        </>}
      </div>

      <header>
        <button className="iconButton mobileOnly" aria-label="Menu"><Menu /></button>
        <a className="brand" href="#"><span className="brandMark">A</span><span><b>ALPHA</b><small>TRADE CENTER</small></span></a>
        {auth.role === "buyer" && <label className="search" aria-label="Search products">
          <Search size={19} />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search over 100,000 products..." />
          {query && <button onClick={() => setQuery("")}><X size={16} /></button>}
        </label>}
        <div className="viewSwitch">
          {auth.role === "buyer" && <button className={view === "catalog" ? "active" : ""} onClick={() => setView("catalog")}><Store size={15}/> Catalog</button>}
          <button className={view === auth.role ? "active" : ""} onClick={() => setView(auth.role)}>{auth.role === "admin" ? <ShieldCheck size={15}/> : <LayoutDashboard size={15}/>} Dashboard</button>
        </div>
        <nav>
          <button className="iconButton" aria-label="Notifications" onClick={()=>setNotificationsOpen(v=>!v)}><Bell size={21} />{notificationsOpen===false&&<i />}</button>
          <button className="account" onClick={() => setShowProfileModal(true)}><span>{auth.role === "admin" ? "SA" : "MF"}</span><span><small>{auth.role === "admin" ? "Administrator" : "Verified buyer"}</small><b>{auth.name}</b></span></button>
          <button className="logoutButton" onClick={logout} title="Log out"><LogOut size={18}/><span>Logout</span></button>
          {auth.role === "buyer" && <button className="cartButton" onClick={() => setCartOpen(true)}><ShoppingCart size={21} /><span className="cartText">My cart<small>{cartCount} {cartCount === 1 ? "item" : "items"}</small></span>{cartCount > 0 && <em>{cartCount}</em>}</button>}
        </nav>
        {notificationsOpen&&<div className="notificationMenu"><div className="notificationHead"><div><span>{auth.role==="admin"?"ADMIN ALERTS":"NOTIFICATIONS"}</span><h3>{auth.role==="admin"?"New approval requests":"Your updates"}</h3></div><button onClick={()=>setNotificationsOpen(false)}><X size={16}/></button></div>{auth.role==="admin"?<><div className="notificationItem unread"><span className="avatar">RK</span><div><b>Ruwan Stores requested access</b><small>Retailer · Colombo · 12 minutes ago</small></div></div><div className="notificationItem unread"><span className="avatar">NS</span><div><b>New Star Mart requested access</b><small>Supermarket · Kandy · 38 minutes ago</small></div></div><div className="notificationItem unread"><span className="avatar">JF</span><div><b>Jaffna Foods requested access</b><small>Distributor · Jaffna · 1 hour ago</small></div></div><button className="notificationAction" onClick={()=>{sessionStorage.setItem("admin-buyer-tab","approvals");window.dispatchEvent(new Event("open-admin-approvals"));setNotificationsOpen(false);}}>Review all new approvals <ChevronRight size={14}/></button></>:<><div className="notificationItem"><span className="noticeIcon"><Truck size={16}/></span><div><b>Order #AT-10482 is being prepared</b><small>Updated 24 minutes ago</small></div></div><div className="notificationItem"><span className="noticeIcon"><PackageCheck size={16}/></span><div><b>Your last order was delivered</b><small>24 July 2026</small></div></div></>}</div>}
      </header>

      {view === "catalog" ? <>
      <div className="breadcrumbs"><span>Home</span><ChevronRight size={14} /><b>Wholesale catalog</b></div>

      <section className="hero">
        <div>
          <span className="eyebrow">WHOLESALE MARKETPLACE</span>
          <h1>Stock your business.<br/><em>Grow with confidence.</em></h1>
          <p>Trusted products, transparent trade pricing, and reliable islandwide delivery — all in one place.</p>
          <div className="heroStats"><span><b>100K+</b><small>Products</small></span><span><b>24–48h</b><small>Dispatch</small></span><span><b>1,200+</b><small>Trade buyers</small></span></div>
        </div>
        <div className="heroArt">
          <div className="heroImage" />
          <div className="floatingCard" style={{cursor: 'pointer'}} onClick={() => setShowSupplierAssurance(true)}><PackageCheck size={22} /><span><b>Verified suppliers</b><small>Quality you can trust</small></span></div>
        </div>
      </section>

      <section className="catalog">
        <aside className={mobileFilters ? "show" : ""}>
          <div className="asideTitle"><h3>Categories</h3><button onClick={() => setMobileFilters(false)}><X /></button></div>
          <div className="categoryList">
            {categories.map(c => <button key={c} className={category === c ? "active" : ""} onClick={() => { setCategory(c); setMobileFilters(false); }}><span>{c}</span><small>{c === "All products" ? products.length : products.filter(p=>p.category===c).length}</small></button>)}
          </div>
          <div className="filterGroup"><h3>Availability</h3><label><input type="checkbox" checked={inStockOnly} onChange={e=>setInStockOnly(e.target.checked)} /> In stock <small>{products.filter(p=>p.stock>0).length}</small></label><label><input type="checkbox" checked={specialOffersOnly} onChange={e=>setSpecialOffersOnly(e.target.checked)} /> Special offers <small>{products.filter(p=>Boolean(p.oldPrice||(p.badge&&p.badge.toLowerCase().includes("off")))).length}</small></label></div>
          <div className="buyerCard"><Truck size={23} /><b>Free islandwide delivery</b><p>On orders over Rs. 50,000</p><a href="#" onClick={(e)=>{e.preventDefault();setShowDeliveryPolicy(true);}}>View delivery policy <ChevronRight size={14}/></a></div>
        </aside>

        <div className="productArea">
          <div className="catalogHead">
            <div><span>TRADE CATALOG</span><h2>{category}</h2><p>{visible.length === products.length ? "104,268 products available" : `${visible.length} matching products`}</p></div>
            <div className="sortControls">
              <button className="filterButton" onClick={() => setMobileFilters(true)}><SlidersHorizontal size={17}/> Filters</button>
              <label>Sort by <select value={sort} onChange={e => setSort(e.target.value)}><option>Featured</option><option>Price: low to high</option><option>Price: high to low</option></select></label>
            </div>
          </div>

          {displayedProducts.length > 0 ? <div className="productGrid">
            {displayedProducts.map(p => <article className="productCard" key={p.id}>
              <div className="productImage" style={{ backgroundImage: `url("${p.image}")`, cursor: 'pointer' }} role="img" aria-label={p.name} onClick={() => setSelectedProduct(p)}>
                {p.badge && <span className={p.badge.includes("off") ? "sale badge" : "badge"}>{p.badge}</span>}
                <button className={favorites.includes(p.id) ? "favorite active" : "favorite"} aria-label="Favorite" onClick={(e) => { e.stopPropagation(); setFavorites(f => f.includes(p.id) ? f.filter(x => x !== p.id) : [...f, p.id]); }}><Heart size={18}/></button>
                <div className="quickAdd"><button onClick={(e) => { e.stopPropagation(); add(p.id); }}><Plus size={15}/> Add to cart</button></div>
              </div>
              <div className="productInfo">
                <span className="productCategory">{p.category}</span>
                <h3 style={{cursor: 'pointer'}} onClick={() => setSelectedProduct(p)}>{p.name}</h3>
                <p>{p.pack}</p>
                <div className="stock"><i /> In stock · {p.stock} cases</div>
                <div className="priceRow"><div><b>{money(p.price)}</b>{p.oldPrice && <del>{money(p.oldPrice)}</del>}<small>per case</small></div>
                  {cart[p.id] ? <div className="stepper"><button onClick={() => decrease(p.id)}><Minus size={15}/></button><b>{cart[p.id]}</b><button onClick={() => add(p.id)}><Plus size={15}/></button></div> : <button className="addButton" onClick={() => add(p.id)}><Plus size={17}/> Add</button>}
                </div>
                <small className="minimum">Minimum order: {p.min} {p.min === 1 ? "case" : "cases"}</small>
              </div>
            </article>)}
          </div> : <div className="empty"><Search/><h3>No products found</h3><p>Try another search or category.</p><button onClick={() => { setQuery(""); setCategory("All products"); setInStockOnly(false); setSpecialOffersOnly(false); }}>Clear filters</button></div>}
          {visible.length > displayedProducts.length ? <button className="loadMore" onClick={() => setVisibleCount(c => c + 4)}>Load more products ({visible.length - displayedProducts.length} remaining)</button> : <p style={{textAlign:"center",fontSize:"12px",color:"#8a95a4",marginTop:"24px"}}>Showing all {visible.length} available products.</p>}
        </div>
      </section>

      </> : view === "buyer" ? <BuyerDashboard onBrowse={() => setView("catalog")} portalData={portalData} isFetching={isFetching} add={add} setToast={setToast} setView={setView} products={products} setTrackingOrder={setTrackingOrder} /> : <AdminDashboard portalData={portalData} isFetching={isFetching} onPortalRefresh={() => {
        if (!authReady || !auth) return;
        setIsFetching(true);
        fetch("/api/portal", { headers: portalToken ? { "x-alpha-demo-token": portalToken } : {} })
          .then(r => r.ok ? r.json() : Promise.reject())
          .then(data => {
            if (Array.isArray(data.products) && data.products.length) {
              setProducts(data.products.map((p: Product) => ({ ...p, id: Number(p.id), price: Number(p.price), oldPrice: p.oldPrice ? Number(p.oldPrice) : undefined, stock: Number(p.stock), min: Number(p.min) })));
            }
            setPortalData({ retention: Array.isArray(data.retention) ? data.retention : [], userRetention: Array.isArray(data.userRetention) ? data.userRetention : [], orders: Array.isArray(data.orders) ? data.orders : [], stats: data.stats ?? null });
          })
          .catch(() => undefined)
          .finally(() => setIsFetching(false));
      }} />}
      {cartOpen && <>
        <div className="scrim" onClick={() => setCartOpen(false)} />
        <aside className="cartDrawer">
          <div className="drawerHead"><div><span>YOUR ORDER</span><h2>Shopping cart</h2></div><button autoFocus onClick={() => setCartOpen(false)}><X /></button></div>
          <div className="drawerItems">
            {cartCount === 0 ? <div className="emptyCart"><ShoppingCart/><h3>Your cart is empty</h3><p>Add wholesale products to start an order.</p></div> :
              Object.entries(cart).map(([id, qty]) => {
                const p = products.find(x => x.id === +id);
                if (!p) return null;
                return <div className="drawerItem" key={id}>
                <div className="thumb" style={{backgroundImage:`url("${p.image}")`}}/>
                <div><h4>{p.name}</h4><small>{p.pack}</small><b>{money(p.price * qty)}</b>
                  <div className="stepper"><button onClick={() => decrease(p.id)}><Minus size={14}/></button><b>{qty}</b><button onClick={() => add(p.id)}><Plus size={14}/></button></div>
                </div>
              </div>; })}
          </div>
          {cartCount > 0 && <div className="drawerFoot"><div><span>Subtotal</span><b>{money(cartTotal)}</b></div><p>Payment will be arranged separately after order submission.</p><button onClick={submitOrder}>Submit Order <ChevronRight size={18}/></button></div>}
        </aside>
      </>}
      {selectedProduct && <>
        <div className="scrim" onClick={() => setSelectedProduct(null)} />
        <aside className="cartDrawer productDetailDrawer">
          <div className="drawerHead"><div><span>PRODUCT DETAILS</span><h2>{selectedProduct.name}</h2></div><button autoFocus onClick={() => setSelectedProduct(null)}><X /></button></div>
          <div className="drawerItems" style={{ padding: 0 }}>
             <div style={{height: 300, backgroundImage: `url("${selectedProduct.image}")`, backgroundSize: 'cover', backgroundPosition: 'center'}} />
             <div style={{padding: '26px'}}>
               <span className="productCategory">{selectedProduct.category}</span>
               <h3 style={{fontSize: '22px', margin: '8px 0'}}>{selectedProduct.name}</h3>
               <p style={{color: '#7e8999', margin: '0'}}>{selectedProduct.pack}</p>
               <div className="stock" style={{margin: '16px 0', fontSize: '12px'}}><i /> In stock · {selectedProduct.stock} cases</div>
               <div style={{background: '#f8f9fb', padding: '16px', borderRadius: '8px', margin: '20px 0'}}>
                 <div className="priceRow" style={{border: 0, padding: 0}}>
                   <div><b style={{fontSize: '20px'}}>{money(selectedProduct.price)}</b>{selectedProduct.oldPrice && <del style={{marginLeft: '8px'}}>{money(selectedProduct.oldPrice)}</del>}<small style={{marginLeft: '8px'}}>per case</small></div>
                 </div>
                 <small className="minimum" style={{marginTop: '10px'}}>Minimum order: {selectedProduct.min} {selectedProduct.min === 1 ? "case" : "cases"}</small>
               </div>
               <div>
                  <h4 style={{fontSize: '14px', margin: '0 0 10px'}}>Product Description</h4>
                  <p style={{fontSize: '12px', color: '#687487', lineHeight: 1.6}}>This premium wholesale product is sourced directly from verified suppliers. It guarantees high quality and reliability for your business needs. Perfect for retail and distribution. Order now to take advantage of trade pricing and islandwide delivery.</p>
               </div>
             </div>
          </div>
          <div className="drawerFoot" style={{display: 'flex', gap: '10px'}}>
             {cart[selectedProduct.id] ? <div className="stepper" style={{flex: 1, height: '46px', background: '#fff'}}><button style={{flex: 1, height: '100%'}} onClick={() => decrease(selectedProduct.id)}><Minus size={16}/></button><b style={{fontSize: '14px', flex: 1, textAlign: 'center'}}>{cart[selectedProduct.id]}</b><button style={{flex: 1, height: '100%'}} onClick={() => add(selectedProduct.id)}><Plus size={16}/></button></div> : <button onClick={() => add(selectedProduct.id)} style={{flex: 1}}>Add to cart</button>}
          </div>
        </aside>
      </>}
      {auth && <div className="mobileTabBar">
        {auth.role === "buyer" && <button className={view==="catalog"?"active":""} onClick={()=>setView("catalog")}><Store size={18}/>Catalog</button>}
        <button className={view==="buyer"||view==="admin"?"active":""} onClick={()=>setView(auth.role)}>{auth.role==="admin"?<ShieldCheck size={18}/>:<LayoutDashboard size={18}/>}Dashboard</button>
        {auth.role === "buyer" && <button onClick={()=>setCartOpen(true)}><ShoppingCart size={18}/>Cart{cartCount>0?` (${cartCount})`:""}</button>}
        <button onClick={()=>setNotificationsOpen(v=>!v)}><Bell size={18}/>Alerts</button>
      </div>}
      {toast && <div className="toast"><Check size={16}/> {toast}</div>}

      {showProfileModal && <>
        <div className="scrim" onClick={() => setShowProfileModal(false)} />
        <div className="productModal" style={{ maxWidth: 480 }}>
          <div className="drawerHead"><div><span>TRADE ACCOUNT</span><h2>{auth?.name || "User Profile"}</h2></div><button onClick={() => setShowProfileModal(false)}><X/></button></div>
          <div style={{ padding: 24 }}>
            <div style={{ background: '#f5f8fc', padding: 16, borderRadius: 10, marginBottom: 18 }}>
              <span className="dashEyebrow">ACCOUNT STATUS</span>
              <h3 style={{ margin: '4px 0 2px', fontSize: 18 }}>{auth?.role === "admin" ? "System Administrator" : "Verified Trade Buyer"}</h3>
              <p style={{ fontSize: 12, color: '#687589', margin: 0 }}>{auth?.email}</p>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 18 }}>
              <div style={{ border: '1px solid #e4e8ef', borderRadius: 8, padding: 12 }}>
                <small style={{ color: '#8894a5', fontSize: 10, display: 'block' }}>Credit Limit</small>
                <b style={{ fontSize: 15, color: '#1557d6' }}>Rs. 500,000</b>
              </div>
              <div style={{ border: '1px solid #e4e8ef', borderRadius: 8, padding: 12 }}>
                <small style={{ color: '#8894a5', fontSize: 10, display: 'block' }}>Available Credit</small>
                <b style={{ fontSize: 15, color: '#14855c' }}>Rs. 180,000</b>
              </div>
            </div>
            <div style={{ fontSize: 12, display: 'grid', gap: 8, color: '#4a5668' }}>
              <div><b>Business Reg:</b> PV-98412</div>
              <div><b>VAT Tax ID:</b> 10482910-7000</div>
              <div><b>Delivery Address:</b> 45 Station Road, Colombo 03</div>
              <div><b>Primary Contact:</b> +94 77 123 4567</div>
            </div>
            <div className="modalActions" style={{ marginTop: 20 }}>
              <button type="button" onClick={() => setShowProfileModal(false)}>Close profile</button>
            </div>
          </div>
        </div>
      </>}

      {showDeliveryPolicy && <>
        <div className="scrim" onClick={() => setShowDeliveryPolicy(false)} />
        <div className="productModal" style={{ maxWidth: 500 }}>
          <div className="drawerHead"><div><span>LOGISTICS TERMS</span><h2>Delivery & Shipping Policy</h2></div><button onClick={() => setShowDeliveryPolicy(false)}><X/></button></div>
          <div style={{ padding: 24, fontSize: 13, lineHeight: 1.6, color: '#4a5668' }}>
            <h4 style={{ margin: '0 0 6px', color: '#17233b' }}>🚚 Islandwide Wholesale Logistics</h4>
            <p>We deliver to all 25 districts in Sri Lanka with temperature-controlled logistics for perishables.</p>
            <ul style={{ paddingLeft: 18, margin: '10px 0' }}>
              <li><b>Free Delivery:</b> On all wholesale orders exceeding Rs. 50,000.</li>
              <li><b>Metro Dispatch:</b> 24 to 48 hours for Western & Central provinces.</li>
              <li><b>Outstation Dispatch:</b> 48 to 72 hours for Northern, Eastern & Southern provinces.</li>
              <li><b>Self-Pickup:</b> Central Warehouse pickup available 8:00 AM – 5:00 PM weekdays.</li>
            </ul>
            <div className="modalActions" style={{ marginTop: 18 }}>
              <button type="button" onClick={() => setShowDeliveryPolicy(false)}>Got it</button>
            </div>
          </div>
        </div>
      </>}

      {showSupplierAssurance && <>
        <div className="scrim" onClick={() => setShowSupplierAssurance(false)} />
        <div className="productModal" style={{ maxWidth: 500 }}>
          <div className="drawerHead"><div><span>QUALITY GUARANTEE</span><h2>Verified Supplier Assurance</h2></div><button onClick={() => setShowSupplierAssurance(false)}><X/></button></div>
          <div style={{ padding: 24, fontSize: 13, lineHeight: 1.6, color: '#4a5668' }}>
            <h4 style={{ margin: '0 0 6px', color: '#17233b' }}>🛡️ 100% Genuine Wholesale Guarantee</h4>
            <p>Every brand listed on Alpha Trade Center is verified through direct manufacturer contracts or authorized main importers.</p>
            <ul style={{ paddingLeft: 18, margin: '10px 0' }}>
              <li><b>Warehouse Quality Inspection:</b> Every batch undergoes shelf-life check before dispatch.</li>
              <li><b>Damaged Item Replacement:</b> 7-day hassle-free replacement or credit note for damaged goods.</li>
              <li><b>Batch Traceability:</b> Certified Sri Lanka Standards (SLS) and ISO compliance.</li>
            </ul>
            <div className="modalActions" style={{ marginTop: 18 }}>
              <button type="button" onClick={() => setShowSupplierAssurance(false)}>Close</button>
            </div>
          </div>
        </div>
      </>}

      {trackingOrder && <>
        <div className="scrim" onClick={() => setTrackingOrder(null)} />
        <aside className="cartDrawer">
          <div className="drawerHead"><div><span>LIVE LOGISTICS</span><h2>Tracking #{trackingOrder.id || "AT-10482"}</h2></div><button autoFocus onClick={() => setTrackingOrder(null)}><X /></button></div>
          <div className="drawerItems">
            <div style={{ background: '#eaf3ff', border: '1px solid #cce0ff', padding: 14, borderRadius: 10, marginBottom: 18 }}>
              <span style={{ fontSize: 10, fontWeight: 700, color: '#1557d6', letterSpacing: '0.1em' }}>CURRENT STATUS</span>
              <h3 style={{ margin: '4px 0 2px', fontSize: 17, color: '#0d3b91' }}>{trackingOrder.status || "Out for Delivery"}</h3>
              <p style={{ fontSize: 12, color: '#3f5680', margin: 0 }}>Driver expected at your store by 2:30 PM today.</p>
            </div>
            <div style={{ border: '1px solid #e4e8ef', borderRadius: 10, padding: 14, marginBottom: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <Truck size={24} style={{ color: '#1557d6' }} />
                <div><b>Alpha Logistics Truck #NC-4829</b><small style={{ display: 'block', color: '#7a8698' }}>Driver: K. Bandara (+94 71 892 3456)</small></div>
              </div>
              <div style={{ height: 8, background: '#e9edf4', borderRadius: 4, overflow: 'hidden' }}>
                <div style={{ width: '75%', height: '100%', background: '#1557d6', borderRadius: 4 }} />
              </div>
              <small style={{ display: 'block', color: '#7a8698', marginTop: 6, fontSize: 10 }}>75% of route completed (En route via Kandy Road)</small>
            </div>
            <h4 style={{ fontSize: 13, margin: '0 0 10px' }}>Order Package Breakdown</h4>
            <p style={{ fontSize: 12, color: '#687589' }}>Total wholesale order ({trackingOrder.items || "12"} cases) · Inspected by Central Warehouse Officer.</p>
          </div>
          <div className="drawerFoot">
            <button onClick={() => { setToast("Calling driver K. Bandara (+94 71 892 3456)..."); setTrackingOrder(null); }}>Call Delivery Driver <ChevronRight size={18}/></button>
          </div>
        </aside>
      </>}
    </main>
  );
}

function LoginScreen({ onLogin }: { onLogin: (user: DemoUser) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");

  const accounts = {
    "admin@alphatrade.lk": { password: "Admin123!", user: { role: "admin", name: "System Admin", email: "admin@alphatrade.lk" } as DemoUser },
    "buyer@alphatrade.lk": { password: "Buyer123!", user: { role: "buyer", name: "M. Fazrin", email: "buyer@alphatrade.lk" } as DemoUser }
  };

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const account = accounts[email.toLowerCase() as keyof typeof accounts];
    if (!account || account.password !== password) {
      setError("Email or password is incorrect. Try one of the demo accounts.");
      return;
    }
    onLogin(account.user);
  }
  function useDemo(role: "admin" | "buyer") {
    const demoEmail = role === "admin" ? "admin@alphatrade.lk" : "buyer@alphatrade.lk";
    setEmail(demoEmail);
    setPassword(accounts[demoEmail].password);
    setError("");
  }

  return <main className="loginPage">
    <section className="loginStory">
      <a className="brand loginBrand" href="#"><span className="brandMark">A</span><span><b>ALPHA</b><small>TRADE CENTER</small></span></a>
      <div className="storyContent"><span>WHOLESALE, SIMPLIFIED</span><h1>One platform.<br/><em>Two powerful views.</em></h1><p>Manage purchasing as a verified trade buyer or oversee the entire marketplace as an administrator.</p>
        <div className="storyFeatures"><div><ShoppingBag/><span><b>Buyer workspace</b><small>Orders, deliveries, credit and purchasing history</small></span></div><div><ShieldCheck/><span><b>Admin command center</b><small>Retention, approvals, catalog and operational insights</small></span></div></div>
      </div>
      <small className="storyFoot">Alpha Trade Center · Secure Trade Portal</small>
    </section>
    <section className="loginPanel">
      <div className="loginBox">
        <div className="loginIcon"><LockKeyhole/></div>
        <span className="dashEyebrow">SECURE PORTAL</span><h2>Welcome back</h2><p>Sign in to continue to your workspace.</p>
        <form onSubmit={submit}>
          <label>Business email<div className="loginInput"><span>@</span><input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@company.lk" required/></div></label>
          <label>Password<div className="loginInput"><KeyRound size={17}/><input type={showPassword?"text":"password"} value={password} onChange={e=>setPassword(e.target.value)} placeholder="Enter your password" required/><button type="button" onClick={()=>setShowPassword(v=>!v)}>{showPassword?<EyeOff size={17}/>:<Eye size={17}/>}</button></div></label>
          {error&&<div className="loginError">{error}</div>}
          <div className="loginOptions"><label><input type="checkbox"/> Remember me</label><button type="button">Forgot password?</button></div>
          <button className="loginSubmit" type="submit">Sign in to portal <ChevronRight size={18}/></button>
        </form>
        <div className="demoDivider"><span>DEMO ACCOUNTS</span></div>
        <div className="demoAccounts">
          <button onClick={()=>useDemo("buyer")}><span className="demoAvatar buyer">MF</span><span><b>Buyer account</b><small>buyer@alphatrade.lk</small></span><ChevronRight size={15}/></button>
          <button onClick={()=>useDemo("admin")}><span className="demoAvatar admin">SA</span><span><b>Admin account</b><small>admin@alphatrade.lk</small></span><ChevronRight size={15}/></button>
        </div>
        <p className="demoHint">Choose an account to autofill its demo credentials.</p>
      </div>
    </section>
  </main>;
}

function MiniTrend({ positive = true }: { positive?: boolean }) {
  return <span className={positive ? "trend up" : "trend down"}>{positive ? <ArrowUpRight size={13}/> : <ArrowDownRight size={13}/>} {positive ? "8.4%" : "2.1%"}</span>;
}

function BuyerDashboard({ onBrowse, portalData, isFetching, add, setToast, setView, products, setTrackingOrder }: { onBrowse: () => void; portalData: PortalData; isFetching: boolean; add: (id: number) => void; setToast: (msg: string) => void; setView: (v: any) => void; products: Product[]; setTrackingOrder: (o: any) => void }) {
  const [section, setSection] = useState<"overview"|"orders"|"saved"|"reorders">("overview");
  // Issue 3 fix: use live orders from API, fall back to static demo data.
  const liveOrders = portalData.orders.length > 0 ? portalData.orders.map(o => ({
    id: o.id,
    date: o.date,
    items: Number(o.items),
    amount: money(Number(o.amount)),
    status: o.status.charAt(0).toUpperCase() + o.status.slice(1)
  })) : [
    { id: "AT-10482", date: "29 Jul 2026", items: 12, amount: "Rs. 86,450.00", status: "Processing" },
    { id: "AT-10431", date: "24 Jul 2026", items: 8, amount: "Rs. 54,900.00", status: "Delivered" },
    { id: "AT-10388", date: "18 Jul 2026", items: 16, amount: "Rs. 112,300.00", status: "Delivered" },
    { id: "AT-10297", date: "08 Jul 2026", items: 5, amount: "Rs. 38,750.00", status: "Delivered" }
  ];
  return <div className="dashboardShell">
    <aside className="dashNav">
      <div><span className="navLabel">BUYER PORTAL</span>
        <button className={section==="overview"?"active":""} onClick={()=>setSection("overview")}><LayoutDashboard size={17}/> Overview</button>
        <button className={section==="orders"?"active":""} onClick={()=>setSection("orders")}><ShoppingBag size={17}/> My orders <em>{liveOrders.filter(o=>o.status.toLowerCase()==="processing").length||1}</em></button>
        <button className={section==="saved"?"active":""} onClick={()=>setSection("saved")}><Heart size={17}/> Saved products</button>
        <button className={section==="reorders"?"active":""} onClick={()=>setSection("reorders")}><RefreshCw size={17}/> Reorder lists</button>
      </div>
      <div className="accountHealth"><UserCheck size={21}/><span><b>Verified buyer</b><small>Trade account active</small></span></div>
    </aside>
    <div className="dashContent">
      {section==="overview"?<>
      <div className="dashWelcome"><div><span className="dashEyebrow">BUYER DASHBOARD</span><h1>Good morning, Fazrin</h1><p>Here&apos;s what&apos;s happening with your trade account.</p></div><button onClick={onBrowse}><Plus size={17}/> Create new order</button></div>
      {isFetching ? <div className="skeletonGrid">{Array(4).fill(0).map((_,i)=><div key={i} className="skeletonCard"/>)}</div> : <div className="metricGrid buyerMetrics">
        <Metric icon={<CircleDollarSign/>} label="Spend this month" value="Rs. 292,400" foot={<><MiniTrend/> vs. last month</>} />
        <Metric icon={<ShoppingBag/>} label="Orders this month" value={String(liveOrders.length)} foot={`${liveOrders.length} total orders on record`} />
        <Metric icon={<Truck/>} label="In transit" value={String(liveOrders.filter(o=>o.status.toLowerCase()==="processing").length)} foot="Est. arrival within 48h" />
        <Metric icon={<Clock3/>} label="Payment terms" value="Net 14" foot="Rs. 180,000 credit available" />
      </div>}
      <div className="dashTwoCol buyerCols">
        <section className="panel spendPanel"><PanelHead kicker="PURCHASING" title="Monthly spend" action="Last 6 months"/>
          <div className="spendTotal"><div><small>Total spend</small><b>Rs. 1,482,650</b></div><MiniTrend/></div>
          <div className="barChart">{[48,61,52,78,66,91].map((h,i)=><div key={i}><span style={{height:`${h}%`}} className={i===5?"current":""}/><small>{["Feb","Mar","Apr","May","Jun","Jul"][i]}</small></div>)}</div>
        </section>
        <section className="panel deliveryPanel"><PanelHead kicker="LIVE ORDER" title="Delivery progress"/>
          <div className="deliveryOrder"><span>Order #{liveOrders[0]?.id ?? "AT-10482"}</span><b>{liveOrders[0]?.amount ?? "Rs. 86,450.00"}</b></div>
          <div className="deliverySteps">
            {(() => {
              const status = (liveOrders[0]?.status || "").toLowerCase();
              const isPrep = status === "processing" || status === "shipped" || status === "delivered";
              const isShipped = status === "shipped" || status === "delivered";
              const isDelivered = status === "delivered";
              return <><div className="done"><i><Check size={13}/></i><span><b>Order confirmed</b><small>{liveOrders[0]?.date ?? "29 Jul"}</small></span></div><div className={isPrep?"done":""}><i>{isPrep?<Check size={13}/>:<Truck size={13}/>}</i><span><b>Preparing order</b><small>Warehouse is packing your items</small></span></div><div className={isShipped?"done":""}><i>{isShipped?<Check size={13}/>:<Truck size={13}/>}</i><span><b>Out for delivery</b><small>Expected tomorrow</small></span></div><div className={isDelivered?"done":""}><i>{isDelivered?<Check size={13}/>:<PackageCheck size={13}/>}</i><span><b>Delivered</b></span></div></>;
            })()}
          </div>
          <button className="outlineButton" onClick={() => setTrackingOrder(liveOrders[0] ?? { id: "AT-10482", items: 12, amount: "Rs. 86,450.00", status: "Processing" })}>Track delivery</button>
        </section>
      </div>
      <section className="panel tablePanel"><PanelHead kicker="ORDER HISTORY" title="Recent orders" action="View all orders"/>
        <div className="dashTable"><div className="tableRow tableHeader"><span>Order</span><span>Date</span><span>Items</span><span>Amount</span><span>Status</span><span/></div>
          {liveOrders.map(o=><div className="tableRow" key={o.id}><b>#{o.id}</b><span>{o.date}</span><span>{o.items} cases</span><b>{o.amount}</b><span><i className={`status ${o.status.toLowerCase()}`}/>{o.status}</span><button><ChevronRight size={16}/></button></div>)}</div>
      </section>
      </>:<BuyerSection section={section} onBrowse={onBrowse} portalData={portalData} add={add} setToast={setToast} setView={setView} products={products}/>}
    </div>
  </div>;
}


function BuyerSection({section,onBrowse,portalData,add,setToast,setView,products}:{section:"orders"|"saved"|"reorders",onBrowse:()=>void,portalData:PortalData,add:(id:number)=>void,setToast:(msg:string)=>void,setView:(v:any)=>void,products:Product[]}) {
  const [notice,setNotice]=useState("");
  const [orderSearch,setOrderSearch]=useState("");
  const [statusFilter,setStatusFilter]=useState("All statuses");

  const [reorderLists, setReorderLists] = useState([
    { id: 1, name: "Weekly essentials", count: 8, lastOrdered: "24 Jul", total: "Rs. 54,900.00", items: [{ id: 1, qty: 2 }, { id: 2, qty: 5 }, { id: 3, qty: 10 }] },
    { id: 2, name: "Shop restock", count: 16, lastOrdered: "18 Jul", total: "Rs. 112,300.00", items: [{ id: 4, qty: 12 }, { id: 5, qty: 8 }] },
    { id: 3, name: "Beverage inventory", count: 6, lastOrdered: "08 Jul", total: "Rs. 38,750.00", items: [{ id: 1, qty: 6 }, { id: 5, qty: 15 }] }
  ]);

  const [viewingList, setViewingList] = useState<typeof reorderLists[0] | null>(null);
  const [showCreateList, setShowCreateList] = useState(false);
  const [newListTitle, setNewListTitle] = useState("");
  const [selectedItemIds, setSelectedItemIds] = useState<number[]>([1, 2]);
  const [viewingOrder, setViewingOrder] = useState<any | null>(null);

  // Issue 3 fix: derive order rows from live API data, fall back to static demo.
  const orders = portalData.orders.length > 0
    ? portalData.orders.map(o => [o.id, o.date, `${o.items} cases`, money(Number(o.amount)), o.status.charAt(0).toUpperCase()+o.status.slice(1)])
    : [["AT-10482","29 Jul 2026","12 cases","Rs. 86,450.00","Processing"],["AT-10431","24 Jul 2026","8 cases","Rs. 54,900.00","Delivered"],["AT-10388","18 Jul 2026","16 cases","Rs. 112,300.00","Delivered"],["AT-10297","08 Jul 2026","5 cases","Rs. 38,750.00","Delivered"]];
  const inProgress = orders.filter(r=>r[4].toLowerCase()==="processing").length;
  const totalSpend = portalData.orders.reduce((s,o)=>s+Number(o.amount),0);

  const filteredOrders = orders.filter(r => {
    const matchesSearch = r.join(" ").toLowerCase().includes(orderSearch.toLowerCase());
    const matchesStatus = statusFilter === "All statuses" || r[4].toLowerCase() === statusFilter.toLowerCase();
    return matchesSearch && matchesStatus;
  });

  const handleReorderNow = (list: typeof reorderLists[0]) => {
    list.items.forEach(it => {
      for (let i = 0; i < it.qty; i++) add(it.id);
    });
    setToast(`Added ${list.count} items from "${list.name}" to cart!`);
  };

  const handleCreateListSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newListTitle.trim()) return;
    const itemsToAdd = selectedItemIds.map(id => ({ id, qty: 4 }));
    const totalCalc = itemsToAdd.reduce((sum, item) => {
      const p = products.find(prod => prod.id === item.id);
      return sum + (p ? p.price * item.qty : 10000);
    }, 0);
    const newList = {
      id: Date.now(),
      name: newListTitle,
      count: itemsToAdd.reduce((a, b) => a + b.qty, 0),
      lastOrdered: "Just now",
      total: money(totalCalc),
      items: itemsToAdd
    };
    setReorderLists([newList, ...reorderLists]);
    setShowCreateList(false);
    setNewListTitle("");
    setToast(`Reorder list "${newList.name}" created!`);
  };

  if(section==="orders") return <div className="adminPage">
    <AdminPageHead eyebrow="PURCHASE HISTORY" title="My orders" description="Track active deliveries and review previous wholesale orders." action="New order" onAction={() => setView("catalog")} />
    {notice&&<div className="uatNotice"><Check size={16}/>{notice}<button onClick={()=>setNotice("")}><X size={14}/></button></div>}
    <div className="sectionMetrics"><span><b>{orders.length}</b><small>Total orders</small></span><span><b>{inProgress}</b><small>In progress</small></span><span><b>{totalSpend>0?money(totalSpend):"Rs. 292,400.00"}</b><small>Total spend</small></span></div>
    <section className="panel adminDataPanel">
      <div className="adminToolbar">
        <div className="adminSearch"><Search size={16}/><input value={orderSearch} onChange={e=>setOrderSearch(e.target.value)} placeholder="Search order number or status..."/></div>
        <div style={{display:"flex",alignItems:"center",gap:6}}>
          <SlidersHorizontal size={15}/>
          <select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} style={{border:0,outline:0,background:"transparent",fontSize:12,color:"#687589",fontWeight:600}}>
            <option>All statuses</option>
            <option>Processing</option>
            <option>Delivered</option>
            <option>Shipped</option>
          </select>
        </div>
      </div>
      <div className="adminGridTable" style={{"--columns":5} as React.CSSProperties}>
        <div className="adminGridRow adminGridHead">{["Order","Date","Items","Total","Status"].map(h=><span key={h}>{h}</span>)}</div>
        {filteredOrders.length > 0 ? filteredOrders.map(r=><div className="adminGridRow clickableRow" key={r[0]} onClick={()=>setViewingOrder(r)}>{r.map((c,i)=><span className={i===0?"primaryCell":i===4?`dataStatus ${c.toLowerCase()}`:""} key={`${r[0]}-${i}`}>{i===0?"#":""}{c}</span>)}</div>) : <div className="empty" style={{padding:24}}><p>No orders match the selected filters.</p></div>}
      </div>
    </section>

    {viewingOrder && <>
      <div className="scrim" onClick={() => setViewingOrder(null)} />
      <aside className="cartDrawer">
        <div className="drawerHead"><div><span>ORDER DETAILS</span><h2>#{viewingOrder[0]}</h2></div><button autoFocus onClick={() => setViewingOrder(null)}><X /></button></div>
        <div className="drawerItems">
          <div style={{background: '#f8f9fb', padding: '16px', borderRadius: '8px', marginBottom: '20px'}}>
            <div style={{display: 'flex', justifyContent: 'space-between', marginBottom: '8px'}}>
               <span style={{fontSize: '12px', color: '#7e8999'}}>Order Date</span>
               <b style={{fontSize: '12px'}}>{viewingOrder[1]}</b>
            </div>
            <div style={{display: 'flex', justifyContent: 'space-between', marginBottom: '8px'}}>
               <span style={{fontSize: '12px', color: '#7e8999'}}>Status</span>
               <span className={`dataStatus ${viewingOrder[4].toLowerCase()}`}>{viewingOrder[4]}</span>
            </div>
            <div style={{display: 'flex', justifyContent: 'space-between'}}>
               <span style={{fontSize: '12px', color: '#7e8999'}}>Total Value</span>
               <b style={{fontSize: '14px', color: '#1557d6'}}>{viewingOrder[3]}</b>
            </div>
          </div>
          <h4 style={{fontSize: '13px', margin: '0 0 12px'}}>Items in this order ({viewingOrder[2]})</h4>
          {products.slice(0, 3).map(p => (
            <div className="drawerItem" key={p.id}>
              <div className="thumb" style={{backgroundImage:`url("${p.image}")`}}/>
              <div>
                <h4>{p.name}</h4>
                <small>{p.pack}</small>
                <b>{money(p.price * 2)}</b>
              </div>
            </div>
          ))}
        </div>
        <div className="drawerFoot">
          <button onClick={() => {
            products.slice(0, 3).forEach(p => { add(p.id); add(p.id); });
            setToast(`Order #${viewingOrder[0]} added to cart!`);
            setViewingOrder(null);
          }}>Reorder all items <ChevronRight size={18}/></button>
        </div>
      </aside>
    </>}
  </div>;

  if(section==="saved") return <div className="adminPage">
    <AdminPageHead eyebrow="SAVED FOR LATER" title="Saved products" description="Products bookmarked for your next wholesale order." action="Browse catalog" onAction={() => setView("catalog")} />
    {notice&&<div className="uatNotice"><Check size={16}/>{notice}<button onClick={()=>setNotice("")}><X size={14}/></button></div>}
    <div className="savedGrid">{products.slice(0,4).map(p=><article className="savedCard" key={p.id}><div style={{backgroundImage:`url("${p.image}")`}}/><span>{p.category}</span><h3>{p.name}</h3><p>{p.pack}</p><b>{money(p.price)}</b><button onClick={() => { add(p.id); setToast(`${p.name} added to cart!`); }}><Plus size={15}/> Add to cart</button></article>)}</div>
  </div>;

  return <div className="adminPage">
    <AdminPageHead eyebrow="QUICK PURCHASING" title="Reorder lists" description="Repeat frequent purchases without rebuilding an order." action="Create list" onAction={() => setShowCreateList(true)} />
    {notice&&<div className="uatNotice"><Check size={16}/>{notice}<button onClick={()=>setNotice("")}><X size={14}/></button></div>}
    <div className="reorderGrid">
      {reorderLists.map((r)=><section className="panel reorderCard" key={r.id}>
        <span className="reorderIcon"><RefreshCw/></span>
        <h3>{r.name}</h3>
        <p>{r.count} products · Last ordered {r.lastOrdered}</p>
        <b>{r.total}</b>
        <div>
          <button onClick={() => handleReorderNow(r)}>Reorder now</button>
          <button onClick={() => setViewingList(r)}>View list</button>
        </div>
      </section>)}
    </div>

    {/* View Reorder List Modal */}
    {viewingList && <>
      <div className="scrim" onClick={() => setViewingList(null)} />
      <aside className="cartDrawer">
        <div className="drawerHead"><div><span>REORDER LIST</span><h2>{viewingList.name}</h2></div><button autoFocus onClick={() => setViewingList(null)}><X /></button></div>
        <div className="drawerItems">
          <p style={{fontSize: '12px', color: '#7e8999', margin: '0 0 16px'}}>{viewingList.count} items · Last ordered {viewingList.lastOrdered} · Total: <b>{viewingList.total}</b></p>
          {viewingList.items.map(item => {
            const p = products.find(prod => prod.id === item.id) || products[0];
            return (
              <div className="drawerItem" key={item.id}>
                <div className="thumb" style={{backgroundImage:`url("${p.image}")`}}/>
                <div>
                  <h4>{p.name}</h4>
                  <small>{p.pack} · {item.qty} cases</small>
                  <b>{money(p.price * item.qty)}</b>
                  <button style={{marginTop: '6px', border: '1px solid #dce2e9', background: '#fff', borderRadius: '6px', padding: '4px 8px', fontSize: '10px', display: 'flex', alignItems: 'center', gap: '4px'}} onClick={() => { for(let i=0; i<item.qty; i++) add(p.id); setToast(`${item.qty}x ${p.name} added to cart!`); }}>
                    <Plus size={12}/> Add item
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="drawerFoot">
          <button onClick={() => { handleReorderNow(viewingList); setViewingList(null); }}>Reorder all items ({viewingList.total}) <ChevronRight size={18}/></button>
        </div>
      </aside>
    </>}

    {/* Create Reorder List Modal */}
    {showCreateList && <>
      <div className="scrim" onClick={() => setShowCreateList(false)} />
      <div className="productModal">
        <div className="drawerHead"><div><span>QUICK PURCHASING</span><h2>Create reorder list</h2></div><button onClick={() => setShowCreateList(false)}><X/></button></div>
        <form onSubmit={handleCreateListSubmit}>
          <label>Reorder list name
            <input required value={newListTitle} onChange={e => setNewListTitle(e.target.value)} placeholder="e.g. Monthly Pantry Bulk" />
          </label>
          <div style={{margin: '16px 0'}}>
            <label style={{fontSize: '12px', fontWeight: 700, color: '#526078', display: 'block', marginBottom: '8px'}}>Select initial products</label>
            <div style={{maxHeight: '180px', overflowY: 'auto', border: '1px solid #dce2ea', borderRadius: '7px', padding: '8px 12px'}}>
              {products.map(p => (
                <label key={p.id} style={{display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 0', fontSize: '12px', borderBottom: '1px solid #edf0f3', cursor: 'pointer'}}>
                  <input type="checkbox" checked={selectedItemIds.includes(p.id)} onChange={e => {
                    if (e.target.checked) setSelectedItemIds([...selectedItemIds, p.id]);
                    else setSelectedItemIds(selectedItemIds.filter(id => id !== p.id));
                  }} />
                  <span style={{flex: 1}}>{p.name}</span>
                  <small style={{color: '#8994a4'}}>{money(p.price)}</small>
                </label>
              ))}
            </div>
          </div>
          <div className="modalActions">
            <button type="button" onClick={() => setShowCreateList(false)}>Cancel</button>
            <button type="submit"><Plus size={15}/> Create list</button>
          </div>
        </form>
      </div>
    </>}
  </div>;
}

function AdminDashboard({ portalData, isFetching, onPortalRefresh }: { portalData: PortalData; isFetching: boolean; onPortalRefresh: () => void }) {
  const [section, setSection] = useState<"overview"|"buyers"|"catalog"|"orders"|"analytics">("overview");
  useEffect(()=>{
    const openApprovals=()=>setSection("buyers");
    window.addEventListener("open-admin-approvals",openApprovals);
    return()=>window.removeEventListener("open-admin-approvals",openApprovals);
  },[]);

  // Issue 3 fix: derive metric values from live DB stats, fall back gracefully.
  const s = portalData.stats;
  const grossValue = s ? (Number(s.grossOrderValue) >= 1_000_000
    ? `Rs. ${(Number(s.grossOrderValue)/1_000_000).toFixed(2)}M`
    : money(Number(s.grossOrderValue))) : "Rs. 8.42M";
  const totalOrders = s ? String(s.totalOrders) : "486";
  const activeBuyers = s ? Number(s.activeBuyers).toLocaleString() : "1,248";
  const pendingBuyers = s ? Number(s.pendingBuyers) : 18;

  // Derive retention band values from latest retention_snapshots.
  const latestDate = portalData.retention.length
    ? portalData.retention.reduce((max, r) => r.snapshotDate > max ? r.snapshotDate : max, "")
    : "";
  const snap = (days: number) => portalData.retention.find(r => r.snapshotDate === latestDate && r.periodDays === days);
  const r7  = snap(7)  ? `${Number(snap(7)!.rate).toFixed(1)}%`  : "86.4%";
  const r30 = snap(30) ? `${Number(snap(30)!.rate).toFixed(1)}%` : "72.8%";
  const r90 = snap(90) ? `${Number(snap(90)!.rate).toFixed(1)}%` : "58.2%";
  const r30val = snap(30) ? Number(snap(30)!.rate) : 72.8;

  // Chart: build SVG points from 30-day retention snapshots ordered by month.
  const chartData30 = [...new Map(
    portalData.retention.filter(r=>r.periodDays===30).map(r=>[r.snapshotDate,r])
  ).values()].sort((a,b)=>a.snapshotDate.localeCompare(b.snapshotDate)).slice(-6);
  const chartPoints = chartData30.length >= 2
    ? chartData30.map((r,i)=>{ const x=i*(600/(chartData30.length-1)); const y=180-(Number(r.rate)/100)*160; return [Math.round(x),Math.round(y)] as [number,number]; })
    : [[0,125],[125,104],[250,82],[375,69],[500,54],[600,37]] as [number,number][];
  const linePath = chartPoints.map((p,i)=>i===0?`M${p[0]},${p[1]}`:`L${p[0]},${p[1]}`).join(" ");
  const areaPath = linePath + ` L${chartPoints[chartPoints.length-1][0]},180 L0,180Z`;
  const xLabels = chartData30.length >= 2
    ? chartData30.map(r=>new Date(r.snapshotDate).toLocaleString("en",{month:"short"}))
    : ["Feb","Mar","Apr","May","Jun","Jul"];

  const approvals = [
    { initials:"RK", name:"Ruwan Stores", meta:"Colombo · Retailer", time:"12m ago" },
    { initials:"NS", name:"New Star Mart", meta:"Kandy · Supermarket", time:"38m ago" },
    { initials:"JF", name:"Jaffna Foods", meta:"Jaffna · Distributor", time:"1h ago" }
  ];
  return <div className="dashboardShell adminShell">
    <aside className="dashNav">
      <div><span className="navLabel">ADMIN CONSOLE</span>
        <button className={section==="overview"?"active":""} onClick={()=>setSection("overview")}><LayoutDashboard size={17}/> Overview</button>
        <button className={section==="buyers"?"active":""} onClick={()=>setSection("buyers")}><Users size={17}/> Buyers {pendingBuyers>0&&<em>{pendingBuyers}</em>}</button>
        <button className={section==="catalog"?"active":""} onClick={()=>setSection("catalog")}><Boxes size={17}/> Catalog</button>
        <button className={section==="orders"?"active":""} onClick={()=>setSection("orders")}><ShoppingBag size={17}/> Orders {s&&<em>{s.totalOrders}</em>}</button>
        <button className={section==="analytics"?"active":""} onClick={()=>setSection("analytics")}><BarChart3 size={17}/> Analytics</button>
      </div>
      <div className="adminIdentity"><span>SA</span><div><b>System Admin</b><small>Full access</small></div><ChevronRight size={15}/></div>
    </aside>
    <div className="dashContent">
      {section === "overview" ? <>
      <div className="dashWelcome"><div><span className="dashEyebrow">ADMIN COMMAND CENTER</span><h1>Platform overview</h1><p>Live operational and buyer performance for Alpha Trade Center.</p></div><div className="datePill"><span>Reporting period</span><b>01–29 July 2026 <ChevronDown size={14}/></b></div></div>
      {isFetching ? <div className="skeletonGrid">{Array(4).fill(0).map((_,i)=><div key={i} className="skeletonCard"/>)}</div> : <div className="metricGrid">
        <Metric icon={<CircleDollarSign/>} label="Gross order value" value={grossValue} foot={<><MiniTrend/> vs. last month</>} />
        <Metric icon={<ShoppingBag/>} label="Total orders" value={totalOrders} foot={<><MiniTrend/> additional orders</>} />
        <Metric icon={<Users/>} label="Active buyers" value={activeBuyers} foot={<><MiniTrend/> {pendingBuyers} pending approval</>} />
        <Metric icon={<Activity/>} label="30-day retention" value={r30} foot={<><MiniTrend/> vs. previous period</>} highlight />
      </div>}
      <div className="dashTwoCol adminCols">
        <section className="panel retentionPanel"><PanelHead kicker="BUYER ENGAGEMENT" title="User retention rate" action="Last 6 months"/>
          <div className="retentionSummary"><div><b>{r30}</b><span>30-day returning buyers</span></div><span className="goodPill"><ArrowUpRight size={13}/> live</span></div>
          <div className="lineChart">
            <div className="yLabels"><span>80%</span><span>60%</span><span>40%</span><span>20%</span></div>
            <svg viewBox="0 0 600 180" preserveAspectRatio="none"><defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2367db" stopOpacity=".25"/><stop offset="1" stopColor="#2367db" stopOpacity="0"/></linearGradient></defs><path className="area" d={areaPath}/><path className="line" d={linePath}/>{chartPoints.map(([x,y])=><circle key={x} cx={x} cy={y} r="4"/>)}</svg>
            <div className="xLabels">{xLabels.map(l=><span key={l}>{l}</span>)}</div>
          </div>
          <div className="retentionBands"><div><span>7-day</span><b>{r7}</b><i><em style={{width:r7}}/></i></div><div><span>30-day</span><b>{r30}</b><i><em style={{width:`${Math.round(r30val)}%`}}/></i></div><div><span>90-day</span><b>{r90}</b><i><em style={{width:r90}}/></i></div></div>
        </section>
        <section className="panel approvalPanel"><PanelHead kicker="ACTION REQUIRED" title="Buyer approvals" action={`View all ${pendingBuyers}`}/>
          <div className="approvalCount"><span><b>{pendingBuyers}</b> pending review</span><small>Avg. review time: 3.2h</small></div>
          {approvals.map(a=><div className="approval" key={a.name}><span className="avatar">{a.initials}</span><div><b>{a.name}</b><small>{a.meta} · {a.time}</small></div><button className="approve" title="Review in Buyers tab" onClick={()=>{ sessionStorage.setItem("admin-buyer-tab","approvals"); window.dispatchEvent(new Event("open-admin-approvals")); setSection("buyers"); }}><Check size={15}/></button><button className="reject" title="Review in Buyers tab" onClick={()=>{ sessionStorage.setItem("admin-buyer-tab","approvals"); window.dispatchEvent(new Event("open-admin-approvals")); setSection("buyers"); }}><X size={15}/></button></div>)}
          <button className="outlineButton" onClick={()=>setSection("buyers")}>Review all applications</button>
        </section>
      </div>
      <div className="dashThreeCol">
        <section className="panel funnelPanel"><PanelHead kicker="BUYER JOURNEY" title="Registration funnel"/>
          {[["Registrations","184","100%"],["OTP verified","169","91.8%"],["Admin approved","142","77.2%"],["First order","108","58.7%"]].map((r)=><div className="funnelRow" key={r[0]}><span>{r[0]}<small>{r[1]} buyers</small></span><i><em style={{width:r[2]}}/></i><b>{r[2]}</b></div>)}
        </section>
        <section className="panel healthPanel"><PanelHead kicker="CATALOG" title="Catalog health"/>
          <div className="healthScore"><b>94</b><span>Excellent<small>of 100 health score</small></span></div>
          <div className="healthStats"><span><b>{s?Number(s.totalProducts).toLocaleString():"104,268"}</b><small>Total products</small></span><span><b>{s?Number(s.inStockProducts).toLocaleString():"98,402"}</b><small>In stock</small></span><span><b className="warning">{s?(Number(s.totalProducts)-Number(s.inStockProducts)).toLocaleString():"326"}</b><small>Low stock</small></span></div>
        </section>
        <section className="panel activityPanel"><PanelHead kicker="OPERATIONS" title="Live activity"/>
          <div className="activityItem"><i className="green"/><span><b>Order #AT-10486 placed</b><small>Metro Super · Rs. 74,200 · 4m ago</small></span></div>
          <div className="activityItem"><i className="blue"/><span><b>Bulk catalog import completed</b><small>1,284 products updated · 16m ago</small></span></div>
          <div className="activityItem"><i className="orange"/><span><b>Low-stock threshold reached</b><small>32 products require attention · 24m ago</small></span></div>
        </section>
      </div>
      </> : <AdminSection section={section} portalData={portalData} onPortalRefresh={onPortalRefresh}/>}
    </div>
  </div>;
}

function AdminSection({section,portalData,onPortalRefresh}:{section:"buyers"|"catalog"|"orders"|"analytics",portalData:PortalData,onPortalRefresh:()=>void}) {
  const [search, setSearch] = useState("");
  const [buyerTab, setBuyerTab] = useState<"all"|"approvals">("all");
  const [statusFilter, setStatusFilter] = useState("All");
  const [notice, setNotice] = useState("");
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [showInviteBuyer, setShowInviteBuyer] = useState(false);
  const [editingProduct, setEditingProduct] = useState<any | null>(null);
  const [selectedBuyerDetail, setSelectedBuyerDetail] = useState<any | null>(null);
  const [adminFulfillingOrder, setAdminFulfillingOrder] = useState<any | null>(null);
  const [showDatePickerModal, setShowDatePickerModal] = useState(false);
  const [newBuyerBiz, setNewBuyerBiz] = useState("");
  const [newBuyerEmail, setNewBuyerEmail] = useState("");
  const [newBuyerDistrict, setNewBuyerDistrict] = useState("Colombo");
  const [page, setPage] = useState(0);
  const pageSize = 10;
  useEffect(() => setPage(0), [search, buyerTab, statusFilter, section]);

  const importRef = useRef<HTMLInputElement>(null);
  const portalToken = process.env.NEXT_PUBLIC_PORTAL_READ_TOKEN ?? "";
  const authHeaders: Record<string,string> = portalToken ? { "x-alpha-demo-token": portalToken } : {};

  // Issue 4 fix: load buyers from DB via API.
  type BuyerRow = { id: number; business: string; contact: string; district: string; type: string; status: string; spend: number };
  const [buyerRows, setBuyerRows] = useState<BuyerRow[]>([]);
  useEffect(() => {
    fetch("/api/admin/buyers", { headers: authHeaders })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(d => { if (Array.isArray(d.buyers)) setBuyerRows(d.buyers); })
      .catch(() => undefined);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen for the notification CTA event (Issue 8 confirmed working via event).
  useEffect(() => {
    const handler = () => setBuyerTab("approvals");
    window.addEventListener("open-admin-approvals", handler);
    return () => window.removeEventListener("open-admin-approvals", handler);
  }, []);

  // Issue 4 fix: approve/reject wired to PATCH API.
  async function updateBuyerStatus(id: number, status: "active"|"suspended") {
    try {
      const res = await fetch("/api/admin/buyers", {
        method: "PATCH",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ id, status })
      });
      if (!res.ok) throw new Error();
      setBuyerRows(rows => rows.map(r => r.id === id ? { ...r, status } : r));
      setNotice(`Buyer status updated to ${status}.`);
    } catch {
      setNotice("Could not update buyer status. Check DB connection.");
    }
  }

  const staticBuyers = [
    ["Fazrin Trading","M. Fazrin","Colombo","Retailer","Active","Rs. 292,400"],
    ["Metro Super","Amal Perera","Gampaha","Supermarket","Active","Rs. 418,250"],
    ["Ruwan Stores","Ruwan K.","Colombo","Retailer","Pending","—"],
    ["New Star Mart","N. Silva","Kandy","Supermarket","Pending","—"],
    ["Jaffna Foods","J. Fernando","Jaffna","Distributor","Pending","—"],
    ["Central Traders","K. Jayasinghe","Kegalle","Wholesaler","Suspended","Rs. 84,100"]
  ];
  const liveBuyers = buyerRows.length > 0
    ? buyerRows.map(b => [b.business, b.contact, b.district??"—", b.type??"—", b.status.charAt(0).toUpperCase()+b.status.slice(1), b.spend>0?money(b.spend):"—"])
    : staticBuyers;
  const pendingCount = liveBuyers.filter(r=>r[4]==="Pending").length;

  // Issue 3 fix: orders from live API data.
  const orderRows = portalData.orders.length > 0
    ? portalData.orders.map(o => [o.id, (o as any).buyer || "Fazrin Trading", o.date, `${o.items} cases`, money(Number(o.amount)), o.status.charAt(0).toUpperCase()+o.status.slice(1)])
    : [["AT-10486","Metro Super","29 Jul 2026","14 cases","Rs. 74,200.00","Processing"],["AT-10482","Fazrin Trading","29 Jul 2026","12 cases","Rs. 86,450.00","Processing"],["AT-10431","Fazrin Trading","24 Jul 2026","8 cases","Rs. 54,900.00","Delivered"],["AT-10412","Lanka Retail Hub","22 Jul 2026","21 cases","Rs. 164,800.00","Shipped"],["AT-10388","Fazrin Trading","18 Jul 2026","16 cases","Rs. 112,300.00","Delivered"]];

  const [catalogRows, setCatalogRows] = useState([
    ["ATC-TEA-100","Ceylon Premium Tea Bags","Beverages","Rs. 12,850","124","Active"],
    ["ATC-OIL-1L","Pure Coconut Oil","Cooking Essentials","Rs. 18,600","68","Active"],
    ["ATC-CAS-250","Roasted Cashew Nuts","Snacks","Rs. 22,400","42","Active"],
    ["ATC-RICE-5K","Basmati Rice - Extra Long","Rice & Grains","Rs. 15,900","210","Active"],
    ["ATC-MILK-1K","Dairy Milk Powder","Dairy","Rs. 27,600","31","Low stock"]
  ]);

  // Issue 3 fix: derive user-retention table from live API data.
  const liveUserRetention = portalData.userRetention.length > 0
    ? portalData.userRetention.map(u => {
        const pct = (v: number) => v > 0 ? `${v.toFixed(1)}%` : "—";
        const health = Number(u.retention30) >= 70 ? "Healthy" : Number(u.retention30) >= 30 ? "At risk" : u.status === "pending" ? "New approval" : "At risk";
        return [u.business, u.contact, pct(Number(u.retention7)), pct(Number(u.retention30)), pct(Number(u.retention90)), u.lastActive ?? "—", String(u.orders), health];
      })
    : [["Fazrin Trading","M. Fazrin","86.4%","72.8%","58.2%","29 Jul 2026","4","Healthy"],["Metro Super","Amal Perera","92.0%","84.0%","68.0%","29 Jul 2026","7","Healthy"],["Central Traders","K. Jayasinghe","44.0%","28.0%","16.0%","12 Jun 2026","1","At risk"],["Ruwan Stores","Ruwan K.","—","—","—","Pending approval","0","New approval"],["New Star Mart","N. Silva","—","—","—","Pending approval","0","New approval"]];

  // Issue 3 fix: live stats for analytics page.
  const s = portalData.stats;
  const grossValue = s ? (Number(s.grossOrderValue) >= 1_000_000 ? `Rs. ${(Number(s.grossOrderValue)/1_000_000).toFixed(2)}M` : money(Number(s.grossOrderValue))) : "Rs. 8.42M";
  const activeBuyers = s ? Number(s.activeBuyers).toLocaleString() : "1,248";
  const r30analytics = portalData.retention.length > 0
    ? (() => { const ld = portalData.retention.reduce((m,r)=>r.snapshotDate>m?r.snapshotDate:m,""); const snap = portalData.retention.find(r=>r.snapshotDate===ld&&r.periodDays===30); return snap ? `${Number(snap.rate).toFixed(1)}%` : "72.8%"; })()
    : "72.8%";
  const barData = (() => { const dates=[...new Set(portalData.retention.filter(r=>r.periodDays===30).map(r=>r.snapshotDate))].sort().slice(-6); return dates.length>0?dates.map(d=>{const r=portalData.retention.find(x=>x.snapshotDate===d&&x.periodDays===30); return {h:r?Math.round(Number(r.rate)):70,label:new Date(d).toLocaleString("en",{month:"short"})}; }):[{h:51,label:"Feb"},{h:56,label:"Mar"},{h:62,label:"Apr"},{h:66,label:"May"},{h:68,label:"Jun"},{h:73,label:"Jul"}]; })();

  if(section==="analytics") return <div className="adminPage">
    <AdminPageHead eyebrow="PERFORMANCE INTELLIGENCE" title="Analytics" description="Understand growth, engagement, revenue and buyer retention." action="Export report"/>
    <div className="metricGrid"><Metric icon={<CircleDollarSign/>} label="Revenue this month" value={grossValue} foot={<><MiniTrend/> month over month</>}/><Metric icon={<Users/>} label="Active buyers" value={activeBuyers} foot={`${s?s.pendingBuyers:"18"} pending approval`}/><Metric icon={<Activity/>} label="30-day retention" value={r30analytics} foot={<><MiniTrend/> vs. previous period</>} highlight/><Metric icon={<ShoppingBag/>} label="Total orders" value={s?String(s.totalOrders):"486"} foot={<><MiniTrend/> vs. last month</>}/></div>
    <div className="dashTwoCol adminCols"><section className="panel retentionPanel"><PanelHead kicker="RETENTION TREND" title="Returning buyers" action="Last 6 months"/><div className="retentionSummary"><div><b>{r30analytics}</b><span>30-day retention</span></div><span className="goodPill"><ArrowUpRight size={13}/> live</span></div><div className="barChart analyticsBars">{barData.map((d,i)=><div key={i}><span style={{height:`${d.h}%`}} className={i===barData.length-1?"current":""}/><small>{d.label}</small></div>)}</div></section><section className="panel"><PanelHead kicker="REVENUE MIX" title="Top categories"/>{[["Beverages","32%"],["Cooking Essentials","25%"],["Rice & Grains","19%"],["Snacks","14%"],["Other","10%"]].map(r=><div className="categoryMetric" key={r[0]}><span>{r[0]}<b>{r[1]}</b></span><i><em style={{width:r[1]}}/></i></div>)}</section></div>
    <section className="panel"><PanelHead kicker="COHORT ANALYSIS" title="Retention by signup month"/><div className="cohortTable"><div><b>Cohort</b><b>New buyers</b><b>Week 1</b><b>Month 1</b><b>Month 3</b></div>{[["February 2026","126","82%","64%","49%"],["March 2026","148","84%","67%","52%"],["April 2026","159","85%","69%","54%"],["May 2026","172","86%","71%","—"],["June 2026","181","88%","74%","—"]].map(r=><div key={r[0]}>{r.map((c,i)=><span key={c} className={i>1&&c!=="—"?"cohortCell":""}>{c}</span>)}</div>)}</div></section>
    <section className="panel userRetentionPanel"><PanelHead kicker="INDIVIDUAL BUYER HEALTH" title="Retention by user" action="Export CSV"/><p className="panelDescription">Track engagement windows and identify buyers who need follow-up before they churn.</p><div className="retentionUserTable"><div className="retentionUserRow retentionUserHead"><span>Buyer</span><span>7-day</span><span>30-day</span><span>90-day</span><span>Last active</span><span>Orders</span><span>Status</span></div>{liveUserRetention.map(r=><div className="retentionUserRow" key={r[0]}><span><b>{r[0]}</b><small>{r[1]}</small></span><span>{r[2]}</span><span className={r[3]==="—"?"mutedCell":"retentionValue"}>{r[3]}</span><span>{r[4]}</span><span>{r[5]}</span><span>{r[6]}</span><span className={`userHealth ${r[7].toLowerCase().replace(" ","-")}`}>{r[7]}</span></div>)}</div></section>
  </div>;

  // Issue 5 fix: importCatalog persists to DB then refreshes.
  async function importCatalog(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
      const value = (rec: Record<string,unknown>, keys: string[], fallback: string) => {
        for (const key of keys) if (rec[key] !== undefined && rec[key] !== "") return String(rec[key]);
        return fallback;
      };
      const products = records.map((rec, i) => ({
        sku: value(rec, ["sku","SKU","code","Code"], `IMPORT-${Date.now()}-${i+1}`),
        name: value(rec, ["name","Name","product","Product"], `Imported product ${i+1}`),
        category: value(rec, ["category","Category"], "Uncategorized"),
        pack: value(rec, ["pack","Pack"], ""),
        price: Number(value(rec, ["price","Price","trade_price","Trade Price"], "0").replace(/[^\d.]/g,"")),
        stock: Number(value(rec, ["stock","Stock","quantity","Quantity"], "0"))
      }));
      if (!products.length) throw new Error("No rows found");
      const res = await fetch("/api/admin/catalog", {
        method: "PUT",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ products })
      });
      const persisted = res.ok;
      const displayRows = products.map(p => [p.sku, p.name, p.category, `Rs. ${p.price.toLocaleString("en-LK")}`, String(p.stock), p.stock>0?"Active":"Out of stock"]);
      setCatalogRows(rows => [...displayRows, ...rows]);
      if (persisted) { onPortalRefresh(); setNotice(`${products.length} product${products.length===1?"":"s"} imported from ${file.name} and saved to database.`); }
      else { setNotice(`${products.length} product${products.length===1?"":"s"} imported. [UAT — DB unavailable, not persisted]`); }
    } catch {
      setNotice("The file could not be imported. Use Excel or CSV with SKU, Name, Category, Price and Stock columns.");
    } finally {
      event.target.value = "";
    }
  }

  // Issue 5 fix: addProduct persists to DB then refreshes.
  async function addProduct(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const sku=String(data.get("sku")); const name=String(data.get("name")); const category=String(data.get("category"));
    const pack=String(data.get("pack")||""); const price=Number(data.get("price")||0); const stock=Number(data.get("stock")||0);
    const row = [sku, name, category, `Rs. ${price.toLocaleString("en-LK")}`, String(stock), stock>0?"Active":"Out of stock"];
    setCatalogRows(rows=>[row,...rows]);
    setShowAddProduct(false);
    try {
      const res = await fetch("/api/admin/catalog", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ sku, name, category, pack, price, stock })
      });
      if (res.ok) { onPortalRefresh(); setNotice(`${name} saved to database.`); }
      else { setNotice(`${name} added locally. [UAT — DB unavailable, not persisted]`); }
    } catch { setNotice(`${name} added locally. [UAT — DB unavailable, not persisted]`); }
  }

  const config = section==="buyers"
    ? {eyebrow:"USER MANAGEMENT",title:"Buyers",desc:"Review, approve and manage registered trade buyers.",action:"Invite buyer",headers:["Business","Contact","District","Type","Status","Spend"],rows:liveBuyers}
    : section==="catalog"
    ? {eyebrow:"PRODUCT MANAGEMENT",title:"Catalog",desc:"Manage products, pricing, stock and wholesale availability.",action:"Add product",headers:["SKU","Product","Category","Trade price","Stock","Status"],rows:catalogRows}
    : {eyebrow:"ORDER MANAGEMENT",title:"Orders",desc:"Monitor fulfillment, payments and buyer orders.",action:"Export orders",headers:["Order","Buyer","Date","Items","Total","Status"],rows:orderRows};
  const sourceRows=section==="buyers"&&buyerTab==="approvals"?config.rows.filter(row=>row[4]==="Pending"):config.rows;
  const filtered=sourceRows.filter(row=>{
    const matchesSearch = row.join(" ").toLowerCase().includes(search.toLowerCase());
    const statusVal = row[row.length - 1] ?? "";
    const matchesStatus = statusFilter === "All" || statusVal.toLowerCase() === statusFilter.toLowerCase();
    return matchesSearch && matchesStatus;
  });
  const paged = filtered.slice(page * pageSize, (page + 1) * pageSize);
  return <div className="adminPage">
    {section==="catalog"?<div className="dashWelcome adminPageHead"><div><span className="dashEyebrow">{config.eyebrow}</span><h1>{config.title}</h1><p>{config.desc}</p></div><div className="catalogActions"><button onClick={()=>importRef.current?.click()} className="secondaryAction"><FileSpreadsheet size={16}/> Import Excel/CSV</button><button onClick={()=>setShowAddProduct(true)}><Plus size={16}/> Add product</button><input ref={importRef} type="file" accept=".xlsx,.xls,.csv" onChange={importCatalog} hidden/></div></div>:<AdminPageHead eyebrow={config.eyebrow} title={config.title} description={config.desc} action={config.action} onAction={() => {
      if (section === "buyers") setShowInviteBuyer(true);
      else if (section === "orders") setNotice("Exported orders table to CSV.");
      else if (section === "analytics") setNotice("Downloaded analytics intelligence report.");
    }}/>}
    {notice&&<div className="uatNotice"><Check size={16}/>{notice}<button onClick={()=>setNotice("")}><X size={14}/></button></div>}
    <div className="sectionMetrics"><span><b>{section==="buyers"?liveBuyers.length:section==="catalog"?catalogRows.length:orderRows.length}</b><small>Total {section}</small></span><span><b>{section==="buyers"?pendingCount:section==="catalog"?catalogRows.filter(r=>r[5]==="Low stock").length:orderRows.filter(r=>r[5]==="Processing"||r[5]==="Shipped").length}</b><small>Needs attention</small></span><span><b>{section==="buyers"?liveBuyers.filter(r=>r[4]==="Active").length:section==="catalog"?catalogRows.filter(r=>r[5]==="Active").length:orderRows.filter(r=>r[5]==="Delivered").length}</b><small>{section==="buyers"?"Active accounts":section==="catalog"?"Active products":"Completed"}</small></span></div>
    {section==="buyers"&&<div className="adminTabs"><button className={buyerTab==="all"?"active":""} onClick={()=>setBuyerTab("all")}>All buyers <span>{liveBuyers.length}</span></button><button className={buyerTab==="approvals"?"active":""} onClick={()=>setBuyerTab("approvals")}>New approvals <span className="approvalBadge">{pendingCount}</span></button></div>}
    <section className="panel adminDataPanel">
      <div className="adminToolbar">
        <div className="adminSearch"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder={`Search ${section}...`}/></div>
        <div style={{display:"flex",alignItems:"center",gap:6,border:"1px solid #dce2e9",borderRadius:7,padding:"0 10px",background:"#fff"}}>
          <SlidersHorizontal size={15} style={{color:"#687589"}}/>
          <select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} style={{border:0,outline:0,background:"transparent",fontSize:12,color:"#687589",fontWeight:600,padding:"6px 0",cursor:"pointer"}}>
            <option value="All">All statuses</option>
            {section==="buyers" && <>
              <option value="Active">Active</option>
              <option value="Pending">Pending</option>
              <option value="Suspended">Suspended</option>
            </>}
            {section==="catalog" && <>
              <option value="Active">Active</option>
              <option value="Low stock">Low stock</option>
              <option value="Out of stock">Out of stock</option>
            </>}
            {section==="orders" && <>
              <option value="Processing">Processing</option>
              <option value="Shipped">Shipped</option>
              <option value="Delivered">Delivered</option>
            </>}
          </select>
        </div>
      </div>
      <div className="adminGridTable" style={{"--columns":config.headers.length+(section==="buyers"?1:0)} as React.CSSProperties}>
        <div className="adminGridRow adminGridHead">{config.headers.map(h=><span key={h}>{h}</span>)}{section==="buyers"&&<span>Actions</span>}</div>
        {paged.map((row)=>(
          <div className="adminGridRow clickableRow" key={row[0]} onClick={() => {
            if (section === "buyers") setSelectedBuyerDetail({ business: row[0], contact: row[1], district: row[2], type: row[3], status: row[4], spend: row[5] });
            else if (section === "catalog") setEditingProduct({ id: row[0], name: row[1], category: row[2], price: Number(row[3].replace(/[^\d.]/g, "")), stock: Number(row[4]) });
            else if (section === "orders") setAdminFulfillingOrder(row);
          }}>
            {row.map((cell,i)=><span key={`${row[0]}-${i}`} className={i===0?"primaryCell":i===row.length-1?`dataStatus ${cell.toLowerCase().replace(" ","-")}`:""  }>{cell}</span>)}
            {section==="buyers"&&(
              <span style={{display:"flex",gap:4}} onClick={e => e.stopPropagation()}>
                {/* Issue 4 fix: Approve/Reject call PATCH /api/admin/buyers */}
                {row[4]==="Pending"&&<button className="approve" title="Approve buyer" onClick={()=>{ const b=buyerRows.find(x=>x.business===row[0]); if(b) updateBuyerStatus(b.id,"active"); else setNotice("Approve requires a live DB connection."); }}><Check size={14}/></button>}
                {row[4]==="Pending"&&<button className="reject" title="Suspend buyer" onClick={()=>{ const b=buyerRows.find(x=>x.business===row[0]); if(b) updateBuyerStatus(b.id,"suspended"); else setNotice("Reject requires a live DB connection."); }}><X size={14}/></button>}
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="tableFooter"><span>Showing {filtered.length === 0 ? 0 : page * pageSize + 1}-{Math.min((page + 1) * pageSize, filtered.length)} of {filtered.length} records</span><div><button disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><button disabled={(page+1)*pageSize>=filtered.length} onClick={()=>setPage(p=>p+1)}>Next</button></div></div>
    </section>
    {showAddProduct&&<><div className="scrim" onClick={()=>setShowAddProduct(false)}/><div className="productModal"><div className="drawerHead"><div><span>CATALOG MANAGEMENT</span><h2>Add product</h2></div><button onClick={()=>setShowAddProduct(false)}><X/></button></div><form onSubmit={addProduct}><label>Product name<input name="name" required placeholder="e.g. Ceylon Green Tea"/></label><div className="formTwo"><label>SKU<input name="sku" required placeholder="ATC-TEA-200"/></label><label>Category<select name="category"><option>Beverages</option><option>Cooking Essentials</option><option>Dairy</option><option>Pantry</option><option>Rice &amp; Grains</option><option>Snacks</option></select></label></div><div className="formTwo"><label>Trade price (LKR)<input name="price" type="number" min="0" required placeholder="12500"/></label><label>Stock quantity<input name="stock" type="number" min="0" required placeholder="100"/></label></div><label>Pack description<input name="pack" placeholder="100 bags x 12 boxes"/></label><div className="modalActions"><button type="button" onClick={()=>setShowAddProduct(false)}>Cancel</button><button type="submit"><Plus size={15}/> Add to catalog</button></div></form></div></> }

    {showInviteBuyer && <>
      <div className="scrim" onClick={() => setShowInviteBuyer(false)} />
      <div className="productModal">
        <div className="drawerHead"><div><span>USER MANAGEMENT</span><h2>Invite new buyer</h2></div><button onClick={() => setShowInviteBuyer(false)}><X/></button></div>
        <form onSubmit={(e) => {
          e.preventDefault();
          if (!newBuyerBiz.trim()) return;
          setBuyerRows([ { id: Date.now(), business: newBuyerBiz, contact: "Owner", district: newBuyerDistrict, type: "Retailer", status: "pending", spend: 0 }, ...buyerRows ]);
          setShowInviteBuyer(false);
          setNewBuyerBiz("");
          setNotice(`Invitation sent to ${newBuyerBiz}. Added to pending approvals.`);
        }}>
          <label>Business / Retailer name
            <input required value={newBuyerBiz} onChange={e => setNewBuyerBiz(e.target.value)} placeholder="e.g. Lanka Super Mart" />
          </label>
          <label>Business Email
            <input required type="email" value={newBuyerEmail} onChange={e => setNewBuyerEmail(e.target.value)} placeholder="trade@lankamart.lk" />
          </label>
          <label>District
            <select value={newBuyerDistrict} onChange={e => setNewBuyerDistrict(e.target.value)}>
              <option>Colombo</option><option>Kandy</option><option>Galle</option><option>Jaffna</option><option>Kurunegala</option>
            </select>
          </label>
          <div className="modalActions">
            <button type="button" onClick={() => setShowInviteBuyer(false)}>Cancel</button>
            <button type="submit"><Plus size={15}/> Send invite</button>
          </div>
        </form>
      </div>
    </>}

    {selectedBuyerDetail && <>
      <div className="scrim" onClick={() => setSelectedBuyerDetail(null)} />
      <aside className="cartDrawer">
        <div className="drawerHead"><div><span>BUYER MANAGEMENT</span><h2>{selectedBuyerDetail.business}</h2></div><button autoFocus onClick={() => setSelectedBuyerDetail(null)}><X /></button></div>
        <div className="drawerItems">
          <div style={{ background: '#f8f9fb', padding: 16, borderRadius: 10, marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontSize: 12, color: '#7e8999' }}>Contact Person</span>
              <b style={{ fontSize: 13 }}>{selectedBuyerDetail.contact}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontSize: 12, color: '#7e8999' }}>District / Type</span>
              <b style={{ fontSize: 12 }}>{selectedBuyerDetail.district} · {selectedBuyerDetail.type}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 12, color: '#7e8999' }}>Status</span>
              <span className={`dataStatus ${selectedBuyerDetail.status.toLowerCase()}`}>{selectedBuyerDetail.status}</span>
            </div>
          </div>
          <div style={{ border: '1px solid #e4e8ef', borderRadius: 10, padding: 14, marginBottom: 18 }}>
            <small style={{ color: '#8894a5', fontSize: 10, display: 'block' }}>Lifetime Trade Spend</small>
            <b style={{ fontSize: 18, color: '#1557d6' }}>{selectedBuyerDetail.spend}</b>
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            {selectedBuyerDetail.status === "Pending" ? (
              <button className="approve" style={{ width: '100%', height: 42, fontSize: 12, fontWeight: 700 }} onClick={() => {
                const b = buyerRows.find(x => x.business === selectedBuyerDetail.business);
                if (b) updateBuyerStatus(b.id, "active");
                setSelectedBuyerDetail(null);
                setNotice(`Approved trade account for ${selectedBuyerDetail.business}.`);
              }}>Approve & Activate Account</button>
            ) : (
              <button className="reject" style={{ width: '100%', height: 42, fontSize: 12, fontWeight: 700 }} onClick={() => {
                const b = buyerRows.find(x => x.business === selectedBuyerDetail.business);
                if (b) updateBuyerStatus(b.id, "suspended");
                setSelectedBuyerDetail(null);
                setNotice(`Suspended trade account for ${selectedBuyerDetail.business}.`);
              }}>Suspend Account</button>
            )}
          </div>
        </div>
      </aside>
    </>}

    {editingProduct && <>
      <div className="scrim" onClick={() => setEditingProduct(null)} />
      <div className="productModal">
        <div className="drawerHead"><div><span>CATALOG MANAGEMENT</span><h2>Edit product</h2></div><button onClick={() => setEditingProduct(null)}><X/></button></div>
        <form onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const name = String(data.get("name"));
          const price = Number(data.get("price"));
          const stock = Number(data.get("stock"));
          setCatalogRows(rows => rows.map(r => r[1] === editingProduct.name || r[0] === editingProduct.id ? [r[0], name, r[2], money(price), String(stock), stock > 0 ? "Active" : "Out of stock"] : r));
          setEditingProduct(null);
          setNotice(`Product "${name}" updated successfully.`);
        }}>
          <label>Product name
            <input name="name" defaultValue={editingProduct.name} required />
          </label>
          <div className="formTwo">
            <label>Trade price (LKR)
              <input name="price" type="number" min="0" defaultValue={editingProduct.price} required />
            </label>
            <label>Stock quantity
              <input name="stock" type="number" min="0" defaultValue={editingProduct.stock} required />
            </label>
          </div>
          <div className="modalActions" style={{ justifyContent: 'space-between' }}>
            <button type="button" style={{ color: '#d32f2f', borderColor: '#f8bbd0' }} onClick={() => {
              setCatalogRows(rows => rows.filter(r => r[1] !== editingProduct.name && r[0] !== editingProduct.id));
              setEditingProduct(null);
              setNotice(`Product "${editingProduct.name}" removed from catalog.`);
            }}>Delete product</button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={() => setEditingProduct(null)}>Cancel</button>
              <button type="submit"><Check size={15}/> Save changes</button>
            </div>
          </div>
        </form>
      </div>
    </>}

    {adminFulfillingOrder && <>
      <div className="scrim" onClick={() => setAdminFulfillingOrder(null)} />
      <aside className="cartDrawer">
        <div className="drawerHead"><div><span>FULFILLMENT CONTROL</span><h2>Order #{adminFulfillingOrder[0]}</h2></div><button autoFocus onClick={() => setAdminFulfillingOrder(null)}><X /></button></div>
        <div className="drawerItems">
          <div style={{ background: '#f8f9fb', padding: 16, borderRadius: 10, marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontSize: 12, color: '#7e8999' }}>Buyer</span>
              <b style={{ fontSize: 13 }}>{adminFulfillingOrder[1]}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontSize: 12, color: '#7e8999' }}>Order Total</span>
              <b style={{ fontSize: 14, color: '#1557d6' }}>{adminFulfillingOrder[4]}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 12, color: '#7e8999' }}>Current Status</span>
              <span className={`dataStatus ${adminFulfillingOrder[5].toLowerCase()}`}>{adminFulfillingOrder[5]}</span>
            </div>
          </div>

          <h4 style={{ fontSize: 13, margin: '0 0 10px' }}>Update Fulfillment Status</h4>
          <div style={{ display: 'grid', gap: 10 }}>
            {["Processing", "Shipped", "Delivered"].map(status => (
              <button key={status} style={{ border: '1px solid #dce2ea', background: adminFulfillingOrder[5] === status ? '#e9f1ff' : '#fff', color: adminFulfillingOrder[5] === status ? '#1557d6' : '#334155', borderRadius: 8, padding: 12, textAlign: 'left', fontWeight: 700, fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }} onClick={() => {
                onPortalRefresh();
                setNotice(`Order #${adminFulfillingOrder[0]} status updated to ${status}.`);
                setAdminFulfillingOrder(null);
              }}>
                <span>Mark as {status}</span>
                {adminFulfillingOrder[5] === status && <Check size={16} />}
              </button>
            ))}
          </div>
        </div>
      </aside>
    </>}
  </div>;
}

function AdminPageHead({eyebrow,title,description,action,onAction}:{eyebrow:string,title:string,description:string,action?:string,onAction?:()=>void}) {
  return <div className="dashWelcome adminPageHead"><div><span className="dashEyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{action&&<button onClick={onAction}><Plus size={16}/>{action}</button>}</div>;
}

function Metric({icon,label,value,foot,highlight=false}:{icon:React.ReactNode,label:string,value:string,foot:React.ReactNode,highlight?:boolean}) {
  return <div className={`metricCard ${highlight?"highlight":""}`}><div className="metricTop"><span>{icon}</span><small>LIVE</small></div><p>{label}</p><h3>{value}</h3><div className="metricFoot">{foot}</div></div>;
}
function PanelHead({kicker,title,action}:{kicker:string,title:string,action?:string}) {
  return <div className="panelHead"><div><span>{kicker}</span><h2>{title}</h2></div>{action&&<button>{action}<ChevronDown size={13}/></button>}</div>;
}
