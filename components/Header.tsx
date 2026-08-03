"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { TrendingUp, LayoutDashboard, ShieldCheck, PlusCircle, Wallet, Boxes } from "lucide-react";
import { useUser } from "./UserProvider";
import { usd } from "@/lib/format";

const nav = [
  { href: "/", label: "Markets", icon: TrendingUp },
  { href: "/create", label: "Submit Event", icon: PlusCircle },
  { href: "/chain", label: "Ledger", icon: Boxes },
  { href: "/dashboard", label: "My Dashboard", icon: LayoutDashboard },
  { href: "/admin", label: "Backend", icon: ShieldCheck },
];

export default function Header() {
  const path = usePathname();
  const { users, current, balance, setCurrentId } = useUser();

  return (
    <header className="sticky top-0 z-30 backdrop-blur bg-bg/80 border-b border-line">
      <div className="max-w-6xl mx-auto px-4 h-16 flex items-center gap-6">
        <Link href="/" className="flex items-center gap-2 font-bold text-lg">
          <span className="w-8 h-8 rounded-lg bg-brand grid place-items-center text-white">P</span>
          Predixion
        </Link>

        <nav className="hidden md:flex items-center gap-1">
          {nav.map((n) => {
            const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
            const Icon = n.icon;
            return (
              <Link
                key={n.href}
                href={n.href}
                className={`px-3 py-1.5 rounded-lg text-sm flex items-center gap-1.5 transition-colors ${
                  active ? "bg-panel2 text-white" : "text-muted hover:text-white"
                }`}
              >
                <Icon size={15} /> {n.label}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-3">
          {current && (
            <div className="hidden sm:flex items-center gap-1.5 text-sm text-emerald-400 font-medium">
              <Wallet size={15} /> {usd(balance)}
            </div>
          )}
          <select
            value={current?.id || ""}
            onChange={(e) => setCurrentId(e.target.value)}
            className="bg-panel2 border border-line rounded-lg px-2 py-1.5 text-sm"
            title="Switch demo identity"
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} {u.role === "admin" ? "(admin)" : ""}
              </option>
            ))}
          </select>
        </div>
      </div>
    </header>
  );
}
