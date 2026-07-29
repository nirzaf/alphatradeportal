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

export default function Home() {
  const [auth, setAuth] = useState<DemoUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [products, setProducts] = useState<Product[]>(defaultProducts);
  const [view, setView] = useState<"catalog" | "buyer" | "admin">("catalog");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All products");
  const [sort, setSort] = useState("Featured");
  const [cart, setCart] = useState<Record<number, number>>({});
  const [favorites, setFavorites] = useState<number[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [mobileFilters, setMobileFilters] = useState(false);

  useEffect(() => {
    const stored = sessionStorage.getItem("alpha-demo-user");
    if (stored) {
      try { setAuth(JSON.parse(stored)); } catch { sessionStorage.removeItem("alpha-demo-user"); }
    }
    setAuthReady(true);
    fetch("/api/portal")
      .then(response => response.ok ? response.json() : Promise.reject())
      .then(data => {
        if (Array.isArray(data.products) && data.products.length) {
          setProducts(data.products.map((product: Product) => ({
            ...product,
            id: Number(product.id),
            price: Number(product.price),
            oldPrice: product.oldPrice ? Number(product.oldPrice) : undefined,
            stock: Number(product.stock),
            min: Number(product.min)
          })));
        }
      })
      .catch(() => undefined);
  }, []);

  const visible = useMemo(() => {
    const result = products.filter(p =>
      (category === "All products" || p.category === category) &&
      p.name.toLowerCase().includes(query.toLowerCase())
    );
    return [...result].sort((a, b) => sort === "Price: low to high" ? a.price - b.price : sort === "Price: high to low" ? b.price - a.price : 0);
  }, [query, category, sort]);

  const cartCount = Object.values(cart).reduce((a, b) => a + b, 0);
  const cartTotal = Object.entries(cart).reduce((sum, [id, qty]) => sum + (products.find(p => p.id === +id)?.price || 0) * qty, 0);

  function add(id: number) { setCart(c => ({ ...c, [id]: (c[id] || 0) + 1 })); }
  function decrease(id: number) {
    setCart(c => {
      const next = { ...c };
      if ((next[id] || 0) <= 1) delete next[id]; else next[id]--;
      return next;
    });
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
          <span><Sparkles size={14} /> Islandwide delivery on wholesale orders over Rs. 50,000</span>
          <span className="announcementHelp"><Headphones size={14} /> Need help? +94 77 123 4567</span>
        </> : <>
          <span><ShieldCheck size={14} /> Alpha Trade Center administration console</span>
          <span className="announcementHelp"><Activity size={14} /> All systems operational</span>
        </>}
      </div>

      <header>
        <button className="iconButton mobileOnly" aria-label="Menu"><Menu /></button>
        <a className="brand" href="#"><span className="brandMark">A</span><span><b>ALPHA</b><small>TRADE CENTER</small></span></a>
        {auth.role === "buyer" && <div className="search">
          <Search size={19} />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search over 100,000 products..." />
          {query && <button onClick={() => setQuery("")}><X size={16} /></button>}
        </div>}
        <div className="viewSwitch">
          {auth.role === "buyer" && <button className={view === "catalog" ? "active" : ""} onClick={() => setView("catalog")}><Store size={15}/> Catalog</button>}
          <button className={view === auth.role ? "active" : ""} onClick={() => setView(auth.role)}>{auth.role === "admin" ? <ShieldCheck size={15}/> : <LayoutDashboard size={15}/>} Dashboard</button>
        </div>
        <nav>
          <button className="iconButton" aria-label="Notifications" onClick={()=>setNotificationsOpen(v=>!v)}><Bell size={21} />{auth.role==="admin"&&<i />}</button>
          <button className="account"><span>{auth.role === "admin" ? "SA" : "MF"}</span><span><small>{auth.role === "admin" ? "Administrator" : "Verified buyer"}</small><b>{auth.name}</b></span></button>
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
          <div className="floatingCard"><PackageCheck size={22} /><span><b>Verified suppliers</b><small>Quality you can trust</small></span></div>
        </div>
      </section>

      <section className="catalog">
        <aside className={mobileFilters ? "show" : ""}>
          <div className="asideTitle"><h3>Categories</h3><button onClick={() => setMobileFilters(false)}><X /></button></div>
          <div className="categoryList">
            {categories.map(c => <button key={c} className={category === c ? "active" : ""} onClick={() => { setCategory(c); setMobileFilters(false); }}><span>{c}</span><small>{c === "All products" ? "104,268" : (1200 + c.length * 347).toLocaleString()}</small></button>)}
          </div>
          <div className="filterGroup"><h3>Availability</h3><label><input type="checkbox" defaultChecked /> In stock <small>98,402</small></label><label><input type="checkbox" /> Special offers <small>284</small></label></div>
          <div className="buyerCard"><Truck size={23} /><b>Free islandwide delivery</b><p>On orders over Rs. 50,000</p><a href="#">View delivery policy <ChevronRight size={14}/></a></div>
        </aside>

        <div className="productArea">
          <div className="catalogHead">
            <div><span>TRADE CATALOG</span><h2>{category}</h2><p>{visible.length === products.length ? "104,268 products available" : `${visible.length} matching products`}</p></div>
            <div className="sortControls">
              <button className="filterButton" onClick={() => setMobileFilters(true)}><SlidersHorizontal size={17}/> Filters</button>
              <label>Sort by <select value={sort} onChange={e => setSort(e.target.value)}><option>Featured</option><option>Price: low to high</option><option>Price: high to low</option></select></label>
            </div>
          </div>

          {visible.length > 0 ? <div className="productGrid">
            {visible.map(p => <article className="productCard" key={p.id}>
              <div className="productImage" style={{ backgroundImage: `url("${p.image}")` }}>
                {p.badge && <span className={p.badge.includes("off") ? "sale badge" : "badge"}>{p.badge}</span>}
                <button className={favorites.includes(p.id) ? "favorite active" : "favorite"} aria-label="Favorite" onClick={() => setFavorites(f => f.includes(p.id) ? f.filter(x => x !== p.id) : [...f, p.id])}><Heart size={18}/></button>
              </div>
              <div className="productInfo">
                <span className="productCategory">{p.category}</span>
                <h3>{p.name}</h3>
                <p>{p.pack}</p>
                <div className="stock"><i /> In stock · {p.stock} cases</div>
                <div className="priceRow"><div><b>{money(p.price)}</b>{p.oldPrice && <del>{money(p.oldPrice)}</del>}<small>per case</small></div>
                  {cart[p.id] ? <div className="stepper"><button onClick={() => decrease(p.id)}><Minus size={15}/></button><b>{cart[p.id]}</b><button onClick={() => add(p.id)}><Plus size={15}/></button></div> : <button className="addButton" onClick={() => add(p.id)}><Plus size={17}/> Add</button>}
                </div>
                <small className="minimum">Minimum order: {p.min} {p.min === 1 ? "case" : "cases"}</small>
              </div>
            </article>)}
          </div> : <div className="empty"><Search/><h3>No products found</h3><p>Try another search or category.</p><button onClick={() => { setQuery(""); setCategory("All products"); }}>Clear filters</button></div>}
          <button className="loadMore">Load more products</button>
        </div>
      </section>

      {cartOpen && <>
        <div className="scrim" onClick={() => setCartOpen(false)} />
        <aside className="cartDrawer">
          <div className="drawerHead"><div><span>YOUR ORDER</span><h2>Shopping cart</h2></div><button onClick={() => setCartOpen(false)}><X /></button></div>
          <div className="drawerItems">
            {cartCount === 0 ? <div className="emptyCart"><ShoppingCart/><h3>Your cart is empty</h3><p>Add wholesale products to start an order.</p></div> :
              Object.entries(cart).map(([id, qty]) => { const p = products.find(x => x.id === +id)!; return <div className="drawerItem" key={id}>
                <div className="thumb" style={{backgroundImage:`url("${p.image}")`}}/>
                <div><h4>{p.name}</h4><small>{p.pack}</small><b>{money(p.price * qty)}</b>
                  <div className="stepper"><button onClick={() => decrease(p.id)}><Minus size={14}/></button><b>{qty}</b><button onClick={() => add(p.id)}><Plus size={14}/></button></div>
                </div>
              </div>; })}
          </div>
          {cartCount > 0 && <div className="drawerFoot"><div><span>Subtotal</span><b>{money(cartTotal)}</b></div><p>Taxes and delivery calculated at checkout.</p><button>Proceed to checkout <ChevronRight size={18}/></button></div>}
        </aside>
      </>}
      </> : view === "buyer" ? <BuyerDashboard onBrowse={() => setView("catalog")} /> : <AdminDashboard />}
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

function BuyerDashboard({ onBrowse }: { onBrowse: () => void }) {
  const [section, setSection] = useState<"overview"|"orders"|"saved"|"reorders">("overview");
  const orders = [
    { id: "AT-10482", date: "29 Jul 2026", items: 12, amount: "Rs. 86,450", status: "Processing" },
    { id: "AT-10431", date: "24 Jul 2026", items: 8, amount: "Rs. 54,900", status: "Delivered" },
    { id: "AT-10388", date: "18 Jul 2026", items: 16, amount: "Rs. 112,300", status: "Delivered" },
    { id: "AT-10297", date: "08 Jul 2026", items: 5, amount: "Rs. 38,750", status: "Delivered" }
  ];
  return <div className="dashboardShell">
    <aside className="dashNav">
      <div><span className="navLabel">BUYER PORTAL</span>
        <button className={section==="overview"?"active":""} onClick={()=>setSection("overview")}><LayoutDashboard size={17}/> Overview</button>
        <button className={section==="orders"?"active":""} onClick={()=>setSection("orders")}><ShoppingBag size={17}/> My orders <em>1</em></button>
        <button className={section==="saved"?"active":""} onClick={()=>setSection("saved")}><Heart size={17}/> Saved products</button>
        <button className={section==="reorders"?"active":""} onClick={()=>setSection("reorders")}><RefreshCw size={17}/> Reorder lists</button>
      </div>
      <div className="accountHealth"><UserCheck size={21}/><span><b>Verified buyer</b><small>Trade account active</small></span></div>
    </aside>
    <div className="dashContent">
      {section==="overview"?<>
      <div className="dashWelcome"><div><span className="dashEyebrow">BUYER DASHBOARD</span><h1>Good morning, Fazrin</h1><p>Here’s what’s happening with your trade account.</p></div><button onClick={onBrowse}><Plus size={17}/> Create new order</button></div>
      <div className="metricGrid buyerMetrics">
        <Metric icon={<CircleDollarSign/>} label="Spend this month" value="Rs. 292,400" foot={<><MiniTrend/> vs. last month</>} />
        <Metric icon={<ShoppingBag/>} label="Orders this month" value="8" foot="3 more than last month" />
        <Metric icon={<Truck/>} label="In transit" value="2" foot="Est. arrival within 48h" />
        <Metric icon={<Clock3/>} label="Payment terms" value="Net 14" foot="Rs. 180,000 credit available" />
      </div>
      <div className="dashTwoCol buyerCols">
        <section className="panel spendPanel"><PanelHead kicker="PURCHASING" title="Monthly spend" action="Last 6 months"/>
          <div className="spendTotal"><div><small>Total spend</small><b>Rs. 1,482,650</b></div><MiniTrend/></div>
          <div className="barChart">{[48,61,52,78,66,91].map((h,i)=><div key={i}><span style={{height:`${h}%`}} className={i===5?"current":""}/><small>{["Feb","Mar","Apr","May","Jun","Jul"][i]}</small></div>)}</div>
        </section>
        <section className="panel deliveryPanel"><PanelHead kicker="LIVE ORDER" title="Delivery progress"/>
          <div className="deliveryOrder"><span>Order #AT-10482</span><b>Rs. 86,450.00</b></div>
          <div className="deliverySteps"><div className="done"><i><Check size={13}/></i><span><b>Order confirmed</b><small>29 Jul, 09:42</small></span></div><div className="done"><i><Check size={13}/></i><span><b>Preparing order</b><small>Warehouse is packing your items</small></span></div><div><i><Truck size={13}/></i><span><b>Out for delivery</b><small>Expected tomorrow</small></span></div><div><i/><span><b>Delivered</b></span></div></div>
          <button className="outlineButton">Track delivery</button>
        </section>
      </div>
      <section className="panel tablePanel"><PanelHead kicker="ORDER HISTORY" title="Recent orders" action="View all orders"/>
        <div className="dashTable"><div className="tableRow tableHeader"><span>Order</span><span>Date</span><span>Items</span><span>Amount</span><span>Status</span><span/></div>
          {orders.map(o=><div className="tableRow" key={o.id}><b>#{o.id}</b><span>{o.date}</span><span>{o.items} cases</span><b>{o.amount}</b><span><i className={`status ${o.status.toLowerCase()}`}/>{o.status}</span><button><ChevronRight size={16}/></button></div>)}</div>
      </section>
      </>:<BuyerSection section={section} onBrowse={onBrowse}/>}
    </div>
  </div>;
}

function BuyerSection({section,onBrowse}:{section:"orders"|"saved"|"reorders",onBrowse:()=>void}) {
  const [notice,setNotice]=useState("");
  const orders = [
    ["AT-10482","29 Jul 2026","12 cases","Rs. 86,450","Processing"],
    ["AT-10431","24 Jul 2026","8 cases","Rs. 54,900","Delivered"],
    ["AT-10388","18 Jul 2026","16 cases","Rs. 112,300","Delivered"],
    ["AT-10297","08 Jul 2026","5 cases","Rs. 38,750","Delivered"]
  ];
  if(section==="orders") return <div className="adminPage"><AdminPageHead eyebrow="PURCHASE HISTORY" title="My orders" description="Track active deliveries and review previous wholesale orders." action="New order"/>
    {notice&&<div className="uatNotice"><Check size={16}/>{notice}<button onClick={()=>setNotice("")}><X size={14}/></button></div>}
    <div className="sectionMetrics"><span><b>4</b><small>Total orders</small></span><span><b>1</b><small>In progress</small></span><span><b>Rs. 292,400</b><small>Total spend</small></span></div>
    <section className="panel adminDataPanel"><div className="adminToolbar"><div className="adminSearch"><Search size={16}/><input placeholder="Search order number..."/></div><button><SlidersHorizontal size={15}/> Status</button></div><div className="adminGridTable" style={{"--columns":5} as React.CSSProperties}><div className="adminGridRow adminGridHead">{["Order","Date","Items","Total","Status"].map(h=><span key={h}>{h}</span>)}</div>{orders.map(r=><div className="adminGridRow clickableRow" key={r[0]} onClick={()=>setNotice(`Opened order #${r[0]} details in UAT mode.`)}>{r.map((c,i)=><span className={i===0?"primaryCell":i===4?`dataStatus ${c.toLowerCase()}`:""} key={c}>{i===0?"#":""}{c}</span>)}</div>)}</div></section>
  </div>;
  if(section==="saved") return <div className="adminPage"><AdminPageHead eyebrow="SAVED FOR LATER" title="Saved products" description="Products bookmarked for your next wholesale order." action="Browse catalog"/>
    {notice&&<div className="uatNotice"><Check size={16}/>{notice}<button onClick={()=>setNotice("")}><X size={14}/></button></div>}
    <div className="savedGrid">{defaultProducts.slice(0,4).map(p=><article className="savedCard" key={p.id}><div style={{backgroundImage:`url("${p.image}")`}}/><span>{p.category}</span><h3>{p.name}</h3><p>{p.pack}</p><b>{money(p.price)}</b><button onClick={()=>setNotice(`${p.name} added to your UAT cart.`)}><Plus size={15}/> Add to cart</button></article>)}</div>
  </div>;
  return <div className="adminPage"><AdminPageHead eyebrow="QUICK PURCHASING" title="Reorder lists" description="Repeat frequent purchases without rebuilding an order." action="Create list"/>
    {notice&&<div className="uatNotice"><Check size={16}/>{notice}<button onClick={()=>setNotice("")}><X size={14}/></button></div>}
    <div className="reorderGrid">{[["Weekly essentials","8 products","Last ordered 24 Jul","Rs. 54,900"],["Shop restock","16 products","Last ordered 18 Jul","Rs. 112,300"],["Beverage inventory","6 products","Last ordered 08 Jul","Rs. 38,750"]].map((r,i)=><section className="panel reorderCard" key={r[0]}><span className="reorderIcon"><RefreshCw/></span><h3>{r[0]}</h3><p>{r[1]} · {r[2]}</p><b>{r[3]}</b><div><button onClick={()=>setNotice(`${r[0]} added to your UAT cart.`)}>Reorder now</button><button>View list</button></div></section>)}</div>
  </div>;
}

function AdminDashboard() {
  const [section, setSection] = useState<"overview"|"buyers"|"catalog"|"orders"|"analytics">("overview");
  useEffect(()=>{
    const openApprovals=()=>setSection("buyers");
    window.addEventListener("open-admin-approvals",openApprovals);
    return()=>window.removeEventListener("open-admin-approvals",openApprovals);
  },[]);
  const approvals = [
    { initials:"RK", name:"Ruwan Stores", meta:"Colombo · Retailer", time:"12m ago" },
    { initials:"NS", name:"New Star Mart", meta:"Kandy · Supermarket", time:"38m ago" },
    { initials:"JF", name:"Jaffna Foods", meta:"Jaffna · Distributor", time:"1h ago" }
  ];
  return <div className="dashboardShell adminShell">
    <aside className="dashNav">
      <div><span className="navLabel">ADMIN CONSOLE</span>
        <button className={section==="overview"?"active":""} onClick={()=>setSection("overview")}><LayoutDashboard size={17}/> Overview</button>
        <button className={section==="buyers"?"active":""} onClick={()=>setSection("buyers")}><Users size={17}/> Buyers <em>18</em></button>
        <button className={section==="catalog"?"active":""} onClick={()=>setSection("catalog")}><Boxes size={17}/> Catalog</button>
        <button className={section==="orders"?"active":""} onClick={()=>setSection("orders")}><ShoppingBag size={17}/> Orders <em>24</em></button>
        <button className={section==="analytics"?"active":""} onClick={()=>setSection("analytics")}><BarChart3 size={17}/> Analytics</button>
      </div>
      <div className="adminIdentity"><span>SA</span><div><b>System Admin</b><small>Full access</small></div><ChevronRight size={15}/></div>
    </aside>
    <div className="dashContent">
      {section === "overview" ? <>
      <div className="dashWelcome"><div><span className="dashEyebrow">ADMIN COMMAND CENTER</span><h1>Platform overview</h1><p>Live operational and buyer performance for Alpha Trade Center.</p></div><div className="datePill"><span>Reporting period</span><b>01–29 July 2026 <ChevronDown size={14}/></b></div></div>
      <div className="metricGrid">
        <Metric icon={<CircleDollarSign/>} label="Gross order value" value="Rs. 8.42M" foot={<><MiniTrend/> vs. last month</>} />
        <Metric icon={<ShoppingBag/>} label="Total orders" value="486" foot={<><MiniTrend/> 39 additional orders</>} />
        <Metric icon={<Users/>} label="Active buyers" value="1,248" foot={<><MiniTrend/> 96 new this month</>} />
        <Metric icon={<Activity/>} label="30-day retention" value="72.8%" foot={<><MiniTrend/> 4.6 pts improvement</>} highlight />
      </div>
      <div className="dashTwoCol adminCols">
        <section className="panel retentionPanel"><PanelHead kicker="BUYER ENGAGEMENT" title="User retention rate" action="Last 6 months"/>
          <div className="retentionSummary"><div><b>72.8%</b><span>30-day returning buyers</span></div><span className="goodPill"><ArrowUpRight size={13}/> 4.6%</span></div>
          <div className="lineChart">
            <div className="yLabels"><span>80%</span><span>60%</span><span>40%</span><span>20%</span></div>
            <svg viewBox="0 0 600 180" preserveAspectRatio="none"><defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2367db" stopOpacity=".25"/><stop offset="1" stopColor="#2367db" stopOpacity="0"/></linearGradient></defs><path className="area" d="M0,125 C70,115 90,98 125,104 S210,78 250,82 S330,60 375,69 S460,52 500,54 S560,35 600,37 L600,180 L0,180Z"/><path className="line" d="M0,125 C70,115 90,98 125,104 S210,78 250,82 S330,60 375,69 S460,52 500,54 S560,35 600,37"/>{[[0,125],[125,104],[250,82],[375,69],[500,54],[600,37]].map(([x,y])=><circle key={x} cx={x} cy={y} r="4"/>)}</svg>
            <div className="xLabels"><span>Feb</span><span>Mar</span><span>Apr</span><span>May</span><span>Jun</span><span>Jul</span></div>
          </div>
          <div className="retentionBands"><div><span>7-day</span><b>86.4%</b><i><em style={{width:"86%"}}/></i></div><div><span>30-day</span><b>72.8%</b><i><em style={{width:"73%"}}/></i></div><div><span>90-day</span><b>58.2%</b><i><em style={{width:"58%"}}/></i></div></div>
        </section>
        <section className="panel approvalPanel"><PanelHead kicker="ACTION REQUIRED" title="Buyer approvals" action="View all 18"/>
          <div className="approvalCount"><span><b>18</b> pending review</span><small>Avg. review time: 3.2h</small></div>
          {approvals.map(a=><div className="approval" key={a.name}><span className="avatar">{a.initials}</span><div><b>{a.name}</b><small>{a.meta} · {a.time}</small></div><button className="approve"><Check size={15}/></button><button className="reject"><X size={15}/></button></div>)}
          <button className="outlineButton">Review all applications</button>
        </section>
      </div>
      <div className="dashThreeCol">
        <section className="panel funnelPanel"><PanelHead kicker="BUYER JOURNEY" title="Registration funnel"/>
          {[["Registrations","184","100%"],["OTP verified","169","91.8%"],["Admin approved","142","77.2%"],["First order","108","58.7%"]].map((r,i)=><div className="funnelRow" key={r[0]}><span>{r[0]}<small>{r[1]} buyers</small></span><i><em style={{width:r[2]}}/></i><b>{r[2]}</b></div>)}
        </section>
        <section className="panel healthPanel"><PanelHead kicker="CATALOG" title="Catalog health"/>
          <div className="healthScore"><b>94</b><span>Excellent<small>of 100 health score</small></span></div>
          <div className="healthStats"><span><b>104,268</b><small>Total products</small></span><span><b>98,402</b><small>In stock</small></span><span><b className="warning">326</b><small>Low stock</small></span></div>
        </section>
        <section className="panel activityPanel"><PanelHead kicker="OPERATIONS" title="Live activity"/>
          <div className="activityItem"><i className="green"/><span><b>Order #AT-10486 placed</b><small>Metro Super · Rs. 74,200 · 4m ago</small></span></div>
          <div className="activityItem"><i className="blue"/><span><b>Bulk catalog import completed</b><small>1,284 products updated · 16m ago</small></span></div>
          <div className="activityItem"><i className="orange"/><span><b>Low-stock threshold reached</b><small>32 products require attention · 24m ago</small></span></div>
        </section>
      </div>
      </> : <AdminSection section={section}/>}
    </div>
  </div>;
}

function AdminSection({section}:{section:"buyers"|"catalog"|"orders"|"analytics"}) {
  const [search, setSearch] = useState("");
  const [buyerTab, setBuyerTab] = useState<"all"|"approvals">(()=>typeof window!=="undefined"&&sessionStorage.getItem("admin-buyer-tab")==="approvals"?"approvals":"all");
  const [notice, setNotice] = useState("");
  const [showAddProduct, setShowAddProduct] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const buyers = [
    ["Fazrin Trading","M. Fazrin","Colombo","Retailer","Active","Rs. 292,400"],
    ["Metro Super","Amal Perera","Gampaha","Supermarket","Active","Rs. 418,250"],
    ["Ruwan Stores","Ruwan K.","Colombo","Retailer","Pending","—"],
    ["New Star Mart","N. Silva","Kandy","Supermarket","Pending","—"],
    ["Jaffna Foods","J. Fernando","Jaffna","Distributor","Pending","—"],
    ["Central Traders","K. Jayasinghe","Kegalle","Wholesaler","Suspended","Rs. 84,100"]
  ];
  const [catalogRows, setCatalogRows] = useState([
    ["ATC-TEA-100","Ceylon Premium Tea Bags","Beverages","Rs. 12,850","124","Active"],
    ["ATC-OIL-1L","Pure Coconut Oil","Cooking Essentials","Rs. 18,600","68","Active"],
    ["ATC-CAS-250","Roasted Cashew Nuts","Snacks","Rs. 22,400","42","Active"],
    ["ATC-RICE-5K","Basmati Rice - Extra Long","Rice & Grains","Rs. 15,900","210","Active"],
    ["ATC-MILK-1K","Dairy Milk Powder","Dairy","Rs. 27,600","31","Low stock"]
  ]);
  const orderRows = [
    ["AT-10486","Metro Super","29 Jul 2026","14 cases","Rs. 74,200","Processing"],
    ["AT-10482","Fazrin Trading","29 Jul 2026","12 cases","Rs. 86,450","Processing"],
    ["AT-10431","Fazrin Trading","24 Jul 2026","8 cases","Rs. 54,900","Delivered"],
    ["AT-10412","Lanka Retail Hub","22 Jul 2026","21 cases","Rs. 164,800","Shipped"],
    ["AT-10388","Fazrin Trading","18 Jul 2026","16 cases","Rs. 112,300","Delivered"]
  ];
  const userRetention = [["Fazrin Trading","M. Fazrin","86.4%","72.8%","58.2%","29 Jul 2026","4","Healthy"],["Metro Super","Amal Perera","92.0%","84.0%","68.0%","29 Jul 2026","7","Healthy"],["Central Traders","K. Jayasinghe","44.0%","28.0%","16.0%","12 Jun 2026","1","At risk"],["Ruwan Stores","Ruwan K.","—","—","—","Pending approval","0","New approval"],["New Star Mart","N. Silva","—","—","—","Pending approval","0","New approval"]];
  if(section==="analytics") return <div className="adminPage">
    <AdminPageHead eyebrow="PERFORMANCE INTELLIGENCE" title="Analytics" description="Understand growth, engagement, revenue and buyer retention." action="Export report"/>
    <div className="metricGrid"><Metric icon={<CircleDollarSign/>} label="Revenue this month" value="Rs. 8.42M" foot={<><MiniTrend/> month over month</>}/><Metric icon={<Users/>} label="Buyer acquisition" value="184" foot="142 accounts approved"/><Metric icon={<Activity/>} label="30-day retention" value="72.8%" foot={<><MiniTrend/> 4.6 pts improvement</>} highlight/><Metric icon={<ShoppingBag/>} label="Average order value" value="Rs. 68,420" foot={<><MiniTrend/> vs. last month</>}/></div>
    <div className="dashTwoCol adminCols"><section className="panel retentionPanel"><PanelHead kicker="RETENTION TREND" title="Returning buyers" action="Last 6 months"/><div className="retentionSummary"><div><b>72.8%</b><span>30-day retention</span></div><span className="goodPill"><ArrowUpRight size={13}/> 4.6%</span></div><div className="barChart analyticsBars">{[51,56,62,66,68,73].map((h,i)=><div key={i}><span style={{height:`${h}%`}} className={i===5?"current":""}/><small>{["Feb","Mar","Apr","May","Jun","Jul"][i]}</small></div>)}</div></section><section className="panel"><PanelHead kicker="REVENUE MIX" title="Top categories"/>{[["Beverages","32%"],["Cooking Essentials","25%"],["Rice & Grains","19%"],["Snacks","14%"],["Other","10%"]].map(r=><div className="categoryMetric" key={r[0]}><span>{r[0]}<b>{r[1]}</b></span><i><em style={{width:r[1]}}/></i></div>)}</section></div>
    <section className="panel"><PanelHead kicker="COHORT ANALYSIS" title="Retention by signup month"/><div className="cohortTable"><div><b>Cohort</b><b>New buyers</b><b>Week 1</b><b>Month 1</b><b>Month 3</b></div>{[["February 2026","126","82%","64%","49%"],["March 2026","148","84%","67%","52%"],["April 2026","159","85%","69%","54%"],["May 2026","172","86%","71%","—"],["June 2026","181","88%","74%","—"]].map(r=><div key={r[0]}>{r.map((c,i)=><span key={c} className={i>1&&c!=="—"?"cohortCell":""}>{c}</span>)}</div>)}</div></section>
    <section className="panel userRetentionPanel"><PanelHead kicker="INDIVIDUAL BUYER HEALTH" title="Retention by user" action="Export CSV"/><p className="panelDescription">Track engagement windows and identify buyers who need follow-up before they churn.</p><div className="retentionUserTable"><div className="retentionUserRow retentionUserHead"><span>Buyer</span><span>7-day</span><span>30-day</span><span>90-day</span><span>Last active</span><span>Orders</span><span>Status</span></div>{userRetention.map(r=><div className="retentionUserRow" key={r[0]}><span><b>{r[0]}</b><small>{r[1]}</small></span><span>{r[2]}</span><span className={r[3]==="—"?"mutedCell":"retentionValue"}>{r[3]}</span><span>{r[4]}</span><span>{r[5]}</span><span>{r[6]}</span><span className={`userHealth ${r[7].toLowerCase().replace(" ","-")}`}>{r[7]}</span></div>)}</div></section>
  </div>;
  async function importCatalog(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
      const imported = records.map((record, index) => {
        const value = (keys: string[], fallback: string) => {
          for (const key of keys) if (record[key] !== undefined && record[key] !== "") return String(record[key]);
          return fallback;
        };
        const price = value(["price","Price","trade_price","Trade Price"], "0").replace(/[^\d.]/g,"");
        const stock = value(["stock","Stock","quantity","Quantity"], "0");
        return [
          value(["sku","SKU","code","Code"], `IMPORT-${Date.now()}-${index+1}`),
          value(["name","Name","product","Product"], `Imported product ${index+1}`),
          value(["category","Category"], "Uncategorized"),
          `Rs. ${Number(price||0).toLocaleString("en-LK")}`,
          stock,
          Number(stock)>0?"Active":"Out of stock"
        ];
      });
      if (!imported.length) throw new Error("No rows found");
      setCatalogRows(rows => [...imported, ...rows]);
      setNotice(`${imported.length} product${imported.length===1?"":"s"} imported from ${file.name} in UAT mode.`);
    } catch {
      setNotice("The file could not be imported. Use Excel or CSV with SKU, Name, Category, Price and Stock columns.");
    } finally {
      event.target.value = "";
    }
  }
  function addProduct(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const stock = String(data.get("stock")||"0");
    const row = [String(data.get("sku")),String(data.get("name")),String(data.get("category")),`Rs. ${Number(data.get("price")||0).toLocaleString("en-LK")}`,stock,Number(stock)>0?"Active":"Out of stock"];
    setCatalogRows(rows=>[row,...rows]);
    setShowAddProduct(false);
    setNotice(`${row[1]} added to the UAT catalog.`);
  }
  const config = section==="buyers"
    ? {eyebrow:"USER MANAGEMENT",title:"Buyers",desc:"Review, approve and manage registered trade buyers.",action:"Invite buyer",headers:["Business","Contact","District","Type","Status","Monthly spend"],rows:buyers}
    : section==="catalog"
    ? {eyebrow:"PRODUCT MANAGEMENT",title:"Catalog",desc:"Manage products, pricing, stock and wholesale availability.",action:"Add product",headers:["SKU","Product","Category","Trade price","Stock","Status"],rows:catalogRows}
    : {eyebrow:"ORDER MANAGEMENT",title:"Orders",desc:"Monitor fulfillment, payments and buyer orders.",action:"Export orders",headers:["Order","Buyer","Date","Items","Total","Status"],rows:orderRows};
  const sourceRows=section==="buyers"&&buyerTab==="approvals"?config.rows.filter(row=>row[4]==="Pending"):config.rows;
  const filtered=sourceRows.filter(row=>row.join(" ").toLowerCase().includes(search.toLowerCase()));
  return <div className="adminPage">
    {section==="catalog"?<div className="dashWelcome adminPageHead"><div><span className="dashEyebrow">{config.eyebrow}</span><h1>{config.title}</h1><p>{config.desc}</p></div><div className="catalogActions"><button onClick={()=>importRef.current?.click()} className="secondaryAction"><FileSpreadsheet size={16}/> Import Excel/CSV</button><button onClick={()=>setShowAddProduct(true)}><Plus size={16}/> Add product</button><input ref={importRef} type="file" accept=".xlsx,.xls,.csv" onChange={importCatalog} hidden/></div></div>:<AdminPageHead eyebrow={config.eyebrow} title={config.title} description={config.desc} action={config.action}/>}
    {notice&&<div className="uatNotice"><Check size={16}/>{notice}<button onClick={()=>setNotice("")}><X size={14}/></button></div>}
    <div className="sectionMetrics"><span><b>{section==="buyers"?"1,248":section==="catalog"?"104,268":"486"}</b><small>Total {section}</small></span><span><b>{section==="buyers"?"18":section==="catalog"?"326":"24"}</b><small>Needs attention</small></span><span><b>{section==="buyers"?"96":section==="catalog"?"1,284":"462"}</b><small>{section==="buyers"?"New this month":section==="catalog"?"Updated today":"Completed"}</small></span></div>
    {section==="buyers"&&<div className="adminTabs"><button className={buyerTab==="all"?"active":""} onClick={()=>setBuyerTab("all")}>All buyers <span>1,248</span></button><button className={buyerTab==="approvals"?"active":""} onClick={()=>setBuyerTab("approvals")}>New approvals <span className="approvalBadge">18</span></button></div>}
    <section className="panel adminDataPanel"><div className="adminToolbar"><div className="adminSearch"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder={`Search ${section}...`}/></div><button><SlidersHorizontal size={15}/> Filters</button></div>
      <div className="adminGridTable" style={{"--columns":config.headers.length} as React.CSSProperties}><div className="adminGridRow adminGridHead">{config.headers.map(h=><span key={h}>{h}</span>)}</div>{filtered.map((row,index)=><div className="adminGridRow" key={row[0]}>{row.map((cell,i)=><span key={`${cell}-${i}`} className={i===0?"primaryCell":i===row.length-1?`dataStatus ${cell.toLowerCase().replace(" ","-")}`:""}>{cell}</span>)}</div>)}</div>
      <div className="tableFooter"><span>Showing {filtered.length} of {sourceRows.length} records</span><div><button disabled>Previous</button><button>Next</button></div></div>
    </section>
    {showAddProduct&&<><div className="scrim" onClick={()=>setShowAddProduct(false)}/><div className="productModal"><div className="drawerHead"><div><span>CATALOG MANAGEMENT</span><h2>Add product</h2></div><button onClick={()=>setShowAddProduct(false)}><X/></button></div><form onSubmit={addProduct}><label>Product name<input name="name" required placeholder="e.g. Ceylon Green Tea"/></label><div className="formTwo"><label>SKU<input name="sku" required placeholder="ATC-TEA-200"/></label><label>Category<select name="category"><option>Beverages</option><option>Cooking Essentials</option><option>Dairy</option><option>Pantry</option><option>Rice & Grains</option><option>Snacks</option></select></label></div><div className="formTwo"><label>Trade price (LKR)<input name="price" type="number" min="0" required placeholder="12500"/></label><label>Stock quantity<input name="stock" type="number" min="0" required placeholder="100"/></label></div><label>Pack description<input name="pack" placeholder="100 bags x 12 boxes"/></label><div className="modalActions"><button type="button" onClick={()=>setShowAddProduct(false)}>Cancel</button><button type="submit"><Plus size={15}/> Add to catalog</button></div></form></div></>}
  </div>;
}

function AdminPageHead({eyebrow,title,description,action}:{eyebrow:string,title:string,description:string,action:string}) {
  return <div className="dashWelcome adminPageHead"><div><span className="dashEyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div><button><Plus size={16}/>{action}</button></div>;
}

function Metric({icon,label,value,foot,highlight=false}:{icon:React.ReactNode,label:string,value:string,foot:React.ReactNode,highlight?:boolean}) {
  return <div className={`metricCard ${highlight?"highlight":""}`}><div className="metricTop"><span>{icon}</span><small>LIVE</small></div><p>{label}</p><h3>{value}</h3><div className="metricFoot">{foot}</div></div>;
}
function PanelHead({kicker,title,action}:{kicker:string,title:string,action?:string}) {
  return <div className="panelHead"><div><span>{kicker}</span><h2>{title}</h2></div>{action&&<button>{action}<ChevronDown size={13}/></button>}</div>;
}
