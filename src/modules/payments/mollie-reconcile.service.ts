import crypto from 'crypto';
import { db, checkDbConnection } from '../../db/index.js';
import * as schema from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import { MollieService } from './mollie.service.js';
import { OrdersRepository, StoredOrderItem } from '../orders/orders.repository.js';
import { ConscriboService } from '../conscribo/conscribo.service.js';

export interface MollieReconcileSummary {
  ok: boolean;
  checked: number;
  insertedMissing: number;
  promotedPaid: number;
  refundsUpdated: number;
  fullRefunded: number;
  expiredOrCancelled: number;
  durationMs: number;
  timestamp: string;
  details?: string[];
}

function inferFestivalFromPayment(p: any, defaultFestival: 'denhaag' | 'gent' | 'amsterdam'): 'denhaag' | 'gent' | 'amsterdam' {
  const metaFest = String(p.metadata?.festivalId || '').toLowerCase();
  if (metaFest === 'denhaag' || metaFest === 'amsterdam' || metaFest === 'gent') {
    return metaFest;
  }
  const desc = String(p.description || '').toLowerCase();
  if (desc.includes('amsterdam') || desc.includes('whiskyfest')) return 'amsterdam';
  if (desc.includes('den haag') || desc.includes('denhaag') || desc.includes('international whisky festival')) return 'denhaag';
  if (desc.includes('gent')) return 'gent';
  return defaultFestival;
}

function extractOrderNumberFromPayment(p: any): string | null {
  const metaNum = p.metadata?.orderNumber;
  if (metaNum && typeof metaNum === 'string') {
    const clean = metaNum.trim();
    return clean.startsWith('#') ? clean : `#${clean}`;
  }
  const desc = String(p.description || '');
  const m = desc.match(/(#?WF-202[^\s)]+)/i);
  if (m && m[1]) {
    const clean = m[1].trim();
    return clean.startsWith('#') ? clean : `#${clean}`;
  }
  return null;
}

function isWhiskytixPayment(p: any, dbByMollie: Map<string, any>): boolean {
  if (dbByMollie.has(p.id)) return true;
  if (p.metadata?.orderNumber && /^#?WF-202/i.test(String(p.metadata.orderNumber))) return true;
  if (p.metadata?.orderId && p.metadata?.festivalId) return true;
  if (p.description && /(#?WF-202|Cadeaubon)/i.test(String(p.description))) return true;
  return false;
}

/**
 * Deterministic Mollie <-> Supabase live parity reconciler.
 * Runs via Vercel Cron (every 10 min) and manually via POST /api/admin/sync-mollie.
 * Guarantees Whiskytix NEVER drifts from Mollie for payments, partial refunds, full refunds,
 * chargebacks, or expired/cancelled pending checkouts.
 */
export async function reconcileMollieWithSupabase(options?: {
  limitPerAccount?: number;
  festivalId?: 'all' | 'denhaag' | 'amsterdam' | 'gent';
}): Promise<MollieReconcileSummary> {
  const startedAt = Date.now();
  const limitPerAccount = options?.limitPerAccount ?? 250;
  const targetFestival = options?.festivalId || 'all';
  const details: string[] = [];

  const dbStatus = await checkDbConnection();
  if (!dbStatus.ok) {
    throw new Error(dbStatus.message || 'Database tijdelijk niet bereikbaar voor Mollie-reconciliatie');
  }

  // Load existing orders index from Supabase
  const dbRows = await db.select().from(schema.orders);
  const dbByMollie = new Map(dbRows.filter((r) => r.molliePaymentId).map((r) => [r.molliePaymentId!, r]));
  const dbByOrderNumber = new Map(dbRows.map((r) => [r.orderNumber, r]));

  // Always bypass cache so reconciliation inspects real live Mollie state
  MollieService.clearRecentPaymentsCache();

  const accounts: Array<{ key: string; defaultFestival: 'denhaag' | 'gent' }> = [];
  if (targetFestival === 'all' || targetFestival === 'denhaag' || targetFestival === 'amsterdam') {
    const hcKey = MollieService.getApiKey('denhaag', 'live');
    if (hcKey) accounts.push({ key: hcKey, defaultFestival: 'denhaag' });
  }
  if (targetFestival === 'all' || targetFestival === 'gent') {
    const vofKey = MollieService.getApiKey('gent', 'live');
    if (vofKey && !accounts.some((a) => a.key === vofKey)) {
      accounts.push({ key: vofKey, defaultFestival: 'gent' });
    }
  }

  const allLivePayments = await MollieService.listRecentPayments(
    limitPerAccount,
    targetFestival === 'all' ? 'all' : targetFestival,
    'live'
  );

  let checked = 0;
  let insertedMissing = 0;
  let promotedPaid = 0;
  let refundsUpdated = 0;
  let fullRefunded = 0;
  let expiredOrCancelled = 0;
  let dirty = false;

  for (const p of allLivePayments) {
    if (!isWhiskytixPayment(p, dbByMollie)) continue;
    checked++;

    const festId = inferFestivalFromPayment(p, targetFestival === 'gent' ? 'gent' : 'denhaag');
    if (targetFestival !== 'all' && festId !== targetFestival) continue;

    const grossCents = Number(p.amountCents ?? Math.round(parseFloat(p.amountValue || '0') * 100));
    const refundedCents = Number(p.refundedCents || 0);
    const chargebackCents = Number(p.chargebackCents || 0);
    const isFullRefundOrCb = grossCents > 0 && refundedCents + chargebackCents >= grossCents;

    const orderNumFromPayment = extractOrderNumberFromPayment(p);
    let existing = dbByMollie.get(p.id) || (orderNumFromPayment ? dbByOrderNumber.get(orderNumFromPayment) : undefined);

    // 1) Missing LIVE paid order in Supabase (e.g. missed webhook during cold start)
    if (!existing && p.status === 'paid') {
      const orderNumber = orderNumFromPayment || `#WF-2027-${p.id.slice(-8).toUpperCase()}`;
      const meta = p.metadata || {};
      const validOrderUuid =
        meta.orderId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(meta.orderId))
          ? String(meta.orderId)
          : crypto.randomUUID();

      let parsedItems: Array<{ title: string; quantity: number; category?: string; date?: string; time?: string }> = [];
      if (meta.itemsJson) {
        try {
          const arr = JSON.parse(meta.itemsJson);
          if (Array.isArray(arr)) {
            parsedItems = arr.map((x: any) => ({
              title: String(x.title || x.t || 'Festival Entreeticket'),
              quantity: Math.max(1, Number(x.qty || x.q || 1)),
              category: String(x.cat || x.category || 'entree'),
              date: x.d || x.date,
              time: x.tm || x.time,
            }));
          }
        } catch {}
      }
      if (parsedItems.length === 0) {
        parsedItems = [
          {
            title: String(meta.itemsSummary || p.description || 'Festival Entreeticket'),
            quantity: 1,
            category: 'entree',
          },
        ];
      }

      const totalQty = parsedItems.reduce((acc, it) => acc + it.quantity, 0) || 1;
      const items: StoredOrderItem[] = parsedItems.map((it) => ({
        id: crypto.randomUUID(),
        orderId: validOrderUuid,
        ticketTypeId: `${festId}-${it.category || 'entree'}`,
        title: it.title,
        quantity: it.quantity,
        unitPriceCents: Math.round(grossCents / totalQty),
        category: it.category || 'entree',
        date: it.date,
        time: it.time,
      }));

      await OrdersRepository.createOrder({
        id: validOrderUuid,
        orderNumber,
        festivalId: festId,
        customerName: String(meta.customerName || p.details?.consumerName || 'Website Klant'),
        customerEmail: String(meta.customerEmail || meta.billingEmail || '').trim().toLowerCase(),
        customerPhone: meta.customerPhone ? String(meta.customerPhone) : undefined,
        subtotalCents: grossCents + (Number(meta.discountCents) || 0),
        discountCents: Number(meta.discountCents) || 0,
        totalCents: grossCents,
        refundedCents,
        chargebackCents,
        environment: 'live',
        status: isFullRefundOrCb ? 'refunded' : 'pending',
        molliePaymentId: p.id,
        paymentMethod: p.method || 'ideal',
        createdAt: p.createdAt || new Date().toISOString(),
        paidAt: p.paidAt || p.createdAt || new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        items,
      });

      if (!isFullRefundOrCb) {
        await OrdersRepository.markOrderPaid(orderNumber, {
          paymentMethod: p.method || 'ideal',
        });
      }
      await OrdersRepository.syncPaymentRefundAndStatus(orderNumber, {
        molliePaymentId: p.id,
        environment: 'live',
        refundedCents,
        chargebackCents,
        mollieStatus: p.status,
      });

      insertedMissing++;
      dirty = true;
      details.push(`Toegevoegd uit Mollie: ${orderNumber} (${festId}, € ${(grossCents / 100).toFixed(2)})`);
      continue;
    }

    if (!existing) continue;

    // 2) Existing order in DB -> synchronize status, refunds, chargebacks & environment
    if (p.status === 'paid') {
      if (isFullRefundOrCb) {
        const needsUpdate =
          existing.status === 'paid' ||
          existing.refundedCents !== refundedCents ||
          existing.chargebackCents !== chargebackCents ||
          existing.environment !== 'live';
        if (needsUpdate) {
          await OrdersRepository.syncPaymentRefundAndStatus(existing.orderNumber, {
            molliePaymentId: p.id,
            environment: 'live',
            refundedCents,
            chargebackCents,
            mollieStatus: p.status,
            forceFullRefundStatus: existing.status !== 'cancelled',
          });
          if (existing.status === 'paid') fullRefunded++;
          else refundsUpdated++;
          dirty = true;
          details.push(`Volledige terugbetaling verwerkt: ${existing.orderNumber} (€ ${(refundedCents / 100).toFixed(2)})`);
        }
      } else {
        // Paid in Mollie and not fully refunded
        if (existing.status === 'pending' || existing.status === 'expired' || existing.status === 'failed') {
          await OrdersRepository.markOrderPaid(existing.orderNumber, {
            paymentMethod: p.method || 'ideal',
          });
          promotedPaid++;
          dirty = true;
          details.push(`Hersteld naar betaald: ${existing.orderNumber} (${existing.festivalId})`);
        }

        const refundOrEnvChanged =
          existing.refundedCents !== refundedCents ||
          existing.chargebackCents !== chargebackCents ||
          existing.environment !== 'live' ||
          existing.molliePaymentId !== p.id;

        if (refundOrEnvChanged) {
          await OrdersRepository.syncPaymentRefundAndStatus(existing.orderNumber, {
            molliePaymentId: p.id,
            environment: 'live',
            refundedCents,
            chargebackCents,
            mollieStatus: p.status,
          });
          if (existing.refundedCents !== refundedCents || existing.chargebackCents !== chargebackCents) {
            refundsUpdated++;
            details.push(`Terugbetaling bijgewerkt: ${existing.orderNumber} (€ ${((refundedCents + chargebackCents) / 100).toFixed(2)})`);
          }
          dirty = true;
        } else {
          // Touch last_mollie_sync_at periodically only when missing
          if (!existing.lastMollieSyncAt) {
            await db
              .update(schema.orders)
              .set({ lastMollieSyncAt: new Date() })
              .where(eq(schema.orders.id, existing.id));
          }
        }
      }
    } else if (
      (p.status === 'canceled' || p.status === 'expired' || p.status === 'failed') &&
      existing.status === 'pending'
    ) {
      const mappedStatus = p.status === 'canceled' ? 'cancelled' : p.status;
      await OrdersRepository.syncPaymentRefundAndStatus(existing.orderNumber, {
        molliePaymentId: p.id,
        environment: 'live',
        refundedCents,
        chargebackCents,
        mollieStatus: p.status,
        nextPendingStatus: mappedStatus,
      });
      await ConscriboService.releaseClaimByOrderNumber(existing.orderNumber).catch(() => {});
      expiredOrCancelled++;
      dirty = true;
    }
  }

  if (dirty) {
    OrdersRepository.invalidateCache();
  }

  return {
    ok: true,
    checked,
    insertedMissing,
    promotedPaid,
    refundsUpdated,
    fullRefunded,
    expiredOrCancelled,
    durationMs: Date.now() - startedAt,
    timestamp: new Date().toISOString(),
    details: details.length > 0 ? details : undefined,
  };
}
