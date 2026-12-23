import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Plinth – parametric building design in your browser",
  description:
    "Design buildings in the browser: parametric walls, doors, windows, roofs and services across levels, live schedules, a generated drawing set (SVG, HTML, DXF), IFC 4 export and an AI assistant that edits the model in plain language.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-100 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
