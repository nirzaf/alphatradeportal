import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isAuthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Issue 4 fix: GET buyers from DB, PATCH to update status.
export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const db = getDb();
    const [buyers] = await db.query(
      `SELECT id, business_name AS business, contact_name AS contact,
        district, business_type AS type, status,
        (SELECT COALESCE(SUM(total_amount),0) FROM orders WHERE buyer_id=u.id) AS spend
       FROM users u WHERE role='buyer' ORDER BY created_at DESC`
    );
    return NextResponse.json({ buyers });
  } catch (error) {
    console.error("Buyers list error", error);
    return NextResponse.json({ error: "Database temporarily unavailable" }, { status: 503 });
  }
}

export async function PATCH(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { id, status } = await req.json() as { id: number; status: string };
    if (!id || !["active", "pending", "suspended"].includes(status)) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }
    const db = getDb();
    await db.execute(`UPDATE users SET status=? WHERE id=? AND role='buyer'`, [status, id]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Buyer status update error", error);
    return NextResponse.json({ error: "Database temporarily unavailable" }, { status: 503 });
  }
}
