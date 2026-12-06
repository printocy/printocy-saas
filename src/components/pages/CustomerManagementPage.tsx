"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CalendarDays,
  Check,
  Download,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  Mail,
  Pencil,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Table,
  Trash2,
  UserCheck,
  UsersRound,
} from "lucide-react";
import AdminManagementNav from "../AdminManagementNav";
import ManagementSkeleton from "../ui/ManagementSkeleton";
import type { CustomerManagementRow } from "@/lib/types";
import { maskPhone } from "@/lib/util";

export default function CustomerManagementPage() {
  const [customers, setCustomers] = useState<CustomerManagementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [authExpired, setAuthExpired] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | "registered" | "guest">("all");
  const [viewMode, setViewMode] = useState<"card" | "table">("card");
  const [exported, setExported] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; name: string; isGuest: boolean } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [blockingId, setBlockingId] = useState<string | null>(null);
  const [editPhoneCustomer, setEditPhoneCustomer] = useState<{ id: string; name: string; phone: string } | null>(null);
  const [editPhoneValue, setEditPhoneValue] = useState("");
  const [editPhoneSaving, setEditPhoneSaving] = useState(false);
  const [editPhoneError, setEditPhoneError] = useState("");

  async function toggleBlock(customer: CustomerManagementRow) {
    if (!customer.registeredAt) return;
    setBlockingId(customer.id);
    try {
      const nextBlocked = !customer.isBlocked;
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(customer.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isBlocked: nextBlocked }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Unable to update block status.");
        return;
      }
      setCustomers((prev) =>
        prev.map((c) =>
          c.id === customer.id
            ? { ...c, isBlocked: nextBlocked, blockedReason: nextBlocked ? "Blocked by shop owner" : null }
            : c
        )
      );
    } finally {
      setBlockingId(null);
    }
  }

  async function saveEditedPhone(e: React.FormEvent) {
    e.preventDefault();
    if (!editPhoneCustomer) return;
    setEditPhoneSaving(true);
    setEditPhoneError("");
    try {
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(editPhoneCustomer.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: editPhoneValue.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEditPhoneError(body.error ?? "Unable to update mobile number.");
        return;
      }
      const nextPhone = body.phone || editPhoneValue.trim();
      setCustomers((prev) =>
        prev.map((c) => (c.id === editPhoneCustomer.id ? { ...c, phone: nextPhone } : c))
      );
      setEditPhoneCustomer(null);
    } catch {
      setEditPhoneError("Network error updating mobile number.");
    } finally {
      setEditPhoneSaving(false);
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/customers", {
        cache: "no-store",
        credentials: "include",
      });
      if (response.status === 401) {
        setAuthExpired(true);
        return;
      }
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Unable to load customers.");
      setCustomers(body.customers ?? []);
      setAuthExpired(false);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load customers.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const summary = useMemo(() => ({
    total: customers.length,
    registered: customers.filter((customer) => customer.registeredAt).length,
    active: customers.filter((customer) => customer.activeOrders > 0).length,
    orders: customers.reduce((sum, customer) => sum + customer.totalOrders, 0),
  }), [customers]);

  const filteredCustomers = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return customers.filter((customer) => {
      if (kind === "registered" && !customer.registeredAt) return false;
      if (kind === "guest" && customer.registeredAt) return false;
      if (!normalizedQuery) return true;
      return [
        customer.displayName,
        customer.email,
        customer.phone,
        ...customer.tokens,
      ].some((value) => value?.toLowerCase().includes(normalizedQuery));
    });
  }, [customers, query, kind]);

  const doDelete = useCallback(async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(confirmDelete.id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Delete failed");
      setCustomers((prev) => prev.filter((c) => c.id !== confirmDelete.id));
      setConfirmDelete(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  }, [confirmDelete]);

  const closeConfirm = useCallback(() => {
    setConfirmDelete(null);
    setDeleteError("");
  }, []);

  useEffect(() => {
    if (!confirmDelete) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deleting) closeConfirm();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmDelete, deleting, closeConfirm]);

  const exportToCsv = useCallback(() => {
    if (filteredCustomers.length === 0) return;

    const headers = [
      "Customer Name",
      "Customer Type",
      "Email",
      "Phone",
      "Total Orders",
      "Active Orders",
      "Total Spent (INR)",
      "Last Order Date"
    ];

    const escapeCsvField = (field: string | number | null | undefined): string => {
      if (field === null || field === undefined) return '""';
      const stringValue = String(field);
      // Neutralize spreadsheet formula injection (=, +, -, @ lead-ins execute
      // as formulas when staff opens the export; guest data is untrusted).
      const guarded = /^[=+\-@\t\r]/.test(stringValue) ? `'${stringValue}` : stringValue;
      const escaped = guarded.replace(/"/g, '""');
      return `"${escaped}"`;
    };

    const rows = filteredCustomers.map((c) => [
      escapeCsvField(c.displayName),
      escapeCsvField(c.registeredAt ? "Registered" : "Guest"),
      escapeCsvField(c.email ?? ""),
      escapeCsvField(c.phone ?? ""),
      escapeCsvField(c.totalOrders),
      escapeCsvField(c.activeOrders),
      escapeCsvField((c.totalSpentPaise / 100).toFixed(2)),
      escapeCsvField(c.lastOrderAt ? new Date(c.lastOrderAt).toLocaleDateString() : "")
    ].join(","));

    const csvContent = "\uFEFF" + [headers.join(","), ...rows].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const dateStr = new Date().toISOString().slice(0, 10);
    link.download = `customers_export_${dateStr}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setExported(true);
    window.setTimeout(() => setExported(false), 2000);
  }, [filteredCustomers]);

  return (
    <AdminManagementNav
      title="User management"
      subtitle="Registered users and walk-in customers with order history and contacts."
      actions={
        <button
          type="button"
          className="management-refresh"
          onClick={load}
          disabled={loading}
          title="Refresh customer data"
        >
          <RefreshCw size={15} className={loading ? "spin" : ""} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      }
    >
      <main className="management-page">
        {authExpired ? (
          <div className="management-locked">
            <Lock size={30} aria-hidden="true" />
            <h2>Admin session expired</h2>
            <p>Sign in again to manage customers.</p>
            <Link href="/admin" className="management-primary-link">Go to admin login</Link>
          </div>
        ) : (
          <>
            <section className="management-kpis customer-kpis" aria-label="Customer overview">
              <article><span className="kpi-icon kpi-theme"><UsersRound size={19} /></span><div><strong>{summary.total}</strong><small>Known customers</small></div></article>
              <article><span className="kpi-icon kpi-theme"><UserCheck size={19} /></span><div><strong>{summary.registered}</strong><small>Registered users</small></div></article>
              <article><span className="kpi-icon kpi-theme"><ShoppingBag size={19} /></span><div><strong>{summary.active}</strong><small>With active orders</small></div></article>
              <article><span className="kpi-icon kpi-theme"><List size={19} /></span><div><strong>{summary.orders}</strong><small>Total orders</small></div></article>
            </section>

            <section className="management-workspace">
              <div className="management-toolbar customer-toolbar">
                <div className="customer-toolbar-row">
                  <label className="management-search" htmlFor="customer-search">
                    <Search size={17} aria-hidden="true" />
                    <span className="sr-only">Search customers</span>
                    <input
                      id="customer-search"
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search by name, email, phone or order token…"
                      autoComplete="off"
                    />
                    {query && (
                      <button
                        type="button"
                        className="management-search-clear"
                        onClick={() => setQuery("")}
                        aria-label="Clear search"
                      >
                        &times;
                      </button>
                    )}
                  </label>
                  <div className="management-segmented" role="group" aria-label="Customer type">
                    {(["all", "registered", "guest"] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={kind === value ? "active" : ""}
                        onClick={() => setKind(value)}
                      >
                        {value === "all" ? "All" : value === "registered" ? "Registered" : "Guest"}
                      </button>
                    ))}
                  </div>
                  <div className="management-segmented" role="group" aria-label="View mode">
                    <button
                      type="button"
                      className={viewMode === "card" ? "active" : ""}
                      onClick={() => setViewMode("card")}
                      title="Card view"
                      aria-label="Card view"
                    >
                      <LayoutGrid size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className={viewMode === "table" ? "active" : ""}
                      onClick={() => setViewMode("table")}
                      title="Table view"
                      aria-label="Table view"
                    >
                      <Table size={14} aria-hidden="true" />
                    </button>
                  </div>
                  <button
                    type="button"
                    className={`customer-export-btn${exported ? " exported" : ""}`}
                    onClick={exportToCsv}
                    disabled={loading || filteredCustomers.length === 0}
                    title="Export current view to CSV"
                  >
                    {exported ? <Check size={16} aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
                    <span>{exported ? "Exported" : "Export CSV"}</span>
                  </button>
                </div>
                {(query || kind !== "all") && (
                  <p className="customer-results-count" aria-live="polite">
                    <strong>{filteredCustomers.length}</strong>
                    {filteredCustomers.length === 1 ? " customer" : " customers"} found
                    {query && <> matching <em>&ldquo;{query}&rdquo;</em></>}
                  </p>
                )}
              </div>

              {error && <div className="management-error" role="alert">{error}</div>}

              {loading && customers.length === 0 ? (
                <ManagementSkeleton rows={5} />
              ) : filteredCustomers.length === 0 ? (
                <div className="management-empty">
                  <UsersRound size={28} aria-hidden="true" />
                  <h2>No matching customers</h2>
                  <p>Customer profiles and contacts will appear here after an order.</p>
                </div>
              ) : viewMode === "table" ? (
                <div className="customer-table-wrap">
                  <table className="customer-table">
                    <thead>
                      <tr>
                        <th>Customer</th>
                        <th>Type</th>
                        <th>Contact</th>
                        <th>Orders</th>
                        <th>Active</th>
                        <th>Total spent</th>
                        <th>Last order</th>
                        <th aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCustomers.map((customer) => (
                        <tr key={customer.id}>
                          <td>
                            <div className="customer-table-name">
                              <span className="customer-avatar sm">
                                {customer.displayName.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "CU"}
                              </span>
                              <strong>{customer.displayName}</strong>
                            </div>
                          </td>
                          <td>
                            <span className={`customer-type-pill ${customer.registeredAt ? "registered" : "guest"}`}>
                              {customer.registeredAt ? "Registered" : "Guest"}
                            </span>
                          </td>
                          <td>
                            <div className="customer-table-contact">
                              {customer.phone && (
                                <a href={`tel:${customer.phone}`}>
                                  <Phone size={13} aria-hidden="true" /> {maskPhone(customer.phone)}
                                </a>
                              )}
                              {customer.email && (
                                <a href={`mailto:${customer.email}`}>
                                  <Mail size={13} aria-hidden="true" /> {customer.email}
                                </a>
                              )}
                              {!customer.phone && !customer.email && <span className="customer-no-contact">—</span>}
                            </div>
                          </td>
                          <td className="num">{customer.totalOrders}</td>
                          <td className="num">{customer.activeOrders}</td>
                          <td className="num"><strong>₹{(customer.totalSpentPaise / 100).toFixed(2)}</strong></td>
                          <td className="muted">
                            {customer.lastOrderAt ? new Date(customer.lastOrderAt).toLocaleDateString() : "—"}
                          </td>
                          <td>
                            <div className="customer-table-actions">
                              {customer.phone && (
                                <a href={`tel:${customer.phone}`} className="order-icon-btn" title="Call customer" aria-label={`Call ${customer.displayName}`}>
                                  <Phone size={14} aria-hidden="true" />
                                </a>
                              )}
                              <Link
                                href={`/admin/orders?customer=${encodeURIComponent(customer.phone || customer.email || customer.displayName)}`}
                                className="order-icon-btn"
                                title="View orders"
                                aria-label={`View orders for ${customer.displayName}`}
                              >
                                <List size={14} aria-hidden="true" />
                              </Link>
                              {customer.registeredAt && (
                                <>
                                  <button
                                    type="button"
                                    className="order-icon-btn"
                                    title="Edit mobile number"
                                    aria-label={`Edit mobile number for ${customer.displayName}`}
                                    onClick={() => {
                                      setEditPhoneCustomer({ id: customer.id, name: customer.displayName, phone: customer.phone ?? "" });
                                      setEditPhoneValue(customer.phone ?? "");
                                      setEditPhoneError("");
                                    }}
                                  >
                                    <Pencil size={14} aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className={`order-icon-btn ${customer.isBlocked ? "blocked-active" : "block-danger"}`}
                                    title={customer.isBlocked ? "Unblock customer" : "Block customer"}
                                    aria-label={customer.isBlocked ? `Unblock ${customer.displayName}` : `Block ${customer.displayName}`}
                                    disabled={blockingId === customer.id}
                                    onClick={() => toggleBlock(customer)}
                                  >
                                    {blockingId === customer.id ? (
                                      <Loader2 size={14} className="spin" aria-hidden="true" />
                                    ) : customer.isBlocked ? (
                                      <ShieldCheck size={14} aria-hidden="true" />
                                    ) : (
                                      <Ban size={14} aria-hidden="true" />
                                    )}
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                className="customer-delete-btn"
                                title="Remove customer"
                                aria-label={`Remove ${customer.displayName}`}
                                onClick={() => setConfirmDelete({
                                  id: customer.id,
                                  name: customer.displayName,
                                  isGuest: !customer.registeredAt,
                                })}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="customer-management-grid">
                  {filteredCustomers.map((customer) => (
                    <article className="customer-management-card" key={customer.id}>
                      <header>
                        <span className="customer-avatar">
                          {customer.displayName.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "CU"}
                        </span>
                        <div>
                          <div className="customer-title-line">
                            <h2>{customer.displayName}</h2>
                            <span className={customer.registeredAt ? "registered" : "guest"}>
                              {customer.registeredAt ? "Registered" : "Guest"}
                            </span>
                            {customer.isBlocked && (
                              <span className="customer-blocked-badge">
                                <Ban size={10} aria-hidden="true" /> Blocked
                              </span>
                            )}
                          </div>
                          {customer.lastOrderAt && (
                            <p><CalendarDays size={13} /> Last order {new Date(customer.lastOrderAt).toLocaleDateString()}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          className="customer-delete-btn"
                          title="Remove customer"
                          aria-label={`Remove ${customer.displayName}`}
                          onClick={() => setConfirmDelete({
                            id: customer.id,
                            name: customer.displayName,
                            isGuest: !customer.registeredAt,
                          })}
                        >
                          <Trash2 size={15} />
                        </button>
                      </header>

                      <div className="customer-contact-list">
                        {customer.email && <a href={`mailto:${customer.email}`}><Mail size={15} /> {customer.email}</a>}
                        {customer.phone && <a href={`tel:${customer.phone}`}><Phone size={15} /> {maskPhone(customer.phone)}</a>}
                      </div>

                      <dl className="customer-order-stats">
                        <div><dt>Orders</dt><dd>{customer.totalOrders}</dd></div>
                        <div><dt>Active</dt><dd>{customer.activeOrders}</dd></div>
                        <div><dt>Total spent</dt><dd>₹{(customer.totalSpentPaise / 100).toFixed(2)}</dd></div>
                      </dl>

                      <footer>
                        {customer.phone ? (
                          <a href={`tel:${customer.phone}`} className="customer-footer-btn">
                            <Phone size={13} aria-hidden="true" />
                            <span>Call</span>
                          </a>
                        ) : customer.email ? (
                          <a href={`mailto:${customer.email}`} className="customer-footer-btn">
                            <Mail size={13} aria-hidden="true" />
                            <span>Email</span>
                          </a>
                        ) : (
                          <span className="customer-no-contact">No contact</span>
                        )}
                        <Link
                          href={`/admin/orders?customer=${encodeURIComponent(customer.phone || customer.email || customer.displayName)}`}
                          className="customer-footer-btn"
                        >
                          <List size={13} aria-hidden="true" />
                          <span>View Orders</span>
                        </Link>
                        {customer.registeredAt && (
                          <>
                            <button
                              type="button"
                              className="customer-footer-btn"
                              onClick={() => {
                                setEditPhoneCustomer({ id: customer.id, name: customer.displayName, phone: customer.phone ?? "" });
                                setEditPhoneValue(customer.phone ?? "");
                                setEditPhoneError("");
                              }}
                              title="Edit mobile number"
                            >
                              <Pencil size={13} aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              className={`customer-footer-btn ${customer.isBlocked ? "unblock" : "block"}`}
                              disabled={blockingId === customer.id}
                              onClick={() => toggleBlock(customer)}
                              title={customer.isBlocked ? "Unblock customer" : "Block customer"}
                            >
                              {blockingId === customer.id ? (
                                <Loader2 size={13} className="spin" aria-hidden="true" />
                              ) : customer.isBlocked ? (
                                <ShieldCheck size={13} aria-hidden="true" />
                              ) : (
                                <Ban size={13} aria-hidden="true" />
                              )}
                              <span>{customer.isBlocked ? "Unblock" : "Block"}</span>
                            </button>
                          </>
                        )}
                      </footer>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {confirmDelete && (
        <div
          className="customer-delete-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm customer removal"
          onClick={(event) => { if (event.target === event.currentTarget && !deleting) closeConfirm(); }}
        >
          <div className="customer-delete-dialog">
            <span className="customer-delete-icon" aria-hidden="true"><Trash2 size={20} /></span>
            <h3>{confirmDelete.isGuest ? "Remove guest customer?" : "Remove customer?"}</h3>
            <p>
              {confirmDelete.isGuest ? (
                <>
                  <strong>{confirmDelete.name}</strong> is a guest with no account. Their name and phone
                  will be erased from past orders. The orders themselves remain.
                </>
              ) : (
                <>
                  <strong>{confirmDelete.name}</strong> will be permanently deleted along with their
                  account and they will no longer be able to sign in. Their past orders remain in the system.
                </>
              )}
            </p>
            {deleteError && (
              <p className="customer-delete-err" role="alert">
                <AlertTriangle size={14} aria-hidden="true" />
                <span>{deleteError}</span>
              </p>
            )}
            <div className="customer-delete-actions">
              <button
                type="button"
                className="customer-delete-cancel"
                onClick={closeConfirm}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="customer-delete-confirm"
                onClick={doDelete}
                disabled={deleting}
              >
                {deleting ? "Removing…" : "Remove"}
              </button>
            </div>
          </div>
        </div>
      )}

      {editPhoneCustomer && (
        <div
          className="customer-delete-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Edit customer mobile number"
          onClick={(event) => { if (event.target === event.currentTarget && !editPhoneSaving) setEditPhoneCustomer(null); }}
        >
          <div className="customer-delete-dialog">
            <h3>Edit Mobile Number</h3>
            <p>
              Update mobile number for <strong>{editPhoneCustomer.name}</strong>. Customers cannot change this themselves.
            </p>
            <form onSubmit={saveEditedPhone} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input
                type="tel"
                value={editPhoneValue}
                onChange={(e) => setEditPhoneValue(e.target.value)}
                placeholder="e.g., 9876543210"
                autoFocus
                style={{
                  height: 42,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "1.5px solid var(--line)",
                  fontSize: 14,
                  color: "var(--ink)",
                  background: "var(--panel, #fff)",
                }}
              />
              {editPhoneError && (
                <p className="customer-delete-err" role="alert">
                  <AlertTriangle size={15} aria-hidden="true" />
                  <span>{editPhoneError}</span>
                </p>
              )}
              <div className="customer-delete-actions">
                <button
                  type="button"
                  className="customer-delete-cancel"
                  onClick={() => setEditPhoneCustomer(null)}
                  disabled={editPhoneSaving}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={editPhoneSaving || !editPhoneValue.trim()}
                  style={{ height: 38, padding: "0 16px", fontSize: 13 }}
                >
                  {editPhoneSaving ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminManagementNav>
  );
}
