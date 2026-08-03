import { X } from "lucide-react";

export default function DeliveryPolicyModal({ onClose }: { onClose: () => void }) {
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="productModal" style={{ maxWidth: 500 }}>
        <div className="drawerHead">
          <div><span>LOGISTICS TERMS</span><h2>Delivery & Shipping Policy</h2></div>
          <button onClick={onClose}><X /></button>
        </div>
        <div style={{ padding: 24, fontSize: 13, lineHeight: 1.6, color: "#4a5668" }}>
          <h4 style={{ margin: "0 0 6px", color: "#17233b" }}>Islandwide Wholesale Logistics</h4>
          <p>We deliver to all 25 districts in Sri Lanka with temperature-controlled logistics for perishables.</p>
          <ul style={{ paddingLeft: 18, margin: "10px 0" }}>
            <li><b>Free Delivery:</b> On all wholesale orders exceeding Rs. 50,000.</li>
            <li><b>Metro Dispatch:</b> 24 to 48 hours for Western & Central provinces.</li>
            <li><b>Outstation Dispatch:</b> 48 to 72 hours for Northern, Eastern & Southern provinces.</li>
            <li><b>Self-Pickup:</b> Central Warehouse pickup available 8:00 AM - 5:00 PM weekdays.</li>
          </ul>
          <div className="modalActions" style={{ marginTop: 18 }}>
            <button type="button" onClick={onClose}>Got it</button>
          </div>
        </div>
      </div>
    </>
  );
}
