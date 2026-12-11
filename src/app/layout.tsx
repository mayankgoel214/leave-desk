import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Leave Desk · time off for small teams",
  description: "Request, approve and track time off. A demo built with Next.js, GraphQL, PostgreSQL and a background worker.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-50 text-slate-800 antialiased">{children}</body>
    </html>
  );
}
