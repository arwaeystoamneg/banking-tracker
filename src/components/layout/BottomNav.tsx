"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useCurrentUser } from "@/components/providers/AuthProvider";
import { isAdmin } from "@/lib/auth/types";
import { canRequestReimbursement, canSeeAllLossReports, canSubmitLossReport } from "@/lib/auth/permissions";

/** Stroked line icons — flat, no fill, so they read in low light without emotional color. */
function Icon({ path }: { path: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-6 w-6"
      aria-hidden
    >
      {path}
    </svg>
  );
}

const BANKING_ITEMS: { href: string; label: string; icon: ReactNode; also?: string[] }[] = [
  {
    href: "/casinos",
    label: "Casinos",
    // Game pages live under the casinos they're played at.
    also: ["/games"],
    icon: <Icon path={<><path d="M3 21h18M5 21V10l7-5 7 5v11" /><path d="M9 21v-6h6v6" /></>} />,
  },
  {
    href: "/ev",
    label: "EV",
    icon: <Icon path={<><path d="M3 20c3 0 4-14 9-14s6 14 9 14" /><path d="M3 20h18" /></>} />,
  },
  {
    href: "/sessions",
    label: "Sessions",
    icon: <Icon path={<><path d="M12 8v4l3 2" /><circle cx="12" cy="12" r="9" /></>} />,
  },
  {
    href: "/rollups",
    label: "Stats",
    also: ["/trips"],
    icon: <Icon path={<><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>} />,
  },
];

const LOSSES_ITEM: { href: string; label: string; icon: ReactNode } = {
  href: "/losses",
  label: "Losses",
  icon: (
    <Icon
      path={
        <>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6M8 13h8M8 17h5" />
        </>
      }
    />
  ),
};

/** Payroll, reimbursements and loans share one tab; PaySwitcher moves between them. */
const PAY_ITEM: { href: string; label: string; icon: ReactNode; also?: string[] } = {
  href: "/payroll",
  label: "Pay",
  also: ["/overtime", "/reimbursements", "/loans"],
  icon: (
    <Icon
      path={
        <>
          <rect x="2" y="6" width="20" height="12" rx="2" />
          <circle cx="12" cy="12" r="2.5" />
          <path d="M6 12h.01M18 12h.01" />
        </>
      }
    />
  ),
};

/** Admins get their stakes one tap away; anyone else with a stake opens the same page from Stats. */
const INVEST_ITEM: { href: string; label: string; icon: ReactNode } = {
  href: "/investments",
  label: "Invest",
  icon: <Icon path={<><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>} />,
};

type NavItem = { href: string; label: string; icon: ReactNode; also?: string[] };

/** A backer's tabs: their own stakes first, then what they may look at. */
export const BACKER_ITEMS: NavItem[] = [
  INVEST_ITEM,
  ...["/sessions", "/casinos", "/ev"].flatMap((href) => BANKING_ITEMS.filter((item) => item.href === href)),
];

export function BottomNav() {
  const user = useCurrentUser();
  const items: NavItem[] = [
    ...BANKING_ITEMS,
    ...(canSubmitLossReport(user) || canSeeAllLossReports(user) ? [LOSSES_ITEM] : []),
    ...(canRequestReimbursement(user) ? [PAY_ITEM] : []),
    ...(isAdmin(user) ? [INVEST_ITEM] : []),
  ];
  return <NavBar items={items} />;
}

export function NavBar({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav className="sticky bottom-0 z-30 flex border-t border-border bg-surface/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
      {items.map((item) => {
        const paths = [item.href, ...(item.also ?? [])];
        const active = paths.some((path) => pathname.startsWith(path));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium transition-colors ${
              active ? "text-emerald-400" : "text-muted active:text-muted-strong"
            }`}
          >
            {active ? (
              <span className="absolute inset-x-3 top-0 h-0.5 rounded-full bg-emerald-400" aria-hidden />
            ) : null}
            {item.icon}
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
