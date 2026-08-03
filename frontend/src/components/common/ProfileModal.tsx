import type { User } from "@/types";
import { X } from "lucide-react";

type Props = {
  user: User;
  onClose: () => void;
};

export default function ProfileModal({ user, onClose }: Props) {
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="productModal" style={{ maxWidth: 480 }}>
        <div className="drawerHead">
          <div><span>TRADE ACCOUNT</span><h2>{user.name}</h2></div>
          <button onClick={onClose}><X /></button>
        </div>
        <div style={{ padding: 24 }}>
          <div style={{ background: "#f5f8fc", padding: 16, borderRadius: 10, marginBottom: 18 }}>
            <span className="dashEyebrow">ACCOUNT STATUS</span>
            <h3 style={{ margin: "4px 0 2px", fontSize: 18 }}>
              {user.role === "admin" ? "System Administrator" : "Verified Trade Buyer"}
            </h3>
            <p style={{ fontSize: 12, color: "#687589", margin: 0 }}>{user.email}</p>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 18 }}>
            <div style={{ border: "1px solid #e4e8ef", borderRadius: 8, padding: 12 }}>
              <small style={{ color: "#8894a5", fontSize: 10, display: "block" }}>Credit Limit</small>
              <b style={{ fontSize: 15, color: "#1557d6" }}>Rs. 500,000</b>
            </div>
            <div style={{ border: "1px solid #e4e8ef", borderRadius: 8, padding: 12 }}>
              <small style={{ color: "#8894a5", fontSize: 10, display: "block" }}>Available Credit</small>
              <b style={{ fontSize: 15, color: "#14855c" }}>Rs. 180,000</b>
            </div>
          </div>
          <div style={{ fontSize: 12, display: "grid", gap: 8, color: "#4a5668" }}>
            <div><b>Business Reg:</b> PV-98412</div>
            <div><b>VAT Tax ID:</b> 10482910-7000</div>
            <div><b>Delivery Address:</b> 45 Station Road, Colombo 03</div>
            <div><b>Primary Contact:</b> +94 77 123 4567</div>
          </div>
          <div className="modalActions" style={{ marginTop: 20 }}>
            <button type="button" onClick={onClose}>Close profile</button>
          </div>
        </div>
      </div>
    </>
  );
}
