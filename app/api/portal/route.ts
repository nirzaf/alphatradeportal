import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = getDb();
    const [products] = await db.query(`SELECT id,name,category,pack,price,old_price AS oldPrice,
      stock,image_url AS image,badge,minimum_order AS min FROM products
      WHERE active=1 ORDER BY featured_rank,id LIMIT 100`);
    const [retention] = await db.query(`SELECT period_days AS periodDays,rate,
      snapshot_date AS snapshotDate FROM retention_snapshots ORDER BY snapshot_date,period_days`);
    const [orders] = await db.query(`SELECT o.order_number AS id,
      DATE_FORMAT(o.created_at,'%d %b %Y') AS date,o.total_amount AS amount,o.status,
      COALESCE(SUM(oi.quantity),0) AS items FROM orders o LEFT JOIN order_items oi ON oi.order_id=o.id
      GROUP BY o.id ORDER BY o.created_at DESC LIMIT 8`);
    const [stats] = await db.query(`SELECT
      (SELECT COUNT(*) FROM users WHERE role='buyer' AND status='active') AS activeBuyers,
      (SELECT COUNT(*) FROM users WHERE role='buyer' AND status='pending') AS pendingBuyers,
      (SELECT COUNT(*) FROM orders) AS totalOrders,
      (SELECT COALESCE(SUM(total_amount),0) FROM orders) AS grossOrderValue,
      (SELECT COUNT(*) FROM products WHERE active=1) AS totalProducts,
      (SELECT COUNT(*) FROM products WHERE stock>0 AND active=1) AS inStockProducts`);
    return NextResponse.json({ products, retention, orders, stats: Array.isArray(stats) ? stats[0] : stats });
  } catch (error) {
    console.error("Portal data error", error);
    return NextResponse.json({ error: "Database temporarily unavailable" }, { status: 503 });
  }
}
