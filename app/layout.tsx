import type { Metadata } from "next";
import "./globals.css";
import "./uat.css";

export const metadata: Metadata = {
  title: "Alpha Trade Center | Buyers Portal",
  description: "Wholesale ordering made simple."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
