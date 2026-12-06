<div align="center">
  <img src="src/app/icon.svg" alt="Printocy logo" width="96" height="96" />

  <h1>Printocy</h1>

  <p><strong>Scan. Upload. Print. Collect.</strong><br />
  QR-based self-service print queue for Xerox &amp; print shops — phone uploads to private Filebase S3, a live staff dashboard, and a Windows Print Agent that prints directly to multiple Xerox machines.</p>

  <p>
    <img alt="Next.js 15" src="https://img.shields.io/badge/Next.js-15-000000?style=flat-square&logo=nextdotjs&logoColor=white" />
    <img alt="React 19" src="https://img.shields.io/badge/React-19-087EA4?style=flat-square&logo=react&logoColor=white" />
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" />
    <img alt="Supabase" src="https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-3ECF8E?style=flat-square&logo=supabase&logoColor=white" />
    <img alt="Filebase" src="https://img.shields.io/badge/Filebase-Private%20S3-2563EB?style=flat-square" />
    <img alt="Vercel" src="https://img.shields.io/badge/Vercel-Hosting-000000?style=flat-square&logo=vercel&logoColor=white" />
  </p>
</div>

---

## Final Architecture

| Layer | Service | Role |
| :--- | :--- | :--- |
| **Web App & API** | **Next.js 15 on Vercel** | Customer upload/track UI, Admin dashboard, Presigned S3 URLs, Cron endpoints |
| **Database, Auth & Realtime** | **Supabase** | Postgres tables (`jobs`, `job_files`, `customer_profiles`, `pricing_config`, `retention_config`, `agent_config`), Mobile+Password Auth, Realtime job updates |
| **File Storage** | **Filebase (S3-Compatible)** | Strictly private bucket (`printocy-files`); browser uploads via 15-min presigned `PUT`, Print Agent downloads via 1-hour presigned `GET` |
| **Shop Printing** | **Windows Print Agent (`agent/src/index.ts`)** | Listens to Supabase Realtime + 5s poll, downloads via Next.js presign API, prints via Windows GDI spooler (`System.Drawing.Printing` + PDFium) across multiple B/W & Color machines |
| **Automation** | **External Cron (`cron-job.org`)** | Calls `/api/cron/cleanup` every 15 mins and `/api/keep-alive` every 12 hours using `x-cron-secret` |

---

## Quick Start

```powershell
npm install
npm run dev
```

Open `http://localhost:3000`. Configure `.env.local` (see [`.env.example`](.env.example) and [`env.text`](env.text)) with your **Supabase** and **Filebase** credentials.

Database schema is managed in [`supabase/bootstrap.sql`](supabase/bootstrap.sql) (consolidated master SQL) and [`supabase/migrations/`](supabase/migrations/).

---

## Routes

| URL | Who | What |
| :--- | :--- | :--- |
| `/` | Customer | Upload PDF/JPG/PNG (single or bulk) and configure B/W, Color, A4/A3, Duplex, Spiral Binding, etc. (Blocked accounts cannot upload) |
| `/track` | Customer | Track order status by 6-digit token; view expired-job notice if auto-cleaned |
| `/login` / `/register` | Customer | Mobile + Password login/register with Security Question recovery |
| `/account` | Customer | Profile editor (Mobile number is read-only/immutable; only admin can change it) |
| `/my-jobs` | Customer | Order history for signed-in customers |
| `/admin` | Staff | Live print queue, multi-machine printer selector, `Print via Browser` offline fallback, pricing, service hours |
| `/admin/orders` | Staff | Compact order management with Print/Payment/Date segmented filters and `Mark as Paid` |
| `/admin/customers` | Staff | Masked phone directory, Card/Table view toggle, CSV export, **Block/Unblock**, and **Edit Mobile Number** |
| `/admin/qr` | Staff | Dynamic `Scan to Print` QR poster with 1000×1000px PNG download & print |
| `/admin/settings/retention` | Super Admin | Smart auto-cleanup rules (Completed minutes, Pending hours, Storage %, Daily Sweep time) |
| `/admin/data-retention` | Super Admin | Cleanup history & legacy retention overview |
| `/admin/accounts` | Staff | Daily analytics & close-out summary |
| `/admin/staff` | Super Admin | Staff invitations & role management |
| `/admin/security` | Staff | Admin login audit log |

---

## Commands

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start Next.js development server |
| `npm run build` | Production build |
| `npm run typecheck` | Run TypeScript compiler (`tsc --noEmit`) |
| `npm run test` | Run Vitest unit tests |
| `npm run agent` | Start the Windows Print Agent (`agent/src/index.ts`) |
| `npm run package:shop` | Build `dist-shop-package/selfprint-agent.zip` for shop PC setup |

---

## Key Docs
- [`docs/pricing.md`](docs/pricing.md) — Flat paper-size pricing, add-ons, and feature toggles
- [`docs/CLIENT_PC_SETUP.md`](docs/CLIENT_PC_SETUP.md) — Windows Print Agent setup on shop PCs
- [`docs/SECURITY.md`](docs/SECURITY.md) — Auth, rate limiting, and cron secret security
- [`docs/CUSTOMER_USER_GUIDE.md`](docs/CUSTOMER_USER_GUIDE.md) — Customer upload & tracking flow
