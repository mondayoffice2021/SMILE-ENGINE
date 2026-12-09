import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import readline from 'readline';
import * as XLSX from 'xlsx';

// Base data directories
const DATA_DIR = path.join(process.cwd(), 'data');
const DB_DIR = path.join(DATA_DIR, 'db');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
const LEADS_DIR = path.join(DATA_DIR, 'leads');
const TEMP_STORAGE_DIR = path.join(DATA_DIR, 'temp_storage');
const CLOUD_FILES_DIR = path.join(DATA_DIR, 'cloud_files');

// Ensure base directories exist
for (const dir of [DATA_DIR, DB_DIR, UPLOADS_DIR, EXPORTS_DIR, LEADS_DIR, TEMP_STORAGE_DIR, CLOUD_FILES_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export type UserRole = 'admin' | 'user';
export type LicenseTier = 'free' | 'starter' | 'pro' | 'enterprise';
export type PaymentMethod = 'card' | 'paypal' | 'btc';

export interface PaymentOrderRecord {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  planTier: LicenseTier;
  amountUsd: number;
  paymentMethod: PaymentMethod;
  txRef: string;
  notes?: string;
  status: 'pending' | 'confirmed' | 'rejected';
  createdAt: string;
  confirmedAt?: string;
  confirmedBy?: string;
  rejectReason?: string;
}

export interface PaymentSettingsRecord {
  id: string;
  btcAddress: string;
  paypalEmail: string;
  cardInstructions: string;
  starterPriceUsd: number;
  proPriceUsd: number;
  enterprisePriceUsd: number;
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  salt: string;
  role: UserRole;
  licenseTier: LicenseTier;
  licenseKey?: string;
  status: 'active' | 'pending_payment' | 'suspended';
  maxLeads: number;
  maxConcurrentJobs: number;
  totalLeadsStored: number;
  createdAt: string;
  lastLoginAt?: string;
  paymentDetails?: PaymentOrderRecord;
}

export interface LicenseRecord {
  key: string;
  tier: LicenseTier;
  maxLeads: number;
  maxConcurrentJobs: number;
  status: 'active' | 'used' | 'revoked';
  assignedToUserId?: string;
  assignedToEmail?: string;
  createdAt: string;
  activatedAt?: string;
  notes?: string;
}

export interface BackgroundJobProgress {
  percent: number;
  processed: number;
  total: number;
  leadsFound: number;
  speedPerSec: number;
  currentStage: string;
  currentFile?: string;
  bytesProcessed?: number;
  totalBytes?: number;
}

export interface BackgroundJobRecord {
  id: string;
  userId: string;
  userEmail: string;
  type: 'file_extraction' | 'text_dump' | 'dork_crawl' | 'url_spider' | 'country_sort' | 'email_validation' | 'mx_sort';
  title: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress: BackgroundJobProgress;
  config: {
    sourceFileName?: string;
    filePath?: string;
    query?: string;
    country?: string;
    targetCount?: number;
    extractEmail?: boolean;
    extractPhone?: boolean;
    extractWeb?: boolean;
    verifyMx?: boolean;
    cleanBusiness?: boolean;
    [key: string]: any;
  };
  resultSummary?: {
    totalLeads: number;
    validMxCount: number;
    phoneCount: number;
    websiteCount: number;
    durationMs: number;
    fileSizeMb?: number;
  };
  error?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}

export interface StoredLead {
  id: string;
  userId: string;
  jobId: string;
  email: string;
  companyName: string;
  sourceUrl: string;
  country: string;
  phone?: string;
  contactPerson?: string;
  role?: string;
  isValid: boolean;
  mxStatus: 'valid' | 'invalid' | 'unknown';
  mxProvider?: string;
  contactType?: 'email' | 'phone' | 'web';
  extractedAt: string;
}

export interface SecretVaultRecord {
  id: string;
  userId?: string;
  userEmail?: string;
  vaultName: string;
  category: string;
  itemCount: number;
  fileSizeBytes: number;
  salt: string;
  iv: string;
  tag: string;
  encryptedData: string;
  passwordHash: string;
  notes?: string;
  createdAt: string;
}

export interface TempFileRecord {
  id: string;
  originalName: string;
  filePath: string;
  fileSizeBytes: number;
  totalLines: number;
  previewLines: string[];
  createdAt: string;
}

export interface CloudFileRecord {
  id: string;
  originalName: string;
  filePath: string;
  fileSizeBytes: number;
  sizeFormatted: string;
  totalLines: number;
  previewLines: string[];
  uploadedBy?: string;
  sourceTab?: string;
  createdAt: string;
}

export interface SessionCheckpointRecord {
  id: string;
  tab: string;
  title: string;
  sourceName: string;
  totalItems: number;
  processedCount: number;
  percent: number;
  remainingItems?: string[];
  processedResults?: any;
  auditEvidence?: any;
  filterSummary?: any;
  tempFileId?: string;
  tempFileOffset?: number;
  status: 'running' | 'paused' | 'interrupted' | 'completed';
  createdAt: string;
  updatedAt: string;
}

export interface DiscoveredEmailRecord {
  id: string;
  companyDomain: string;
  companyWebsite: string;
  companyName: string;
  email: string;
  category: string;
  sourcePageUrl: string;
  foundIn: string;
  discoveredAt: string;
  discoveryStatus: string; // e.g. 'Publicly Listed'
  pageTitle?: string;
  phone?: string;
}

export interface DomainCrawlStatusRecord {
  domain: string;
  website: string;
  companyName: string;
  status: 'success' | 'no_emails' | 'unavailable';
  statusCode?: number;
  pagesScanned: number;
  emailsCount: number;
  error?: string;
  crawledPages?: Array<{ url: string; title?: string; emailsFound: number }>;
}

export interface CompanyDiscoverySessionRecord {
  id: string;
  title: string;
  totalDomains: number;
  websitesAccessed: number;
  websitesUnavailable: number;
  totalPagesScanned: number;
  totalEmailsFound: number;
  uniqueEmailsFound: number;
  companiesWithoutEmails: number;
  domains: DomainCrawlStatusRecord[];
  records: DiscoveredEmailRecord[];
  config?: {
    maxPagesPerDomain?: number;
    concurrency?: number;
    delayMs?: number;
    depth?: number;
  };
  userId?: string;
  createdAt: string;
  updatedAt: string;
}

// Atomic file store helper
class JsonTable<T extends { id?: string; key?: string }> {
  private filePath: string;
  private inMemory: Map<string, T> = new Map();
  private isLoaded = false;
  private keyField: 'id' | 'key';

  constructor(filename: string, keyField: 'id' | 'key' = 'id') {
    this.filePath = path.join(DB_DIR, filename);
    this.keyField = keyField;
  }

  private load(): void {
    if (this.isLoaded) return;
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const items: T[] = JSON.parse(raw);
        for (const item of items) {
          const k = String((item as any)[this.keyField]);
          if (k) this.inMemory.set(k, item);
        }
      }
    } catch (err) {
      console.error(`[DB Error loading ${this.filePath}]:`, err);
    }
    this.isLoaded = true;
  }

  private flush(): void {
    try {
      const items = Array.from(this.inMemory.values());
      const tempPath = `${this.filePath}.${process.pid}.${crypto.randomUUID().slice(0, 6)}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(items, null, 2), 'utf-8');
      fs.renameSync(tempPath, this.filePath);
    } catch (err) {
      console.error(`[DB Error flushing ${this.filePath}]:`, err);
    }
  }

  public get(key: string): T | undefined {
    this.load();
    return this.inMemory.get(key);
  }

  public getAll(): T[] {
    this.load();
    return Array.from(this.inMemory.values());
  }

  public find(predicate: (item: T) => boolean): T | undefined {
    this.load();
    for (const item of this.inMemory.values()) {
      if (predicate(item)) return item;
    }
    return undefined;
  }

  public filter(predicate: (item: T) => boolean): T[] {
    this.load();
    return Array.from(this.inMemory.values()).filter(predicate);
  }

  public set(key: string, item: T): void {
    this.load();
    this.inMemory.set(key, item);
    this.flush();
  }

  public delete(key: string): boolean {
    this.load();
    const existed = this.inMemory.delete(key);
    if (existed) this.flush();
    return existed;
  }
}

// Instantiate internal tables
const usersTable = new JsonTable<UserRecord>('users.json', 'id');
const licensesTable = new JsonTable<LicenseRecord>('licenses.json', 'key');
const jobsTable = new JsonTable<BackgroundJobRecord>('jobs.json', 'id');
const paymentsTable = new JsonTable<PaymentOrderRecord>('payments.json', 'id');
const paymentSettingsTable = new JsonTable<PaymentSettingsRecord & { id: string }>('payment_settings.json', 'id');
const vaultTable = new JsonTable<SecretVaultRecord>('secret_vault.json', 'id');
const tempFilesTable = new JsonTable<TempFileRecord>('temp_files.json', 'id');
const cloudFilesTable = new JsonTable<CloudFileRecord>('cloud_files.json', 'id');
const checkpointsTable = new JsonTable<SessionCheckpointRecord>('checkpoints.json', 'id');
const companyDiscoveriesTable = new JsonTable<CompanyDiscoverySessionRecord>('company_discoveries.json', 'id');

// Helper for passwords
export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, s, 64).toString('hex');
  return { hash, salt: s };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  try {
    const computed = crypto.scryptSync(password, salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(hash));
  } catch {
    return false;
  }
}

// Bootstrap default administrator and initial license keys
export function initInternalDatabase(): void {
  // Check if admin user exists
  const existingAdmin = usersTable.find(u => u.role === 'admin');
  if (!existingAdmin) {
    const { hash, salt } = hashPassword('AdminPass2026!');
    const adminUser: UserRecord = {
      id: 'usr_admin_root',
      email: 'admin@smilemachines.internal',
      name: 'System Administrator',
      passwordHash: hash,
      salt,
      role: 'admin',
      licenseTier: 'enterprise',
      status: 'active',
      maxLeads: 1000000,
      maxConcurrentJobs: 20,
      totalLeadsStored: 0,
      createdAt: new Date().toISOString()
    };
    usersTable.set(adminUser.id, adminUser);
    console.log('[Internal DB]: Initialized root administrator account: admin@smilemachines.internal');
  }

  // Ensure payment settings initialized
  if (!paymentSettingsTable.get('global_settings')) {
    paymentSettingsTable.set('global_settings', {
      id: 'global_settings',
      btcAddress: 'bc1qsmilemachines79x882194301enterprisebtc',
      paypalEmail: 'billing@smilemachines.internal',
      cardInstructions: 'Pay via Credit/Debit Card or Wire Transfer with Invoice Reference. Ensure your Account Email is in payment remarks.',
      starterPriceUsd: 49,
      proPriceUsd: 149,
      enterprisePriceUsd: 399
    });
  }

  // Pre-seed test licenses
  const initialLicenses: LicenseRecord[] = [
    {
      key: 'PRO-8821-X9A7',
      tier: 'pro',
      maxLeads: 50000,
      maxConcurrentJobs: 5,
      status: 'active',
      createdAt: new Date().toISOString(),
      notes: 'Professional License Tier (50,000 leads, 5 background jobs)'
    },
    {
      key: 'ENT-9942-K3L1',
      tier: 'enterprise',
      maxLeads: 500000,
      maxConcurrentJobs: 25,
      status: 'active',
      createdAt: new Date().toISOString(),
      notes: 'Enterprise Tier (500,000 leads, 25 background jobs)'
    },
    {
      key: 'CORP-4401-Z8B5',
      tier: 'enterprise',
      maxLeads: 1000000,
      maxConcurrentJobs: 50,
      status: 'active',
      createdAt: new Date().toISOString(),
      notes: 'Corporate Unlimited License Tier (1,000,000 leads)'
    }
  ];

  for (const lic of initialLicenses) {
    if (!licensesTable.get(lic.key)) {
      licensesTable.set(lic.key, lic);
    }
  }

  // Clean any temporary upload files from previous sessions or restarts
  dbTempStorage.cleanStaleTempFiles();
}

// User Management Methods
export const dbUsers = {
  getById(id: string): UserRecord | undefined {
    return usersTable.get(id);
  },
  getByEmail(email: string): UserRecord | undefined {
    const clean = email.toLowerCase().trim();
    return usersTable.find(u => u.email.toLowerCase() === clean);
  },
  listAll(): Omit<UserRecord, 'passwordHash' | 'salt'>[] {
    return usersTable.getAll().map(({ passwordHash, salt, ...safe }) => safe);
  },
  create(params: {
    email: string;
    name: string;
    password: string;
    role?: UserRole;
    licenseTier?: LicenseTier;
    licenseKey?: string;
    status?: 'active' | 'pending_payment' | 'suspended';
    paymentDetails?: PaymentOrderRecord;
  }): UserRecord {
    const cleanEmail = params.email.toLowerCase().trim();
    if (this.getByEmail(cleanEmail)) {
      throw new Error(`User with email "${cleanEmail}" already exists`);
    }

    const { hash, salt } = hashPassword(params.password);
    const tier = params.licenseTier || 'free';
    const maxLeads = tier === 'enterprise' ? 500000 : tier === 'pro' ? 50000 : tier === 'starter' ? 10000 : 2000;
    const maxJobs = tier === 'enterprise' ? 20 : tier === 'pro' ? 5 : tier === 'starter' ? 3 : 2;

    const user: UserRecord = {
      id: `usr_${crypto.randomUUID().slice(0, 12)}`,
      email: cleanEmail,
      name: params.name.trim() || cleanEmail.split('@')[0],
      passwordHash: hash,
      salt,
      role: params.role || 'user',
      licenseTier: tier,
      licenseKey: params.licenseKey,
      status: params.status || 'active',
      maxLeads,
      maxConcurrentJobs: maxJobs,
      totalLeadsStored: 0,
      createdAt: new Date().toISOString(),
      paymentDetails: params.paymentDetails
    };

    usersTable.set(user.id, user);
    return user;
  },
  update(id: string, updates: Partial<Omit<UserRecord, 'id' | 'salt' | 'passwordHash'>> & { password?: string; paymentDetails?: PaymentOrderRecord }): UserRecord {
    const user = usersTable.get(id);
    if (!user) throw new Error('User not found');

    if (updates.password) {
      const { hash, salt } = hashPassword(updates.password);
      user.passwordHash = hash;
      user.salt = salt;
    }

    if (updates.email) user.email = updates.email.toLowerCase().trim();
    if (updates.name) user.name = updates.name.trim();
    if (updates.role) user.role = updates.role;
    if (updates.paymentDetails) user.paymentDetails = updates.paymentDetails;
    if (updates.licenseTier) {
      user.licenseTier = updates.licenseTier;
      if (user.licenseTier === 'enterprise') {
        user.maxLeads = 500000;
        user.maxConcurrentJobs = 20;
      } else if (user.licenseTier === 'pro') {
        user.maxLeads = 50000;
        user.maxConcurrentJobs = 5;
      } else {
        user.maxLeads = 2000;
        user.maxConcurrentJobs = 2;
      }
    }
    if (updates.status) user.status = updates.status;
    if (updates.maxLeads !== undefined) user.maxLeads = updates.maxLeads;
    if (updates.maxConcurrentJobs !== undefined) user.maxConcurrentJobs = updates.maxConcurrentJobs;
    if (updates.totalLeadsStored !== undefined) user.totalLeadsStored = updates.totalLeadsStored;
    if (updates.lastLoginAt) user.lastLoginAt = updates.lastLoginAt;

    usersTable.set(id, user);
    return user;
  },
  delete(id: string): boolean {
    const user = usersTable.get(id);
    if (!user) return false;
    if (user.role === 'admin' && usersTable.filter(u => u.role === 'admin').length <= 1) {
      throw new Error('Cannot delete the sole administrator account');
    }
    // Delete user leads file
    const leadsFile = path.join(LEADS_DIR, `${id}.json`);
    if (fs.existsSync(leadsFile)) {
      try { fs.unlinkSync(leadsFile); } catch {}
    }
    // Delete user jobs
    for (const job of jobsTable.filter(j => j.userId === id)) {
      jobsTable.delete(job.id);
    }
    return usersTable.delete(id);
  }
};

// License Management Methods
export const dbLicenses = {
  get(key: string): LicenseRecord | undefined {
    return licensesTable.get(key.toUpperCase().trim());
  },
  listAll(): LicenseRecord[] {
    return licensesTable.getAll();
  },
  create(tier: LicenseTier, notes?: string, customMaxLeads?: number): LicenseRecord {
    const randomHex = crypto.randomBytes(4).toString('hex').toUpperCase();
    const randomSuffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const prefix = tier === 'enterprise' ? 'ENT' : tier === 'pro' ? 'PRO' : 'FREE';
    const key = `${prefix}-${randomHex}-${randomSuffix}`;

    const maxLeads = customMaxLeads || (tier === 'enterprise' ? 500000 : tier === 'pro' ? 50000 : 2000);
    const maxJobs = tier === 'enterprise' ? 20 : tier === 'pro' ? 5 : 2;

    const lic: LicenseRecord = {
      key,
      tier,
      maxLeads,
      maxConcurrentJobs: maxJobs,
      status: 'active',
      createdAt: new Date().toISOString(),
      notes
    };

    licensesTable.set(key, lic);
    return lic;
  },
  redeem(key: string, user: UserRecord): { success: boolean; message: string; user?: UserRecord } {
    const lic = licensesTable.get(key.toUpperCase().trim());
    if (!lic) {
      return { success: false, message: 'Invalid license key' };
    }
    if (lic.status === 'used') {
      return { success: false, message: `License key already redeemed by ${lic.assignedToEmail || 'another user'}` };
    }
    if (lic.status === 'revoked') {
      return { success: false, message: 'This license key has been revoked by the administrator' };
    }

    lic.status = 'used';
    lic.assignedToUserId = user.id;
    lic.assignedToEmail = user.email;
    lic.activatedAt = new Date().toISOString();
    licensesTable.set(lic.key, lic);

    const updatedUser = dbUsers.update(user.id, {
      licenseTier: lic.tier,
      maxLeads: lic.maxLeads,
      maxConcurrentJobs: lic.maxConcurrentJobs,
      licenseKey: lic.key
    });

    return {
      success: true,
      message: `Successfully upgraded to ${lic.tier.toUpperCase()} license (${lic.maxLeads.toLocaleString()} leads limit)!`,
      user: updatedUser
    };
  },
  revoke(key: string): boolean {
    const lic = licensesTable.get(key.toUpperCase().trim());
    if (!lic) return false;
    lic.status = 'revoked';
    licensesTable.set(lic.key, lic);
    return true;
  }
};

// Payment Orders & Manual Admin Confirmations
export const dbPayments = {
  createOrder(params: {
    userId: string;
    userEmail: string;
    userName: string;
    planTier: LicenseTier;
    amountUsd: number;
    paymentMethod: PaymentMethod;
    txRef: string;
    notes?: string;
  }): PaymentOrderRecord {
    const order: PaymentOrderRecord = {
      id: `ord_${crypto.randomUUID().slice(0, 12)}`,
      userId: params.userId,
      userEmail: params.userEmail,
      userName: params.userName,
      planTier: params.planTier,
      amountUsd: params.amountUsd,
      paymentMethod: params.paymentMethod,
      txRef: params.txRef.trim(),
      notes: params.notes?.trim(),
      status: 'pending',
      createdAt: new Date().toISOString()
    };
    paymentsTable.set(order.id, order);

    // Update user record
    const user = usersTable.get(params.userId);
    if (user) {
      user.paymentDetails = order;
      usersTable.set(user.id, user);
    }
    return order;
  },

  listAll(): PaymentOrderRecord[] {
    return paymentsTable.getAll().sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },

  getById(id: string): PaymentOrderRecord | undefined {
    return paymentsTable.get(id);
  },

  getByUserId(userId: string): PaymentOrderRecord | undefined {
    const userOrders = paymentsTable.filter(o => o.userId === userId);
    const pending = userOrders.find(o => o.status === 'pending');
    if (pending) return pending;
    return userOrders.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
  },

  confirmPayment(orderId: string, adminEmail: string): { success: boolean; order: PaymentOrderRecord; user: UserRecord } {
    const order = paymentsTable.get(orderId);
    if (!order) throw new Error('Payment order not found');

    order.status = 'confirmed';
    order.confirmedAt = new Date().toISOString();
    order.confirmedBy = adminEmail;
    paymentsTable.set(order.id, order);

    const user = usersTable.get(order.userId);
    if (!user) throw new Error('User associated with payment order not found');

    // Create and redeem an activated license key for the user
    const lic = dbLicenses.create(
      order.planTier,
      `Activated via ${order.paymentMethod.toUpperCase()} (Ref: ${order.txRef}) by Admin ${adminEmail}`
    );
    dbLicenses.redeem(lic.key, user);

    user.status = 'active';
    user.paymentDetails = order;
    usersTable.set(user.id, user);

    return { success: true, order, user };
  },

  rejectPayment(orderId: string, reason?: string): PaymentOrderRecord {
    const order = paymentsTable.get(orderId);
    if (!order) throw new Error('Payment order not found');

    order.status = 'rejected';
    order.rejectReason = reason || 'Payment transaction reference could not be verified by administrator';
    paymentsTable.set(order.id, order);

    const user = usersTable.get(order.userId);
    if (user && user.paymentDetails?.id === order.id) {
      user.paymentDetails = order;
      usersTable.set(user.id, user);
    }
    return order;
  },

  getSettings(): PaymentSettingsRecord {
    const s = paymentSettingsTable.get('global_settings');
    if (s) return s;
    return {
      id: 'global_settings',
      btcAddress: 'bc1qsmilemachines79x882194301enterprisebtc',
      paypalEmail: 'billing@smilemachines.internal',
      cardInstructions: 'Pay via Credit/Debit Card or Wire Transfer with Invoice Reference. Ensure your Account Email is in payment remarks.',
      starterPriceUsd: 49,
      proPriceUsd: 149,
      enterprisePriceUsd: 399
    };
  },

  updateSettings(updates: Partial<PaymentSettingsRecord>): PaymentSettingsRecord {
    const current = this.getSettings();
    const updated = { ...current, ...updates, id: 'global_settings' };
    paymentSettingsTable.set('global_settings', updated);
    return updated;
  }
};

// Background Jobs Methods
export const dbJobs = {
  get(id: string): BackgroundJobRecord | undefined {
    return jobsTable.get(id);
  },
  getByUser(userId: string): BackgroundJobRecord[] {
    return jobsTable.filter(j => j.userId === userId).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },
  listAll(): BackgroundJobRecord[] {
    return jobsTable.getAll().sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },
  create(userId: string, userEmail: string, type: BackgroundJobRecord['type'], title: string, config: any): BackgroundJobRecord {
    const job: BackgroundJobRecord = {
      id: `job_${crypto.randomUUID().slice(0, 12)}`,
      userId,
      userEmail,
      type,
      title,
      status: 'pending',
      progress: {
        percent: 0,
        processed: 0,
        total: 100,
        leadsFound: 0,
        speedPerSec: 0,
        currentStage: 'Queued on server worker engine...'
      },
      config,
      createdAt: new Date().toISOString()
    };
    jobsTable.set(job.id, job);
    return job;
  },
  update(id: string, updates: Partial<BackgroundJobRecord>): BackgroundJobRecord {
    const job = jobsTable.get(id);
    if (!job) throw new Error('Job not found');
    Object.assign(job, updates);
    jobsTable.set(id, job);
    return job;
  },
  delete(id: string, userId?: string): boolean {
    const job = jobsTable.get(id);
    if (!job) return false;
    if (userId && job.userId !== userId) throw new Error('Access denied to job');
    // Also remove file if uploaded
    if (job.config.filePath && fs.existsSync(job.config.filePath)) {
      try { fs.unlinkSync(job.config.filePath); } catch {}
    }
    return jobsTable.delete(id);
  }
};

// Lead Storage with User Isolation (Multi-Tenant Partitioned Store)
export const dbLeads = {
  privateGetUserLeadsPath(userId: string): string {
    return path.join(LEADS_DIR, `${userId}.json`);
  },

  getAllForUser(userId: string): StoredLead[] {
    const p = this.privateGetUserLeadsPath(userId);
    if (!fs.existsSync(p)) return [];
    try {
      const raw = fs.readFileSync(p, 'utf-8');
      return JSON.parse(raw);
    } catch {
      return [];
    }
  },

  appendLeadsForUser(userId: string, newLeads: StoredLead[]): number {
    if (newLeads.length === 0) return 0;
    const existing = this.getAllForUser(userId);
    const existingEmails = new Set(existing.map(l => l.email.toLowerCase()));

    const filtered = newLeads.filter(l => !existingEmails.has(l.email.toLowerCase()));
    const combined = [...existing, ...filtered];

    const p = this.privateGetUserLeadsPath(userId);
    const tempP = `${p}.${Date.now()}.tmp`;
    fs.writeFileSync(tempP, JSON.stringify(combined), 'utf-8');
    fs.renameSync(tempP, p);

    // Update user lead count
    const user = usersTable.get(userId);
    if (user) {
      user.totalLeadsStored = combined.length;
      usersTable.set(userId, user);
    }

    return filtered.length;
  },

  upsertLeadsForUser(userId: string, incomingLeads: Partial<StoredLead>[]): { added: number; updated: number; total: number } {
    if (!incomingLeads || incomingLeads.length === 0) return { added: 0, updated: 0, total: this.getAllForUser(userId).length };
    const existing = this.getAllForUser(userId);
    const map = new Map<string, StoredLead>();
    for (const item of existing) {
      map.set(item.email.toLowerCase().trim(), { ...item });
    }
    let added = 0;
    let updated = 0;
    for (const inc of incomingLeads) {
      if (!inc.email || !inc.email.includes('@')) continue;
      const em = inc.email.toLowerCase().trim();
      const domain = em.split('@')[1];
      if (map.has(em)) {
        const curr = map.get(em)!;
        if (inc.country && inc.country !== 'Unknown' && inc.country !== 'N/A') curr.country = inc.country;
        if (inc.companyName) curr.companyName = inc.companyName;
        if (inc.phone) curr.phone = inc.phone;
        if (inc.role) curr.role = inc.role;
        if (inc.contactPerson) curr.contactPerson = inc.contactPerson;
        if (inc.sourceUrl) curr.sourceUrl = inc.sourceUrl;
        if (inc.isValid !== undefined) curr.isValid = inc.isValid;
        if (inc.mxStatus && inc.mxStatus !== 'unknown') curr.mxStatus = inc.mxStatus;
        if (inc.mxProvider) curr.mxProvider = inc.mxProvider;
        if (inc.contactType) curr.contactType = inc.contactType;
        updated++;
      } else {
        const newLead: StoredLead = {
          id: inc.id || `lead_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          userId,
          jobId: inc.jobId || 'cloud_upload',
          email: em,
          companyName: inc.companyName || domain?.split('.')[0] || 'Direct Company',
          sourceUrl: inc.sourceUrl || `https://${domain}`,
          country: inc.country || 'N/A',
          phone: inc.phone,
          contactPerson: inc.contactPerson,
          role: inc.role,
          isValid: inc.isValid !== undefined ? inc.isValid : true,
          mxStatus: inc.mxStatus || 'unknown',
          mxProvider: inc.mxProvider,
          contactType: inc.contactType || 'email',
          extractedAt: inc.extractedAt || new Date().toISOString()
        };
        map.set(em, newLead);
        added++;
      }
    }
    const combined = Array.from(map.values());
    const p = this.privateGetUserLeadsPath(userId);
    const tempP = `${p}.${Date.now()}.tmp`;
    fs.writeFileSync(tempP, JSON.stringify(combined), 'utf-8');
    fs.renameSync(tempP, p);

    const user = usersTable.get(userId);
    if (user) {
      user.totalLeadsStored = combined.length;
      usersTable.set(userId, user);
    }
    return { added, updated, total: combined.length };
  },

  getPaginated(userId: string, options: {
    page?: number;
    pageSize?: number;
    jobId?: string;
    search?: string;
    country?: string;
    validOnly?: boolean;
    contactType?: string;
  }): {
    leads: StoredLead[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  } {
    let all = this.getAllForUser(userId);

    if (options.jobId) {
      all = all.filter(l => l.jobId === options.jobId);
    }
    if (options.country && options.country !== 'All') {
      const cLower = options.country.toLowerCase();
      all = all.filter(l => l.country.toLowerCase().includes(cLower));
    }
    if (options.validOnly) {
      all = all.filter(l => l.isValid);
    }
    if (options.contactType) {
      all = all.filter(l => l.contactType === options.contactType);
    }
    if (options.search) {
      const q = options.search.toLowerCase();
      all = all.filter(l =>
        l.email.toLowerCase().includes(q) ||
        l.companyName.toLowerCase().includes(q) ||
        (l.phone && l.phone.toLowerCase().includes(q)) ||
        l.sourceUrl.toLowerCase().includes(q)
      );
    }

    const total = all.length;
    const page = Math.max(1, options.page || 1);
    const pageSize = Math.max(1, Math.min(500, options.pageSize || 50));
    const totalPages = Math.ceil(total / pageSize) || 1;
    const startIndex = (page - 1) * pageSize;
    const leads = all.slice(startIndex, startIndex + pageSize);

    return {
      leads,
      total,
      page,
      pageSize,
      totalPages
    };
  },

  deleteForJob(userId: string, jobId: string): number {
    const existing = this.getAllForUser(userId);
    const remaining = existing.filter(l => l.jobId !== jobId);
    const p = this.privateGetUserLeadsPath(userId);
    fs.writeFileSync(p, JSON.stringify(remaining, null, 2), 'utf-8');

    const user = usersTable.get(userId);
    if (user) {
      user.totalLeadsStored = remaining.length;
      usersTable.set(userId, user);
    }
    return existing.length - remaining.length;
  },

  clearAllForUser(userId: string): void {
    const p = this.privateGetUserLeadsPath(userId);
    if (fs.existsSync(p)) {
      try { fs.unlinkSync(p); } catch {}
    }
    const user = usersTable.get(userId);
    if (user) {
      user.totalLeadsStored = 0;
      usersTable.set(userId, user);
    }
  }
};

// Encrypted Secret Cloud Vault Methods
export const dbSecretVault = {
  saveVault(params: {
    userId?: string;
    userEmail?: string;
    vaultName: string;
    password: string;
    category?: string;
    data: any;
    itemCount?: number;
    notes?: string;
  }): { id: string; vaultName: string; category: string; itemCount: number; fileSizeBytes: number; createdAt: string } {
    if (!params.vaultName || !params.vaultName.trim()) {
      throw new Error('Vault name is required');
    }
    if (!params.password || params.password.length < 4) {
      throw new Error('Secret password must be at least 4 characters');
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = crypto.scryptSync(params.password, Buffer.from(salt, 'hex'), 64).toString('hex');

    // 256-bit AES encryption key
    const key = crypto.scryptSync(params.password, Buffer.from(salt, 'hex'), 32);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

    const serialized = typeof params.data === 'string' ? params.data : JSON.stringify(params.data);
    const bufferData = Buffer.from(serialized, 'utf-8');

    let encrypted = cipher.update(serialized, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const tag = cipher.getAuthTag().toString('hex');

    const vaultId = `vlt_${crypto.randomUUID().slice(0, 12)}`;
    const record: SecretVaultRecord = {
      id: vaultId,
      userId: params.userId,
      userEmail: params.userEmail,
      vaultName: params.vaultName.trim(),
      category: params.category || 'general',
      itemCount: params.itemCount || 0,
      fileSizeBytes: bufferData.byteLength,
      salt,
      iv: iv.toString('hex'),
      tag,
      encryptedData: encrypted,
      passwordHash,
      notes: params.notes,
      createdAt: new Date().toISOString()
    };

    vaultTable.set(record.id, record);
    return {
      id: record.id,
      vaultName: record.vaultName,
      category: record.category,
      itemCount: record.itemCount,
      fileSizeBytes: record.fileSizeBytes,
      createdAt: record.createdAt
    };
  },

  unlockVault(vaultId: string, password: string): {
    id: string;
    vaultName: string;
    category: string;
    itemCount: number;
    notes?: string;
    createdAt: string;
    data: any;
  } {
    const record = vaultTable.get(vaultId);
    if (!record) {
      throw new Error('Secret vault not found');
    }

    const checkHash = crypto.scryptSync(password, Buffer.from(record.salt, 'hex'), 64).toString('hex');
    if (!crypto.timingSafeEqual(Buffer.from(checkHash), Buffer.from(record.passwordHash))) {
      throw new Error('Incorrect secret password. Decryption failed.');
    }

    const key = crypto.scryptSync(password, Buffer.from(record.salt, 'hex'), 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(record.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(record.tag, 'hex'));

    let decrypted = decipher.update(record.encryptedData, 'hex', 'utf8');
    decrypted += decipher.final('utf8');

    let parsedData: any = decrypted;
    try {
      parsedData = JSON.parse(decrypted);
    } catch {
      // Keep as string
    }

    return {
      id: record.id,
      vaultName: record.vaultName,
      category: record.category,
      itemCount: record.itemCount,
      notes: record.notes,
      createdAt: record.createdAt,
      data: parsedData
    };
  },

  listVaults(userId?: string): Array<{
    id: string;
    vaultName: string;
    category: string;
    itemCount: number;
    fileSizeBytes: number;
    notes?: string;
    createdAt: string;
  }> {
    let all = vaultTable.getAll();
    if (userId) {
      all = all.filter(v => !v.userId || v.userId === userId || v.userId === 'anonymous');
    }
    return all.map(v => ({
      id: v.id,
      vaultName: v.vaultName,
      category: v.category,
      itemCount: v.itemCount,
      fileSizeBytes: v.fileSizeBytes,
      notes: v.notes,
      createdAt: v.createdAt
    })).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },

  deleteVault(vaultId: string, password?: string, bypassAuth = false): boolean {
    const record = vaultTable.get(vaultId);
    if (!record) return false;

    if (!bypassAuth && password) {
      const checkHash = crypto.scryptSync(password, Buffer.from(record.salt, 'hex'), 64).toString('hex');
      if (!crypto.timingSafeEqual(Buffer.from(checkHash), Buffer.from(record.passwordHash))) {
        throw new Error('Incorrect secret password. Cannot delete vault.');
      }
    } else if (!bypassAuth) {
      throw new Error('Password required to delete encrypted vault');
    }

    return vaultTable.delete(vaultId);
  }
};

// Fast byte-offset cache so sequential getChunk() calls seek directly in O(1) instead of re-reading from byte 0
const chunkSeekCache = new Map<string, { nextOffset: number; nextBytePos: number }>();

async function readNonEmptyLineChunk(
  cacheKey: string,
  filePath: string,
  totalLines: number,
  offset: number,
  limit: number
): Promise<{
  lines: string[];
  totalLines: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  nextOffset: number;
}> {
  const cached = chunkSeekCache.get(cacheKey);
  let startByte = 0;
  let currentIndex = 0;

  if (cached && offset >= cached.nextOffset && offset - cached.nextOffset === 0) {
    startByte = cached.nextBytePos;
    currentIndex = cached.nextOffset;
  }

  const lines: string[] = [];
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const fileSize = stat.size;
    const BUF_SIZE = 512 * 1024;
    const buf = Buffer.allocUnsafe(BUF_SIZE);
    let pos = startByte;
    let leftover = Buffer.alloc(0);

    while (pos < fileSize && lines.length < limit) {
      const bytesRead = fs.readSync(fd, buf, 0, BUF_SIZE, pos);
      if (bytesRead <= 0) break;

      const chunkBuf = leftover.length > 0 ? Buffer.concat([leftover, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
      let lineStart = 0;

      for (let i = 0; i < chunkBuf.length; i++) {
        if (chunkBuf[i] === 10) { // '\n'
          const trimmed = chunkBuf.subarray(lineStart, i).toString('utf8').trim();
          const consumedLineEndByte = pos - leftover.length + i + 1;
          lineStart = i + 1;

          if (trimmed) {
            if (currentIndex >= offset && lines.length < limit) {
              lines.push(trimmed);
            }
            currentIndex++;
            if (lines.length >= limit) {
              chunkSeekCache.set(cacheKey, { nextOffset: currentIndex, nextBytePos: consumedLineEndByte });
              const hasMore = (offset + lines.length) < totalLines;
              return { lines, totalLines, offset, limit, hasMore, nextOffset: offset + lines.length };
            }
          }
        }
      }

      leftover = lineStart < chunkBuf.length ? Buffer.from(chunkBuf.subarray(lineStart)) : Buffer.alloc(0);
      pos += bytesRead;
    }

    if (leftover.length > 0 && lines.length < limit) {
      const trimmed = leftover.toString('utf8').trim();
      if (trimmed) {
        if (currentIndex >= offset) {
          lines.push(trimmed);
        }
        currentIndex++;
      }
    }

    chunkSeekCache.set(cacheKey, { nextOffset: currentIndex, nextBytePos: fileSize });
  } finally {
    fs.closeSync(fd);
  }

  const hasMore = (offset + lines.length) < totalLines;
  return {
    lines,
    totalLines,
    offset,
    limit,
    hasMore,
    nextOffset: offset + lines.length
  };
}

// Zero-RAM Temporary Cloud Storage
export const dbTempStorage = {
  cleanStaleTempFiles(): void {
    try {
      if (fs.existsSync(TEMP_STORAGE_DIR)) {
        const files = fs.readdirSync(TEMP_STORAGE_DIR);
        for (const file of files) {
          try {
            const p = path.join(TEMP_STORAGE_DIR, file);
            fs.unlinkSync(p);
          } catch {}
        }
      }
      for (const rec of tempFilesTable.getAll()) {
        tempFilesTable.delete(rec.id);
      }
      chunkSeekCache.clear();
      console.log('[Cloud Temp Storage] Cleaned up temporary files on server boot.');
    } catch (err: any) {
      console.warn('[Cloud Temp Storage] Cleanup error:', err?.message || err);
    }
  },

  async registerTempFile(originalName: string, diskFilePath: string): Promise<TempFileRecord> {
    const stat = fs.statSync(diskFilePath);
    const tempId = `tmp_${crypto.randomUUID().slice(0, 12)}`;

    let totalLines = 0;
    const previewLines: string[] = [];

    const fileStream = fs.createReadStream(diskFilePath, { highWaterMark: 256 * 1024 });
    const rl = readline.createInterface({
      input: fileStream,
      crlfDelay: Infinity
    });

    for await (const line of rl) {
      const trimmed = line.trim();
      if (trimmed) {
        totalLines++;
        if (previewLines.length < 50) {
          previewLines.push(trimmed);
        }
      }
    }

    const record: TempFileRecord = {
      id: tempId,
      originalName,
      filePath: diskFilePath,
      fileSizeBytes: stat.size,
      totalLines,
      previewLines,
      createdAt: new Date().toISOString()
    };

    tempFilesTable.set(record.id, record);
    return record;
  },

  async getChunk(tempId: string, offset: number = 0, limit: number = 5000): Promise<{
    lines: string[];
    totalLines: number;
    offset: number;
    limit: number;
    hasMore: boolean;
    nextOffset: number;
  }> {
    let filePath: string | undefined;
    let totalLines = 0;

    const tempRec = tempFilesTable.get(tempId);
    if (tempRec && fs.existsSync(tempRec.filePath)) {
      filePath = tempRec.filePath;
      totalLines = tempRec.totalLines;
    } else {
      const cloudRec = cloudFilesTable.get(tempId);
      if (cloudRec && fs.existsSync(cloudRec.filePath)) {
        filePath = cloudRec.filePath;
        totalLines = cloudRec.totalLines;
      }
    }

    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error('Temporary file not found or has expired');
    }

    return readNonEmptyLineChunk(tempId, filePath, totalLines, offset, limit);
  },

  getTempFile(tempId: string): TempFileRecord | undefined {
    return tempFilesTable.get(tempId);
  },

  deleteTempFile(tempId: string): boolean {
    const record = tempFilesTable.get(tempId);
    if (!record) return false;

    if (fs.existsSync(record.filePath)) {
      try {
        fs.unlinkSync(record.filePath);
      } catch {}
    }
    chunkSeekCache.delete(tempId);
    return tempFilesTable.delete(tempId);
  }
};

// Persistent Cloud Files Hub
export const dbCloudFiles = {
  async registerCloudFile(originalName: string, diskFilePath: string, sourceTab?: string, uploadedBy?: string): Promise<CloudFileRecord> {
    const fileId = `cfile_${crypto.randomUUID().slice(0, 12)}`;
    const cleanName = originalName.replace(/[^a-zA-Z0-9.-]/g, '_');
    const lowerName = originalName.toLowerCase();
    const isExcel = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');

    let destPath = path.join(CLOUD_FILES_DIR, isExcel ? `${fileId}_${cleanName}.txt` : `${fileId}_${cleanName}`);
    let stat = fs.statSync(diskFilePath);

    if (isExcel) {
      // Parse Excel spreadsheets cleanly into UTF-8 line records on disk for zero-RAM streaming & server processing
      const workbook = XLSX.readFile(diskFilePath, {
        raw: false,
        cellFormula: false,
        cellHTML: false,
        cellStyles: false,
      });
      const fd = fs.openSync(destPath, 'w');
      try {
        let buffer: string[] = [];
        let wroteAny = false;
        const flush = () => {
          if (buffer.length === 0) return;
          const chunk = (wroteAny ? '\n' : '') + buffer.join('\n');
          fs.writeSync(fd, chunk, null, 'utf-8');
          wroteAny = true;
          buffer = [];
        };
        for (const sheetName of workbook.SheetNames) {
          const sheet = workbook.Sheets[sheetName];
          if (!sheet) continue;
          const rows = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, blankrows: false });
          for (const row of rows) {
            if (!Array.isArray(row)) continue;
            const cells = row
              .map((cell) => (cell === null || cell === undefined ? '' : String(cell).trim()))
              .filter(Boolean);
            if (cells.length > 0) {
              buffer.push(cells.join(' '));
              if (buffer.length >= 4000) flush();
            }
          }
        }
        flush();
      } finally {
        fs.closeSync(fd);
      }
      if (diskFilePath !== destPath && fs.existsSync(diskFilePath)) {
        try { fs.unlinkSync(diskFilePath); } catch {}
      }
      stat = fs.statSync(destPath);
    } else if (diskFilePath !== destPath) {
      try {
        fs.renameSync(diskFilePath, destPath);
      } catch {
        fs.copyFileSync(diskFilePath, destPath);
        if (fs.existsSync(diskFilePath)) {
          try { fs.unlinkSync(diskFilePath); } catch {}
        }
      }
    }

    let totalLines = 0;
    const previewLines: string[] = [];
    const fileStream = fs.createReadStream(destPath);
    const rl = readline.createInterface({
      input: fileStream,
      crlfDelay: Infinity
    });

    for await (const line of rl) {
      const trimmed = line.trim();
      if (trimmed) {
        totalLines++;
        if (previewLines.length < 50) {
          previewLines.push(trimmed);
        }
      }
    }

    const sizeKb = (stat.size / 1024).toFixed(1);
    const sizeFormatted = stat.size > 1024 * 1024
      ? `${(stat.size / (1024 * 1024)).toFixed(2)} MB`
      : `${sizeKb} KB`;

    const record: CloudFileRecord = {
      id: fileId,
      originalName,
      filePath: destPath,
      fileSizeBytes: stat.size,
      sizeFormatted,
      totalLines,
      previewLines,
      uploadedBy,
      sourceTab,
      createdAt: new Date().toISOString()
    };

    cloudFilesTable.set(record.id, record);
    return record;
  },

  async registerTextContent(content: string, originalName = 'pasted_input.txt', sourceTab = 'global', uploadedBy = 'anonymous'): Promise<CloudFileRecord> {
    const fileId = `cfile_${crypto.randomUUID().slice(0, 12)}`;
    const cleanName = originalName.replace(/[^a-zA-Z0-9.-]/g, '_');
    const destPath = path.join(CLOUD_FILES_DIR, `${fileId}_${cleanName}`);
    const normalizedText = String(content || '');
    fs.writeFileSync(destPath, normalizedText, 'utf-8');

    const stat = fs.statSync(destPath);
    const rawLines = normalizedText.split(/\r?\n/);
    let totalLines = 0;
    const previewLines: string[] = [];
    for (let i = 0; i < rawLines.length; i++) {
      const trimmed = rawLines[i].trim();
      if (trimmed) {
        totalLines++;
        if (previewLines.length < 50) {
          previewLines.push(trimmed);
        }
      }
    }

    const sizeKb = (stat.size / 1024).toFixed(1);
    const sizeFormatted = stat.size > 1024 * 1024
      ? `${(stat.size / (1024 * 1024)).toFixed(2)} MB`
      : `${sizeKb} KB`;

    const record: CloudFileRecord = {
      id: fileId,
      originalName,
      filePath: destPath,
      fileSizeBytes: stat.size,
      sizeFormatted,
      totalLines,
      previewLines,
      uploadedBy,
      sourceTab,
      createdAt: new Date().toISOString()
    };

    cloudFilesTable.set(record.id, record);
    return record;
  },

  getResolvedPath(fileId: string): { filePath: string; originalName: string; totalLines: number } | undefined {
    const cloudRec = cloudFilesTable.get(fileId);
    if (cloudRec && fs.existsSync(cloudRec.filePath)) {
      return { filePath: cloudRec.filePath, originalName: cloudRec.originalName, totalLines: cloudRec.totalLines };
    }
    const tempRec = tempFilesTable.get(fileId);
    if (tempRec && fs.existsSync(tempRec.filePath)) {
      return { filePath: tempRec.filePath, originalName: tempRec.originalName, totalLines: tempRec.totalLines };
    }
    return undefined;
  },

  listAll(): CloudFileRecord[] {
    return cloudFilesTable.getAll().sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },

  getById(id: string): CloudFileRecord | undefined {
    return cloudFilesTable.get(id);
  },

  async getChunk(fileId: string, offset: number = 0, limit: number = 5000): Promise<{
    lines: string[];
    totalLines: number;
    offset: number;
    limit: number;
    hasMore: boolean;
    nextOffset: number;
  }> {
    let filePath: string | undefined;
    let totalLines = 0;

    const cloudRec = cloudFilesTable.get(fileId);
    if (cloudRec && fs.existsSync(cloudRec.filePath)) {
      filePath = cloudRec.filePath;
      totalLines = cloudRec.totalLines;
    } else {
      const tempRec = tempFilesTable.get(fileId);
      if (tempRec && fs.existsSync(tempRec.filePath)) {
        filePath = tempRec.filePath;
        totalLines = tempRec.totalLines;
      }
    }

    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error('Cloud file not found');
    }

    return readNonEmptyLineChunk(fileId, filePath, totalLines, offset, limit);
  },

  delete(id: string): boolean {
    const record = cloudFilesTable.get(id);
    if (!record) return false;
    if (record.filePath) {
      const resolved = path.resolve(record.filePath);
      const baseDir = path.resolve(CLOUD_FILES_DIR) + path.sep;
      if (resolved.startsWith(baseDir) && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
        } catch {}
      }
    }
    chunkSeekCache.delete(id);
    return cloudFilesTable.delete(id);
  },

  deleteAll(keepFileId?: string): { deletedCount: number; freedBytes: number; freedFormatted: string } {
    let deletedCount = 0;
    let freedBytes = 0;
    const baseDir = path.resolve(CLOUD_FILES_DIR) + path.sep;
    let keepDiskPath = '';

    for (const rec of cloudFilesTable.getAll()) {
      if (keepFileId && rec.id === keepFileId) {
        keepDiskPath = rec.filePath ? path.resolve(rec.filePath) : '';
        continue;
      }
      if (rec.filePath) {
        const resolved = path.resolve(rec.filePath);
        if (resolved.startsWith(baseDir) && fs.existsSync(resolved)) {
          try {
            freedBytes += fs.statSync(resolved).size;
            fs.unlinkSync(resolved);
          } catch {}
        }
      }
      chunkSeekCache.delete(rec.id);
      if (cloudFilesTable.delete(rec.id)) deletedCount++;
    }

    if (fs.existsSync(CLOUD_FILES_DIR)) {
      for (const name of fs.readdirSync(CLOUD_FILES_DIR)) {
        const full = path.resolve(path.join(CLOUD_FILES_DIR, name));
        if (!full.startsWith(baseDir) || (keepDiskPath && full === keepDiskPath)) continue;
        try {
          const st = fs.statSync(full);
          if (st.isFile()) {
            freedBytes += st.size;
            fs.unlinkSync(full);
          }
        } catch {}
      }
    }

    return {
      deletedCount,
      freedBytes,
      freedFormatted: formatSizeReadable(freedBytes),
    };
  }
};

// Automatic Session Checkpointing & Recovery
export const dbCheckpoints = {
  saveCheckpoint(checkpoint: Partial<SessionCheckpointRecord> & { tab: string }): SessionCheckpointRecord {
    const now = new Date().toISOString();
    const id = checkpoint.id || `ckpt_${checkpoint.tab}`;
    const existing = checkpointsTable.get(id);

    const record: SessionCheckpointRecord = {
      id,
      tab: checkpoint.tab,
      title: checkpoint.title || `${checkpoint.tab} progress`,
      sourceName: checkpoint.sourceName || existing?.sourceName || 'Workspace',
      totalItems: checkpoint.totalItems ?? existing?.totalItems ?? 0,
      processedCount: checkpoint.processedCount ?? existing?.processedCount ?? 0,
      percent: checkpoint.percent ?? (checkpoint.totalItems ? Math.round(((checkpoint.processedCount || 0) / checkpoint.totalItems) * 100) : 0),
      remainingItems: checkpoint.remainingItems || existing?.remainingItems || [],
      processedResults: checkpoint.processedResults !== undefined ? checkpoint.processedResults : existing?.processedResults,
      auditEvidence: checkpoint.auditEvidence !== undefined ? checkpoint.auditEvidence : existing?.auditEvidence,
      filterSummary: checkpoint.filterSummary !== undefined ? checkpoint.filterSummary : existing?.filterSummary,
      tempFileId: checkpoint.tempFileId || existing?.tempFileId,
      tempFileOffset: checkpoint.tempFileOffset ?? existing?.tempFileOffset ?? 0,
      status: checkpoint.status || 'running',
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };

    checkpointsTable.set(id, record);
    return record;
  },

  getActive(tab?: string): SessionCheckpointRecord | undefined {
    const all = checkpointsTable.getAll();
    if (tab) {
      return all.find(c => c.tab === tab && c.status !== 'completed');
    }
    return all.find(c => c.status !== 'completed');
  },

  listAll(): SessionCheckpointRecord[] {
    return checkpointsTable.getAll().sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  },

  delete(idOrTab: string): boolean {
    const direct = checkpointsTable.get(idOrTab);
    if (direct) {
      return checkpointsTable.delete(idOrTab);
    }
    const byTab = checkpointsTable.find(c => c.tab === idOrTab);
    if (byTab) {
      return checkpointsTable.delete(byTab.id);
    }
    return false;
  }
};

// Persistent Company Email Discovery Projects
export const dbCompanyDiscoveries = {
  saveSession(session: Partial<CompanyDiscoverySessionRecord> & { title: string }): CompanyDiscoverySessionRecord {
    const now = new Date().toISOString();
    const id = session.id || `cdis_${crypto.randomUUID().slice(0, 12)}`;
    const existing = companyDiscoveriesTable.get(id);

    const record: CompanyDiscoverySessionRecord = {
      id,
      title: session.title,
      totalDomains: session.totalDomains ?? existing?.totalDomains ?? 0,
      websitesAccessed: session.websitesAccessed ?? existing?.websitesAccessed ?? 0,
      websitesUnavailable: session.websitesUnavailable ?? existing?.websitesUnavailable ?? 0,
      totalPagesScanned: session.totalPagesScanned ?? existing?.totalPagesScanned ?? 0,
      totalEmailsFound: session.totalEmailsFound ?? existing?.totalEmailsFound ?? 0,
      uniqueEmailsFound: session.uniqueEmailsFound ?? existing?.uniqueEmailsFound ?? 0,
      companiesWithoutEmails: session.companiesWithoutEmails ?? existing?.companiesWithoutEmails ?? 0,
      domains: session.domains || existing?.domains || [],
      records: session.records || existing?.records || [],
      config: session.config || existing?.config,
      userId: session.userId || existing?.userId,
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };

    companyDiscoveriesTable.set(id, record);
    return record;
  },

  getSession(id: string): CompanyDiscoverySessionRecord | undefined {
    return companyDiscoveriesTable.get(id);
  },

  listSessions(userId?: string): CompanyDiscoverySessionRecord[] {
    const all = companyDiscoveriesTable.getAll();
    if (userId && userId !== 'admin') {
      return all
        .filter(s => !s.userId || s.userId === userId || s.userId === 'anonymous')
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    }
    return all.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  },

  deleteSession(id: string): boolean {
    return companyDiscoveriesTable.delete(id);
  }
};

function getDirSizeBytes(dirPath: string): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  try {
    if (!fs.existsSync(dirPath)) return { bytes: 0, files: 0 };
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        const sub = getDirSizeBytes(fullPath);
        bytes += sub.bytes;
        files += sub.files;
      } else if (entry.isFile()) {
        try {
          bytes += fs.statSync(fullPath).size;
          files++;
        } catch {}
      }
    }
  } catch {}
  return { bytes, files };
}

function formatSizeReadable(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const dbMaintenance = {
  getStorageStats() {
    const cloudStats = getDirSizeBytes(CLOUD_FILES_DIR);
    const tempStats = getDirSizeBytes(TEMP_STORAGE_DIR);
    const uploadStats = getDirSizeBytes(UPLOADS_DIR);
    const exportStats = getDirSizeBytes(EXPORTS_DIR);
    const leadsStats = getDirSizeBytes(LEADS_DIR);
    const campaignsStats = getDirSizeBytes(path.join(DATA_DIR, 'smtp_campaigns'));

    const cloudFiles = cloudFilesTable.getAll();
    const tempFiles = tempFilesTable.getAll();
    const checkpoints = checkpointsTable.getAll();
    const jobs = jobsTable.getAll();

    let storedLeadsCount = 0;
    try {
      if (fs.existsSync(LEADS_DIR)) {
        for (const f of fs.readdirSync(LEADS_DIR)) {
          if (f.endsWith('.json')) {
            try {
              const parsed = JSON.parse(fs.readFileSync(path.join(LEADS_DIR, f), 'utf-8'));
              if (Array.isArray(parsed)) storedLeadsCount += parsed.length;
            } catch {}
          }
        }
      }
    } catch {}

    const totalBytes =
      cloudStats.bytes +
      tempStats.bytes +
      uploadStats.bytes +
      exportStats.bytes +
      leadsStats.bytes +
      campaignsStats.bytes;

    return {
      totalBytes,
      sizeFormatted: formatSizeReadable(totalBytes),
      cloudFilesCount: cloudFiles.length,
      cloudFilesBytes: cloudStats.bytes,
      tempFilesCount: tempFiles.length,
      tempFilesBytes: tempStats.bytes,
      storedLeadsCount,
      storedLeadsBytes: leadsStats.bytes,
      smtpCampaignsBytes: campaignsStats.bytes,
      checkpointsCount: checkpoints.length,
      jobsCount: jobs.length,
      uploadsBytes: uploadStats.bytes,
      exportsBytes: exportStats.bytes
    };
  },

  clearLeadDatabase(options?: { keepFileId?: string; excludeDiskPath?: string }) {
    const beforeStats = this.getStorageStats();
    const keepFileId = options?.keepFileId;
    const excludeDiskPath = options?.excludeDiskPath ? path.resolve(options.excludeDiskPath) : '';

    let deletedCloudFiles = 0;
    let deletedTempFiles = 0;
    let deletedCheckpoints = 0;
    let deletedJobs = 0;
    let clearedLeadsUsers = 0;

    // 1. Clear Cloud Files (keeping keepFileId if specified)
    let keepCloudDiskPath = '';
    for (const rec of cloudFilesTable.getAll()) {
      if (keepFileId && rec.id === keepFileId) {
        keepCloudDiskPath = path.resolve(rec.filePath);
        continue;
      }
      if (rec.filePath && fs.existsSync(rec.filePath)) {
        try { fs.unlinkSync(rec.filePath); } catch {}
      }
      chunkSeekCache.delete(rec.id);
      if (cloudFilesTable.delete(rec.id)) deletedCloudFiles++;
    }

    if (fs.existsSync(CLOUD_FILES_DIR)) {
      for (const name of fs.readdirSync(CLOUD_FILES_DIR)) {
        const full = path.resolve(path.join(CLOUD_FILES_DIR, name));
        if ((excludeDiskPath && full === excludeDiskPath) || (keepCloudDiskPath && full === keepCloudDiskPath)) {
          continue;
        }
        try { fs.unlinkSync(full); } catch {}
      }
    }

    // 2. Clear Temp Files (keeping keepFileId if it happened to be in temp storage)
    let keepTempDiskPath = '';
    for (const rec of tempFilesTable.getAll()) {
      if (keepFileId && rec.id === keepFileId) {
        keepTempDiskPath = path.resolve(rec.filePath);
        continue;
      }
      if (rec.filePath && fs.existsSync(rec.filePath)) {
        try { fs.unlinkSync(rec.filePath); } catch {}
      }
      chunkSeekCache.delete(rec.id);
      if (tempFilesTable.delete(rec.id)) deletedTempFiles++;
    }

    if (fs.existsSync(TEMP_STORAGE_DIR)) {
      for (const name of fs.readdirSync(TEMP_STORAGE_DIR)) {
        const full = path.resolve(path.join(TEMP_STORAGE_DIR, name));
        if ((excludeDiskPath && full === excludeDiskPath) || (keepTempDiskPath && full === keepTempDiskPath)) {
          continue;
        }
        try { fs.rmSync(full, { recursive: true, force: true }); } catch {}
      }
    }

    // 3. Clear raw uploads & exports directories
    for (const dir of [UPLOADS_DIR, EXPORTS_DIR]) {
      if (fs.existsSync(dir)) {
        for (const entry of fs.readdirSync(dir)) {
          const full = path.join(dir, entry);
          try {
            fs.rmSync(full, { recursive: true, force: true });
          } catch {}
        }
      }
    }

    // 4. Clear stored user leads
    if (fs.existsSync(LEADS_DIR)) {
      for (const entry of fs.readdirSync(LEADS_DIR)) {
        try {
          fs.unlinkSync(path.join(LEADS_DIR, entry));
          clearedLeadsUsers++;
        } catch {}
      }
    }
    for (const u of usersTable.getAll()) {
      if (u.totalLeadsStored && u.totalLeadsStored > 0) {
        u.totalLeadsStored = 0;
        usersTable.set(u.id, u);
      }
    }

    // 5. Clear session checkpoints
    for (const cp of checkpointsTable.getAll()) {
      if (checkpointsTable.delete(cp.id)) deletedCheckpoints++;
    }

    // 6. Clear completed/finished background jobs (and old job references)
    for (const job of jobsTable.getAll()) {
      if (job.status !== 'running') {
        if (jobsTable.delete(job.id)) deletedJobs++;
      }
    }

    const afterStats = this.getStorageStats();
    const freedBytes = Math.max(0, beforeStats.totalBytes - afterStats.totalBytes);

    return {
      freedBytes,
      freedFormatted: formatSizeReadable(freedBytes),
      deletedCloudFiles,
      deletedTempFiles,
      deletedCheckpoints,
      deletedJobs,
      clearedLeadsUsers,
      stats: afterStats
    };
  }
};

export { DATA_DIR, UPLOADS_DIR, EXPORTS_DIR, LEADS_DIR, TEMP_STORAGE_DIR, CLOUD_FILES_DIR };
