import { Box, Gift, Lamp, Package, ShoppingBag, ShoppingBasket, Tag } from "lucide-react";

// Match the catalogue key, never the translated label or position in the grid.
// Keep the two spellings used for stationery by existing suppliers.
const categories = [
  [/station[ae]ry|school supplies|office supplies/, "stationery"],
  [/kitchen|cook|utensil/, "kitchen"],
  [/toy|game/, "toys"],
  [/packaging|packing/, "packaging"],
  [/personal care|hygiene|toiletries/, "care"],
  [/household|home/, "household"],
  [/power|electri/, "power"],
  [/clean/, "cleaning"],
  [/event|party/, "events"],
  [/glass|drink|beverage/, "glass"],
  [/hardware|tools/, "hardware"],
  [/sport/, "sports"],
  [/disposable/, "disposable"],
  [/plastic/, "plastic"],
  [/melamine|dinnerware/, "melamine"],
] as const;

// All illustrations share a 48-unit drawing grid, rounded outlines and a
// lightly tinted ground. No external images, fonts, IDs or SVG references.
const artwork = {
  stationery: (
    <>
      <g transform="rotate(-15 15 25)">
        <rect x="8" y="7" width="13" height="34" rx="2" fill="#ffca57" />
        <path d="M8 13h6m-6 5h4m-4 5h6m-6 5h4m-4 5h6" />
      </g>
      <g transform="rotate(22 32 24)">
        <rect x="27" y="4" width="10" height="29" rx="2" fill="#ff8680" />
        <path d="M27 11h10v4H27z" fill="white" />
        <path d="M27 33h10l-5 9z" fill="#ffedca" />
        <path d="M32 16v16m-1 8h2" />
      </g>
    </>
  ),
  kitchen: (
    <>
      <path d="M14 13q-4-3 0-7m10 7q-4-3 0-8m10 8q-4-3 0-7M9 26H4v-4h5m30 4h5v-4h-5" />
      <rect x="9" y="21" width="30" height="19" rx="6" fill="#ff8477" />
      <path d="M14 27v5q0 3 3 3" stroke="white" />
      <path d="M21 18v-3h6v3M7 22q1-5 17-5t17 5z" fill="#ffdc87" />
    </>
  ),
  toys: (
    <>
      <path d="M8 30V19h18v11M12 19l-2-9h9l-2 9" fill="#ffca4f" />
      <path d="M24 31V10h14v21M22 10h18" fill="#fb8275" />
      <rect x="28" y="15" width="6" height="8" rx="1" fill="white" />
      <path d="M5 30h37v5H5z" fill="#9fcdf5" />
      <circle cx="13" cy="36" r="5" fill="#ff8a71" />
      <circle cx="32" cy="35" r="7" fill="#ffcb56" />
      <path d="M32 33v4m-2-2h4" />
    </>
  ),
  packaging: (
    <>
      <path d="M6 14l18-9 18 9v20l-18 9-18-9z" fill="#ffd08b" />
      <path d="M6 14l18 9 18-9-18-9z" fill="#ffe6ae" />
      <path d="M24 23v20l18-9V14z" fill="#ffac64" />
      <path d="M13 10.5l18 9v8l5-2.5v-8l-18-9z" fill="#fffaf0" />
      <path d="M11 29l7 3.5" />
    </>
  ),
  care: (
    <>
      <path d="M14 11V6h14l3 3M18 6v6" />
      <rect x="11" y="11" width="11" height="6" rx="2" fill="#ffadae" />
      <rect x="6" y="17" width="21" height="24" rx="5" fill="#7bd9ce" />
      <path d="M16.5 23q-10 13 0 13t0-13z" fill="white" />
      <circle cx="35" cy="21" r="5" fill="white" />
      <circle cx="37" cy="34" r="4" fill="#ffced4" />
    </>
  ),
  household: (
    <>
      <path d="M10 20v20h28V20L24 8z" fill="#ffe4a1" />
      <path d="M4 21L24 5l20 16-4 4-16-13L8 25z" fill="#ff8477" />
      <path d="M16 40V27h8v13" fill="white" />
      <rect x="28" y="26" width="6" height="7" rx="1" fill="#98d6ef" />
    </>
  ),
  power: (
    <>
      <path d="M17 15V6m14 9V6M24 35v2q0 5 6 5h9" strokeWidth="3" />
      <path d="M10 14h28v6h-2v4a12 12 0 0 1-24 0v-4h-2z" fill="#ffd665" />
      <path d="M26 18l-7 8h5l-2 7 8-10h-6z" fill="white" strokeWidth="1.6" />
    </>
  ),
  cleaning: (
    <>
      <path d="M11 7h18v6h-6v6H13v-6h-2z" fill="#ffad7e" />
      <path d="M23 13l6 7M34 9l6-3m-6 8 6 2" />
      <path d="M13 19h10v7l5 7v8H6V28z" fill="#83d7ec" />
      <path d="M10 30h12v7H10z" fill="white" />
      <path d="M37 23l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="#ffd66a" strokeWidth="1.7" />
    </>
  ),
  events: (
    <>
      <path d="M16 26q1 5 6 9t-1 8m12-13q-2 6-8 8l3 5" />
      <path d="M28 31h7l-3-6z" fill="#ffce55" />
      <ellipse cx="32" cy="18" rx="10" ry="11.5" fill="#ffce55" transform="rotate(18 32 18)" />
      <path d="M14 29h7l-5-7z" fill="#ff7d8d" />
      <ellipse cx="16" cy="15" rx="10" ry="11.5" fill="#ff7d8d" transform="rotate(-20 16 15)" />
      <path d="M11 10q-2 2-1 5m21-4q3-2 6 1" stroke="white" />
    </>
  ),
  glass: (
    <>
      <path d="M7 7h21l1 12a11.5 11.5 0 0 1-23 0z" fill="#e6f8ff" />
      <path d="M6 17q6-3 11 0t12 0l.1 2a11.6 11.6 0 0 1-23.2 0z" fill="#94d6fa" />
      <path
        d="M17.5 31v10m-9 0h18M38 10l1.5 5.5L45 17l-5.5 1.5L38 24l-1.5-5.5L31 17l5.5-1.5z"
        fill="white"
      />
      <path d="M11 20q0 4 4 6" stroke="white" />
    </>
  ),
  hardware: (
    <>
      <path
        d="M41 12a11 11 0 0 1-13 14L14 40a5 5 0 1 1-7-7l14-14A11 11 0 0 1 35 6l-8 8 6 6z"
        fill="#bacde9"
      />
      <path d="M7 33l10-10 8 8-11 10a5.7 5.7 0 0 1-7-8z" fill="#ff9c66" />
      <circle cx="11.5" cy="36" r="1.8" fill="white" />
    </>
  ),
  sports: (
    <>
      <circle cx="24" cy="24" r="18" fill="#ffa551" />
      <path d="M11.3 11.3l25.4 25.4M11.3 36.7l25.4-25.4M23 6q-1 17-17 17m36 2q-16 1-17 17" />
      <path d="M11 16l3-4 4-2" stroke="white" strokeWidth="2.5" />
    </>
  ),
  disposable: (
    <>
      <path d="M25 16l3-10 9-2" strokeWidth="3" />
      <path d="M10 18h28l-4 24H14z" fill="#ff9382" />
      <path d="M11 24h26l-2 11H13z" fill="#ffe1ad" />
      <path d="M7 18l3-6h28l3 6z" fill="white" />
      <path d="M19 29h10" />
    </>
  ),
  plastic: (
    <>
      <path d="M6 21h36l-5 19H11z" fill="#7edbc6" />
      <rect x="4" y="16" width="40" height="6" rx="2" fill="#baf4e4" />
      <path d="M13 18l7-12m15 12L28 6" strokeWidth="3.3" />
      <path d="M15 27l1 8m5-8v8m6-8v8m6-8-1 8" />
    </>
  ),
  melamine: (
    <>
      <path d="M6 26q2 12 13 14h10q11-2 13-14z" fill="#ffa397" />
      <path d="M5 15q2 14 14 16h10q12-2 14-16z" fill="#ffc764" />
      <ellipse cx="24" cy="15" rx="19" ry="6" fill="#fff9eb" />
      <path d="M12 17q12-6 24 0" />
      <path d="M13 23q4 4 10 4" stroke="white" />
    </>
  ),
};

export function CategoryIcon({ name, className }: { name: string; className?: string }) {
  const key = categories.find(([pattern]) => pattern.test(name.toLowerCase()))?.[1];
  if (!key) {
    const Icon = /bag/i.test(name)
      ? ShoppingBag
      : /gift/i.test(name)
        ? Gift
        : /light|lamp/i.test(name)
          ? Lamp
          : /food|grocery/i.test(name)
            ? ShoppingBasket
            : /fashion|cloth/i.test(name)
              ? Tag
              : /box/i.test(name)
                ? Box
                : Package;
    return <Icon aria-hidden="true" className={className} strokeWidth={1.6} />;
  }
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-category-icon={key}
      className={className}
      viewBox="0 0 48 48"
      fill="none"
      stroke="#502e37"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {artwork[key]}
    </svg>
  );
}
