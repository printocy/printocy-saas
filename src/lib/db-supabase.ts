import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import type { CustomerManagementRow, Job, JobFile, PricingConfig, PrinterOption, RetentionConfig } from './types';
// Type-only import: erased at compile time, so this does not create a runtime
// cycle with db.ts (which only reaches this module via dynamic import()).
import type { AgentUpdateState } from './db';
import { FILE_RETENTION_DAYS, CART_ABANDON_MINUTES, LOGIN_EVENT_RETENTION_DAYS, STRAY_FILE_RETENTION_HOURS } from './config';
import { chunk } from './util';
import { DEFAULT_PAPER_SIZE_PRICES, SEED_BW_PER_PAGE_PAISE, SEED_COLOR_PER_PAGE_PAISE, SEED_PHOTO_PRINT_PAISE, parsePaperSizePrices } from './pricing';

const supabaseUrl = process.env.SUPABASE_URL?.trim();
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

if (!supabaseUrl || !supabaseKey) {
  throw new Error('Missing Supabase environment variables');
}

const supabase = createClient(supabaseUrl, supabaseKey);

// Helper to convert Supabase row to Job type
function mapJob(row: any, expiryMinutes: number = 1440): Job {
  const createdAt = String(row.created_at);
  const expiresAt = new Date(new Date(createdAt).getTime() + expiryMinutes * 60000).toISOString();
  
  return {
    id: String(row.id),
    token: String(row.token),
    customerUserId: row.customer_user_id ? String(row.customer_user_id) : null,
    status: row.status,
    printType: row.print_type,
    copies: Number(row.copies),
    pageRange: row.page_range ? String(row.page_range) : null,
    paperSize: row.paper_size,
    layout: (row.layout ?? 'portrait') as Job['layout'],
    pagesPerSheet: Number(row.pages_per_sheet ?? 1),
    margins: (row.margins ?? 'default') as Job['margins'],
    scale: (row.scale ?? 'default') as Job['scale'],
    duplex: (row.duplex ?? 'simplex') as Job['duplex'],
    hasSpiralBinding: Boolean(row.has_spiral_binding),
    hasCoverFile: Boolean(row.has_cover_file),
    hasBondPaper: Boolean(row.has_bond_paper),
    spiralBindingQty: Number(row.spiral_binding_qty ?? 1),
    coverFileQty: Number(row.cover_file_qty ?? 1),
    pageCount: Number(row.page_count),
    pricePaise: Number(row.price_paise),
    needsConversion: Number(row.needs_conversion) as 0 | 1,
    queuePosition: Number(row.queue_position),
    createdAt,
    updatedAt: String(row.updated_at),
    paidAt: row.paid_at ? String(row.paid_at) : null,
    paidVia: row.paid_via ? (row.paid_via as Job['paidVia']) : null,
    razorpayPaymentId: row.razorpay_payment_id ? String(row.razorpay_payment_id) : null,
    refundStatus: row.refund_status ? (row.refund_status as Job['refundStatus']) : null,
    refundedAt: row.refunded_at ? String(row.refunded_at) : null,
    printedAt: row.printed_at ? String(row.printed_at) : null,
    expiresAt,
    issueReportedAt: row.issue_reported_at ? String(row.issue_reported_at) : null,
    issueNote: row.issue_note ? String(row.issue_note) : null,
    issueResolvedAt: row.issue_resolved_at ? String(row.issue_resolved_at) : null,
    deliveryMethod: (row.delivery_method ?? 'pickup') as Job['deliveryMethod'],
    customerName: row.customer_name ? String(row.customer_name) : null,
    customerPhone: row.customer_phone ? String(row.customer_phone) : null,
    deliveryAddress: row.delivery_address ? String(row.delivery_address) : null,
    deliveryPincode: row.delivery_pincode ? String(row.delivery_pincode) : null,
    deliveryArea: row.delivery_area ? String(row.delivery_area) : null,
    deliveryFeePaise: Number(row.delivery_fee_paise ?? 0),
    deliveryStatus: row.delivery_status ? (row.delivery_status as Job['deliveryStatus']) : null,
    deliveryLatitude: row.delivery_latitude == null ? null : Number(row.delivery_latitude),
    deliveryLongitude: row.delivery_longitude == null ? null : Number(row.delivery_longitude),
    deliveryAccuracyMeters: row.delivery_accuracy_meters == null ? null : Number(row.delivery_accuracy_meters),
    deliveryLocationCapturedAt: row.delivery_location_captured_at ? String(row.delivery_location_captured_at) : null,
    deliveryPersonId: row.delivery_person_id ? String(row.delivery_person_id) : null,
    // Resolved separately by attachDeliveryPersonNames — a raw row never has
    // the joined staff name (delivery_person_id is a bare auth.users id).
    deliveryPersonName: null,
    customNote: row.custom_note ? String(row.custom_note) : null,
    targetPrinter: row.target_printer ? String(row.target_printer) : null,
    fileDeleted: Boolean(row.file_deleted),
    deletedReason: row.deleted_reason ? String(row.deleted_reason) : null,
  };
}

// Batch-resolves each job's deliveryPersonId to a display name/email, in one
// query for the whole page rather than one per job. Mutates and returns the
// same array for convenience at call sites.
async function attachDeliveryPersonNames(jobs: Job[]): Promise<Job[]> {
  const ids = [...new Set(jobs.map((j) => j.deliveryPersonId).filter((id): id is string => !!id))];
  if (ids.length === 0) return jobs;

  const { data } = await supabase
    .from('staff_profiles')
    .select('id, display_name, email')
    .in('id', ids);

  const names = new Map((data ?? []).map((s: any) => [s.id, s.display_name || s.email]));
  for (const job of jobs) {
    if (job.deliveryPersonId) job.deliveryPersonName = names.get(job.deliveryPersonId) ?? null;
  }
  return jobs;
}

// Same "don't throw on bad JSON" contract as db.ts's parseFileSettings.
function parseFileSettings(raw: unknown): JobFile['settings'] {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as JobFile['settings'];
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

// Helper to convert Supabase row to JobFile type
function mapJobFile(row: any): JobFile {
  return {
    id: String(row.id),
    jobId: String(row.job_id),
    originalName: String(row.original_name),
    storedName: String(row.stored_name),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes),
    fileKind: row.file_kind,
    storagePath: String(row.storage_path),
    createdAt: String(row.created_at),
    purgedAt: row.purged_at ? String(row.purged_at) : null,
    settings: parseFileSettings(row.settings_json),
  };
}

// Supabase-specific methods
export async function getJobs() {
  const [{ data, error }, pricing] = await Promise.all([
    supabase.from('jobs').select('*').is('archived_at', null).order('created_at', { ascending: false }),
    getPricing()
  ]);
  if (error) throw error;
  return attachDeliveryPersonNames((data || []).map(row => mapJob(row, pricing.expiryMinutes)));
}

export async function getCustomerManagementRows(): Promise<CustomerManagementRow[]> {
  let profileRes = await supabase
    .from('customer_profiles')
    .select('id, email, display_name, phone, created_at, is_blocked, blocked_reason')
    .order('created_at', { ascending: false });

  if (profileRes.error && /is_blocked|blocked_reason/i.test(profileRes.error.message ?? '')) {
    profileRes = await supabase
      .from('customer_profiles')
      .select('id, email, display_name, phone, created_at')
      .order('created_at', { ascending: false }) as typeof profileRes;
  }

  const [{ data: profiles, error: profileError }, { data: jobs, error: jobsError }] = await Promise.all([
    Promise.resolve(profileRes),
    supabase
      .from('jobs')
      .select('customer_user_id, customer_name, customer_phone, delivery_address, delivery_method, delivery_status, status, price_paise, paid_at, created_at, token')
      .order('created_at', { ascending: false })
      .limit(2000),
  ]);
  if (profileError) throw profileError;
  if (jobsError) throw jobsError;

  const customers = new Map<string, CustomerManagementRow>();
  for (const profile of profiles ?? []) {
    customers.set(String(profile.id), {
      id: String(profile.id),
      displayName: profile.display_name ? String(profile.display_name) : String(profile.email),
      email: String(profile.email),
      phone: profile.phone ? String(profile.phone) : null,
      registeredAt: String(profile.created_at),
      isBlocked: Boolean((profile as any).is_blocked),
      blockedReason: (profile as any).blocked_reason ? String((profile as any).blocked_reason) : null,
      totalOrders: 0,
      activeOrders: 0,
      deliveryOrders: 0,
      deliveredOrders: 0,
      totalSpentPaise: 0,
      lastOrderAt: null,
      latestAddress: null,
      tokens: [],
    });
  }

  for (const row of jobs ?? []) {
    const userId = row.customer_user_id ? String(row.customer_user_id) : null;
    const phone = row.customer_phone ? String(row.customer_phone) : null;
    if (!userId && !phone) continue;
    const id = userId ?? `guest:${phone}`;
    if (!customers.has(id)) {
      customers.set(id, {
        id,
        displayName: row.customer_name ? String(row.customer_name) : "Guest customer",
        email: null,
        phone,
        registeredAt: null,
        totalOrders: 0,
        activeOrders: 0,
        deliveryOrders: 0,
        deliveredOrders: 0,
        totalSpentPaise: 0,
        lastOrderAt: null,
        latestAddress: row.delivery_address ? String(row.delivery_address) : null,
        tokens: [],
      });
    }
    const customer = customers.get(id)!;
    customer.totalOrders += 1;
    if (!["printed", "cancelled", "failed", "expired"].includes(String(row.status))) customer.activeOrders += 1;
    if (row.delivery_method === "delivery") customer.deliveryOrders += 1;
    if (row.delivery_status === "delivered") customer.deliveredOrders += 1;
    if (row.paid_at) customer.totalSpentPaise += Number(row.price_paise);
    if (row.token) customer.tokens.push(String(row.token));
    const createdAt = String(row.created_at);
    if (!customer.lastOrderAt || createdAt > customer.lastOrderAt) {
      customer.lastOrderAt = createdAt;
      if (row.delivery_address) customer.latestAddress = String(row.delivery_address);
    }
  }

  return [...customers.values()].sort((a, b) => (b.lastOrderAt ?? b.registeredAt ?? "").localeCompare(a.lastOrderAt ?? a.registeredAt ?? ""));
}

export async function getJobsPage(limit: number, cursor?: string | null): Promise<{ jobs: Job[]; total: number }> {
  let query = supabase
    .from('jobs')
    .select('*, job_files(*)', { count: 'estimated' })
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (cursor) {
    query = query.lt('created_at', cursor);
  }

  const { data, error, count } = await query;
  if (error) throw error;

  const pricing = await getPricing();
  const jobs = (data || []).map(row => {
    const job = mapJob(row, pricing.expiryMinutes);
    if (row.job_files && Array.isArray(row.job_files) && row.job_files.length > 0) {
      job.file = mapJobFile(row.job_files[0]);
    }
    job.fileCount = Array.isArray(row.job_files) ? row.job_files.length : (job.file ? 1 : 0);
    return job;
  });

  return { jobs: await attachDeliveryPersonNames(jobs), total: count ?? 0 };
}

export async function getJobFilesForJobs(jobIds: string[]): Promise<Record<string, JobFile>> {
  if (jobIds.length === 0) return {};
  const { data, error } = await supabase
    .from('job_files')
    .select('*')
    .in('job_id', jobIds);

  if (error) throw error;
  const map: Record<string, JobFile> = {};
  for (const row of data || []) map[String(row.job_id)] = mapJobFile(row);
  return map;
}

export async function getJobById(id: string) {
  const [{ data, error }, pricing] = await Promise.all([
    supabase.from('jobs').select('*').eq('id', id).single(),
    getPricing()
  ]);
  if (error) throw error;
  const [job] = await attachDeliveryPersonNames([mapJob(data, pricing.expiryMinutes)]);
  return job;
}

export async function getJobByToken(token: string) {
  const [{ data, error }, pricing] = await Promise.all([
    supabase.from('jobs').select('*').eq('token', token).single(),
    getPricing()
  ]);
  if (error) throw error;
  return mapJob(data, pricing.expiryMinutes);
}

// Live count of active (not yet printed/cancelled/failed) jobs queued ahead
// of this one. queue_position itself is a fixed ticket number assigned once
// at creation (MAX+1) and never changes — it does NOT shrink as earlier jobs
// finish, so it's wrong to use directly for a "how many ahead of you" ETA.
export async function getJobsAhead(job: Job): Promise<number> {
  // queue_position resets daily (see nextQueuePosition), so "ahead" only
  // makes sense compared against jobs from the same calendar day.
  const dayStart = new Date(job.createdAt);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

  const { count, error } = await supabase
    .from('jobs')
    .select('id', { count: 'exact', head: true })
    .lt('queue_position', job.queuePosition)
    .not('status', 'in', '("printed","cancelled","failed","expired")')
    .gte('created_at', dayStart.toISOString())
    .lt('created_at', dayEnd.toISOString());
  if (error) throw error;
  return count ?? 0;
}

export async function getNextApprovedJob() {
  const [{ data, error }, pricing] = await Promise.all([
    supabase.from('jobs').select('*').eq('status', 'approved').eq('needs_conversion', 0)
      .order('updated_at', { ascending: true }).limit(1).single(),
    getPricing()
  ]);
  if (error && (error as any).code !== 'PGRST116') throw error; // PGRST116 = not found
  return data ? mapJob(data, pricing.expiryMinutes) : null;
}

export async function getJobFile(jobId: string) {
  // Bulk jobs carry multiple job_files rows — .single() throws PGRST116 there.
  // Take the first file by the same ordering convention as getJobFilesByJob.
  const { data, error } = await supabase
    .from('job_files')
    .select('*')
    .eq('job_id', jobId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error('Job file not found');
  return mapJobFile(data);
}

export async function getJobFileById(fileId: string) {
  const { data, error } = await supabase
    .from('job_files')
    .select('*')
    .eq('id', fileId)
    .single();
  
  if (error) throw error;
  return mapJobFile(data);
}

export async function getJobEvents(jobId: string) {
  const { data, error } = await supabase
    .from('print_events')
    .select('*')
    .eq('job_id', jobId)
    .order('created_at', { ascending: true });
  
  if (error) throw error;
  return data || [];
}

export async function createJobWithFiles(jobData: any, filesData: any[]) {
  const now = new Date().toISOString();
  const jobId = crypto.randomUUID();
  const fileIds = filesData.map(() => crypto.randomUUID());

  const normalizedJobData = {
    token: jobData.token,
    status: jobData.status ?? 'pending_payment',
    customer_user_id: jobData.customer_user_id ?? jobData.customerUserId ?? null,
    print_type: jobData.print_type ?? jobData.printType,
    copies: jobData.copies,
    page_range: jobData.page_range ?? jobData.pageRange ?? null,
    paper_size: jobData.paper_size ?? jobData.paperSize,
    layout: jobData.layout,
    pages_per_sheet: jobData.pages_per_sheet ?? jobData.pagesPerSheet,
    margins: jobData.margins,
    scale: jobData.scale,
    duplex: jobData.duplex ?? 'simplex',
    page_count: jobData.page_count ?? jobData.pageCount,
    price_paise: jobData.price_paise ?? jobData.pricePaise,
    needs_conversion: jobData.needs_conversion ?? jobData.needsConversion,
    queue_position: jobData.queue_position ?? jobData.queuePosition,
    delivery_method: jobData.delivery_method ?? jobData.deliveryMethod ?? 'pickup',
    customer_name: jobData.customer_name ?? jobData.customerName ?? null,
    customer_phone: jobData.customer_phone ?? jobData.customerPhone ?? null,
    delivery_address: jobData.delivery_address ?? jobData.deliveryAddress ?? null,
    delivery_pincode: jobData.delivery_pincode ?? jobData.deliveryPincode ?? null,
    delivery_area: jobData.delivery_area ?? jobData.deliveryArea ?? null,
    delivery_fee_paise: jobData.delivery_fee_paise ?? jobData.deliveryFeePaise ?? 0,
    delivery_latitude: jobData.delivery_latitude ?? jobData.deliveryLatitude ?? null,
    delivery_longitude: jobData.delivery_longitude ?? jobData.deliveryLongitude ?? null,
    delivery_accuracy_meters: jobData.delivery_accuracy_meters ?? jobData.deliveryAccuracyMeters ?? null,
    delivery_location_captured_at: jobData.delivery_location_captured_at ?? jobData.deliveryLocationCapturedAt ?? null,
    has_spiral_binding: jobData.has_spiral_binding ?? jobData.hasSpiralBinding ?? false,
    has_cover_file: jobData.has_cover_file ?? jobData.hasCoverFile ?? false,
    has_bond_paper: jobData.has_bond_paper ?? jobData.hasBondPaper ?? false,
    custom_note: jobData.custom_note ?? jobData.customNote ?? null,
  };

  const { error: jobError } = await supabase
    .from('jobs')
    .insert([{ id: jobId, ...normalizedJobData, created_at: now, updated_at: now }]);
  if (jobError) throw jobError;

  const fileRows = filesData.map((fd, i) => ({
    id: fileIds[i],
    job_id: jobId,
    original_name: fd.original_name ?? fd.originalName,
    stored_name: fd.stored_name ?? fd.storedName,
    mime_type: fd.mime_type ?? fd.mimeType,
    size_bytes: fd.size_bytes ?? fd.sizeBytes,
    file_kind: fd.file_kind ?? fd.fileKind,
    storage_path: fd.storage_path ?? fd.storagePath,
    // Offset each file's created_at by i ms so multi-file batches (which all
    // share the same wall-clock "now") still sort by insertion order via
    // `ORDER BY created_at ASC, id ASC` — file ids are random UUIDs, so id
    // alone can't be relied on as a tiebreaker across a shared timestamp.
    created_at: new Date(Date.parse(now) + i).toISOString(),
    settings_json: (fd.settings ?? fd.settingsOverride) ? JSON.stringify(fd.settings ?? fd.settingsOverride) : null,
  }));
  const { error: fileError } = await supabase.from('job_files').insert(fileRows);
  if (fileError) throw fileError;

  const firstKind = fileRows[0]?.file_kind;
  await supabase.from('print_events').insert([{
    id: crypto.randomUUID(),
    job_id: jobId,
    event_type: 'created',
    message: firstKind === 'document'
      ? 'Document upload needs conversion before printing.'
      : 'Customer submitted job.',
    created_at: now,
  }]);

  return { jobId, fileIds };
}

export async function getJobFilesByJob(jobId: string): Promise<JobFile[]> {
  const { data, error } = await supabase
    .from('job_files')
    .select('*')
    .eq('job_id', jobId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw error;
  return (data || []).map(mapJobFile);
}

export async function createJob(jobData: any, fileData: any) {
  const { jobId, fileIds } = await createJobWithFiles(jobData, [fileData]);
  return { jobId, fileId: fileIds[0] };
}

export async function updateJobStatus(id: string, status: string, targetPrinter?: string) {
  const now = new Date().toISOString();
  const updates: any = { status, updated_at: now };
  
  if (status === 'paid') updates.paid_at = now;
  if (status === 'printed') updates.printed_at = now;
  if (targetPrinter) updates.target_printer = targetPrinter;
  
  let { error } = await supabase
    .from('jobs')
    .update(updates)
    .eq('id', id);

  // If the migration hasn't been run yet on a live DB, retry without target_printer.
  if (error && targetPrinter && /target_printer/i.test(error.message ?? '')) {
    delete updates.target_printer;
    ({ error } = await supabase.from('jobs').update(updates).eq('id', id));
  }
  
  if (error) throw error;
  
  // Insert print event
  await supabase
    .from('print_events')
    .insert([{
      id: crypto.randomUUID(),
      job_id: id,
      event_type: status,
      message: `Admin set status to ${status}.`,
      created_at: now
    }]);
}

export async function updateDeliveryStatus(
  id: string,
  deliveryStatus: 'packed' | 'picked_up' | 'out_for_delivery' | 'delivered',
  deliveryPersonId?: string
): Promise<void> {
  const now = new Date().toISOString();
  const update: Record<string, unknown> = { delivery_status: deliveryStatus, updated_at: now };
  if (deliveryPersonId) update.delivery_person_id = deliveryPersonId;
  const { error } = await supabase
    .from('jobs')
    .update(update)
    .eq('id', id);
  if (error) throw error;

  await supabase
    .from('print_events')
    .insert([{ id: crypto.randomUUID(), job_id: id, event_type: deliveryStatus, message: `Delivery status set to ${deliveryStatus}.`, created_at: now }]);
}

export async function reportJobIssue(token: string, note: string): Promise<void> {
  const { data: job, error: selError } = await supabase
    .from('jobs')
    .select('id')
    .eq('token', token)
    .single();
  if (selError || !job) throw new Error('Job not found');

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('jobs')
    .update({ issue_reported_at: now, issue_note: note, issue_resolved_at: null, updated_at: now })
    .eq('id', job.id);
  if (error) throw error;

  await supabase
    .from('print_events')
    .insert([{ id: crypto.randomUUID(), job_id: job.id, event_type: 'customer_report', message: note, created_at: now }]);
}

export async function resolveJobIssue(id: string): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('jobs')
    .update({ issue_resolved_at: now, updated_at: now })
    .eq('id', id);
  if (error) throw error;

  await supabase
    .from('print_events')
    .insert([{ id: crypto.randomUUID(), job_id: id, event_type: 'issue_resolved', message: 'Staff resolved the reported issue.', created_at: now }]);
}

// Payment is tracked independently of print-progress status — a job can be
// released/printed before it's paid (pay-at-counter-after-print flow), so
// marking paid only ever touches paid_at, never the status column.
export async function markJobPaid(
  id: string,
  via: 'online' | 'counter' = 'counter',
  paymentId?: string
): Promise<{ paidAt: string }> {
  const now = new Date().toISOString();
  // Atomic first-writer-wins: only claim paid_at when it is still null, then
  // read back whether THIS call won. Prevents webhook-vs-counter races from
  // overwriting each other's paid_via / payment id.
  const { data: claimed, error } = await supabase
    .from('jobs')
    .update({ paid_at: now, paid_via: via, razorpay_payment_id: paymentId ?? null, updated_at: now })
    .eq('id', id)
    .is('paid_at', null)
    .select('paid_at')
    .maybeSingle();
  if (error) throw error;

  if (!claimed) {
    // Lost the race — someone else marked it first; report their timestamp.
    const { data: existing, error: selError } = await supabase
      .from('jobs')
      .select('paid_at')
      .eq('id', id)
      .single();
    if (selError) throw selError;
    if (!existing?.paid_at) throw new Error(`markJobPaid: job ${id} not found`);
    return { paidAt: String(existing.paid_at) };
  }

  await supabase
    .from('print_events')
    .insert([{ id: crypto.randomUUID(), job_id: id, event_type: 'paid', message: `Marked as paid (${via}).`, created_at: now }]);

  return { paidAt: String(claimed.paid_at) };
}

// Records the outcome of a Razorpay refund attempt for a job.
export async function markJobRefunded(
  id: string,
  refundStatus: 'processing' | 'refunded' | 'failed'
): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('jobs')
    .update({ refund_status: refundStatus, refunded_at: refundStatus === 'refunded' ? now : null, updated_at: now })
    .eq('id', id);
  if (error) throw error;
}

export async function updateJobSettings(id: string, settings: {
  printType: string;
  copies: number;
  pageRange: string | null;
  paperSize: string;
  layout: string;
  pagesPerSheet: number;
  margins: string;
  scale: string;
  duplex: string;
  pricePaise: number;
  hasSpiralBinding?: boolean;
  hasCoverFile?: boolean;
  spiralBindingQty?: number;
  coverFileQty?: number;
  updatedAt: string;
}) {
  const { error } = await supabase
    .from('jobs')
    .update({
      print_type: settings.printType,
      copies: settings.copies,
      page_range: settings.pageRange,
      paper_size: settings.paperSize,
      layout: settings.layout,
      pages_per_sheet: settings.pagesPerSheet,
      margins: settings.margins,
      scale: settings.scale,
      duplex: settings.duplex,
      price_paise: settings.pricePaise,
      has_spiral_binding: settings.hasSpiralBinding ?? false,
      has_cover_file: settings.hasCoverFile ?? false,
      spiral_binding_qty: settings.spiralBindingQty ?? 1,
      cover_file_qty: settings.coverFileQty ?? 1,
      updated_at: settings.updatedAt
    })
    .eq('id', id);
  
  if (error) throw error;
  
  // Insert print event
  await supabase
    .from('print_events')
    .insert([{
      id: crypto.randomUUID(),
      job_id: id,
      event_type: 'settings',
      message: `Admin updated print settings.`,
    }]);
}

const PRICING_DEFAULTS: PricingConfig = {
  bwPerPagePaise: SEED_BW_PER_PAGE_PAISE,
  colorPerPagePaise: SEED_COLOR_PER_PAGE_PAISE,
  photoPrintPaise: SEED_PHOTO_PRINT_PAISE,
  paperSizePrices: { ...DEFAULT_PAPER_SIZE_PRICES },
  enableColor: true,
  enableA3: true,
  enableSpiralBinding: true,
  enableCoverFile: false,
  enableBondPaper: false,
  duplexBwPerPagePaise: 100,
  spiralBindingPerPagePaise: 150,
  coverFilePaise: 1000,
  bondPaperPerPagePaise: 100,
  spiralBindingSlab1Paise: 2000,
  spiralBindingSlab2Paise: 2500,
  spiralBindingSlab3Paise: 3000,
  spiralBindingSlab4Paise: 4000,
  spiralBindingSlab5Paise: 5000,
  enableQueueExpiry: true,
  expiryMinutes: 1440,
  deliveryFeePaise: 0,
  freeDeliveryThresholdPaise: 20000,
  serviceArea: { enabled: false },
  acceptingOrders: true,
  orderOpenTime: "09:00",
  orderCloseTime: "13:00",
  orderOpenTime2: "16:30",
  orderCloseTime2: "20:30",
  orderDays: "1,2,3,4,5,6",
  deliveryOpenTime: "18:00",
  deliveryCloseTime: "20:30",
  deliveryDays: "1,2,3,4,5,6",
  pausedUntil: null,
  pauseNote: null,
  forcedOpenUntil: null,
};

export async function getPricing(): Promise<PricingConfig> {
  const { data, error } = await supabase
    .from('pricing_config')
    .select('*')
    .eq('id', 1)
    .single();

  // PGRST116 = no rows — return defaults so the app works even if not seeded
  if (error) {
    if ((error as any).code === 'PGRST116') return PRICING_DEFAULTS;
    throw error;
  }

  return {
    bwPerPagePaise: data.bw_per_page_paise ?? PRICING_DEFAULTS.bwPerPagePaise,
    colorPerPagePaise: data.color_per_page_paise ?? PRICING_DEFAULTS.colorPerPagePaise,
    photoPrintPaise: data.photo_print_paise ?? PRICING_DEFAULTS.photoPrintPaise,
    paperSizePrices: parsePaperSizePrices(data.paper_size_prices),
    enableColor: data.enable_color == null ? PRICING_DEFAULTS.enableColor : Boolean(data.enable_color),
    enableA3: data.enable_a3 == null ? PRICING_DEFAULTS.enableA3 : Boolean(data.enable_a3),
    enableSpiralBinding: data.enable_spiral_binding == null ? PRICING_DEFAULTS.enableSpiralBinding : Boolean(data.enable_spiral_binding),
    enableCoverFile: data.enable_cover_file == null ? PRICING_DEFAULTS.enableCoverFile : Boolean(data.enable_cover_file),
    enableBondPaper: data.enable_bond_paper == null ? PRICING_DEFAULTS.enableBondPaper : Boolean(data.enable_bond_paper),
    duplexBwPerPagePaise: data.duplex_bw_per_page_paise ?? PRICING_DEFAULTS.duplexBwPerPagePaise,
    spiralBindingPerPagePaise: data.spiral_binding_per_page_paise ?? PRICING_DEFAULTS.spiralBindingPerPagePaise,
    coverFilePaise: data.cover_file_paise ?? PRICING_DEFAULTS.coverFilePaise,
    bondPaperPerPagePaise: data.bond_paper_per_page_paise ?? PRICING_DEFAULTS.bondPaperPerPagePaise,
    spiralBindingSlab1Paise: data.spiral_binding_slab1_paise ?? PRICING_DEFAULTS.spiralBindingSlab1Paise,
    spiralBindingSlab2Paise: data.spiral_binding_slab2_paise ?? PRICING_DEFAULTS.spiralBindingSlab2Paise,
    spiralBindingSlab3Paise: data.spiral_binding_slab3_paise ?? PRICING_DEFAULTS.spiralBindingSlab3Paise,
    spiralBindingSlab4Paise: data.spiral_binding_slab4_paise ?? PRICING_DEFAULTS.spiralBindingSlab4Paise,
    spiralBindingSlab5Paise: data.spiral_binding_slab5_paise ?? PRICING_DEFAULTS.spiralBindingSlab5Paise,
    enableQueueExpiry: data.enable_queue_expiry == null ? PRICING_DEFAULTS.enableQueueExpiry : Boolean(data.enable_queue_expiry),
    expiryMinutes: data.expiry_minutes ?? PRICING_DEFAULTS.expiryMinutes,
    deliveryFeePaise: data.delivery_fee_paise ?? PRICING_DEFAULTS.deliveryFeePaise,
    freeDeliveryThresholdPaise: data.free_delivery_threshold_paise ?? PRICING_DEFAULTS.freeDeliveryThresholdPaise,
    serviceArea: typeof data.service_area_config === 'string'
      ? (() => { try { return JSON.parse(data.service_area_config); } catch { return { enabled: false }; } })()
      : (data.service_area_config ?? { enabled: false }),
    acceptingOrders: data.accepting_orders == null ? true : Boolean(data.accepting_orders),
    orderOpenTime: data.order_open_time ?? null,
    orderCloseTime: data.order_close_time ?? null,
    orderOpenTime2: data.order_open_time2 ?? null,
    orderCloseTime2: data.order_close_time2 ?? null,
    orderDays: data.order_days ?? PRICING_DEFAULTS.orderDays,
    deliveryOpenTime: data.delivery_open_time ?? PRICING_DEFAULTS.deliveryOpenTime,
    deliveryCloseTime: data.delivery_close_time ?? PRICING_DEFAULTS.deliveryCloseTime,
    deliveryDays: data.delivery_days ?? PRICING_DEFAULTS.deliveryDays,
    pausedUntil: data.paused_until ?? null,
    pauseNote: data.pause_note ?? null,
    forcedOpenUntil: data.forced_open_until ?? null,
  };
}

export async function updatePricing(pricing: PricingConfig) {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('pricing_config')
    .update({
      bw_per_page_paise: pricing.bwPerPagePaise,
      color_per_page_paise: pricing.colorPerPagePaise,
      photo_print_paise: pricing.photoPrintPaise,
      paper_size_prices: pricing.paperSizePrices,
      enable_color: pricing.enableColor,
      enable_a3: pricing.enableA3,
      enable_spiral_binding: pricing.enableSpiralBinding,
      enable_cover_file: pricing.enableCoverFile,
      enable_bond_paper: pricing.enableBondPaper,
      duplex_bw_per_page_paise: pricing.duplexBwPerPagePaise,
      spiral_binding_per_page_paise: pricing.spiralBindingPerPagePaise,
      cover_file_paise: pricing.coverFilePaise,
      bond_paper_per_page_paise: pricing.bondPaperPerPagePaise,
      spiral_binding_slab1_paise: pricing.spiralBindingSlab1Paise,
      spiral_binding_slab2_paise: pricing.spiralBindingSlab2Paise,
      spiral_binding_slab3_paise: pricing.spiralBindingSlab3Paise,
      spiral_binding_slab4_paise: pricing.spiralBindingSlab4Paise,
      spiral_binding_slab5_paise: pricing.spiralBindingSlab5Paise,
      enable_queue_expiry: pricing.enableQueueExpiry,
      expiry_minutes: pricing.expiryMinutes,
      delivery_fee_paise: pricing.deliveryFeePaise,
      free_delivery_threshold_paise: pricing.freeDeliveryThresholdPaise,
      service_area_config: JSON.stringify(pricing.serviceArea ?? { enabled: false }),
      accepting_orders: pricing.acceptingOrders,
      order_open_time: pricing.orderOpenTime,
      order_close_time: pricing.orderCloseTime,
      order_open_time2: pricing.orderOpenTime2,
      order_close_time2: pricing.orderCloseTime2,
      order_days: pricing.orderDays,
      delivery_open_time: pricing.deliveryOpenTime,
      delivery_close_time: pricing.deliveryCloseTime,
      delivery_days: pricing.deliveryDays,
      paused_until: pricing.pausedUntil,
      pause_note: pricing.pauseNote,
      forced_open_until: pricing.forcedOpenUntil,
      updated_at: now
    })
    .eq('id', 1);

  if (error) throw error;
}

const RETENTION_DEFAULTS: RetentionConfig = {
  enableCartAbandon: true,
  cartAbandonMinutes: CART_ABANDON_MINUTES,
  enableFileRetention: true,
  fileRetentionDays: FILE_RETENTION_DAYS,
  enableStrayFileRetention: true,
  strayFileRetentionHours: STRAY_FILE_RETENTION_HOURS,
  enableLoginEventRetention: true,
  loginEventRetentionDays: LOGIN_EVENT_RETENTION_DAYS,
  autoDeleteCompleted: true,
  completedTimeMinutes: 1,
  autoDeletePending: true,
  pendingTimeHours: 3,
  enableStorageCleanup: true,
  storageLimitPercent: 90,
  midnightCleanupEnabled: true,
  midnightCleanupTime: '00:00',
};

export async function getRetentionConfig(): Promise<RetentionConfig> {
  const { data, error } = await supabase
    .from('retention_config')
    .select('*')
    .eq('id', 1)
    .single();

  if (error) {
    const code = (error as any).code;
    if (code === 'PGRST116' || code === 'PGRST205' || code === '42P01') return RETENTION_DEFAULTS;
    throw error;
  }

  return {
    enableCartAbandon: data.enable_cart_abandon == null ? RETENTION_DEFAULTS.enableCartAbandon : Boolean(data.enable_cart_abandon),
    cartAbandonMinutes: data.cart_abandon_minutes ?? RETENTION_DEFAULTS.cartAbandonMinutes,
    enableFileRetention: data.enable_file_retention == null ? RETENTION_DEFAULTS.enableFileRetention : Boolean(data.enable_file_retention),
    fileRetentionDays: data.file_retention_days ?? RETENTION_DEFAULTS.fileRetentionDays,
    enableStrayFileRetention: data.enable_stray_file_retention == null ? RETENTION_DEFAULTS.enableStrayFileRetention : Boolean(data.enable_stray_file_retention),
    strayFileRetentionHours: data.stray_file_retention_hours ?? RETENTION_DEFAULTS.strayFileRetentionHours,
    enableLoginEventRetention: data.enable_login_event_retention == null ? RETENTION_DEFAULTS.enableLoginEventRetention : Boolean(data.enable_login_event_retention),
    loginEventRetentionDays: data.login_event_retention_days ?? RETENTION_DEFAULTS.loginEventRetentionDays,
    autoDeleteCompleted: data.auto_delete_completed == null ? RETENTION_DEFAULTS.autoDeleteCompleted : Boolean(data.auto_delete_completed),
    completedTimeMinutes: data.completed_time_minutes ?? RETENTION_DEFAULTS.completedTimeMinutes,
    autoDeletePending: data.auto_delete_pending == null ? RETENTION_DEFAULTS.autoDeletePending : Boolean(data.auto_delete_pending),
    pendingTimeHours: data.pending_time_hours ?? RETENTION_DEFAULTS.pendingTimeHours,
    enableStorageCleanup: data.enable_storage_cleanup == null ? RETENTION_DEFAULTS.enableStorageCleanup : Boolean(data.enable_storage_cleanup),
    storageLimitPercent: data.storage_limit_percent ?? RETENTION_DEFAULTS.storageLimitPercent,
    midnightCleanupEnabled: data.midnight_cleanup_enabled == null ? RETENTION_DEFAULTS.midnightCleanupEnabled : Boolean(data.midnight_cleanup_enabled),
    midnightCleanupTime: data.midnight_cleanup_time || RETENTION_DEFAULTS.midnightCleanupTime,
  };
}

export async function updateRetentionConfig(config: RetentionConfig): Promise<void> {
  const payload: Record<string, unknown> = {
    id: 1,
    enable_cart_abandon: config.enableCartAbandon,
    cart_abandon_minutes: config.cartAbandonMinutes,
    enable_file_retention: config.enableFileRetention,
    file_retention_days: config.fileRetentionDays,
    enable_stray_file_retention: config.enableStrayFileRetention,
    stray_file_retention_hours: config.strayFileRetentionHours,
    enable_login_event_retention: config.enableLoginEventRetention,
    loginEventRetentionDays: undefined,
  };
  delete payload.loginEventRetentionDays;
  payload.login_event_retention_days = config.loginEventRetentionDays;
  payload.auto_delete_completed = config.autoDeleteCompleted ?? true;
  payload.completed_time_minutes = config.completedTimeMinutes ?? 1;
  payload.auto_delete_pending = config.autoDeletePending ?? true;
  payload.pending_time_hours = config.pendingTimeHours ?? 3;
  payload.enable_storage_cleanup = config.enableStorageCleanup ?? true;
  payload.storage_limit_percent = config.storageLimitPercent ?? 90;
  payload.midnight_cleanup_enabled = config.midnightCleanupEnabled ?? true;
  payload.midnight_cleanup_time = config.midnightCleanupTime || '00:00';
  payload.updated_at = new Date().toISOString();

  let { error } = await supabase.from('retention_config').upsert(payload);
  if (error && /auto_delete_completed|storage_limit_percent|midnight_cleanup_enabled|midnight_cleanup_time/i.test(error.message ?? '')) {
    for (const k of [
      'auto_delete_completed',
      'completed_time_minutes',
      'auto_delete_pending',
      'pending_time_hours',
      'enable_storage_cleanup',
      'storage_limit_percent',
      'midnight_cleanup_enabled',
      'midnight_cleanup_time',
    ]) {
      delete payload[k];
    }
    ({ error } = await supabase.from('retention_config').upsert(payload));
  }
  if (error) throw error;
}

export async function getAgentConfig() {
  const { data, error } = await supabase
    .from('agent_config')
    .select('printer_name, bw_printer_name, color_printer_name, config_version')
    .eq('id', 1)
    .single();

  if (error) return { printerName: 'Microsoft Print to PDF', bwPrinterName: '', colorPrinterName: '', configVersion: 0 };
  return {
    printerName: data.printer_name,
    bwPrinterName: data.bw_printer_name || data.printer_name,
    colorPrinterName: data.color_printer_name || data.printer_name,
    configVersion: data.config_version
  };
}

export async function updateAgentConfig(printers: { bwPrinterName?: string; colorPrinterName?: string }) {
  const now = new Date().toISOString();
  const current = await getAgentConfig();
  const bwPrinterName = printers.bwPrinterName ?? current.bwPrinterName ?? '';
  const colorPrinterName = printers.colorPrinterName ?? current.colorPrinterName ?? '';
  const { error } = await supabase
    .from('agent_config')
    .update({
      bw_printer_name: bwPrinterName,
      color_printer_name: colorPrinterName,
      printer_name: bwPrinterName || colorPrinterName,
      config_version: Number(current.configVersion ?? 0) + 1,
      updated_at: now
    })
    .eq('id', 1);

  if (error) throw error;
}

export async function getAgentUpdateState(): Promise<AgentUpdateState> {
  const { data, error } = await supabase
    .from('agent_config')
    .select('agent_version, agent_healthy_at, update_target_version, update_status, update_message, update_started_at')
    .eq('id', 1)
    .single();

  // PGRST116 = "no rows" from .single(), which just means the config row has not
  // been seeded yet. Any other error (missing column, RLS denial) is real: throw,
  // so callers never mistake a broken query for "no update has happened".
  if (error && error.code !== 'PGRST116') throw error;
  const row = error ? null : data;

  const { data: events, error: eventsError } = await supabase
    .from('agent_update_events')
    .select('from_version, to_version, status, message, created_at')
    .order('id', { ascending: false })
    .limit(1);
  if (eventsError) throw eventsError;
  const event = events?.[0];

  return {
    agentVersion: row?.agent_version ?? null,
    agentHealthyAt: row?.agent_healthy_at ?? null,
    updateTargetVersion: row?.update_target_version ?? null,
    updateStatus: row?.update_status ?? null,
    updateMessage: row?.update_message ?? null,
    updateStartedAt: row?.update_started_at ?? null,
    lastEvent: event
      ? {
          fromVersion: event.from_version ?? null,
          toVersion: event.to_version ?? null,
          status: event.status as string,
          message: event.message ?? null,
          createdAt: event.created_at as string
        }
      : null
  };
}

export async function requestAgentUpdate(targetVersion: string): Promise<void> {
  const now = new Date().toISOString();
  const current = await getAgentConfig();
  const { error } = await supabase
    .from('agent_config')
    .update({
      update_target_version: targetVersion,
      update_status: 'requested',
      update_message: null,
      update_started_at: now,
      config_version: Number(current.configVersion ?? 0) + 1,
      updated_at: now
    })
    .eq('id', 1);

  if (error) throw error;
}

export async function replaceAgentPrinters(printers: Array<Omit<PrinterOption, 'seenAt'>>) {
  const now = new Date().toISOString();

  // Upsert (not delete-all) so multiple agents sharing this DB don't wipe each
  // other's printers — the admin sees the union of all live machines.
  if (printers.length > 0) {
    const { error } = await supabase
      .from('agent_printers')
      .upsert(
        printers.map(p => ({
          name: p.name,
          driver_name: p.driverName,
          port_name: p.portName,
          is_default: p.isDefault ? 1 : 0,
          can_duplex: p.canDuplex ? 1 : 0,
          seen_at: now
        })),
        { onConflict: 'name' }
      );

    if (error) throw error;
  }

  // Drop printers no agent has reported for 5 min (machine offline / removed).
  const cutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  await supabase.from('agent_printers').delete().lt('seen_at', cutoff);
}

export async function getAgentPrinters(): Promise<PrinterOption[]> {
  // Hide printers no agent has reported recently (stale machine).
  const cutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('agent_printers')
    .select('*')
    .gte('seen_at', cutoff)
    .order('is_default', { ascending: false })
    .order('name');

  if (error) throw error;
  
  return (data || []).map(row => ({
    name: String(row.name),
    driverName: String(row.driver_name),
    portName: String(row.port_name),
    isDefault: Boolean(row.is_default),
    canDuplex: Boolean(row.can_duplex),
    seenAt: String(row.seen_at)
  }));
}

export async function getAgentToken(rawToken: string) {
  const { data, error } = await supabase
    .from('agent_tokens')
    .select('token_hash');

  if (error) throw error;
  if (!data || data.length === 0) return null;

  const { verifyToken } = await import('./token-hash');
  for (const row of data) {
    if (verifyToken(rawToken, row.token_hash)) return row;
  }
  return null;
}

// Daily-reset serial: #1 is the first job created after UTC midnight, not a
// global ever-climbing ticket number. Matches the familiar shop-counter feel
// and keeps the number small/meaningful for staff and customers.
export async function nextQueuePosition(): Promise<number> {
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);

  const { data, error } = await supabase
    .from('jobs')
    .select('queue_position')
    .gte('created_at', todayStart.toISOString())
    .order('queue_position', { ascending: false })
    .limit(1)
    .single();

  if (error && error.code !== 'PGRST116') throw error;
  return data ? Number(data.queue_position) + 1 : 1;
}

export async function getJobSummary() {
  const { data: jobs, error: jobsError } = await supabase
    .from('jobs')
    .select('price_paise, status');
  
  if (jobsError) throw jobsError;
  
  const totalPaise = jobs?.reduce((sum, j) => sum + Number(j.price_paise), 0) || 0;
  const activeJobs = jobs?.filter(j => !['printed', 'cancelled', 'failed', 'expired'].includes(j.status)).length || 0;
  
  return { jobs: activeJobs, totalPaise };
}

export async function archiveJob(id: string) {
  const { error } = await supabase
    .from('jobs')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

export async function bulkArchiveJobs(ids: string[]) {
  const { error } = await supabase
    .from('jobs')
    .update({ archived_at: new Date().toISOString() })
    .in('id', ids);
  if (error) throw error;
}

export async function restoreAllArchivedJobs(): Promise<number> {
  const { data, error } = await supabase
    .from('jobs')
    .update({ archived_at: null })
    .not('archived_at', 'is', null)
    .select('id');
  if (error) throw error;
  return data?.length ?? 0;
}

export async function bulkDeleteJobs(ids: string[]) {
  const { error } = await supabase
    .from('jobs')
    .delete()
    .in('id', ids);
  if (error) throw error;
}

// IDs of jobs that are done (printed/cancelled/failed/expired) and created
// before `beforeIso` — the set eligible for a manual "clear old records"
// purge. Never includes jobs still in flight.
export async function getFinishedJobIdsBefore(beforeIso: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('jobs')
    .select('id')
    .in('status', ['printed', 'cancelled', 'failed', 'expired'])
    .lt('created_at', beforeIso);
  if (error) throw error;
  return (data || []).map((r) => String(r.id));
}

const PRINTING_LEASE_MINUTES = 10;

export async function cleanupOldJobs(): Promise<{ deleted: number; storagePaths: string[] }> {
  const retention = await getRetentionConfig();
  const pricing = await getPricing();
  const expiryMinutes = pricing.expiryMinutes > 0 ? pricing.expiryMinutes : retention.cartAbandonMinutes;
  const abandonedCutoff = new Date(Date.now() - expiryMinutes * 60000).toISOString();
  const leaseCutoff = new Date(Date.now() - PRINTING_LEASE_MINUTES * 60000).toISOString();
  const fileRetentionCutoff = new Date(Date.now() - retention.fileRetentionDays * 24 * 60 * 60000).toISOString();
  const now = new Date().toISOString();

  // Reset stale "printing" leases — agent crashed before completing.
  await supabase
    .from('jobs')
    .update({ status: 'approved', updated_at: now })
    .eq('status', 'printing')
    .lt('updated_at', leaseCutoff);

  const storagePaths: string[] = [];
  let expiredCount = 0;

  // 1) Abandoned unpaid carts: only expire & purge when enableQueueExpiry and enableCartAbandon are ON.
  if (pricing.enableQueueExpiry !== false && retention.enableCartAbandon !== false) {
    const { data: expired, error: expErr } = await supabase
      .from('jobs')
      .select('id')
      .eq('status', 'pending_payment')
      .lt('created_at', abandonedCutoff)
      .is('paid_at', null);
    if (expErr) throw expErr;
    const abandonedIds = (expired || []).map((r) => String(r.id));
    expiredCount = abandonedIds.length;

    for (const idBatch of chunk(abandonedIds, 200)) {
      const { error: expireErr } = await supabase
        .from('jobs')
        .update({ status: 'expired', updated_at: now })
        .in('id', idBatch)
        .eq('status', 'pending_payment')
        .is('paid_at', null);
      if (expireErr) throw expireErr;

      const { data: actuallyExpired, error: reErr } = await supabase
        .from('jobs')
        .select('id')
        .in('id', idBatch)
        .eq('status', 'expired')
        .is('paid_at', null);
      if (reErr) throw reErr;
      const expiredIds = (actuallyExpired || []).map((r) => String(r.id));
      if (expiredIds.length === 0) continue;

      const { data: files, error: fileErr } = await supabase
        .from('job_files')
        .select('id, storage_path')
        .in('job_id', expiredIds)
        .is('purged_at', null)
        .neq('storage_path', '');
      if (fileErr) throw fileErr;
      const batchFiles = files || [];
      storagePaths.push(...batchFiles.map((f) => String(f.storage_path)));

      if (batchFiles.length > 0) {
        const { error: purgeErr } = await supabase
          .from('job_files')
          .update({ storage_path: '', purged_at: now })
          .in('id', batchFiles.map((f) => String(f.id)));
        if (purgeErr) throw purgeErr;
      }
    }
  }

  // 2) Privacy purge: finished orders older than FILE_RETENTION_DAYS lose their file bytes when enabled.
  if (retention.enableFileRetention !== false) {
    const { data: finishedRaw, error: finErr } = await supabase
      .from('jobs')
      .select('id, delivery_method, status, delivery_status, created_at')
      .in('status', ['printed', 'cancelled', 'failed'])
      .lt('created_at', fileRetentionCutoff);
    if (finErr) throw finErr;
    const finishedIds = (finishedRaw || [])
      .filter((r) => !(r.delivery_method === 'delivery' && r.status === 'printed' && r.delivery_status !== 'delivered'))
      .map((r) => String(r.id));

    if (finishedIds.length > 0) {
      const purgeFiles: Array<{ id: unknown; storage_path: unknown }> = [];
      for (const idBatch of chunk(finishedIds, 200)) {
        const { data: batchFiles, error: purgeFileErr } = await supabase
          .from('job_files')
          .select('id, storage_path')
          .in('job_id', idBatch)
          .is('purged_at', null)
          .neq('storage_path', '');
        if (purgeFileErr) throw purgeFileErr;
        purgeFiles.push(...(batchFiles || []));
      }

      if (purgeFiles.length > 0) {
        storagePaths.push(...purgeFiles.map((f) => String(f.storage_path)));
        const purgeIds = purgeFiles.map((f) => String(f.id));
        for (const idBatch of chunk(purgeIds, 200)) {
          const { error: updateErr } = await supabase
            .from('job_files')
            .update({ storage_path: '', purged_at: now })
            .in('id', idBatch);
          if (updateErr) throw updateErr;
        }
      }
    }
  }

  // Auth audit log retention — independent of order-history retention.
  if (retention.enableLoginEventRetention !== false) {
    const loginEventCutoff = new Date(Date.now() - retention.loginEventRetentionDays * 24 * 60 * 60000).toISOString();
    try {
      const { error: loginPurgeErr } = await supabase
        .from('admin_login_events')
        .delete()
        .lt('logged_at', loginEventCutoff);
      if (loginPurgeErr) throw loginPurgeErr;
    } catch (error) {
      console.error('login-event purge failed:', error);
    }
  }

  return { deleted: expiredCount, storagePaths };
}

export async function logCleanupRun(counts: {
  deletedJobs: number;
  jobFilesRemoved: number;
  strayFilesRemoved: number;
}): Promise<void> {
  const { error } = await supabase.from('cleanup_events').insert({
    deleted_jobs: counts.deletedJobs,
    job_files_removed: counts.jobFilesRemoved,
    stray_files_removed: counts.strayFilesRemoved,
  });
  if (error) {
    const code = (error as any).code;
    if (code === 'PGRST205' || code === '42P01') {
      console.warn('cleanup_events table missing (migration not applied yet), skipping log');
      return;
    }
    throw error;
  }
}

export async function getLatestCleanupEvent(): Promise<{
  ranAt: string;
  deletedJobs: number;
  jobFilesRemoved: number;
  strayFilesRemoved: number;
} | null> {
  const { data, error } = await supabase
    .from('cleanup_events')
    .select('ran_at, deleted_jobs, job_files_removed, stray_files_removed')
    .order('ran_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    const code = (error as any).code;
    if (code === 'PGRST205' || code === '42P01') return null;
    throw error;
  }
  if (!data) return null;

  return {
    ranAt: data.ran_at,
    deletedJobs: data.deleted_jobs,
    jobFilesRemoved: data.job_files_removed,
    strayFilesRemoved: data.stray_files_removed,
  };
}

export async function filterActiveStoragePaths(paths: string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const active = new Set<string>();

  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    const { data, error } = await supabase
      .from('job_files')
      .select('storage_path')
      .in('storage_path', chunk);
    if (error) throw error;
    for (const row of data || []) {
      active.add(row.storage_path);
    }
  }
  return active;
}

export async function queueReprint(id: string) {
  const now = new Date().toISOString();
  
  const { error: jobError } = await supabase
    .from('jobs')
    .update({ status: 'approved', updated_at: now })
    .eq('id', id);
  
  if (jobError) throw jobError;
  
  const { error: eventError } = await supabase
    .from('print_events')
    .insert([{
      id: crypto.randomUUID(),
      job_id: id,
      event_type: 'reprint',
      message: 'Admin queued reprint.',
      created_at: now
    }]);
  
  if (eventError) throw eventError;
}

export async function getJobsNeedingConversion(): Promise<Job[]> {
  const { data, error } = await supabase
    .from('jobs')
    .select('*')
    .eq('needs_conversion', 1)
    .order('created_at', { ascending: true });

  if (error) throw error;
  return (data || []).map((row) => mapJob(row));
}

export async function markJobConverted(
  jobId: string,
  fileId: string,
  file: { storedName: string; storagePath: string; sizeBytes: number; pageCount: number; pricePaise: number }
): Promise<void> {
  const now = new Date().toISOString();

  const { error: fileErr } = await supabase
    .from('job_files')
    .update({
      stored_name: file.storedName,
      storage_path: file.storagePath,
      size_bytes: file.sizeBytes,
      mime_type: 'application/pdf',
      file_kind: 'pdf'
    })
    .eq('id', fileId);
  if (fileErr) throw fileErr;

  const { error: jobErr } = await supabase
    .from('jobs')
    .update({ needs_conversion: 0, page_count: file.pageCount, price_paise: file.pricePaise, updated_at: now })
    .eq('id', jobId);
  if (jobErr) throw jobErr;

  await supabase.from('print_events').insert([{
    id: crypto.randomUUID(),
    job_id: jobId,
    event_type: 'converted',
    message: 'Document converted to PDF.',
    created_at: now
  }]);
}

export async function updateJobStatusByAgent(id: string, status: string, message?: string) {
  const now = new Date().toISOString();
  const updates: any = { status, updated_at: now };
  
  if (status === 'printed') updates.printed_at = now;
  
  const { error: jobError } = await supabase
    .from('jobs')
    .update(updates)
    .eq('id', id)
    .in('status', ['approved', 'printing']);
  
  if (jobError) throw jobError;
  
  const { error: eventError } = await supabase
    .from('print_events')
    .insert([{
      id: crypto.randomUUID(),
      job_id: id,
      event_type: status,
      message: message ?? '',
      created_at: now
    }]);
  
  if (eventError) throw eventError;
}

// ─── Analytics / Accounts ────────────────────────────────────────────────────

import type { DailyJobSummary, AccountsSummary } from './types';

/**
 * Returns per-day aggregates for jobs created between `from` and `to` (inclusive, YYYY-MM-DD strings).
 * Aggregation happens in JavaScript over the raw rows — no custom SQL view needed.
 */
export async function getDailyAnalytics(from: string, to: string): Promise<DailyJobSummary[]> {
  // Use the date boundaries directly as ISO timestamps so Supabase can use its index.
  const fromTs = `${from}T00:00:00.000Z`;
  const toTs   = `${to}T23:59:59.999Z`;

  const { data, error } = await supabase
    .from('jobs')
    .select('created_at, status, print_type, paper_size, page_count, price_paise, paid_at')
    .gte('created_at', fromTs)
    .lte('created_at', toTs)
    .order('created_at', { ascending: true });

  if (error) throw error;

  const byDate: Record<string, DailyJobSummary> = {};

  for (const row of data || []) {
    const date = String(row.created_at).slice(0, 10); // "YYYY-MM-DD"
    if (!byDate[date]) {
      byDate[date] = {
        date,
        totalJobs: 0,
        totalRevenuePaise: 0,
        confirmedRevenuePaise: 0,
        bwJobs: 0,
        colorJobs: 0,
        photoJobs: 0,
        pagesTotal: 0,
        printedJobs: 0,
        cancelledJobs: 0,
        pendingJobs: 0,
      };
    }
    const d = byDate[date];
    const pricePaise = Number(row.price_paise) || 0;
    const pages      = Number(row.page_count)  || 0;
    const status     = String(row.status);
    const printType  = String(row.print_type);

    d.totalJobs++;
    d.totalRevenuePaise += pricePaise;
    d.pagesTotal += pages;

    if (row.paid_at) {
      d.confirmedRevenuePaise += pricePaise;
    }
    if (status === 'printed')   d.printedJobs++;
    if (status === 'cancelled') d.cancelledJobs++;
    if (status === 'pending_payment') d.pendingJobs++;

    // Photo is a paper size, not a print type — classify it first so photo
    // jobs aren't miscounted as bw/color.
    if (String(row.paper_size) === 'Photo') d.photoJobs++;
    else if (printType === 'color') d.colorJobs++;
    else d.bwJobs++;
  }

  // Return sorted by date ascending, filling no gaps (only days with jobs are returned).
  return Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Returns an aggregated summary for a single calendar day (defaults to today in UTC).
 */
export async function getAccountsSummary(date?: string): Promise<AccountsSummary> {
  const day = date ?? new Date().toISOString().slice(0, 10);
  const rows = await getDailyAnalytics(day, day);
  const d = rows[0];

  if (!d) {
    return {
      totalRevenuePaise: 0,
      confirmedRevenuePaise: 0,
      pendingRevenuePaise: 0,
      totalJobs: 0,
      printedJobs: 0,
      totalPages: 0,
      bwJobs: 0,
      colorJobs: 0,
      photoJobs: 0,
    };
  }

  return {
    totalRevenuePaise: d.totalRevenuePaise,
    confirmedRevenuePaise: d.confirmedRevenuePaise,
    pendingRevenuePaise: d.totalRevenuePaise - d.confirmedRevenuePaise,
    totalJobs: d.totalJobs,
    printedJobs: d.printedJobs,
    totalPages: d.pagesTotal,
    bwJobs: d.bwJobs,
    colorJobs: d.colorJobs,
    photoJobs: d.photoJobs,
  };
}

export type CleanupJobCandidate = {
  id: string;
  files: Array<{ id: string; storagePath: string; sizeBytes: number }>;
};

export async function getSmartCleanupCandidates(
  mode: 'completed' | 'pending' | 'oldest_pending' | 'midnight',
  cutoffIso?: string
): Promise<CleanupJobCandidate[]> {
  let query = supabase
    .from('jobs')
    .select('id, status, created_at, printed_at, file_deleted, job_files(id, storage_path, size_bytes)')
    .eq('file_deleted', false);

  if (mode === 'completed') {
    query = query.in('status', ['printed', 'completed']).lt('printed_at', cutoffIso!);
  } else if (mode === 'pending') {
    query = query.in('status', ['pending_payment', 'paid', 'pending']).lt('created_at', cutoffIso!).order('created_at', { ascending: true });
  } else if (mode === 'oldest_pending') {
    query = query.in('status', ['pending_payment', 'paid', 'pending']).order('created_at', { ascending: true }).limit(200);
  } else if (mode === 'midnight') {
    query = query.in('status', ['pending_payment', 'paid', 'pending', 'approved']).lt('created_at', cutoffIso!);
  }

  const { data, error } = await query;
  if (error) throw error;

  return (data ?? [])
    .map((row: any) => ({
      id: String(row.id),
      files: ((row.job_files as any[]) ?? [])
        .filter((f) => Boolean(f?.storage_path))
        .map((f) => ({
          id: String(f.id),
          storagePath: String(f.storage_path),
          sizeBytes: Number(f.size_bytes) || 0,
        })),
    }))
    .filter((j) => j.files.length > 0);
}

export async function markJobFilesAutoDeleted(jobId: string, reason: string): Promise<void> {
  const now = new Date().toISOString();
  await supabase.from('job_files').update({ storage_path: '' }).eq('job_id', jobId);
  const { error } = await supabase
    .from('jobs')
    .update({ file_deleted: true, deleted_reason: reason, updated_at: now })
    .eq('id', jobId);
  if (error && !/file_deleted|deleted_reason/i.test(error.message ?? '')) {
    throw error;
  }
}

export async function pingDatabase(): Promise<void> {
  const { error } = await supabase.from('jobs').select('id').limit(1);
  if (error) throw error;
}

