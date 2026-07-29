import mysql from "mysql2/promise";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const db = await mysql.createConnection({ uri: process.env.DATABASE_URL, ssl: { minVersion: "TLSv1.2", rejectUnauthorized: true } });

for (const sql of [
  `CREATE TABLE IF NOT EXISTS users (id BIGINT PRIMARY KEY AUTO_INCREMENT,business_name VARCHAR(160) NOT NULL,contact_name VARCHAR(120) NOT NULL,email VARCHAR(190) NOT NULL UNIQUE,phone VARCHAR(40),role ENUM('buyer','admin') NOT NULL DEFAULT 'buyer',status ENUM('pending','active','suspended') NOT NULL DEFAULT 'pending',district VARCHAR(80),business_type VARCHAR(80),created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,last_active_at TIMESTAMP NULL)`,
  `CREATE TABLE IF NOT EXISTS products (id BIGINT PRIMARY KEY AUTO_INCREMENT,sku VARCHAR(60) NOT NULL UNIQUE,name VARCHAR(180) NOT NULL,category VARCHAR(100) NOT NULL,pack VARCHAR(120) NOT NULL,price DECIMAL(14,2) NOT NULL,old_price DECIMAL(14,2),stock INT NOT NULL DEFAULT 0,image_url TEXT,badge VARCHAR(40),minimum_order INT NOT NULL DEFAULT 1,featured_rank INT NOT NULL DEFAULT 100,active BOOLEAN NOT NULL DEFAULT TRUE,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS orders (id BIGINT PRIMARY KEY AUTO_INCREMENT,order_number VARCHAR(40) NOT NULL UNIQUE,buyer_id BIGINT NOT NULL,total_amount DECIMAL(14,2) NOT NULL,status ENUM('pending','processing','shipped','delivered','cancelled') NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,CONSTRAINT fk_order_buyer FOREIGN KEY (buyer_id) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS order_items (id BIGINT PRIMARY KEY AUTO_INCREMENT,order_id BIGINT NOT NULL,product_id BIGINT NOT NULL,quantity INT NOT NULL,unit_price DECIMAL(14,2) NOT NULL,CONSTRAINT fk_item_order FOREIGN KEY (order_id) REFERENCES orders(id),CONSTRAINT fk_item_product FOREIGN KEY (product_id) REFERENCES products(id))`,
  `CREATE TABLE IF NOT EXISTS retention_snapshots (id BIGINT PRIMARY KEY AUTO_INCREMENT,snapshot_date DATE NOT NULL,period_days INT NOT NULL,rate DECIMAL(5,2) NOT NULL,UNIQUE KEY retention_period (snapshot_date,period_days))`,
  // Issue 9 fix: add supporting indexes for the per-user retention query.
  `CREATE INDEX IF NOT EXISTS idx_orders_buyer_date ON orders (buyer_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status)`
]) await db.execute(sql);

const products = [
  ["ATC-TEA-100","Ceylon Premium Tea Bags","Beverages","100 bags x 12 boxes",12850,14200,124,"https://images.unsplash.com/photo-1594631252845-29fc4cc8cde9?auto=format&fit=crop&w=700&q=85","Best seller",2,1],
  ["ATC-OIL-1L","Pure Coconut Oil","Cooking Essentials","1L x 12 bottles",18600,null,68,"https://images.unsplash.com/photo-1621939514649-280e2ee25f60?auto=format&fit=crop&w=700&q=85","New",1,2],
  ["ATC-CAS-250","Roasted Cashew Nuts","Snacks","250g x 24 packs",22400,24800,42,"https://images.unsplash.com/photo-1563292769-4e05b684851a?auto=format&fit=crop&w=700&q=85","10% off",1,3],
  ["ATC-RICE-5K","Basmati Rice - Extra Long","Rice & Grains","5kg x 4 bags",15900,null,210,"https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=700&q=85",null,3,4],
  ["ATC-PAS-500","Italian Style Pasta","Pantry","500g x 20 packs",11800,null,86,"https://images.unsplash.com/photo-1551462147-ff29053bfc14?auto=format&fit=crop&w=700&q=85","Popular",2,5],
  ["ATC-MILK-1K","Dairy Milk Powder","Dairy","1kg x 12 packs",27600,null,31,"https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=700&q=85",null,1,6],
  ["ATC-HON-500","Natural Bee Honey","Cooking Essentials","500ml x 12 jars",19800,null,55,"https://images.unsplash.com/photo-1587049352846-4a222e784d38?auto=format&fit=crop&w=700&q=85","New",1,7],
  ["ATC-BIS-400","Assorted Cream Biscuits","Snacks","400g x 24 packs",13600,null,102,"https://images.unsplash.com/photo-1558961363-fa8fdf82db35?auto=format&fit=crop&w=700&q=85",null,2,8]
];
for (const p of products) await db.execute(`INSERT INTO products (sku,name,category,pack,price,old_price,stock,image_url,badge,minimum_order,featured_rank) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name),category=VALUES(category),pack=VALUES(pack),price=VALUES(price),old_price=VALUES(old_price),stock=VALUES(stock),image_url=VALUES(image_url),badge=VALUES(badge),minimum_order=VALUES(minimum_order),featured_rank=VALUES(featured_rank)`, p);

const users = [
  ["Fazrin Trading","M. Fazrin","fazrin@example.test","+94 77 100 2000","buyer","active","Colombo","Retailer"],
  ["Ruwan Stores","Ruwan K.","ruwan@example.test","+94 77 200 3000","buyer","pending","Colombo","Retailer"],
  ["New Star Mart","N. Silva","newstar@example.test","+94 77 300 4000","buyer","pending","Kandy","Supermarket"],
  ["Jaffna Foods","J. Fernando","jaffna@example.test","+94 77 400 5000","buyer","pending","Jaffna","Distributor"],
  ["Alpha Admin","System Admin","admin@example.test",null,"admin","active","Colombo","Administration"]
];
for (const u of users) await db.execute(`INSERT INTO users (business_name,contact_name,email,phone,role,status,district,business_type,last_active_at) VALUES (?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON DUPLICATE KEY UPDATE status=VALUES(status),last_active_at=CURRENT_TIMESTAMP`, u);

const [[buyer]] = await db.query("SELECT id FROM users WHERE email='fazrin@example.test'");
const [[tea]] = await db.query("SELECT id FROM products WHERE sku='ATC-TEA-100'");
for (const [number,total,status,date,qty] of [
  ["AT-10482",86450,"processing","2026-07-29 09:42:00",6],["AT-10431",54900,"delivered","2026-07-24 11:20:00",4],
  ["AT-10388",112300,"delivered","2026-07-18 15:05:00",8],["AT-10297",38750,"delivered","2026-07-08 08:30:00",3]
]) {
  await db.execute(`INSERT INTO orders (order_number,buyer_id,total_amount,status,created_at) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE total_amount=VALUES(total_amount),status=VALUES(status)`, [number,buyer.id,total,status,date]);
  const [[order]] = await db.query("SELECT id FROM orders WHERE order_number=?", [number]);
  await db.execute(`INSERT INTO order_items (order_id,product_id,quantity,unit_price) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM order_items WHERE order_id=? AND product_id=?)`, [order.id,tea.id,qty,12850,order.id,tea.id]);
}

for (const [date,d7,d30,d90] of [["2026-02-28",68.1,51.4,39.2],["2026-03-31",72.3,56.2,42.8],["2026-04-30",75.8,61.9,47.5],["2026-05-31",79.2,65.7,51.1],["2026-06-30",82.5,68.2,54.6],["2026-07-29",86.4,72.8,58.2]]) {
  for (const [days,rate] of [[7,d7],[30,d30],[90,d90]]) await db.execute(`INSERT INTO retention_snapshots (snapshot_date,period_days,rate) VALUES (?,?,?) ON DUPLICATE KEY UPDATE rate=VALUES(rate)`, [date,days,rate]);
}
console.log("TiDB schema and dummy data are ready.");
await db.end();
