import { hashPassword } from "better-auth/crypto";
import { credentialAccountIdentity } from "./account-identity.js";
import { database } from "./auth.js";

const password = process.env.E2E_PASSWORD ?? "TestingPassword12!";

const identities = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    email: "buyer@e2e.example.com",
    name: "Active Buyer",
    role: "buyer",
    status: "active",
    business: "E2E Active Buyer",
    phone: "+94770000001",
  },
  {
    id: "10000000-0000-4000-8000-000000000002",
    email: "pending@e2e.example.com",
    name: "Pending Buyer",
    role: "buyer",
    status: "pending_approval",
    business: "E2E Pending Buyer",
    phone: "+94770000002",
  },
  {
    id: "10000000-0000-4000-8000-000000000003",
    email: "suspended@e2e.example.com",
    name: "Suspended Buyer",
    role: "buyer",
    status: "suspended",
    business: "E2E Suspended Buyer",
    phone: "+94770000003",
  },
  {
    id: "10000000-0000-4000-8000-000000000004",
    email: "disabled@e2e.example.com",
    name: "Disabled Buyer",
    role: "buyer",
    status: "disabled",
    business: "E2E Disabled Buyer",
    phone: "+94770000004",
  },
  {
    id: "10000000-0000-4000-8000-000000000005",
    email: "admin@e2e.example.com",
    name: "E2E Administrator",
    role: "admin",
    status: "active",
    business: "ALPHA TRADE CENTRE",
    phone: "+94770000005",
  },
  {
    id: "10000000-0000-4000-8000-000000000006",
    email: "superadmin@e2e.example.com",
    name: "E2E Super Administrator",
    role: "super_admin",
    status: "active",
    business: "ALPHA TRADE CENTRE",
    phone: "+94770000006",
  },
  {
    id: "10000000-0000-4000-8000-000000000007",
    email: "catalogstaff@e2e.example.com",
    name: "E2E Catalog Staff",
    role: "catalog_staff",
    status: "active",
    business: "E2E Catalog Staff",
    phone: "+94770000007",
  },
] as const;

const passwordHash = await hashPassword(password);

for (const identity of identities) {
  const email = identity.email.toLowerCase().trim();
  const accountIdentity = credentialAccountIdentity(identity.id);
  await database.query(
    `INSERT INTO auth_users (id,name,email,email_verified,created_at,updated_at)
     VALUES ($1,$2,$3,true,NOW(),NOW())
     ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,email=EXCLUDED.email,email_verified=true,updated_at=NOW()`,
    [identity.id, identity.name, email],
  );
  await database.query("DELETE FROM auth_accounts WHERE user_id=$1 AND provider_id='credential'", [
    identity.id,
  ]);
  await database.query(
    `INSERT INTO auth_accounts (id,user_id,account_id,provider_id,issuer,password,created_at,updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,NOW(),NOW())`,
    [
      crypto.randomUUID(),
      identity.id,
      accountIdentity.accountId,
      accountIdentity.providerId,
      accountIdentity.issuer,
      passwordHash,
    ],
  );
  await database.query(
    `INSERT INTO portal_users (auth_user_id,business_name,contact_name,email,phone,role,status,district,business_type,last_active_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'Colombo','Retailer',NOW())
     ON CONFLICT (auth_user_id) DO UPDATE SET business_name=EXCLUDED.business_name,contact_name=EXCLUDED.contact_name,
       email=EXCLUDED.email,role=EXCLUDED.role,status=EXCLUDED.status,last_active_at=NOW()`,
    [
      identity.id,
      identity.business,
      identity.name,
      email,
      identity.phone,
      identity.role,
      identity.status,
    ],
  );
  if (identity.role === "buyer" && identity.status === "active") {
    await database.query(
      "UPDATE auth_users SET phone_number=$2,phone_number_verified=true WHERE id=$1",
      [identity.id, identity.phone],
    );
    await database.query(
      "UPDATE portal_users SET street_address='Test Road',city='Fort',province='Western' WHERE auth_user_id=$1",
      [identity.id],
    );
  }
}

await database.query(
  `INSERT INTO product_categories (name,active,sort_order,created_at)
   VALUES ('GENERAL HOUSEHOLDS',true,7,NOW())
   ON CONFLICT (name) DO UPDATE SET active=true,sort_order=EXCLUDED.sort_order`,
);
await database.query(
  `INSERT INTO products (sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active)
   VALUES ('E2E-TEA','E2E Ceylon Tea','GENERAL HOUSEHOLDS','Deterministic E2E test product','12 boxes',1250.00,10,0,1,1,1,true)
   ON CONFLICT (sku) DO UPDATE SET name=EXCLUDED.name,description=EXCLUDED.description,price=EXCLUDED.price,stock=10,reserved_stock=0,active=true`,
);
await database.query(
  `INSERT INTO system_settings (key,value,updated_at) VALUES ('enable_inventory','true'::jsonb,NOW())
   ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()`,
);

await database.query(
  `INSERT INTO products (sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active)
   VALUES ('E2E-ALERT','E2E Stock Alert Product','GENERAL HOUSEHOLDS','Deterministic unavailable product for stock subscription tests','case',500.00,0,0,1,1,2,true)
   ON CONFLICT (sku) DO UPDATE SET stock=0,reserved_stock=0,active=true`,
);

const seededOrder = await database.query<{ id: string }>(
  `INSERT INTO orders (
     order_number,buyer_id,total_amount,status,item_count,business_name,contact_name,phone,
     delivery_address,currency,created_at
   )
   SELECT 'E2E-RESTORE-001',u.id,1250.00,'delivered',1,u.business_name,u.contact_name,u.phone,
     '1 Test Lane, Colombo','LKR',NOW()
   FROM portal_users u WHERE u.auth_user_id='10000000-0000-4000-8000-000000000001'
   ON CONFLICT (order_number) DO UPDATE SET status=EXCLUDED.status,total_amount=EXCLUDED.total_amount
   RETURNING id`,
);
const seededOrderId = seededOrder.rows[0].id;
await database.query("DELETE FROM order_items WHERE order_id=$1", [seededOrderId]);
await database.query("DELETE FROM order_status_history WHERE order_id=$1", [seededOrderId]);
await database.query("DELETE FROM audit_events WHERE target_type='order' AND target_id=$1", [
  seededOrderId,
]);
await database.query(
  `INSERT INTO order_items (
     order_id,product_id,quantity,unit_price,sku,product_name,pack,original_price,line_total,fulfilled_quantity
   )
   SELECT $1,p.id,1,p.price,p.sku,p.name,p.pack,p.price,p.price,1
   FROM products p WHERE p.sku='E2E-TEA'`,
  [seededOrderId],
);
await database.query(
  `INSERT INTO order_status_history (order_id,from_status,to_status,actor_role,reason,request_id)
   VALUES ($1,'dispatched','delivered','admin','Deterministic restore-drill fixture','e2e-seed')`,
  [seededOrderId],
);
await database.query(
  `INSERT INTO audit_events (event_type,target_type,target_id,new_values,reason,request_id)
   VALUES ('order.seeded','order',$1,'{"status":"delivered"}'::jsonb,'Deterministic restore-drill fixture','e2e-seed')`,
  [seededOrderId],
);

const overrideOrder = await database.query<{ id: string }>(
  `INSERT INTO orders (
     order_number,buyer_id,total_amount,status,item_count,business_name,contact_name,phone,
     delivery_address,currency,inventory_reservation_active,created_at
   )
   SELECT 'E2E-OVERRIDE-001',u.id,1250.00,'rejected',1,u.business_name,u.contact_name,u.phone,
     '1 Test Lane, Colombo','LKR',FALSE,NOW()
   FROM portal_users u WHERE u.auth_user_id='10000000-0000-4000-8000-000000000001'
   ON CONFLICT (order_number) DO UPDATE SET
     status=EXCLUDED.status,
     total_amount=EXCLUDED.total_amount,
     inventory_reservation_active=EXCLUDED.inventory_reservation_active
   RETURNING id`,
);
const overrideOrderId = overrideOrder.rows[0].id;
await database.query("DELETE FROM order_items WHERE order_id=$1", [overrideOrderId]);
await database.query("DELETE FROM order_status_history WHERE order_id=$1", [overrideOrderId]);
await database.query("DELETE FROM audit_events WHERE target_type='order' AND target_id=$1", [
  overrideOrderId,
]);
await database.query(
  `INSERT INTO order_items (
     order_id,product_id,quantity,unit_price,sku,product_name,pack,original_price,line_total,fulfilled_quantity,
     price_unit,pieces_per_unit
   )
   SELECT $1,p.id,1,p.price,p.sku,p.name,p.pack,p.price,p.price,0,p.price_unit,p.pieces_per_unit
   FROM products p WHERE p.sku='E2E-TEA'`,
  [overrideOrderId],
);
await database.query(
  `INSERT INTO order_status_history (order_id,from_status,to_status,actor_role,reason,request_id)
   VALUES ($1,'submitted','rejected','admin','Deterministic override fixture','e2e-seed')`,
  [overrideOrderId],
);

console.info(`Seeded ${identities.length} deterministic test identities and order E2E-RESTORE-001`);
await database.end();
