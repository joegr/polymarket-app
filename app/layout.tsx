import type { Metadata } from "next";
import "./globals.css";
import { UserProvider } from "@/components/UserProvider";
import Header from "@/components/Header";

export const metadata: Metadata = {
  title: "Predixion — Prediction Markets",
  description: "Dynamic prediction markets with LMSR pricing, Square checkout, and probabilistic dashboards.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <UserProvider>
          <Header />
          <main className="max-w-6xl mx-auto px-4 py-8">{children}</main>
          <footer className="max-w-6xl mx-auto px-4 py-10 text-xs text-muted border-t border-line mt-10">
            Predixion is a demo. Markets use an LMSR automated market maker; payments run through a mocked
            Square sandbox flow. Not real money, not financial advice.
          </footer>
        </UserProvider>
      </body>
    </html>
  );
}
