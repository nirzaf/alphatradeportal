import { X } from "lucide-react";

export default function SupplierAssuranceModal({ onClose }: { onClose: () => void }) {
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="productModal" style={{ maxWidth: 500 }}>
        <div className="drawerHead">
          <div><span>QUALITY GUARANTEE</span><h2>Verified Supplier Assurance</h2></div>
          <button onClick={onClose}><X /></button>
        </div>
        <div style={{ padding: 24, fontSize: 13, lineHeight: 1.6, color: "#4a5668" }}>
          <h4 style={{ margin: "0 0 6px", color: "#17233b" }}>100% Genuine Wholesale Guarantee</h4>
          <p>Every brand listed on Alpha Trade Center is verified through direct manufacturer contracts or authorized main importers.</p>
          <ul style={{ paddingLeft: 18, margin: "10px 0" }}>
            <li><b>Warehouse Quality Inspection:</b> Every batch undergoes shelf-life check before dispatch.</li>
            <li><b>Damaged Item Replacement:</b> 7-day hassle-free replacement or credit note for damaged goods.</li>
            <li><b>Batch Traceability:</b> Certified Sri Lanka Standards (SLS) and ISO compliance.</li>
          </ul>
          <div className="modalActions" style={{ marginTop: 18 }}>
            <button type="button" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    </>
  );
}
