import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Time Off | Leave Desk",
  description: "Request, approve and track time off. A demo built with Next.js, GraphQL, PostgreSQL and a background worker.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
