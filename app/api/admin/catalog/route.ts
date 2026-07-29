import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isAuthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Issue 5 fix: persist product additions and bulk imports to the DB.

// POST: upsert a single product (from the Add Product form).
export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const product = await req.json() as {
      sku: string; name: string; category: string;
      pack: string; price: number; stock: number;
    };
    if (!product.sku || !product.name || !product.category) {
      return NextResponse.json({ error: "sku, name and category are required" }, { status: 400 });
    }
    const db = getDb();
    await db.execute(
      `INSERT INTO products (sku,name,category,pack,price,stock,active)
       VALUES (?,?,?,?,?,?,1)
       ON DUPLICATE KEY UPDATE name=VALUES(name),category=VALUES(category),
         pack=VALUES(pack),price=VALUES(price),stock=VALUES(stock),active=1`,
      [product.sku, product.name, product.category, product.pack ?? "", product.price ?? 0, product.stock ?? 0]
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Product upsert error", error);
    return NextResponse.json({ error: "Database temporarily unavailable" }, { status: 503 });
  }
}

// PUT: bulk upsert from spreadsheet import.
export async function PUT(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { products } = await req.json() as {
      products: { sku: string; name: string; category: string; pack: string; price: number; stock: number }[];
    };
    if (!Array.isArray(products) || !products.length) {
      return NextResponse.json({ error: "products array is required" }, { status: 400 });
    }
    const db = getDb();
    for (const p of products) {
      if (!p.sku || !p.name) continue;
      await db.execute(
        `INSERT INTO products (sku,name,category,pack,price,stock,active)
         VALUES (?,?,?,?,?,?,1)
         ON DUPLICATE KEY UPDATE name=VALUES(name),category=VALUES(category),
           pack=VALUES(pack),price=VALUES(price),stock=VALUES(stock),active=1`,
        [p.sku, p.name, p.category ?? "Uncategorized", p.pack ?? "", p.price ?? 0, p.stock ?? 0]
      );
    }
    return NextResponse.json({ ok: true, count: products.length });
  } catch (error) {
    console.error("Bulk catalog import error", error);
    return NextResponse.json({ error: "Database temporarily unavailable" }, { status: 503 });
  }
}
