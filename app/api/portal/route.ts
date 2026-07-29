import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isAuthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Issue 1 fix: require auth token on every request.
export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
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
    const [userRetention] = await db.query(`SELECT u.id,u.business_name AS business,
      u.contact_name AS contact,u.status,
      DATE_FORMAT(COALESCE(MAX(o.created_at),u.last_active_at),'%d %b %Y') AS lastActive,
      COUNT(DISTINCT o.id) AS orders,
      LEAST(100,COUNT(DISTINCT CASE WHEN o.created_at>=DATE_SUB(CURDATE(),INTERVAL 7 DAY) THEN DATE(o.created_at) END)*20) AS retention7,
      LEAST(100,COUNT(DISTINCT CASE WHEN o.created_at>=DATE_SUB(CURDATE(),INTERVAL 30 DAY) THEN DATE(o.created_at) END)*20) AS retention30,
      LEAST(100,COUNT(DISTINCT CASE WHEN o.created_at>=DATE_SUB(CURDATE(),INTERVAL 90 DAY) THEN DATE(o.created_at) END)*12) AS retention90
      FROM users u LEFT JOIN orders o ON o.buyer_id=u.id WHERE u.role='buyer'
      GROUP BY u.id ORDER BY retention30 DESC,lastActive DESC`);
    const [stats] = await db.query(`SELECT
      (SELECT COUNT(*) FROM users WHERE role='buyer' AND status='active') AS activeBuyers,
      (SELECT COUNT(*) FROM users WHERE role='buyer' AND status='pending') AS pendingBuyers,
      (SELECT COUNT(*) FROM orders) AS totalOrders,
      (SELECT COALESCE(SUM(total_amount),0) FROM orders) AS grossOrderValue,
      (SELECT COUNT(*) FROM products WHERE active=1) AS totalProducts,
      (SELECT COUNT(*) FROM products WHERE stock>0 AND active=1) AS inStockProducts`);
    return NextResponse.json({ products, retention, userRetention, orders, stats: Array.isArray(stats) ? stats[0] : stats });
  } catch (error) {
    console.error("Portal data error", error);
    return NextResponse.json({ error: "Database temporarily unavailable" }, { status: 503 });
  }
}
