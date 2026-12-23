import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { queryClient, checkDbConnection } from '../../db/index.js';
import {
  ConscriboService,
  normalizeIwsLidnummer,
  getIwsDiscountForFestival,
} from '../conscribo/conscribo.service.js';
import { OrdersRepository } from '../orders/orders.repository.js';

export interface StoredCoupon {
  id: string;
  code: string;
  city: string; // 'Alle Festivals' | 'Gent' | 'Den Haag' | 'Amsterdam'
  type: 'percentage' | 'fixed_amount';
  value: number; // percentage (e.g. 10) or cents (e.g. 5000 for €50,00)
  usedCount: number;
  maxUses: number;
  totalDiscountGrantedCents: number;
  validUntil: string;
  isActive: boolean;
  isGiftCard?: boolean;
  initialAmountCents?: number;
  remainingAmountCents?: number;
  buyerName?: string;
  buyerEmail?: string;
  recipientName?: string;
  recipientEmail?: string;
  personalMessage?: string;
  deliveryMode?: 'self' | 'recipient';
  sourceOrderNumber?: string;
  createdAt?: string;
}

export interface GiftCardTransaction {
  id: string;
  code: string;
  orderNumber?: string | null;
  festivalId?: string | null;
  type: 'issued' | 'redeemed' | 'refunded' | 'manual';
  amountCents: number;
  balanceAfterCents: number;
  createdAt: string;
}

const GIFT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateGiftCardCode(): string {
  const pickBlock = (len: number) => {
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += GIFT_CODE_ALPHABET[bytes[i] % GIFT_CODE_ALPHABET.length];
    }
    return out;
  };
  return `WF-GIFT-${pickBlock(4)}-${pickBlock(4)}`;
}

const isVercel = process.env.VERCEL === '1' || process.env.AWS_LAMBDA_FUNCTION_NAME !== undefined;
const DATA_DIR = isVercel ? path.join(os.tmpdir(), '.data') : path.join(process.cwd(), '.data');
const COUPONS_FILE = path.join(DATA_DIR, 'coupons-store.json');

const DEFAULT_COUPONS: StoredCoupon[] = [
  {
    id: 'coup-new10',
    code: 'NEW10',
    city: 'Alle Festivals',
    type: 'percentage',
    value: 10,
    usedCount: 0,
    maxUses: 5000,
    totalDiscountGrantedCents: 0,
    validUntil: '2026-12-31',
    isActive: true,
  },
];

const memoryCoupons: Map<string, StoredCoupon> = new Map();
let dbTableInitialized = false;

function normalizeCityDisplay(raw?: string): string {
  const s = (raw || '').trim().toLowerCase().replace(/[\s_-]/g, '');
  if (!s || s === 'all' || s === 'allefestivals') return 'Alle Festivals';
  if (s.includes('haag') || s === 'denhaag') return 'Den Haag';
  if (s.includes('gent')) return 'Gent';
  if (s.includes('amsterdam')) return 'Amsterdam';
  return raw!.trim();
}

function cityMatchesFestival(couponCity: string, festivalId?: string): boolean {
  if (!festivalId || festivalId === 'all') return true;
  const normFest = festivalId.toLowerCase().replace(/[\s_-]/g, '');
  if (!normFest || normFest === 'allefestivals') return true;

  const normCoupon = (couponCity || 'Alle Festivals').toLowerCase().replace(/[\s_-]/g, '');
  if (normCoupon === 'allefestivals' || normCoupon === 'all') return true;

  if (normFest.includes('haag') && normCoupon.includes('haag')) return true;
  if (normFest.includes('gent') && normCoupon.includes('gent')) return true;
  if (normFest.includes('amsterdam') && normCoupon.includes('amsterdam')) return true;

  return normCoupon.includes(normFest) || normFest.includes(normCoupon);
}

function mapDbRowToCoupon(row: any): StoredCoupon {
  let validUntilStr = '2027-12-31';
  if (row.valid_until) {
    const d = new Date(row.valid_until);
    if (!isNaN(d.getTime())) {
      validUntilStr = d.toISOString().slice(0, 10);
    }
  }
  const isGiftCard = Boolean(row.is_gift_card);
  const rawValue = Number(row.discount_value) || 0;
  const initialAmountCents = isGiftCard
    ? (row.initial_amount_cents != null ? Number(row.initial_amount_cents) : rawValue)
    : undefined;
  const remainingAmountCents = isGiftCard
    ? (row.remaining_amount_cents != null ? Number(row.remaining_amount_cents) : rawValue)
    : undefined;
  return {
    id: String(row.id),
    code: String(row.code || '').toUpperCase().trim(),
    city: normalizeCityDisplay(row.festival_id),
    type: row.discount_type === 'fixed_amount' ? 'fixed_amount' : 'percentage',
    value: isGiftCard && remainingAmountCents != null ? remainingAmountCents : rawValue,
    usedCount: Number(row.current_uses) || 0,
    maxUses: Number(row.max_uses) || 500,
    totalDiscountGrantedCents: Number(row.total_discount_granted_cents) || 0,
    validUntil: validUntilStr,
    isActive: Boolean(row.is_active),
    isGiftCard,
    initialAmountCents,
    remainingAmountCents,
    buyerName: row.buyer_name || undefined,
    buyerEmail: row.buyer_email || undefined,
    recipientName: row.recipient_name || undefined,
    recipientEmail: row.recipient_email || undefined,
    personalMessage: row.personal_message || undefined,
    deliveryMode: row.delivery_mode === 'recipient' ? 'recipient' : isGiftCard ? 'self' : undefined,
    sourceOrderNumber: row.source_order_number || undefined,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : undefined,
  };
}

async function ensureDbTableReady(): Promise<boolean> {
  try {
    const status = await checkDbConnection();
    if (!status.ok) return false;
    if (!dbTableInitialized) {
      // Idempotent schema extension for Gift Cards with automatic remaining balance
      await queryClient.unsafe(`
        ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS is_gift_card BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS initial_amount_cents INTEGER;
        ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS remaining_amount_cents INTEGER;
        ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS buyer_name TEXT;
        ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS buyer_email TEXT;
        ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS recipient_name TEXT;
        ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS recipient_email TEXT;
        ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS personal_message TEXT;
        ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS delivery_mode TEXT DEFAULT 'self';
        ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS source_order_number TEXT;
        ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW();
        CREATE TABLE IF NOT EXISTS gift_card_transactions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          discount_code_id UUID REFERENCES discount_codes(id) ON DELETE SET NULL,
          code TEXT NOT NULL,
          order_number TEXT,
          festival_id TEXT,
          type TEXT NOT NULL,
          amount_cents INTEGER NOT NULL,
          balance_after_cents INTEGER NOT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS gift_card_tx_code_idx ON gift_card_transactions (code);
      `);
      for (const def of DEFAULT_COUPONS) {
        const parsedValidUntil = new Date(`${def.validUntil}T23:59:59Z`);
        const validUntilIso = isNaN(parsedValidUntil.getTime())
          ? '2026-12-31T23:59:59.000Z'
          : parsedValidUntil.toISOString();
        await queryClient`
          INSERT INTO discount_codes (
            code,
            festival_id,
            discount_type,
            discount_value,
            max_uses,
            current_uses,
            total_discount_granted_cents,
            valid_until,
            is_active
          )
          VALUES (
            ${def.code},
            ${def.city},
            ${def.type},
            ${def.value},
            ${def.maxUses},
            ${def.usedCount},
            ${def.totalDiscountGrantedCents},
            ${validUntilIso},
            ${def.isActive}
          )
          ON CONFLICT (code) DO NOTHING
        `;
      }
      dbTableInitialized = true;
    }
    return true;
  } catch (err) {
    console.error('[CouponsRepository] ensureDbTableReady failed:', err);
    return false;
  }
}

function ensureCouponsStore() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(COUPONS_FILE)) {
      fs.writeFileSync(COUPONS_FILE, JSON.stringify({ coupons: DEFAULT_COUPONS }, null, 2), 'utf8');
    }
  } catch (err) {
    console.warn('[CouponsRepository] Could not create coupons store file:', err);
  }
}

function loadCouponsStore() {
  memoryCoupons.clear();
  DEFAULT_COUPONS.forEach((c) => memoryCoupons.set(c.code.toUpperCase(), { ...c }));

  try {
    ensureCouponsStore();
    if (fs.existsSync(COUPONS_FILE)) {
      const raw = fs.readFileSync(COUPONS_FILE, 'utf8').replace(/^\uFEFF/, '').trim();
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.coupons)) {
        for (const c of parsed.coupons) {
          if (c && c.code) {
            const normalized: StoredCoupon = {
              ...c,
              code: String(c.code).toUpperCase().trim(),
              city: normalizeCityDisplay(c.city),
            };
            memoryCoupons.set(normalized.code, normalized);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[CouponsRepository] Error loading coupons store:', err);
  }
}

function saveCouponsStore() {
  try {
    ensureCouponsStore();
    const list = Array.from(memoryCoupons.values());
    fs.writeFileSync(COUPONS_FILE, JSON.stringify({ coupons: list }, null, 2), 'utf8');
  } catch (err) {
    console.warn('[CouponsRepository] Error saving coupons store:', err);
  }
}

loadCouponsStore();

let lastCouponsSyncAt = 0;
let inFlightCouponsSync: Promise<void> | null = null;
const COUPONS_CACHE_TTL_MS = 30000;

export class CouponsRepository {
  /**
   * Synchronize in-memory cache from PostgreSQL/Supabase with 30s TTL + in-flight deduplication
   * so 500 concurrent visitors never trigger 500 simultaneous DB queries.
   */
  static async syncFromDb(force = false): Promise<void> {
    const now = Date.now();
    if (!force && lastCouponsSyncAt > 0 && now - lastCouponsSyncAt < COUPONS_CACHE_TTL_MS) {
      return;
    }
    if (inFlightCouponsSync) {
      return inFlightCouponsSync;
    }

    inFlightCouponsSync = (async () => {
      try {
        await ensureDbTableReady();
        const rows = await queryClient.unsafe(
          'SELECT * FROM discount_codes ORDER BY created_at DESC NULLS LAST, valid_until ASC NULLS LAST, code ASC'
        );

        if (Array.isArray(rows)) {
          memoryCoupons.clear();
          for (const r of rows) {
            const mapped = mapDbRowToCoupon(r);
            if (mapped.code) {
              memoryCoupons.set(mapped.code, mapped);
            }
          }
          lastCouponsSyncAt = Date.now();
          if (!isVercel) {
            saveCouponsStore();
          }
        }
      } catch (err) {
        console.warn('[CouponsRepository] DB sync failed:', err);
        const requireDb = isVercel || Boolean(process.env.DATABASE_URL);
        if (requireDb && lastCouponsSyncAt === 0) {
          throw err;
        }
      } finally {
        inFlightCouponsSync = null;
      }
    })();

    return inFlightCouponsSync;
  }

  static async getAll(festivalId?: string, forceSync = false): Promise<StoredCoupon[]> {
    await this.syncFromDb(forceSync);
    const all = Array.from(memoryCoupons.values());
    if (!festivalId || festivalId === 'all') return all;
    return all.filter((c) => cityMatchesFestival(c.city, festivalId));
  }

  static async getByCode(code: string): Promise<StoredCoupon | undefined> {
    if (!code) return undefined;
    const clean = code.trim().toUpperCase();
    await this.syncFromDb();
    const cached = memoryCoupons.get(clean);
    if (cached) return cached;

    // On cache miss, perform a direct indexed lookup so newly created coupons
    // work immediately across all Vercel serverless instances without waiting for the 30s TTL.
    try {
      const rows = await queryClient`
        SELECT * FROM discount_codes WHERE UPPER(code) = ${clean} LIMIT 1
      `;
      if (Array.isArray(rows) && rows.length > 0) {
        const mapped = mapDbRowToCoupon(rows[0]);
        if (mapped.code) {
          memoryCoupons.set(mapped.code, mapped);
          return mapped;
        }
      }
    } catch (err) {
      console.warn('[CouponsRepository] Direct getByCode lookup failed:', err);
    }

    return undefined;
  }

  static async create(input: {
    code: string;
    city?: string;
    type: 'percentage' | 'fixed_amount';
    value: number;
    maxUses?: number;
    validUntil?: string;
  }): Promise<StoredCoupon> {
    const cleanCode = input.code.trim().toUpperCase();
    const cityLabel = normalizeCityDisplay(input.city);
    const discountType = input.type === 'fixed_amount' ? 'fixed_amount' : 'percentage';
    const discountValue = Math.max(0, Math.round(Number(input.value) || 0));
    const maxUses = Math.max(1, Math.round(Number(input.maxUses) || 500));
    const validUntilStr = input.validUntil || '2027-12-31';
    const validUntilTimestamp = new Date(`${validUntilStr}T23:59:59Z`);
    const validUntilIso = isNaN(validUntilTimestamp.getTime())
      ? '2027-12-31T23:59:59.000Z'
      : validUntilTimestamp.toISOString();
    const requireDb = isVercel || Boolean(process.env.DATABASE_URL);

    try {
      const ready = await ensureDbTableReady();
      if (ready) {
        const rows = await queryClient`
          INSERT INTO discount_codes (
            code,
            festival_id,
            discount_type,
            discount_value,
            max_uses,
            current_uses,
            total_discount_granted_cents,
            valid_until,
            is_active
          )
          VALUES (
            ${cleanCode},
            ${cityLabel},
            ${discountType},
            ${discountValue},
            ${maxUses},
            0,
            0,
            ${validUntilIso},
            true
          )
          ON CONFLICT (code) DO UPDATE SET
            festival_id = EXCLUDED.festival_id,
            discount_type = EXCLUDED.discount_type,
            discount_value = EXCLUDED.discount_value,
            max_uses = EXCLUDED.max_uses,
            valid_until = EXCLUDED.valid_until,
            is_active = true
          RETURNING *
        `;
        if (rows.length > 0) {
          const saved = mapDbRowToCoupon(rows[0]);
          memoryCoupons.set(cleanCode, saved);
          lastCouponsSyncAt = Date.now();
          if (!isVercel) {
            saveCouponsStore();
          }
          return saved;
        }
      }
      if (requireDb) {
        throw new Error('Kon kortingscode niet opslaan in database (database niet gereed).');
      }
    } catch (err) {
      console.error('[CouponsRepository] DB insert failed:', err);
      if (requireDb) {
        throw err;
      }
    }

    const existing = memoryCoupons.get(cleanCode);
    const coupon: StoredCoupon = {
      id: existing?.id || crypto.randomUUID(),
      code: cleanCode,
      city: cityLabel,
      type: discountType,
      value: discountValue,
      usedCount: existing?.usedCount || 0,
      maxUses,
      totalDiscountGrantedCents: existing?.totalDiscountGrantedCents || 0,
      validUntil: validUntilStr,
      isActive: true,
    };

    memoryCoupons.set(cleanCode, coupon);
    saveCouponsStore();
    return coupon;
  }

  /**
   * Idempotently issues a new Gift Card (Cadeaubon) with automatic remaining balance.
   * If a gift card was already issued for sourceOrderNumber, returns the existing record.
   */
  static async createGiftCard(input: {
    amountCents: number;
    city?: string;
    buyerName?: string;
    buyerEmail?: string;
    recipientName?: string;
    recipientEmail?: string;
    personalMessage?: string;
    deliveryMode?: 'self' | 'recipient';
    sourceOrderNumber?: string;
    validUntil?: string;
    code?: string;
    txType?: 'issued' | 'manual';
  }): Promise<StoredCoupon> {
    const amountCents = Math.max(100, Math.round(Number(input.amountCents) || 0));
    const cityLabel = normalizeCityDisplay(input.city || 'Alle Festivals');
    const cleanOrderNum = input.sourceOrderNumber ? String(input.sourceOrderNumber).trim() : undefined;

    // 1. Idempotency guard on sourceOrderNumber
    if (cleanOrderNum) {
      const existing = await this.getBySourceOrderNumber(cleanOrderNum);
      if (existing) {
        return existing;
      }
    }

    // Default 2 years validity
    const defaultExpiry = new Date();
    defaultExpiry.setFullYear(defaultExpiry.getFullYear() + 2);
    const validUntilStr = input.validUntil || defaultExpiry.toISOString().slice(0, 10);
    const validUntilIso = `${validUntilStr}T23:59:59.000Z`;
    const deliveryMode: 'self' | 'recipient' =
      input.deliveryMode === 'recipient' && input.recipientEmail ? 'recipient' : 'self';

    let cleanCode = (input.code || '').trim().toUpperCase();
    if (!cleanCode) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const candidate = generateGiftCardCode();
        if (!memoryCoupons.has(candidate)) {
          cleanCode = candidate;
          break;
        }
      }
      if (!cleanCode) cleanCode = generateGiftCardCode();
    }

    const requireDb = isVercel || Boolean(process.env.DATABASE_URL);
    try {
      const ready = await ensureDbTableReady();
      if (ready) {
        const rows = await queryClient`
          INSERT INTO discount_codes (
            code,
            festival_id,
            discount_type,
            discount_value,
            max_uses,
            current_uses,
            total_discount_granted_cents,
            valid_until,
            is_active,
            is_gift_card,
            initial_amount_cents,
            remaining_amount_cents,
            buyer_name,
            buyer_email,
            recipient_name,
            recipient_email,
            personal_message,
            delivery_mode,
            source_order_number
          )
          VALUES (
            ${cleanCode},
            ${cityLabel},
            'fixed_amount',
            ${amountCents},
            999,
            0,
            0,
            ${validUntilIso},
            true,
            true,
            ${amountCents},
            ${amountCents},
            ${input.buyerName || null},
            ${input.buyerEmail ? input.buyerEmail.trim().toLowerCase() : null},
            ${input.recipientName || null},
            ${input.recipientEmail ? input.recipientEmail.trim().toLowerCase() : null},
            ${input.personalMessage ? input.personalMessage.trim().slice(0, 250) : null},
            ${deliveryMode},
            ${cleanOrderNum || null}
          )
          RETURNING *
        `;
        if (rows.length > 0) {
          const saved = mapDbRowToCoupon(rows[0]);
          memoryCoupons.set(saved.code, saved);
          lastCouponsSyncAt = Date.now();
          await queryClient`
            INSERT INTO gift_card_transactions (
              discount_code_id, code, order_number, festival_id, type, amount_cents, balance_after_cents
            )
            VALUES (
              ${saved.id},
              ${saved.code},
              ${cleanOrderNum || null},
              ${cityLabel},
              ${input.txType || 'issued'},
              ${amountCents},
              ${amountCents}
            )
          `.catch(() => {});
          if (!isVercel) {
            saveCouponsStore();
          }
          return saved;
        }
      }
      if (requireDb) {
        throw new Error('Kon cadeaubon niet opslaan in database.');
      }
    } catch (err) {
      console.error('[CouponsRepository] createGiftCard DB insert failed:', err);
      if (requireDb) throw err;
    }

    const fallback: StoredCoupon = {
      id: crypto.randomUUID(),
      code: cleanCode,
      city: cityLabel,
      type: 'fixed_amount',
      value: amountCents,
      usedCount: 0,
      maxUses: 999,
      totalDiscountGrantedCents: 0,
      validUntil: validUntilStr,
      isActive: true,
      isGiftCard: true,
      initialAmountCents: amountCents,
      remainingAmountCents: amountCents,
      buyerName: input.buyerName,
      buyerEmail: input.buyerEmail?.trim().toLowerCase(),
      recipientName: input.recipientName,
      recipientEmail: input.recipientEmail?.trim().toLowerCase(),
      personalMessage: input.personalMessage?.trim().slice(0, 250),
      deliveryMode,
      sourceOrderNumber: cleanOrderNum,
      createdAt: new Date().toISOString(),
    };
    memoryCoupons.set(cleanCode, fallback);
    saveCouponsStore();
    return fallback;
  }

  static async getBySourceOrderNumber(orderNumber: string): Promise<StoredCoupon | undefined> {
    if (!orderNumber) return undefined;
    const clean = orderNumber.trim();
    const withHash = clean.startsWith('#') ? clean : `#${clean}`;
    const withoutHash = clean.replace(/^#+/, '');

    for (const c of memoryCoupons.values()) {
      if (
        c.isGiftCard &&
        c.sourceOrderNumber &&
        (c.sourceOrderNumber === clean ||
          c.sourceOrderNumber === withHash ||
          c.sourceOrderNumber.replace(/^#+/, '') === withoutHash)
      ) {
        return c;
      }
    }

    try {
      const ready = await ensureDbTableReady();
      if (ready) {
        const rows = await queryClient`
          SELECT * FROM discount_codes
          WHERE is_gift_card = true
            AND (source_order_number = ${withHash} OR source_order_number = ${withoutHash})
          LIMIT 1
        `;
        if (Array.isArray(rows) && rows.length > 0) {
          const mapped = mapDbRowToCoupon(rows[0]);
          memoryCoupons.set(mapped.code, mapped);
          return mapped;
        }
      }
    } catch (err) {
      console.warn('[CouponsRepository] getBySourceOrderNumber failed:', err);
    }
    return undefined;
  }

  static async getTransactions(code: string): Promise<GiftCardTransaction[]> {
    const clean = (code || '').trim().toUpperCase();
    if (!clean) return [];
    try {
      const ready = await ensureDbTableReady();
      if (ready) {
        const rows = await queryClient`
          SELECT * FROM gift_card_transactions
          WHERE UPPER(code) = ${clean}
          ORDER BY created_at DESC
        `;
        return (rows || []).map((r: any) => ({
          id: String(r.id),
          code: String(r.code),
          orderNumber: r.order_number || null,
          festivalId: r.festival_id || null,
          type: (r.type || 'redeemed') as GiftCardTransaction['type'],
          amountCents: Number(r.amount_cents) || 0,
          balanceAfterCents: Number(r.balance_after_cents) || 0,
          createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
        }));
      }
    } catch (err) {
      console.warn('[CouponsRepository] getTransactions failed:', err);
    }
    return [];
  }

  static async listGiftCardsForEmail(email: string): Promise<StoredCoupon[]> {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail) return [];

    try {
      const ready = await ensureDbTableReady();
      if (ready) {
        const rows = await queryClient`
          SELECT * FROM discount_codes
          WHERE is_gift_card = true
            AND (LOWER(COALESCE(buyer_email, '')) = ${cleanEmail} OR LOWER(COALESCE(recipient_email, '')) = ${cleanEmail})
          ORDER BY created_at DESC
        `;
        if (Array.isArray(rows)) {
          const mapped = rows.map(mapDbRowToCoupon);
          for (const c of mapped) memoryCoupons.set(c.code, c);
          return mapped;
        }
      }
    } catch (err) {
      console.warn('[CouponsRepository] listGiftCardsForEmail DB lookup failed:', err);
    }

    // Fallback to in-memory cache
    return Array.from(memoryCoupons.values())
      .filter(
        (c) =>
          c.isGiftCard &&
          ((c.buyerEmail || '').toLowerCase() === cleanEmail ||
            (c.recipientEmail || '').toLowerCase() === cleanEmail)
      )
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  static async toggleActive(idOrCode: string, isActive: boolean): Promise<StoredCoupon | null> {
    const clean = (idOrCode || '').trim();
    if (!clean) return null;
    const requireDb = isVercel || Boolean(process.env.DATABASE_URL);

    try {
      const ready = await ensureDbTableReady();
      if (ready) {
        const rows = await queryClient`
          UPDATE discount_codes
          SET is_active = ${Boolean(isActive)}
          WHERE id::text = ${clean} OR UPPER(code) = ${clean.toUpperCase()}
          RETURNING *
        `;
        if (rows.length > 0) {
          const updated = mapDbRowToCoupon(rows[0]);
          memoryCoupons.set(updated.code, updated);
          lastCouponsSyncAt = Date.now();
          if (!isVercel) {
            saveCouponsStore();
          }
          return updated;
        }
        return null;
      }
      if (requireDb) {
        throw new Error('Database niet gereed bij wijzigen kortingscode.');
      }
    } catch (err) {
      console.error('[CouponsRepository] DB toggleActive failed:', err);
      if (requireDb) {
        throw err;
      }
    }

    for (const [key, val] of memoryCoupons.entries()) {
      if (val.id === clean || val.code === clean.toUpperCase()) {
        val.isActive = Boolean(isActive);
        memoryCoupons.set(key, val);
        saveCouponsStore();
        return val;
      }
    }
    return null;
  }

  static async deleteById(idOrCode: string): Promise<boolean> {
    const clean = (idOrCode || '').trim();
    if (!clean) return false;
    const requireDb = isVercel || Boolean(process.env.DATABASE_URL);

    let deletedInDb = false;
    try {
      const ready = await ensureDbTableReady();
      if (ready) {
        const rows = await queryClient`
          DELETE FROM discount_codes
          WHERE id::text = ${clean} OR UPPER(code) = ${clean.toUpperCase()}
          RETURNING code
        `;
        if (rows.length > 0) {
          deletedInDb = true;
          for (const r of rows) {
            memoryCoupons.delete(String(r.code).toUpperCase());
          }
          lastCouponsSyncAt = Date.now();
        }
        if (deletedInDb && !isVercel) {
          saveCouponsStore();
        }
        return deletedInDb;
      }
      if (requireDb) {
        throw new Error('Database niet gereed bij verwijderen kortingscode.');
      }
    } catch (err) {
      console.error('[CouponsRepository] DB delete failed:', err);
      if (requireDb) {
        throw err;
      }
    }

    for (const [key, val] of memoryCoupons.entries()) {
      if (val.id === clean || val.code === clean.toUpperCase()) {
        memoryCoupons.delete(key);
        deletedInDb = true;
      }
    }

    if (deletedInDb) {
      saveCouponsStore();
    }
    return deletedInDb;
  }

  static async validate(
    rawCode: string,
    festivalId?: string
  ): Promise<{
    valid: boolean;
    id?: string;
    isIwsMember?: boolean;
    isGiftCard?: boolean;
    initialAmountCents?: number;
    remainingAmountCents?: number;
    lidnummer?: string;
    memberName?: string;
    code?: string;
    type?: 'percentage' | 'fixed_amount';
    value?: number; // percentage (e.g. 10) or EUR amount (e.g. 50)
    valueCents?: number;
    message: string;
  }> {
    const code = (rawCode || '').trim().toUpperCase();
    if (!code) {
      return { valid: false, message: 'Voer een kortingscode, cadeauboncode of IWS-lidnummer in.' };
    }

    // 1. Check PostgreSQL / Supabase database FIRST so any custom code or gift card always takes priority
    const coupon = await this.getByCode(code);

    if (coupon) {
      if (coupon.isGiftCard) {
        const remainingCents =
          coupon.remainingAmountCents != null ? coupon.remainingAmountCents : coupon.value;
        const initialCents =
          coupon.initialAmountCents != null ? coupon.initialAmountCents : coupon.value;

        if (remainingCents <= 0) {
          return {
            valid: false,
            isGiftCard: true,
            code: coupon.code,
            initialAmountCents: initialCents,
            remainingAmountCents: 0,
            message: 'Het saldo van deze cadeaubon is volledig besteed.',
          };
        }

        if (!coupon.isActive) {
          return {
            valid: false,
            isGiftCard: true,
            code: coupon.code,
            message: 'Deze cadeaubon is momenteel gepauzeerd of niet actief.',
          };
        }

        if (!cityMatchesFestival(coupon.city, festivalId)) {
          return {
            valid: false,
            isGiftCard: true,
            code: coupon.code,
            message: `Deze cadeaubon is alleen geldig voor ${coupon.city}.`,
          };
        }

        if (coupon.validUntil) {
          const expiry = new Date(coupon.validUntil + 'T23:59:59');
          if (!isNaN(expiry.getTime()) && new Date() > expiry) {
            return {
              valid: false,
              isGiftCard: true,
              code: coupon.code,
              message: 'Deze cadeaubon is verlopen.',
            };
          }
        }

        const eurAmount = remainingCents / 100;
        return {
          valid: true,
          id: coupon.id,
          code: coupon.code,
          isGiftCard: true,
          type: 'fixed_amount',
          value: eurAmount,
          valueCents: remainingCents,
          initialAmountCents: initialCents,
          remainingAmountCents: remainingCents,
          message: `Cadeaubon ${coupon.code} actief: € ${eurAmount.toFixed(2).replace('.', ',')} tegoed beschikbaar (restsaldo blijft bewaard).`,
        };
      }

      if (!coupon.isActive) {
        return {
          valid: false,
          message: 'Deze kortingscode is momenteel gepauzeerd of niet meer actief.',
        };
      }

      if (!cityMatchesFestival(coupon.city, festivalId)) {
        return {
          valid: false,
          message: `Deze kortingscode is alleen geldig voor ${coupon.city}.`,
        };
      }

      if (coupon.maxUses > 0 && coupon.usedCount >= coupon.maxUses) {
        return {
          valid: false,
          message: 'Deze kortingscode heeft het maximale aantal gebruiksmomenten bereikt.',
        };
      }

      if (coupon.validUntil) {
        const expiry = new Date(coupon.validUntil + 'T23:59:59');
        if (!isNaN(expiry.getTime()) && new Date() > expiry) {
          return {
            valid: false,
            message: 'Deze kortingscode is verlopen.',
          };
        }
      }

      if (coupon.type === 'percentage') {
        const entreeOnlyNote = coupon.code === 'NEW10' ? ' op entreetickets' : '';
        return {
          valid: true,
          id: coupon.id,
          code: coupon.code,
          type: 'percentage',
          value: coupon.value,
          message: `Kortingscode ${coupon.code} toegepast: ${coupon.value}% korting${entreeOnlyNote} verwerkt.`,
        };
      } else {
        const eurAmount = coupon.value / 100;
        return {
          valid: true,
          id: coupon.id,
          code: coupon.code,
          type: 'fixed_amount',
          value: eurAmount,
          valueCents: coupon.value,
          message: `Kortingscode ${coupon.code} toegepast: € ${eurAmount.toFixed(2).replace('.', ',')} korting verwerkt.`,
        };
      }
    }

    // 2. Live Conscribo IWS Membership & Cross-Festival 1x Free Ticket Validation
    const normalizedLidnummer = normalizeIwsLidnummer(code);
    if (normalizedLidnummer) {
      const member = await ConscriboService.findMemberByLidnummer(code);
      if (!member) {
        return {
          valid: false,
          isIwsMember: true,
          lidnummer: normalizedLidnummer,
          message: `✗ IWS-lidnummer #${normalizedLidnummer} is niet gevonden in het ledenbestand.`,
        };
      }

      if (member.status !== 'actief') {
        return {
          valid: false,
          isIwsMember: true,
          lidnummer: member.lidnummer,
          message: `✗ Het IWS-lidmaatschap voor #${member.lidnummer} is verlopen.`,
        };
      }

      // Check that the member's eind_lidmaatschap covers the 2027 festival season (>= 2027-11-15)
      if (!member.isManual && member.eindDatum && member.eindDatum < '2027-11-15') {
        const [yyyy, mm, dd] = member.eindDatum.slice(0, 10).split('-');
        const endFormatted = dd && mm && yyyy ? `${dd}-${mm}-${yyyy}` : member.eindDatum;
        return {
          valid: false,
          isIwsMember: true,
          lidnummer: member.lidnummer,
          message: `✗ Uw huidige IWS-lidmaatschap loopt t/m ${endFormatted}. U kunt uw IWS-ledenkorting voor 2027 gebruiken zodra uw lidmaatschap voor het nieuwe jaar is verlengd.`,
        };
      }

      if (member.iwf2027 && !member.claim) {
        // Self-heal stale Conscribo iwf_2027 entries that point to a cancelled/expired/unpaid Whiskytix order
        let iwf2027IsActive = true;
        const orderMatch = member.iwf2027.match(/#?WF-\d{4}-[A-Z0-9]+/i);
        if (orderMatch) {
          try {
            const refOrderNum = orderMatch[0].startsWith('#') ? orderMatch[0] : `#${orderMatch[0]}`;
            const refOrder = await OrdersRepository.findOrder(refOrderNum);
            if (refOrder) {
              if (
                refOrder.status === 'cancelled' ||
                refOrder.status === 'expired' ||
                refOrder.status === 'failed' ||
                refOrder.status === 'refunded'
              ) {
                iwf2027IsActive = false;
                await ConscriboService.clearClaimInConscribo(member.lidnummer).catch(() => {});
              } else if (refOrder.status !== 'paid') {
                iwf2027IsActive = false;
              }
            }
          } catch {}
        }

        if (iwf2027IsActive) {
          return {
            valid: false,
            isIwsMember: true,
            lidnummer: member.lidnummer,
            message: `✗ Uw jaarlijkse IWS-ledenkorting (#${member.lidnummer}) is voor 2027 al gebruikt (${member.iwf2027}).`,
          };
        }
      }

      const existingClaim = member.claim || (await ConscriboService.getClaim(member.lidnummer));
      if (existingClaim) {
        let claimIsPaidOrActive = true;
        let shouldReleaseClaimNow = false;
        if (existingClaim.orderNumber && existingClaim.orderNumber !== 'HANDMATIG') {
          try {
            const claimedOrder = await OrdersRepository.findOrder(existingClaim.orderNumber);
            if (claimedOrder) {
              if (
                claimedOrder.status === 'cancelled' ||
                claimedOrder.status === 'expired' ||
                claimedOrder.status === 'failed' ||
                claimedOrder.status === 'refunded'
              ) {
                claimIsPaidOrActive = false;
                shouldReleaseClaimNow = true;
              } else if (claimedOrder.status !== 'paid') {
                // Allow member to return from Mollie and adjust their cart immediately without hitting a 90s lockout.
                // Keep the claim attached to the pending order until a new checkout cancels & replaces it.
                claimIsPaidOrActive = false;
              }
            }
          } catch {}
        }

        if (!claimIsPaidOrActive) {
          if (shouldReleaseClaimNow) {
            await ConscriboService.releaseClaim(member.lidnummer);
          }
        } else {
          return {
            valid: false,
            isIwsMember: true,
            lidnummer: member.lidnummer,
            message: `✗ Uw jaarlijkse IWS-ledenkorting (#${member.lidnummer}) is voor 2027 al gebruikt bij ${existingClaim.festivalName}.`,
          };
        }
      }

      const festDiscount = getIwsDiscountForFestival(festivalId);
      return {
        valid: true,
        isIwsMember: true,
        lidnummer: member.lidnummer,
        memberName: member.volledigeNaam,
        code: `WS-${member.lidnummer}`,
        type: 'fixed_amount',
        value: festDiscount.discountEur,
        valueCents: festDiscount.discountCents,
        message: `✓ IWS-lid #${member.lidnummer} actief: € ${festDiscount.discountFormatted} IWS-ledenkorting toegepast.`,
      };
    }

    return { valid: false, message: '✗ Ongeldige code of lidnummer. Probeer het opnieuw.' };
  }

  static async recordRedemption(
    rawCode: string,
    discountGrantedCents: number,
    context?: { orderNumber?: string; festivalId?: string }
  ): Promise<StoredCoupon | null> {
    const code = (rawCode || '').trim().toUpperCase();
    const usedCents = Math.round(discountGrantedCents);
    if (!code || usedCents <= 0) return null;

    try {
      const ready = await ensureDbTableReady();
      if (ready) {
        const existingRows = await queryClient`
          SELECT * FROM discount_codes WHERE UPPER(code) = ${code} LIMIT 1
        `;
        if (existingRows.length > 0 && Boolean(existingRows[0].is_gift_card)) {
          // Idempotency check: never double-deduct the same gift card for the same orderNumber
          if (context?.orderNumber) {
            const dup = await queryClient`
              SELECT id FROM gift_card_transactions
              WHERE UPPER(code) = ${code}
                AND order_number = ${context.orderNumber}
                AND type = 'redeemed'
              LIMIT 1
            `;
            if (dup.length > 0) {
              const current = mapDbRowToCoupon(existingRows[0]);
              memoryCoupons.set(code, current);
              return current;
            }
          }

          const rows = await queryClient`
            UPDATE discount_codes
            SET
              current_uses = current_uses + 1,
              total_discount_granted_cents = COALESCE(total_discount_granted_cents, 0) + ${usedCents},
              remaining_amount_cents = GREATEST(0, COALESCE(remaining_amount_cents, discount_value) - ${usedCents}),
              is_active = CASE
                WHEN GREATEST(0, COALESCE(remaining_amount_cents, discount_value) - ${usedCents}) <= 0 THEN false
                ELSE is_active
              END
            WHERE UPPER(code) = ${code}
            RETURNING *
          `;
          if (rows.length > 0) {
            const updated = mapDbRowToCoupon(rows[0]);
            memoryCoupons.set(code, updated);
            lastCouponsSyncAt = Date.now();
            await queryClient`
              INSERT INTO gift_card_transactions (
                discount_code_id, code, order_number, festival_id, type, amount_cents, balance_after_cents
              )
              VALUES (
                ${updated.id},
                ${updated.code},
                ${context?.orderNumber || null},
                ${context?.festivalId || null},
                'redeemed',
                ${usedCents},
                ${updated.remainingAmountCents ?? 0}
              )
            `.catch(() => {});
            if (!isVercel) saveCouponsStore();
            return updated;
          }
        }

        const rows = await queryClient`
          UPDATE discount_codes
          SET
            current_uses = current_uses + 1,
            total_discount_granted_cents = COALESCE(total_discount_granted_cents, 0) + ${usedCents},
            is_active = CASE
              WHEN max_uses IS NOT NULL AND max_uses > 0 AND (current_uses + 1) >= max_uses THEN false
              ELSE is_active
            END
          WHERE UPPER(code) = ${code}
          RETURNING *
        `;
        if (rows.length > 0) {
          const updated = mapDbRowToCoupon(rows[0]);
          memoryCoupons.set(code, updated);
          lastCouponsSyncAt = Date.now();
          if (!isVercel) saveCouponsStore();
          return updated;
        }
      }
    } catch (err) {
      console.warn('[CouponsRepository] DB recordRedemption fallback:', err);
    }

    const coupon = memoryCoupons.get(code);
    if (coupon) {
      coupon.usedCount = (coupon.usedCount || 0) + 1;
      coupon.totalDiscountGrantedCents = (coupon.totalDiscountGrantedCents || 0) + usedCents;
      if (coupon.isGiftCard) {
        const curRem = coupon.remainingAmountCents ?? coupon.value;
        const nextRem = Math.max(0, curRem - usedCents);
        coupon.remainingAmountCents = nextRem;
        coupon.value = nextRem;
        if (nextRem <= 0) coupon.isActive = false;
      } else if (coupon.maxUses > 0 && coupon.usedCount >= coupon.maxUses) {
        coupon.isActive = false;
      }
      memoryCoupons.set(code, coupon);
      saveCouponsStore();
      return coupon;
    }
    return null;
  }
}
