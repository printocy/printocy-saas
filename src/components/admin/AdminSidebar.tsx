"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronsLeft, ChevronsRight, X } from "lucide-react";
import {
  BarChart2,
  Database,
  LayoutDashboard,
  ListTodo,
  QrCode,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  UsersRound,
} from "lucide-react";

const navItems = [
  { href: "/admin", icon: LayoutDashboard, label: "Dashboard", exact: true },
  { href: "/admin/orders", icon: ListTodo, label: "Orders" },
  { href: "/admin/qr", icon: QrCode, label: "My QR Code" },
  { href: "/admin/customers", icon: UsersRound, label: "Customers" },
  { href: "/admin/accounts", icon: BarChart2, label: "Accounts" },
  { href: "/admin/staff", icon: Users, label: "Staff" },
  { href: "/admin/security", icon: ShieldCheck, label: "Security" },
  { href: "/admin/data-retention", icon: Database, label: "Data Management" },
  { href: "/admin/settings/retention", icon: SlidersHorizontal, label: "Retention Rules" },
];

export default function AdminSidebar({
  open,
  onClose,
  collapsed,
  onToggleCollapse,
}: {
  open?: boolean;
  onClose?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) {
  const pathname = usePathname();

  return (
    <>
      {open && <div className="sidebar-overlay" onClick={onClose} aria-hidden="true" />}
      <aside
        className={`admin-sidebar ${open ? "mobile-open" : ""} ${collapsed ? "collapsed" : ""}`}
        aria-label="Admin navigation"
      >
        <div className="sidebar-brand">
          <Link
            href="/admin"
            className="sidebar-brand-link"
            aria-label="Printocy Admin Dashboard"
            title={collapsed ? "Dashboard" : undefined}
            onClick={onClose}
          >
            <svg
              width="26"
              height="26"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--accent)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 20V5a2 2 0 0 1 2-2h6.5a4.5 4.5 0 0 1 0 9H6" />
              <path d="M10 16h7a1 1 0 0 1 1 1v3H10" />
            </svg>
            <span style={{ fontWeight: 700, letterSpacing: "-0.5px" }}>Printocy</span>
          </Link>
          <button type="button" className="sidebar-close-btn" onClick={onClose} aria-label="Close menu">
            <X size={18} />
          </button>
        </div>
        <nav className="sidebar-nav">
          {navItems.map(({ href, icon: Icon, label, exact }) => {
            const active = exact ? pathname === href : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`sidebar-link ${active ? "active" : ""}`}
                aria-current={active ? "page" : undefined}
                title={collapsed ? label : undefined}
                onClick={onClose}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>
        {onToggleCollapse && (
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={onToggleCollapse}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronsRight size={17} /> : <ChevronsLeft size={17} />}
            <span>Collapse</span>
          </button>
        )}
      </aside>
    </>
  );
}
