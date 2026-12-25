import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { db, checkDbConnection } from '../../db/index.js';
import * as schema from '../../db/schema.js';
import { and, eq, ilike, inArray, ne } from 'drizzle-orm';
import { buildQrPayload, generateTicketSignature } from '../tickets/qr.service.js';
import { GhlSyncService } from '../ghl/ghl.sync.service.js';
import { GhlCatalogService } from '../ghl/ghl.catalog.service.js';
import { MollieService } from '../payments/mollie.service.js';
import { ConscriboService } from '../conscribo/conscribo.service.js';

export interface GiftCardOrderMeta {
  deliveryMode: 'self' | 'recipient';
  buyerName: string;
  buyerEmail: string;
  recipientName?: string;
  recipientEmail?: string;
  personalMessage?: string;
  amountCents: number;
  validUntil?: string;
  issuedCode?: string;
}

export interface StoredOrderItem {
  id: string;
  orderId: string;
  ticketTypeId: string;
  title: string;
  quantity: number;
  unitPriceCents: number;
  category?: string;
  timeslot?: string;
  delivery?: string;
  date?: string;
  time?: string;
  metadata?: string;
  giftCard?: GiftCardOrderMeta;
}

export interface StoredIssuedTicket {
  id: string;
  orderId: string;
  ticketTypeId?: string;
  ticketCode: string;
  qrPayload: string;
  qrPayloadHash: string;
  attendeeName: string;
  status: 'valid' | 'checked_in' | 'cancelled' | 'swapped';
  sessionTitle: string;
  cityName: string;
  dateStr: string;
  timeStr: string;
  pdfUrl: string;
  checkedInAt?: string | null;
  swappedToTicketId?: string;
  swappedToTicketCode?: string;
  replacedTicketCode?: string;
  swapReason?: string;
  swappedAt?: string;
  createdAt: string;
}

export interface StoredOrder {
  id: string;
  orderNumber: string;
  festivalId: 'gent' | 'denhaag' | 'amsterdam';
  customerName: string;
  firstName?: string;
  lastName?: string;
  customerEmail: string;
  customerPhone?: string;
  portalBaseUrl?: string;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  refundedCents?: number;
  chargebackCents?: number;
  discountCodeId?: string | null;
  promoCode?: string;
  promoDiscountCents?: number;
  status: 'pending' | 'paid' | 'expired' | 'failed' | 'refunded' | 'cancelled';
  molliePaymentId?: string | null;
  paymentMethod?: string | null;
  createdAt: string;
  paidAt?: string | null;
  expiresAt: string;
  lastMollieSyncAt?: string | null;
  shippingAddress?: {
    street: string;
    zip: string;
    city: string;
    country: string;
  };
  ageVerification?: {
    birthDate: string;
    idCheckAcknowledged: boolean;
    verifiedAt: string;
  };
  items: StoredOrderItem[];
  tickets: StoredIssuedTicket[];
  itemsSummary?: string;
  environment?: 'test' | 'live';
  ghlSynced?: boolean;
  ghlContactId?: string;
  ghlSyncedAt?: string;
}

import os from 'os';

const isVercel = process.env.VERCEL === '1' || process.env.AWS_LAMBDA_FUNCTION_NAME !== undefined;
const DATA_DIR = isVercel ? path.join(os.tmpdir(), '.data') : path.join(process.cwd(), '.data');
const STORE_FILE = path.join(DATA_DIR, 'orders-store.json');

// Memory cache & concurrency locks
const memoryOrders: Map<string, StoredOrder> = new Map();
const inFlightPaidLocks: Map<string, Promise<StoredOrder | null>> = new Map();

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_FILE)) {
    fs.writeFileSync(STORE_FILE, JSON.stringify({ orders: [] }, null, 2), 'utf8');
  }
}

function loadLocalStore() {
  try {
    ensureDataFile();
    let raw = fs.readFileSync(STORE_FILE, 'utf8');
    raw = raw.replace(/^\uFEFF/, '').trim();
    const parsed = JSON.parse(raw);
    memoryOrders.clear();
    if (Array.isArray(parsed.orders)) {
      let dirty = false;
      parsed.orders.forEach((o: StoredOrder) => {
        if (!o.orderNumber) return;
        if (
          o.orderNumber.startsWith('#WF-GENT-') ||
          o.orderNumber === '#WF-2026-COMP-19464' ||
          o.orderNumber === '#WF-2027-91633' ||
          o.orderNumber === '#WF-2026-DHTEST'
        ) {
          dirty = true;
          return;
        }
        if (o.orderNumber === '#WF-2026-41745' && o.festivalId !== 'gent') {
          o.festivalId = 'gent';
          dirty = true;
        }
        if (
          o.festivalId === 'denhaag' &&
          o.status === 'expired' &&
          o.orderNumber !== '#WF-2027-55880'
        ) {
          o.festivalId = 'gent';
          dirty = true;
        }
        if (o.status === 'paid') {
          o.ghlSynced = true;
          o.ghlContactId = o.ghlContactId || 'historical-synced';
        }
        memoryOrders.set(o.orderNumber, o);
        memoryOrders.set(o.id, o);
      });
      if (dirty) {
        saveLocalStore();
      }
    }
  } catch (err) {
    console.warn('Could not load local orders store:', err);
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let isWritingStore = false;
let pendingStoreWrite = false;

async function flushStoreToDisk(): Promise<void> {
  if (isWritingStore) {
    pendingStoreWrite = true;
    return;
  }
  isWritingStore = true;
  try {
    ensureDataFile();
    const uniqueOrders = Array.from(
      new Map(Array.from(memoryOrders.values()).map((o) => [o.orderNumber, o])).values()
    ).filter((o) => !o.orderNumber.startsWith('#WF-GENT-'));
    await fs.promises.writeFile(STORE_FILE, JSON.stringify({ orders: uniqueOrders }, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not save local orders store:', err);
  } finally {
    isWritingStore = false;
    if (pendingStoreWrite) {
      pendingStoreWrite = false;
      void flushStoreToDisk();
    }
  }
}

function saveLocalStore() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void flushStoreToDisk();
  }, 60);
}

// Initial load
loadLocalStore();

export class OrdersRepository {
  /**
   * Reload from disk into memory
   */
  static reloadStore() {
    loadLocalStore();
  }

  /**
   * Register or sync an order that was created from Mollie/external source
   */
  static registerSyncedOrder(order: StoredOrder) {
    if (!order || !order.orderNumber) return;
    if (order.status === 'paid') {
      order.ghlSynced = true;
    } else {
      order.tickets = [];
    }
    const existing = memoryOrders.get(order.orderNumber) || memoryOrders.get(order.id);
    if (!existing) {
      memoryOrders.set(order.orderNumber, order);
      memoryOrders.set(order.id, order);
      saveLocalStore();
    } else {
      if (order.environment) {
        existing.environment = order.environment;
      }
      if (order.festivalId) {
        existing.festivalId = order.festivalId;
      }
      if (order.customerName && (existing.customerName === 'Klant' || existing.customerName === 'Bezoeker')) {
        existing.customerName = order.customerName;
      }
      if (order.customerEmail && !existing.customerEmail) {
        existing.customerEmail = order.customerEmail;
      }
      if (order.status === 'paid') {
        existing.status = 'paid';
        existing.ghlSynced = true;
        if (order.paidAt) existing.paidAt = order.paidAt;
        if (Array.isArray(order.tickets) && order.tickets.length > 0) {
          existing.tickets = order.tickets;
        }
      } else {
        if (existing.status !== 'paid') {
          if (order.status === 'cancelled' || order.status === 'expired' || order.status === 'failed') {
            existing.status = order.status;
          }
          existing.tickets = [];
        }
      }
      saveLocalStore();
    }
  }

  /**
   * Clears all stored orders
   */
  private static lastDbReservedCache: { key: string; fetchedAt: number; map: Map<string, number> } | null = null;

  /**
   * Returns a map of ticketTypeId -> total quantity currently held in non-expired pending orders
   */
  static async getActiveReservedQuantitiesAsync(festivalId?: string): Promise<Map<string, number>> {
    const reserved = this.getActiveReservedQuantities(festivalId);
    const cacheKey = festivalId || 'all';
    const nowMs = Date.now();
    if (this.lastDbReservedCache && this.lastDbReservedCache.key === cacheKey && nowMs - this.lastDbReservedCache.fetchedAt < 2500) {
      for (const [k, v] of this.lastDbReservedCache.map.entries()) {
        reserved.set(k, (reserved.get(k) || 0) + v);
      }
      return reserved;
    }
    const now = new Date();
    const dbOnlyMap = new Map<string, number>();
    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        const pendingRows = await db
          .select()
          .from(schema.orders)
          .where(eq(schema.orders.status, 'pending'));

        const memoryOrderNums = new Set<string>();
        for (const o of memoryOrders.values()) {
          if (o && o.orderNumber) memoryOrderNums.add(o.orderNumber);
        }

        const activeDbOrderIds = pendingRows
          .filter((r) => {
            if (festivalId && r.festivalId !== festivalId) return false;
            if (memoryOrderNums.has(r.orderNumber)) return false;
            return r.expiresAt && new Date(r.expiresAt).getTime() > now.getTime();
          })
          .map((r) => r.id);

        if (activeDbOrderIds.length > 0) {
          const itemRows = await db
            .select()
            .from(schema.orderItems)
            .where(inArray(schema.orderItems.orderId, activeDbOrderIds));
          for (const it of itemRows) {
            if (it.ticketTypeId && it.quantity > 0) {
              reserved.set(it.ticketTypeId, (reserved.get(it.ticketTypeId) || 0) + it.quantity);
              dbOnlyMap.set(it.ticketTypeId, (dbOnlyMap.get(it.ticketTypeId) || 0) + it.quantity);
            }
          }
        }
        this.lastDbReservedCache = { key: cacheKey, fetchedAt: Date.now(), map: dbOnlyMap };
      }
    } catch {}
    return reserved;
  }

  static getActiveReservedQuantities(festivalId?: string): Map<string, number> {
    const now = Date.now();
    const reserved = new Map<string, number>();
    const seenOrders = new Set<string>();

    for (const o of memoryOrders.values()) {
      if (!o || !o.orderNumber || seenOrders.has(o.orderNumber)) continue;
      seenOrders.add(o.orderNumber);
      if (o.status !== 'pending') continue;
      if (festivalId && o.festivalId !== festivalId) continue;

      const exp = o.expiresAt ? new Date(o.expiresAt).getTime() : 0;
      if (exp > 0 && exp < now) continue;

      if (Array.isArray(o.items)) {
        for (const it of o.items) {
          if (it.ticketTypeId && it.quantity > 0) {
            reserved.set(it.ticketTypeId, (reserved.get(it.ticketTypeId) || 0) + it.quantity);
          }
          if (it.title && it.quantity > 0) {
            const cleanTitleKey = it.title.toLowerCase().replace(/[^a-z0-9]/g, '');
            if (cleanTitleKey) {
              reserved.set('title:' + cleanTitleKey, (reserved.get('title:' + cleanTitleKey) || 0) + it.quantity);
            }
          }
        }
      }
    }
    return reserved;
  }

  static clearOrders() {
    memoryOrders.clear();
    saveLocalStore();
  }
  /**
   * Generates next clean Order Number like #WF-2026-84387 (Den Haag) or #WF-2027-84387 (Gent/Amsterdam)
   */
  static generateOrderNumber(_festivalId: string = 'gent'): string {
    const randomDigits = Math.floor(100000 + Math.random() * 900000);
    const randomHex = crypto.randomBytes(1).toString('hex').toUpperCase();
    const year = '2027';
    return `#WF-${year}-${randomDigits}${randomHex}`;
  }

  /**
   * Intelligente datum & tijd bepaling op basis van festivalstad en sessietitel
   */
  static resolveSessionDateTime(
    cityNameOrFestivalId: string,
    sessionTitle: string,
    explicitDate?: string,
    explicitTime?: string
  ): { dateStr: string; timeStr: string; cityName: string } {
    const cityLower = (cityNameOrFestivalId || 'gent').toLowerCase();
    const titleLower = sessionTitle.toLowerCase();

    let cityName = 'Gent';
    if (cityLower.includes('amsterdam')) cityName = 'Amsterdam';
    else if (cityLower.includes('denhaag') || cityLower.includes('haag')) cityName = 'Den Haag';

    const cleanExplicitDate = (explicitDate || '').trim();
    const cleanExplicitTime = (explicitTime || '').trim();
    let dateStr = (cleanExplicitDate && cleanExplicitDate !== 'Festivaldag' && !/^datum volgt$/i.test(cleanExplicitDate)) ? cleanExplicitDate : '';
    let timeStr = (cleanExplicitTime && cleanExplicitTime !== 'Regulier' && !/^tijd volgt$/i.test(cleanExplicitTime) && !/^n\.?v\.?t\.?$/i.test(cleanExplicitTime))
      ? cleanExplicitTime.replace(/–/g, '-')
      : '';
    if (/^Afhalen Festival \(12$/i.test(dateStr)) dateStr = 'Afhalen Festival (12-14 nov 2027)';
    if (/^Verzending na festiv/i.test(dateStr)) dateStr = 'Verzending na festival (12-14 nov 2027)';
    if (/^Afhalen tijdens$/i.test(timeStr)) timeStr = 'Afhalen tijdens festival';
    timeStr = timeStr.replace(/\s+u$/i, ' UUR').replace(/\s+u\s+UUR$/i, ' UUR');

    // Check if sessionTitle contains an inline time range like "19:30 - 20:15"
    if (!timeStr) {
      const inlineTimeMatch = sessionTitle.match(/\b([0-2]?[0-9]:[0-5][0-9]\s*[-–—]\s*[0-2]?[0-9]:[0-5][0-9])\b/);
      if (inlineTimeMatch) {
        timeStr = `${inlineTimeMatch[1].replace(/–|—/g, '-')} UUR`;
      }
    }

    // Only if dateStr is missing, deduce from title and festival city
    if (!dateStr) {
      if (cityName === 'Gent') {
        if (titleLower.includes('zondag')) {
          dateStr = 'Zondag 3 oktober 2027';
        } else if (titleLower.includes('vrijdag')) {
          dateStr = 'Vrijdag 1 oktober 2027';
        } else if (titleLower.includes('botteling')) {
          dateStr = 'Afhalen Festival (1-2 okt 2027)';
        } else {
          dateStr = 'Zaterdag 2 oktober 2027';
        }
      } else if (cityName === 'Amsterdam') {
        dateStr = 'Zaterdag 16 januari 2027';
      } else {
        // Den Haag 2027
        if (titleLower.includes('zondag')) {
          dateStr = 'Zondag 14 november 2027';
        } else if (titleLower.includes('zaterdag')) {
          dateStr = 'Zaterdag 13 november 2027';
        } else if (titleLower.includes('botteling')) {
          const isShipping = titleLower.includes('verzend') || (explicitTime && explicitTime.toLowerCase().includes('verzend'));
          dateStr = isShipping ? 'Verzending na festival (12-14 nov 2027)' : 'Afhalen Festival (12-14 nov 2027)';
        } else if (titleLower.includes('munt') || titleLower.includes('glencairn')) {
          dateStr = 'Afhalen Festival (12-14 nov 2027)';
        } else {
          dateStr = 'Vrijdag 12 november 2027';
        }
      }
    }

    // Only if timeStr is missing, deduce from title and festival city
    if (!timeStr) {
      if (cityName === 'Gent') {
        if (titleLower.includes('fuji')) timeStr = '21:00 - 21:45 UUR';
        else if (titleLower.includes('jura')) timeStr = '12:15 - 13:00 UUR';
        else if (titleLower.includes('laphroaig')) timeStr = '13:30 - 14:15 UUR';
        else if (titleLower.includes('cvh')) timeStr = '12:15 - 13:00 UUR';
        else if (titleLower.includes('fettercairn')) timeStr = '15:00 - 15:45 UUR';
        else if (titleLower.includes('bowmore')) timeStr = '19:30 - 20:30 UUR';
        else if (titleLower.includes('suntory')) timeStr = '15:00 - 15:45 UUR';
        else if (titleLower.includes('boot')) timeStr = '12:00 - 13:00 UUR';
        else if (titleLower.includes('botteling')) timeStr = titleLower.includes('verzend') ? 'Verzending per post' : 'Afhalen tijdens festival';
        else if (titleLower.includes('lindores') && titleLower.includes('tasting')) timeStr = '12:15 - 13:00 UUR';
        else if (titleLower.includes('vip')) timeStr = '13:00 - 17:00 UUR';
        else if (titleLower.includes('avond')) timeStr = '19:00 - 23:00 UUR';
        else timeStr = '13:00 - 17:00 UUR';
      } else if (cityName === 'Amsterdam') {
        if (titleLower.includes('botteling') || titleLower.includes('kilchoman') || titleLower.includes('glen scotia')) {
          timeStr = titleLower.includes('verzend') ? 'Verzending per post' : 'Afhalen tijdens festival';
        } else {
          timeStr = titleLower.includes('avond') ? '19:00 - 23:00 UUR' : '13:00 - 17:00 UUR';
        }
      } else {
        // Den Haag
        if (titleLower.includes('botteling')) timeStr = titleLower.includes('verzend') ? 'Verzending per post' : 'Afhalen tijdens festival';
        else if (titleLower.includes('munt') || titleLower.includes('glencairn')) timeStr = 'Afhalen tijdens festival';
        else if (titleLower.includes('zondag')) timeStr = '13:00 - 17:00 UUR';
        else if (titleLower.includes('avond')) timeStr = '19:00 - 23:00 UUR';
        else if (titleLower.includes('vip')) timeStr = '13:00 - 17:00 UUR';
        else timeStr = '13:00 - 17:00 UUR';
      }
    }

    const upperTime = timeStr.toUpperCase();
    if (timeStr.toLowerCase().endsWith(' uur')) {
      timeStr = timeStr.slice(0, -4).trim() + ' UUR';
    } else if (
      !upperTime.includes('UUR') &&
      !upperTime.includes('DAG') &&
      !upperTime.includes('POST') &&
      !upperTime.includes('AFHALEN') &&
      !upperTime.includes('VERZEND') &&
      !upperTime.includes('FESTIVAL')
    ) {
      timeStr += ' UUR';
    }

    return { dateStr, timeStr, cityName };
  }

  /**
   * Ensure order has issued tickets generated for all its items
   */
  static ensureOrderTickets(order: StoredOrder): StoredIssuedTicket[] {
    if (!order) return [];
    if (Array.isArray(order.tickets) && order.tickets.length > 0) {
      return order.tickets;
    }

    const tickets: StoredIssuedTicket[] = [];
    let ticketCounter = 1;
    const cleanOrderNumber = (order.orderNumber || 'WF').replace(/^#+/, '');
    const cityName = order.festivalId || 'gent';
    const attendeeName = order.customerName || 'Bezoeker';

    const items = (Array.isArray(order.items) && order.items.length > 0)
      ? order.items
      : parseItemsSummary(order.itemsSummary).map((it) => ({
          id: crypto.randomUUID(),
          orderId: order.id,
          ticketTypeId: 'ticket',
          title: it.title,
          quantity: it.quantity,
          unitPriceCents: 0,
        }));

    for (const item of items) {
      if (String((item as any).category || '').toLowerCase() === 'giftcard') {
        continue;
      }
      const qty = Number(item.quantity || (item as any).qty || 1);
      let sessionTitle = item.title || 'ENTREE SESSIE';
      if (/^[a-f0-9]{24}$/i.test(sessionTitle) || sessionTitle === (item as any).ticketTypeId) {
        if ((item as any).metadata) {
          try {
            const meta = typeof (item as any).metadata === 'string' ? JSON.parse((item as any).metadata) : (item as any).metadata;
            if (meta.title && !/^[a-f0-9]{24}$/i.test(meta.title)) sessionTitle = meta.title;
          } catch {}
        }
      }
      sessionTitle = sessionTitle
        .replace(/\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*[-–—]\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*(?:uur)?/gi, '')
        .trim() || 'Festival Entreeticket';
      for (let q = 0; q < qty; q++) {
        const ticketCode = `#${cleanOrderNumber}-${ticketCounter}`;
        ticketCounter++;

        const qrPayload = buildQrPayload({
          ticketCode,
          cityName,
          sessionTitle,
          attendeeName,
        });

        const cachedCatalogItem = (item as any).ticketTypeId
          ? GhlCatalogService.getCachedTicketItem(String((item as any).ticketTypeId))
          : undefined;
        const resolved = OrdersRepository.resolveSessionDateTime(
          cityName,
          sessionTitle,
          (item as any).date || cachedCatalogItem?.dateStr,
          (item as any).timeslot || (item as any).time || cachedCatalogItem?.timeStr
        );
        const inferredDate = resolved.dateStr;
        const inferredTime = resolved.timeStr;

        const signature = generateTicketSignature(ticketCode, cityName, sessionTitle, attendeeName);
        const cleanCode = ticketCode.replace(/^#+/, '');
        const pdfUrl = `/api/tickets/${encodeURIComponent(cleanCode)}/pdf?city=${cityName}&orderNumber=${cleanOrderNumber}&name=${encodeURIComponent(attendeeName)}&title=${encodeURIComponent(sessionTitle)}&time=${encodeURIComponent(inferredTime)}&date=${encodeURIComponent(inferredDate)}`;

        tickets.push({
          id: crypto.randomUUID(),
          orderId: order.id,
          ticketCode,
          qrPayload,
          qrPayloadHash: signature,
          attendeeName,
          status: order.status === 'cancelled' ? 'cancelled' : 'valid',
          sessionTitle,
          cityName,
          dateStr: inferredDate,
          timeStr: inferredTime,
          pdfUrl,
          createdAt: order.createdAt || new Date().toISOString(),
        });
      }
    }

    order.tickets = tickets;
    memoryOrders.set(order.orderNumber, order);
    memoryOrders.set(order.id, order);
    saveLocalStore();
    return tickets;
  }

  /**
   * Save a newly created order
   */
  static async createOrder(order: Omit<StoredOrder, 'tickets'>): Promise<StoredOrder> {
    const fullOrder: StoredOrder = {
      ...order,
      customerEmail: (order.customerEmail || '').trim().toLowerCase(),
      tickets: [],
    };

    // Only generate tickets if the order is already marked 'paid'
    if (fullOrder.status === 'paid') {
      this.ensureOrderTickets(fullOrder);
    }

    // Store in local memory and file
    memoryOrders.set(fullOrder.orderNumber, fullOrder);
    memoryOrders.set(fullOrder.id, fullOrder);
    saveLocalStore();

    // Attempt DB write if available
    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        await db.insert(schema.festivals).values({
          id: fullOrder.festivalId,
          name: fullOrder.festivalId === 'denhaag'
            ? 'International Whisky Festival Den Haag'
            : fullOrder.festivalId === 'gent'
            ? 'International Whisky Festival Gent'
            : 'International Whisky Festival Amsterdam',
          city: fullOrder.festivalId === 'denhaag' ? 'Den Haag' : fullOrder.festivalId === 'gent' ? 'Gent' : 'Amsterdam',
          currency: 'EUR',
          supportEmail: 'info@whiskyfestival.nl',
        }).onConflictDoNothing();

        await db.insert(schema.orders).values({
          id: fullOrder.id,
          orderNumber: fullOrder.orderNumber,
          festivalId: fullOrder.festivalId,
          customerName: fullOrder.customerName,
          customerEmail: fullOrder.customerEmail,
          customerPhone: fullOrder.customerPhone || null,
          subtotalCents: fullOrder.subtotalCents,
          discountCents: fullOrder.discountCents,
          totalCents: fullOrder.totalCents,
          refundedCents: fullOrder.refundedCents || 0,
          chargebackCents: fullOrder.chargebackCents || 0,
          environment: fullOrder.environment || (fullOrder.molliePaymentId?.startsWith('tr_test_') ? 'test' : 'live'),
          discountCodeId: fullOrder.discountCodeId && /^[0-9a-f-]{36}$/i.test(fullOrder.discountCodeId)
            ? fullOrder.discountCodeId
            : null,
          status: fullOrder.status,
          molliePaymentId: fullOrder.molliePaymentId || null,
          paymentMethod: fullOrder.paymentMethod || null,
          createdAt: new Date(fullOrder.createdAt),
          expiresAt: new Date(fullOrder.expiresAt),
        });

        for (const item of fullOrder.items) {
          // Auto-provision ticket type if dynamically generated or passed from GHL
          await db.insert(schema.ticketTypes).values({
            id: item.ticketTypeId,
            festivalId: fullOrder.festivalId,
            category: item.category || 'entree',
            title: item.title || 'Festival Entreeticket',
            priceCents: item.unitPriceCents,
            totalAvailable: 5000,
            totalSold: 0,
          }).onConflictDoNothing();

          await db.insert(schema.orderItems).values({
            id: item.id,
            orderId: fullOrder.id,
            ticketTypeId: item.ticketTypeId,
            quantity: item.quantity,
            unitPriceCents: item.unitPriceCents,
            metadata: JSON.stringify({
              title: item.title,
              category: item.category,
              timeslot: item.timeslot || item.time || '',
              delivery: item.delivery || '',
              date: item.date || '',
              time: item.time || item.timeslot || '',
              portalBaseUrl: fullOrder.portalBaseUrl || '',
              promoCode: fullOrder.promoCode || '',
              promoDiscountCents: fullOrder.promoDiscountCents || 0,
              ...(item.giftCard ? { giftCard: item.giftCard } : {}),
            }),
          });
        }
      }
    } catch (err: any) {
      console.warn('Database write bypassed, stored in local file store:', err.message);
    }

    return fullOrder;
  }

  /**
   * Find order by order number or ID
   */
  static async findOrder(identifier: string): Promise<StoredOrder | null> {
    const cleanId = decodeURIComponent(identifier || '').trim().replace(/^#+/, '');
    const normalized = `#${cleanId}`;
    let order = memoryOrders.get(normalized) || memoryOrders.get(cleanId) || memoryOrders.get(identifier);
    if (order) {
      if (order.status === 'paid' && order.tickets.length === 0 && Array.isArray(order.items) && order.items.length > 0) {
        this.ensureOrderTickets(order);
      } else if (order.status !== 'paid' && order.tickets.length > 0) {
        order.tickets = [];
      }
      return order;
    }

    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier.trim());
        const rows = await db
          .select()
          .from(schema.orders)
          .where(isUuid ? eq(schema.orders.id, identifier.trim()) : eq(schema.orders.orderNumber, normalized));
        if (rows.length > 0) {
          const row = rows[0];
          const items = await db
            .select()
            .from(schema.orderItems)
            .where(eq(schema.orderItems.orderId, row.id));
          const tickets = await db
            .select()
            .from(schema.issuedTickets)
            .where(eq(schema.issuedTickets.orderId, row.id));

          // Fetch ticket types to resolve human-readable titles if metadata is missing or IDs are passed
          const ttRows = await db
            .select()
            .from(schema.ticketTypes)
            .where(eq(schema.ticketTypes.festivalId, row.festivalId));
          const ttMap = new Map(ttRows.map((tt) => [tt.id, tt]));

          let hydratedPortalBaseUrl: string | undefined = undefined;
          let hydratedPromoCode: string | undefined = undefined;
          let hydratedPromoDiscountCents: number | undefined = undefined;
          const hydratedItems = items.map((i) => {
            let title = '';
            let category = 'entree';
            let timeslot = '';
            let delivery = '';
            let date = '';
            let time = '';
            let giftCard: GiftCardOrderMeta | undefined = undefined;
            if (i.metadata) {
              try {
                const meta = typeof i.metadata === 'string' ? JSON.parse(i.metadata) : i.metadata;
                if (meta.title) title = meta.title;
                if (meta.category) category = meta.category;
                if (meta.timeslot) timeslot = meta.timeslot;
                if (meta.delivery) delivery = meta.delivery;
                if (meta.date) date = meta.date;
                if (meta.time) time = meta.time;
                if (meta.giftCard) giftCard = meta.giftCard;
                if (meta.portalBaseUrl && !hydratedPortalBaseUrl) {
                  hydratedPortalBaseUrl = String(meta.portalBaseUrl);
                }
                if (meta.promoCode && !hydratedPromoCode) {
                  hydratedPromoCode = String(meta.promoCode);
                }
                if (meta.promoDiscountCents && !hydratedPromoDiscountCents) {
                  hydratedPromoDiscountCents = Number(meta.promoDiscountCents) || 0;
                }
              } catch {}
            }
            if (!title || /^[a-f0-9]{24}$/i.test(title)) {
              const tt = ttMap.get(i.ticketTypeId);
              if (tt?.title) title = tt.title;
            }
            if (!title) title = i.ticketTypeId;

            return {
              id: i.id,
              orderId: i.orderId,
              ticketTypeId: i.ticketTypeId,
              title,
              category,
              timeslot,
              delivery,
              date,
              time,
              quantity: i.quantity,
              unitPriceCents: i.unitPriceCents,
              ...(giftCard ? { giftCard } : {}),
            };
          });

          const hydratedTickets = tickets.map((t) => {
            const parentItem = hydratedItems.find((it) => it.id === t.orderItemId);
            let sessionTitle = '';
            let dateStr = '';
            let timeStr = '';

            // Extract from existing pdfUrl query parameters if present
            if (t.pdfUrl) {
              try {
                const u = new URL(t.pdfUrl, 'http://localhost');
                sessionTitle = u.searchParams.get('title') || '';
                dateStr = u.searchParams.get('date') || '';
                timeStr = u.searchParams.get('time') || '';
              } catch {}
            }

            // Fallback if sessionTitle is empty or raw hex ID or ticketCode
            if (!sessionTitle || sessionTitle === t.ticketCode || /^[a-f0-9]{24}$/i.test(sessionTitle)) {
              if (parentItem && parentItem.title && !/^[a-f0-9]{24}$/i.test(parentItem.title)) {
                sessionTitle = parentItem.title;
              } else if (parentItem?.ticketTypeId) {
                const tt = ttMap.get(parentItem.ticketTypeId);
                if (tt?.title) sessionTitle = tt.title;
              }
            }

            if (!sessionTitle) sessionTitle = 'Festival Entreeticket';

            // Resolve date & time if missing (consult cached GHL CRM item before falling back to title guess)
            if (!dateStr || !timeStr) {
              const cachedCatalogItem = parentItem?.ticketTypeId
                ? GhlCatalogService.getCachedTicketItem(String(parentItem.ticketTypeId))
                : undefined;
              const resolved = OrdersRepository.resolveSessionDateTime(
                row.festivalId,
                sessionTitle,
                dateStr || parentItem?.date || cachedCatalogItem?.dateStr || parentItem?.timeslot,
                timeStr || parentItem?.time || parentItem?.timeslot || cachedCatalogItem?.timeStr
              );
              if (!dateStr) dateStr = resolved.dateStr;
              if (!timeStr) timeStr = resolved.timeStr;
            }

            const cleanTitle = sessionTitle
              .replace(/\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*[-–—]\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*(?:uur)?/gi, '')
              .trim();

            const cleanCode = t.ticketCode.replace('#', '');
            const cleanOrderNum = row.orderNumber.replace('#', '');
            const pdfUrl = `/api/tickets/${encodeURIComponent(cleanCode)}/pdf?city=${row.festivalId}&orderNumber=${cleanOrderNum}&name=${encodeURIComponent(t.attendeeName)}&title=${encodeURIComponent(cleanTitle)}&time=${encodeURIComponent(timeStr)}&date=${encodeURIComponent(dateStr)}`;

            const qrPayload = buildQrPayload({
              ticketCode: t.ticketCode,
              cityName: row.festivalId,
              sessionTitle: cleanTitle,
              attendeeName: t.attendeeName,
            });

            return {
              id: t.id,
              orderId: t.orderId,
              ticketTypeId: parentItem?.ticketTypeId,
              ticketCode: t.ticketCode,
              qrPayload,
              qrPayloadHash: t.qrPayloadHash,
              attendeeName: t.attendeeName,
              status: t.status as any,
              sessionTitle: cleanTitle,
              cityName: row.festivalId,
              dateStr,
              timeStr,
              pdfUrl,
              createdAt: t.createdAt.toISOString(),
            };
          }).sort((a, b) => a.ticketCode.localeCompare(b.ticketCode, undefined, { numeric: true }));

          const isTestRow =
            row.environment === 'test' ||
            Boolean(row.molliePaymentId && String(row.molliePaymentId).startsWith('tr_test_'));
          const hydratedOrder: StoredOrder = {
            id: row.id,
            orderNumber: row.orderNumber,
            festivalId: row.festivalId as any,
            customerName: row.customerName,
            customerEmail: row.customerEmail,
            customerPhone: row.customerPhone || undefined,
            portalBaseUrl: hydratedPortalBaseUrl,
            subtotalCents: row.subtotalCents,
            discountCents: row.discountCents,
            totalCents: row.totalCents,
            refundedCents: row.refundedCents || 0,
            chargebackCents: row.chargebackCents || 0,
            environment: isTestRow ? 'test' : 'live',
            discountCodeId: row.discountCodeId || null,
            promoCode: hydratedPromoCode,
            promoDiscountCents: hydratedPromoDiscountCents,
            status: row.status as any,
            molliePaymentId: row.molliePaymentId,
            paymentMethod: row.paymentMethod,
            ghlContactId: row.ghlContactId || undefined,
            ghlSynced: Boolean(row.ghlContactId),
            createdAt: row.createdAt.toISOString(),
            paidAt: row.paidAt ? row.paidAt.toISOString() : null,
            expiresAt: row.expiresAt.toISOString(),
            lastMollieSyncAt: row.lastMollieSyncAt ? row.lastMollieSyncAt.toISOString() : null,
            items: hydratedItems,
            tickets: hydratedTickets,
          };
          if (hydratedOrder.status === 'paid' && hydratedOrder.tickets.length === 0 && hydratedOrder.items.length > 0) {
            this.ensureOrderTickets(hydratedOrder);
          }
          memoryOrders.set(hydratedOrder.orderNumber, hydratedOrder);
          memoryOrders.set(hydratedOrder.id, hydratedOrder);
          return hydratedOrder;
        }
      }
    } catch (e) {
      // ignore DB error
    }

    // Reconstruct from Mollie API if not in memory or DB (e.g. serverless cold start)
    try {
      const mollieLivePayments = await MollieService.listAllRecentPayments(100, 'live');
      const mollieTestPayments = await MollieService.listAllRecentPayments(50, 'test');
      const molliePayments = [...mollieLivePayments, ...mollieTestPayments];
      const cleaned = identifier.replace(/^#+/, '');
      const matched = molliePayments.find((p: any) => {
        const isWhiskytix = Boolean(
          (p.metadata?.orderNumber && /^#?WF-202/i.test(p.metadata.orderNumber)) ||
          (p.metadata?.orderId && p.metadata?.festivalId) ||
          (p.description && /Bestelling\s+#?WF-202/i.test(p.description))
        );
        if (!isWhiskytix) return false;
        const oNum = p.metadata?.orderNumber
          || (p.description && /Bestelling\s+(#?WF-202[^\s]+)/i.test(p.description) ? (p.description.match(/Bestelling\s+(#?WF-202[^\s]+)/i)?.[1] || null) : null)
          || `#WF-${p.id.slice(-6).toUpperCase()}`;
        if (!oNum) return p.id === identifier;
        return oNum === normalized || oNum === identifier || oNum.replace(/^#+/, '') === cleaned || p.id === identifier;
      });

      if (matched) {
        const meta = matched.metadata || {};
        const festivalId = (meta.festivalId || 'gent') as 'gent' | 'denhaag' | 'amsterdam';
        const valEur = parseFloat(matched.amountValue || '0');
        const amountCents = Math.round(valEur * 100);
        const itemsSummary = meta.itemsSummary || 'Festival Entreetickets';

        let parsedItems: any[] | null = null;
        if (meta.itemsJson) {
          try {
            const arr = JSON.parse(meta.itemsJson);
            if (Array.isArray(arr) && arr.length > 0) {
              parsedItems = arr.map((x: any) => ({
                quantity: Number(x.qty || x.q || 1),
                title: x.title || x.t || 'Entreeticket',
                category: x.cat || x.category || 'entree',
                date: x.d || x.date,
                time: x.tm || x.time,
              }));
            }
          } catch {}
        }

        const effectiveItems = parsedItems || [
          {
            quantity: 1,
            title: itemsSummary,
            category: 'entree',
            date: '',
            time: '',
          },
        ];

        const totalQty = effectiveItems.reduce((acc: number, it: any) => acc + (it.quantity || 1), 0) || 1;
        const validOrderUuid =
          meta.orderId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(meta.orderId))
            ? String(meta.orderId)
            : crypto.randomUUID();

        const reconstructedItems: StoredOrderItem[] = effectiveItems.map((pi: any) => ({
          id: crypto.randomUUID(),
          orderId: validOrderUuid,
          ticketTypeId: `${festivalId}-${pi.category || 'entree'}`,
          title: pi.title,
          quantity: pi.quantity || 1,
          unitPriceCents: Math.round(amountCents / totalQty),
          category: pi.category || 'entree',
          date: pi.date,
          time: pi.time,
        }));

        const newOrder = await this.createOrder({
          id: validOrderUuid,
          orderNumber: normalized,
          festivalId,
          customerName: meta.customerName || 'Bezoeker',
          customerEmail: meta.customerEmail || '',
          customerPhone: meta.customerPhone || undefined,
          portalBaseUrl: meta.portalBaseUrl || undefined,
          subtotalCents: amountCents,
          discountCents: Number(meta.discountCents) || 0,
          totalCents: amountCents,
          status: 'pending',
          molliePaymentId: matched.id,
          createdAt: matched.paidAt || matched.createdAt || new Date().toISOString(),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          items: reconstructedItems,
        });

        if (matched.status === 'paid') {
          const paidOrder = await this.markOrderPaid(newOrder.orderNumber, {
            paymentMethod: matched.method || 'ideal',
          });
          if (paidOrder) return paidOrder;
        }

        return newOrder;
      }
    } catch (err) {
      console.warn('Mollie lookup in findOrder failed:', err);
    }

    return null;
  }

  /**
   * Find order by Mollie Payment ID
   */
  static async findOrderByMollieId(molliePaymentId: string): Promise<StoredOrder | null> {
    for (const o of memoryOrders.values()) {
      if (o.molliePaymentId === molliePaymentId) return o;
    }

    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        const rows = await db
          .select()
          .from(schema.orders)
          .where(eq(schema.orders.molliePaymentId, molliePaymentId))
          .limit(1);

        if (rows.length > 0) {
          return this.findOrder(rows[0].orderNumber);
        }
      }
    } catch (err: any) {
      console.warn('DB lookup by Mollie ID failed:', err.message);
    }

    return null;
  }

  /**
   * Update order with Mollie payment ID in memory and database
   */
  static async updateMolliePaymentId(
    orderNumber: string,
    molliePaymentId: string,
    environment?: 'test' | 'live'
  ): Promise<void> {
    const normalized = orderNumber.replace(/^#/, '');
    const fullOrderNumber = orderNumber.startsWith('#') ? orderNumber : `#${orderNumber}`;
    const resolvedEnv: 'test' | 'live' =
      environment || (molliePaymentId.startsWith('tr_test_') ? 'test' : 'live');
    
    const existing = memoryOrders.get(orderNumber) || memoryOrders.get(normalized) || memoryOrders.get(fullOrderNumber);
    if (existing) {
      existing.molliePaymentId = molliePaymentId;
      existing.environment = resolvedEnv;
      memoryOrders.set(existing.orderNumber, existing);
      memoryOrders.set(existing.id, existing);
      saveLocalStore();
    }

    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        await db
          .update(schema.orders)
          .set({ molliePaymentId, environment: resolvedEnv })
          .where(eq(schema.orders.orderNumber, fullOrderNumber));
      }
    } catch (err: any) {
      console.warn('DB update molliePaymentId failed:', err.message);
    }
  }

  /**
   * Synchronize Mollie refund / chargeback / status updates into Supabase and memory cache
   */
  static async syncPaymentRefundAndStatus(
    orderNumber: string,
    payload: {
      molliePaymentId?: string;
      environment?: 'test' | 'live';
      refundedCents?: number;
      chargebackCents?: number;
      mollieStatus?: string;
      forceFullRefundStatus?: boolean;
      nextPendingStatus?: 'cancelled' | 'expired' | 'failed';
    }
  ): Promise<StoredOrder | null> {
    const fullOrderNumber = orderNumber.startsWith('#') ? orderNumber : `#${orderNumber}`;
    const cleanNum = fullOrderNumber.replace(/^#+/, '');
    const existing = memoryOrders.get(fullOrderNumber) || memoryOrders.get(cleanNum);

    const refundedCents = Math.max(0, Number(payload.refundedCents) || 0);
    const chargebackCents = Math.max(0, Number(payload.chargebackCents) || 0);
    const now = new Date();

    if (existing) {
      existing.refundedCents = refundedCents;
      existing.chargebackCents = chargebackCents;
      if (payload.environment) existing.environment = payload.environment;
      if (payload.molliePaymentId) existing.molliePaymentId = payload.molliePaymentId;
      existing.lastMollieSyncAt = now.toISOString();

      const isFullRefund =
        payload.forceFullRefundStatus ||
        (existing.totalCents > 0 && refundedCents + chargebackCents >= existing.totalCents);

      if (isFullRefund && existing.status === 'paid') {
        existing.status = 'refunded';
        if (Array.isArray(existing.tickets)) {
          existing.tickets.forEach((t) => {
            t.status = 'cancelled';
            t.swapReason = t.swapReason || 'Volledig terugbetaald via Mollie';
          });
        }
      } else if (payload.nextPendingStatus && existing.status === 'pending') {
        existing.status = payload.nextPendingStatus;
        if (Array.isArray(existing.tickets)) {
          existing.tickets.forEach((t) => { t.status = 'cancelled'; });
        }
      }
      memoryOrders.set(existing.orderNumber, existing);
      memoryOrders.set(existing.id, existing);
      saveLocalStore();
    }

    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        const rows = await db
          .select()
          .from(schema.orders)
          .where(eq(schema.orders.orderNumber, fullOrderNumber));
        if (rows.length > 0) {
          const row = rows[0];
          const isFullRefund =
            payload.forceFullRefundStatus ||
            (row.totalCents > 0 && refundedCents + chargebackCents >= row.totalCents);

          let nextStatus = row.status;
          if (isFullRefund && row.status === 'paid') {
            nextStatus = 'refunded';
          } else if (payload.nextPendingStatus && row.status === 'pending') {
            nextStatus = payload.nextPendingStatus;
          }

          await db
            .update(schema.orders)
            .set({
              refundedCents,
              chargebackCents,
              status: nextStatus,
              environment: payload.environment || row.environment || 'live',
              molliePaymentId: payload.molliePaymentId || row.molliePaymentId,
              lastMollieSyncAt: now,
            })
            .where(eq(schema.orders.id, row.id));

          if (nextStatus === 'refunded' || nextStatus === 'cancelled' || nextStatus === 'expired' || nextStatus === 'failed') {
            await db
              .update(schema.issuedTickets)
              .set({
                status: 'cancelled',
                swapReason: nextStatus === 'refunded' ? 'Volledig terugbetaald via Mollie' : 'Bestelling geannuleerd / vervallen',
              })
              .where(
                and(
                  eq(schema.issuedTickets.orderId, row.id),
                  inArray(schema.issuedTickets.status, ['valid', 'checked_in'])
                )
              );
          }
        }
      }
    } catch (err: any) {
      console.warn('[OrdersRepository] syncPaymentRefundAndStatus DB error:', err.message);
    }

    this.lastFullDbHydrateAt = 0;
    return existing || null;
  }

  static invalidateCache(): void {
    this.lastFullDbHydrateAt = 0;
  }

  /**
   * Find orders by customer email address
   */
  static async findOrdersByEmail(email: string, festivalId?: string): Promise<StoredOrder[]> {
    if (!email || !email.trim()) return [];
    const cleanEmail = email.trim().toLowerCase();
    const ordersMap = new Map<string, StoredOrder>();

    // 1. Check in-memory store
    for (const o of memoryOrders.values()) {
      if (o.customerEmail && o.customerEmail.trim().toLowerCase() === cleanEmail) {
        if (!festivalId || o.festivalId === festivalId) {
          ordersMap.set(o.orderNumber, o);
        }
      }
    }

    // 2. Check Supabase DB
    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        const rows = await db
          .select()
          .from(schema.orders)
          .where(ilike(schema.orders.customerEmail, cleanEmail));

        const matchingRows = rows.filter(
          (row) => (!festivalId || row.festivalId === festivalId) && !ordersMap.has(row.orderNumber)
        );
        const hydratedList = await Promise.all(
          matchingRows.map((row) => this.findOrder(row.orderNumber))
        );
        for (const hydrated of hydratedList) {
          if (hydrated && (!festivalId || hydrated.festivalId === festivalId)) {
            ordersMap.set(hydrated.orderNumber, hydrated);
          }
        }
      }
    } catch (err: any) {
      console.warn('DB lookup by email failed:', err.message);
    }

    // 3. Fallback: Reconstruct from Mollie API metadata if no DB/memory rows matched
    if (ordersMap.size === 0) {
      try {
        const mollieLivePayments = await MollieService.listAllRecentPayments(100, 'live');
        const mollieTestPayments = await MollieService.listAllRecentPayments(50, 'test');
        const molliePayments = [...mollieLivePayments, ...mollieTestPayments];
        for (const p of molliePayments) {
          const metaEmail = (p.metadata?.customerEmail || '').trim().toLowerCase();
          const metaOrderNum = p.metadata?.orderNumber;
          if (metaEmail === cleanEmail && metaOrderNum) {
            const reconstructed = await this.findOrder(metaOrderNum);
            if (reconstructed && (!festivalId || reconstructed.festivalId === festivalId)) {
              ordersMap.set(reconstructed.orderNumber, reconstructed);
            }
          }
        }
      } catch (err: any) {
        console.warn('Mollie lookup by email failed:', err.message);
      }
    }

    return Array.from(ordersMap.values()).sort((a, b) => 
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  /**
   * Mark order paid and issue tickets with cryptographic HMAC QR codes.
   * 100% Idempotent & Concurrency-Safe: gelijktijdige aanroepen vanuit Mollie Webhook
   * en de Bedankpagina wacht netjes op elkaar en verwerken de bestelling exact 1 keer.
   */
  static async markOrderPaid(
    orderNumber: string,
    paymentDetails?: { paymentMethod?: string }
  ): Promise<StoredOrder | null> {
    const normalizedKey = (orderNumber || '').trim().startsWith('#')
      ? (orderNumber || '').trim()
      : `#${(orderNumber || '').trim()}`;

    // Als een gelijktijdige request (bijv. Webhook + Redirect tegelijk) al bezig is met deze order, wacht daarop!
    const existingLock = inFlightPaidLocks.get(normalizedKey);
    if (existingLock) {
      return existingLock;
    }

    const workPromise = (async (): Promise<StoredOrder | null> => {
      const order = await this.findOrder(orderNumber);
      if (!order) return null;

      const isGiftCardOnlyOrder =
        order.items.length > 0 &&
        order.items.every((it) => String(it.category || '').toLowerCase() === 'giftcard');

      // Als de order al betaald is, al tickets/cadeaubon heeft én al naar het CRM is gesynchroniseerd -> direct klaar!
      const alreadyFullyPaidAndSynced =
        order.status === 'paid' &&
        (order.tickets.length > 0 || isGiftCardOnlyOrder) &&
        order.ghlSynced === true;
      if (alreadyFullyPaidAndSynced) {
        return order;
      }

      const wasAlreadyPaidWithTickets =
        order.status === 'paid' && (order.tickets.length > 0 || isGiftCardOnlyOrder);
      order.status = 'paid';
      if (!order.paidAt) {
        order.paidAt = new Date().toISOString();
      }
      if (paymentDetails?.paymentMethod) {
        order.paymentMethod = paymentDetails.paymentMethod;
      }

      // Generate individual tickets if not yet issued (skip giftcard items — they receive a Gift Card code + PDF instead)
      const dbTicketsToInsert: Array<typeof schema.issuedTickets.$inferInsert> = [];
      if (order.tickets.length === 0 && !isGiftCardOnlyOrder) {
        // Server-side safety net: if any item is missing date/time, enrich from live Leadfabriek CRM catalog before issuing tickets!
        const needsCatalogEnrich = order.items.some(
          (it) =>
            String(it.category || '').toLowerCase() !== 'giftcard' &&
            Boolean(it.ticketTypeId && /^[a-f0-9]{20,30}$/i.test(String(it.ticketTypeId))) &&
            (!it.date || (!it.time && !it.timeslot))
        );
        let crmCatalogMap = new Map<string, any>();
        if (needsCatalogEnrich) {
          try {
            const cat = await GhlCatalogService.getCatalog(order.festivalId);
            if (cat && Array.isArray(cat.items)) {
              crmCatalogMap = new Map(cat.items.map((ci) => [ci.id, ci]));
            }
          } catch {}
        }

        let ticketCounter = 1;
        const cleanOrderNumber = order.orderNumber.replace('#', '');

        for (const item of order.items) {
          if (String(item.category || '').toLowerCase() === 'giftcard') {
            continue;
          }
          const crmMatch = item.ticketTypeId
            ? (crmCatalogMap.get(item.ticketTypeId) || GhlCatalogService.getCachedTicketItem(item.ticketTypeId))
            : undefined;
          if (crmMatch) {
            if (!item.date && crmMatch.dateStr && !/^datum volgt$/i.test(crmMatch.dateStr)) {
              item.date = crmMatch.dateStr;
            }
            if (!item.time && !item.timeslot && crmMatch.timeStr && !/^tijd volgt$/i.test(crmMatch.timeStr) && !/^n\.?v\.?t\.?$/i.test(crmMatch.timeStr)) {
              item.time = crmMatch.timeStr;
              item.timeslot = crmMatch.timeStr;
            }
          }
          for (let q = 0; q < item.quantity; q++) {
            const ticketCode = `#${cleanOrderNumber}-${ticketCounter}`;
            ticketCounter++;

            let sessionTitle = item.title || 'ENTREE SESSIE';
            if (/^[a-f0-9]{24}$/i.test(sessionTitle) || sessionTitle === item.ticketTypeId) {
              if (item.metadata) {
                try {
                  const meta =
                    typeof item.metadata === 'string' ? JSON.parse(item.metadata) : item.metadata;
                  if (meta.title && !/^[a-f0-9]{24}$/i.test(meta.title)) sessionTitle = meta.title;
                } catch {}
              }
            }
            sessionTitle =
              sessionTitle
                .replace(
                  /\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*[-–—]\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*(?:uur)?/gi,
                  ''
                )
                .trim() || 'Festival Entreeticket';
            const cityName = order.festivalId;
            const attendeeName = order.customerName;

            const qrPayload = buildQrPayload({
              ticketCode,
              cityName,
              sessionTitle,
              attendeeName,
            });

            const resolved = OrdersRepository.resolveSessionDateTime(
              cityName,
              sessionTitle,
              item.date,
              item.timeslot || item.time
            );
            const inferredDate = resolved.dateStr;
            const inferredTime = resolved.timeStr;

            const signature = generateTicketSignature(
              ticketCode,
              cityName,
              sessionTitle,
              attendeeName
            );
            const cleanCode = ticketCode.replace('#', '');
            const pdfUrl = `/api/tickets/${encodeURIComponent(cleanCode)}/pdf?city=${cityName}&orderNumber=${cleanOrderNumber}&name=${encodeURIComponent(attendeeName)}&title=${encodeURIComponent(sessionTitle)}&time=${encodeURIComponent(inferredTime)}&date=${encodeURIComponent(inferredDate)}`;

            const ticket: StoredIssuedTicket = {
              id: crypto.randomUUID(),
              orderId: order.id,
              ticketTypeId: item.ticketTypeId,
              ticketCode,
              qrPayload,
              qrPayloadHash: signature,
              attendeeName,
              status: 'valid',
              sessionTitle,
              cityName,
              dateStr: inferredDate,
              timeStr: inferredTime,
              pdfUrl,
              createdAt: new Date().toISOString(),
            };

            order.tickets.push(ticket);
            dbTicketsToInsert.push({
              id: ticket.id,
              orderItemId: item.id,
              orderId: order.id,
              ticketCode: ticket.ticketCode,
              qrPayloadHash: ticket.qrPayloadHash,
              attendeeName: ticket.attendeeName,
              status: ticket.status,
              pdfUrl: ticket.pdfUrl,
              createdAt: new Date(ticket.createdAt),
            });
          }
        }
      }

      memoryOrders.set(order.orderNumber, order);
      memoryOrders.set(order.id, order);
      saveLocalStore();

      // Ensure dbTicketsToInsert is also populated if tickets were already generated in memory
      if (dbTicketsToInsert.length === 0 && order.tickets.length > 0 && order.items.length > 0) {
        const defaultItemId = order.items[0].id;
        for (const t of order.tickets) {
          dbTicketsToInsert.push({
            id: t.id,
            orderItemId: defaultItemId,
            orderId: order.id,
            ticketCode: t.ticketCode,
            qrPayloadHash: t.qrPayloadHash,
            attendeeName: t.attendeeName,
            status: t.status,
            pdfUrl: t.pdfUrl,
            createdAt: new Date(t.createdAt || Date.now()),
          });
        }
      }

      // Persist paid status & tickets to DB atomically so concurrent Vercel instances don't double-sync GHL
      let wonPaidTransition = !wasAlreadyPaidWithTickets;
      try {
        const dbStatus = await checkDbConnection();
        if (dbStatus.ok) {
          if (dbTicketsToInsert.length > 0) {
            await db.insert(schema.issuedTickets).values(dbTicketsToInsert).onConflictDoNothing();
          }
          const claimedRows = await db
            .update(schema.orders)
            .set({
              status: 'paid',
              paidAt: new Date(order.paidAt),
              paymentMethod: order.paymentMethod || 'ideal',
            })
            .where(and(eq(schema.orders.orderNumber, order.orderNumber), ne(schema.orders.status, 'paid')))
            .returning({ id: schema.orders.id });

          if (claimedRows.length === 0 && !wasAlreadyPaidWithTickets) {
            const existingDbRows = await db
              .select({ status: schema.orders.status, ghlContactId: schema.orders.ghlContactId })
              .from(schema.orders)
              .where(eq(schema.orders.orderNumber, order.orderNumber))
              .limit(1);
            if (existingDbRows.length > 0 && existingDbRows[0].ghlContactId) {
              wonPaidTransition = false;
              order.ghlSynced = true;
              order.ghlContactId = existingDbRows[0].ghlContactId;
            }
          }
        }
      } catch (err: any) {
        // local store fallback handled
      }

      // Veiligheidsslot: historische bestellingen (> 20 minuten oud) mogen bij reconstructie NOOIT opnieuw mailen/sms'en!
      const orderAgeMs = Date.now() - new Date(order.createdAt || order.paidAt || Date.now()).getTime();
      const isHistoricalOrder = orderAgeMs > 20 * 60 * 1000;
      if (isHistoricalOrder && (!order.ghlSynced || !order.ghlContactId)) {
        order.ghlSynced = true;
        order.ghlContactId = order.ghlContactId || 'historical-synced';
        memoryOrders.set(order.orderNumber, order);
        memoryOrders.set(order.id, order);
      }

      // Sync confirmed paid IWS claim to Conscribo iwf_2027 ONLY after payment succeeds
      if (!isHistoricalOrder) {
        await ConscriboService.syncPaidClaimByOrderNumber(order.orderNumber).catch(() => {});
      }

      // Record promo coupon / gift card redemption ONLY once payment is confirmed (never on pending create-order)
      if (!isHistoricalOrder && wonPaidTransition) {
        const promoCents = Number(order.promoDiscountCents) || 0;
        const promoCodeToRecord = order.promoCode ? String(order.promoCode).trim().toUpperCase() : '';
        if (promoCodeToRecord && promoCents > 0) {
          try {
            const { CouponsRepository } = await import('../coupons/coupons.repository.js');
            await CouponsRepository.recordRedemption(promoCodeToRecord, promoCents, {
              orderNumber: order.orderNumber,
              festivalId: order.festivalId,
            });
          } catch (couponErr: any) {
            console.warn('[Coupons] Kon kortingscode-gebruik niet bijwerken na betaling:', couponErr?.message || couponErr);
          }
        }
      }

      // Gift Card Issuance & Dedicated Transactional Email Flow (never triggers regular ticket email workflow)
      if (isGiftCardOnlyOrder && !isHistoricalOrder) {
        try {
          const { CouponsRepository } = await import('../coupons/coupons.repository.js');
          const { GiftCardEmailService } = await import('../ghl/giftcard-email.service.js');
          const gcItem = order.items.find((it) => String(it.category || '').toLowerCase() === 'giftcard');
          const gcMeta = gcItem?.giftCard;
          const amountCents = gcMeta?.amountCents || gcItem?.unitPriceCents || order.totalCents;

          const issuedGiftCard = await CouponsRepository.createGiftCard({
            amountCents,
            city: 'Alle Festivals',
            buyerName: gcMeta?.buyerName || order.customerName,
            buyerEmail: gcMeta?.buyerEmail || order.customerEmail,
            recipientName: gcMeta?.recipientName,
            recipientEmail: gcMeta?.recipientEmail,
            personalMessage: gcMeta?.personalMessage,
            deliveryMode: gcMeta?.deliveryMode || 'self',
            sourceOrderNumber: order.orderNumber,
            validUntil: gcMeta?.validUntil,
            txType: 'issued',
          });

          if (gcItem) {
            gcItem.giftCard = {
              deliveryMode: issuedGiftCard.deliveryMode || 'self',
              buyerName: issuedGiftCard.buyerName || order.customerName,
              buyerEmail: issuedGiftCard.buyerEmail || order.customerEmail,
              recipientName: issuedGiftCard.recipientName,
              recipientEmail: issuedGiftCard.recipientEmail,
              personalMessage: issuedGiftCard.personalMessage,
              amountCents: issuedGiftCard.initialAmountCents || amountCents,
              validUntil: issuedGiftCard.validUntil,
              issuedCode: issuedGiftCard.code,
            };
          }

          if (!order.ghlSynced && (wonPaidTransition || !order.ghlContactId)) {
            const emailRes = await Promise.race([
              GiftCardEmailService.sendGiftCardEmails(issuedGiftCard, {
                festivalId: order.festivalId,
              }),
              new Promise<{ buyerSent: boolean; recipientSent: boolean; errors: string[] }>((resolve) =>
                setTimeout(() => resolve({ buyerSent: false, recipientSent: false, errors: ['timeout'] }), 8500)
              ),
            ]);
            const sentAny = emailRes.buyerSent || emailRes.recipientSent;
            order.ghlSynced = sentAny;
            if (sentAny) {
              order.ghlContactId = `giftcard:${issuedGiftCard.code}`;
              order.ghlSyncedAt = new Date().toISOString();
              try {
                const dbStatus = await checkDbConnection();
                if (dbStatus.ok) {
                  await db
                    .update(schema.orders)
                    .set({ ghlContactId: order.ghlContactId })
                    .where(eq(schema.orders.orderNumber, order.orderNumber));
                }
              } catch {}
            }
          }
          memoryOrders.set(order.orderNumber, order);
          memoryOrders.set(order.id, order);
          saveLocalStore();
        } catch (gcErr: any) {
          console.error('[GiftCard] Fout bij uitgeven/mailen cadeaubon:', gcErr?.message || gcErr);
        }
        return order;
      }

      // Serverless-Safe AWAIT op de gedoseerde CRM-sync zodat Vercel het proces nooit halverwege bevriest!
      if (!isHistoricalOrder && !order.ghlSynced && (wonPaidTransition || !order.ghlContactId)) {
        try {
          const syncPromise = GhlSyncService.syncPaidOrder(order, undefined, {
            skipInventoryIncrement: !wonPaidTransition || wasAlreadyPaidWithTickets,
          });
          const timeoutPromise = new Promise<{ success: boolean; contactId?: string }>((resolve) =>
            setTimeout(() => resolve({ success: false }), 8500)
          );
          const syncRes = await Promise.race([syncPromise, timeoutPromise]);
          order.ghlSynced = syncRes.success;
          if (syncRes.contactId) {
            order.ghlContactId = syncRes.contactId;
          }
          if (syncRes.success) {
            order.ghlSyncedAt = new Date().toISOString();
            try {
              const dbStatus = await checkDbConnection();
              if (dbStatus.ok) {
                await db
                  .update(schema.orders)
                  .set({ ghlContactId: syncRes.contactId || 'synced' })
                  .where(eq(schema.orders.orderNumber, order.orderNumber));
              }
            } catch {}
          }
          memoryOrders.set(order.orderNumber, order);
          memoryOrders.set(order.id, order);
          saveLocalStore();
        } catch (err: any) {
          order.ghlSynced = false;
          console.warn('[CRM Sync] Fout bij sync van order:', err.message);
        }
      }

      return order;
    })();

    inFlightPaidLocks.set(normalizedKey, workPromise);
    try {
      return await workPromise;
    } finally {
      inFlightPaidLocks.delete(normalizedKey);
    }
  }

  /**
   * Find ticket by code across all orders
   */
  static async findTicket(ticketCode?: string): Promise<{ order: StoredOrder; ticket: StoredIssuedTicket } | null> {
    if (!ticketCode || typeof ticketCode !== 'string') return null;
    const clean = ticketCode.trim().replace(/^#/, '');
    if (!clean) return null;
    const normalized = `#${clean}`;

    // 1. Search in memory cache across all orders
    for (const order of memoryOrders.values()) {
      if (Array.isArray(order.tickets)) {
        const ticket = order.tickets.find((t) =>
          t.ticketCode === normalized ||
          t.ticketCode === clean ||
          t.ticketCode.replace(/^#/, '') === clean
        );
        if (ticket) {
          return { order, ticket };
        }
      }
    }

    // 2. Parse base order number from ticket code (skip for legacy numeric FooEvents ticket IDs like 5779531356)
    // Supports regular (#WF-2027-81851-1), swapped (#WF-2027-81851-1-R1), and composite codes
    const isLegacyNumericTicket = /^\d{8,14}$/.test(clean);
    const baseCode = clean.split('-R')[0];
    const orderNumberPart = baseCode.replace(/-\d+$/, '');
    const matchedOrder = isLegacyNumericTicket ? null : await this.findOrder(orderNumberPart);

    if (matchedOrder) {
      this.ensureOrderTickets(matchedOrder);

      const ticket = matchedOrder.tickets.find((t) =>
        t.ticketCode === normalized ||
        t.ticketCode === clean ||
        t.ticketCode.replace(/^#/, '') === clean
      );
      if (ticket) {
        return { order: matchedOrder, ticket };
      }

      // Check if ticketCode matches index (e.g. WF-2027-81851-2 -> index 1)
      const idxMatch = clean.match(/-(\d+)(?:-R\d+)?$/);
      if (idxMatch) {
        const idx = parseInt(idxMatch[1], 10) - 1;
        if (matchedOrder.tickets[idx]) {
          return { order: matchedOrder, ticket: matchedOrder.tickets[idx] };
        }
      }
    }

    // 3. Fallback to database check
    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        const rows = await db
          .select()
          .from(schema.issuedTickets)
          .where(eq(schema.issuedTickets.ticketCode, normalized));
        if (rows.length > 0) {
          const tRow = rows[0];
          const dbOrder = await this.findOrder(tRow.orderId);
          if (dbOrder) {
            const matchedHydratedTicket = dbOrder.tickets.find(
              (tk) => tk.ticketCode === tRow.ticketCode || tk.id === tRow.id
            );
            if (matchedHydratedTicket) {
              return { order: dbOrder, ticket: matchedHydratedTicket };
            }
            const ticket: StoredIssuedTicket = {
              id: tRow.id,
              orderId: tRow.orderId,
              ticketCode: tRow.ticketCode,
              qrPayload: buildQrPayload({
                ticketCode: tRow.ticketCode,
                cityName: dbOrder.festivalId,
                sessionTitle: 'Festival Entreeticket',
                attendeeName: tRow.attendeeName,
              }),
              qrPayloadHash: tRow.qrPayloadHash,
              attendeeName: tRow.attendeeName,
              status: tRow.status as any,
              sessionTitle: 'Festival Entreeticket',
              cityName: dbOrder.festivalId,
              dateStr: '',
              timeStr: '',
              pdfUrl: tRow.pdfUrl || `/api/tickets/${tRow.ticketCode.replace('#', '')}/pdf?city=${dbOrder.festivalId}`,
              createdAt: tRow.createdAt.toISOString(),
            };
            return { order: dbOrder, ticket };
          }
        }
      }
    } catch (e) {
      // ignore
    }

    return null;
  }

  /**
   * Rebuild order.items and itemsSummary based on currently active tickets (status valid or checked_in)
   */
  static rebuildOrderItemsAndSummary(order: StoredOrder) {
    if (!order || !Array.isArray(order.tickets)) return;

    const activeTickets = order.tickets.filter((t) => t.status === 'valid' || t.status === 'checked_in');
    const sourceTickets = activeTickets.length > 0 ? activeTickets : order.tickets;
    if (sourceTickets.length === 0) return;

    const countMap = new Map<string, { count: number; dateStr?: string; timeStr?: string; category: string }>();
    for (const t of sourceTickets) {
      const title = t.sessionTitle || 'Entreeticket';
      const existing = countMap.get(title);
      const isMc = title.toLowerCase().includes('masterclass');
      if (existing) {
        existing.count += 1;
      } else {
        countMap.set(title, {
          count: 1,
          dateStr: t.dateStr,
          timeStr: t.timeStr,
          category: isMc ? 'masterclass' : 'entree',
        });
      }
    }

    const newItems: StoredOrderItem[] = [];
    countMap.forEach((val, title) => {
      newItems.push({
        id: crypto.randomUUID(),
        orderId: order.id,
        ticketTypeId: `${order.festivalId}-${val.category}`,
        title,
        quantity: val.count,
        unitPriceCents: 0,
        category: val.category,
        date: val.dateStr,
        time: val.timeStr,
      });
    });

    order.items = newItems;

    const summaryParts: string[] = [];
    countMap.forEach((val, title) => {
      summaryParts.push(`${val.count}x ${title}`);
    });
    order.itemsSummary = summaryParts.join(', ');
  }

  /**
   * Inruilen / Wijzigen van een ticket (Ticket Swap Engine)
   * 1. Merkt oud ticket als 'swapped' met reden
   * 2. Genereert nieuw ticket met frisse cryptografische HMAC QR-code
   * 3. Schiet update door naar GoHighLevel
   */
  static async swapTicket(
    ticketCodeOrParams: string | {
      ticketCode: string;
      newSessionTitle?: string;
      newTitle?: string;
      newDateStr?: string;
      newDate?: string;
      newTimeStr?: string;
      newTime?: string;
      adminEmail?: string;
      reason?: string;
      priceDiffCents?: number;
      publicBaseUrl?: string;
    },
    maybeOptions?: {
      newSessionTitle?: string;
      newTitle?: string;
      newDateStr?: string;
      newDate?: string;
      newTimeStr?: string;
      newTime?: string;
      adminEmail?: string;
      reason?: string;
      priceDiffCents?: number;
      publicBaseUrl?: string;
    }
  ): Promise<{
    success: boolean;
    error?: string;
    oldTicket?: StoredIssuedTicket;
    newTicket?: StoredIssuedTicket;
    order?: StoredOrder;
  }> {
    const raw = typeof ticketCodeOrParams === 'string'
      ? { ticketCode: ticketCodeOrParams, ...maybeOptions }
      : (ticketCodeOrParams || ({} as any));

    const params = {
      ticketCode: (raw.ticketCode || '').trim(),
      newSessionTitle: (raw.newSessionTitle || raw.newTitle || '').trim(),
      newDateStr: raw.newDateStr || raw.newDate,
      newTimeStr: raw.newTimeStr || raw.newTime,
      adminEmail: raw.adminEmail || 'beheer@whiskyfestival.nl',
      reason: raw.reason || 'Klantverzoek via admin',
      priceDiffCents: raw.priceDiffCents || 0,
      publicBaseUrl: raw.publicBaseUrl,
    };

    const match = await this.findTicket(params.ticketCode);
    if (!match) {
      return { success: false, error: 'Oorspronkelijk ticket niet gevonden.' };
    }

    const { order, ticket: oldTicket } = match;

    if (oldTicket.status === 'checked_in') {
      return { success: false, error: 'Dit ticket is al ingecheckt bij de deur en kan niet meer omgeruild worden.' };
    }

    if (oldTicket.status === 'swapped') {
      return { success: false, error: 'Dit ticket is al eerder omgeruild naar een andere sessie.' };
    }

    if (oldTicket.status === 'cancelled') {
      return { success: false, error: 'Dit ticket is geannuleerd en kan niet worden omgeruild.' };
    }

    // 1. Mark old ticket swapped
    const nowIso = new Date().toISOString();
    const oldSession = oldTicket.sessionTitle;
    oldTicket.status = 'swapped';
    oldTicket.swapReason = `Omgeruild naar "${params.newSessionTitle}" door ${params.adminEmail}: ${params.reason}`;
    oldTicket.swappedAt = nowIso;

    // 2. Resolve city-specific date and time if not provided
    const { dateStr: resolvedDateStr, timeStr: resolvedTimeStr } = OrdersRepository.resolveSessionDateTime(
      oldTicket.cityName || order.festivalId || 'gent',
      params.newSessionTitle,
      params.newDateStr,
      params.newTimeStr
    );

    // 3. Generate new ticket code (e.g. #WF-2026-84387-1-R1)
    const baseCode = oldTicket.ticketCode.split('-R')[0];
    const swapVersion = (order.tickets.filter((t) => t.ticketCode.startsWith(baseCode)).length);
    const newTicketCode = `${baseCode}-R${swapVersion}`;

    const newTicketId = crypto.randomUUID();
    oldTicket.swappedToTicketId = newTicketId;
    oldTicket.swappedToTicketCode = newTicketCode;

    const qrPayload = buildQrPayload({
      ticketCode: newTicketCode,
      cityName: oldTicket.cityName,
      sessionTitle: params.newSessionTitle,
      attendeeName: oldTicket.attendeeName,
    });

    const signature = generateTicketSignature(newTicketCode, oldTicket.cityName, params.newSessionTitle, oldTicket.attendeeName);
    const cleanCode = newTicketCode.replace('#', '');
    const cleanOrderNumber = order.orderNumber.replace('#', '');
    const pdfUrl = `/api/tickets/${encodeURIComponent(cleanCode)}/pdf?city=${encodeURIComponent(oldTicket.cityName)}&orderNumber=${encodeURIComponent(cleanOrderNumber)}&name=${encodeURIComponent(oldTicket.attendeeName)}&title=${encodeURIComponent(params.newSessionTitle)}&date=${encodeURIComponent(resolvedDateStr)}&time=${encodeURIComponent(resolvedTimeStr)}`;

    const newTicket: StoredIssuedTicket = {
      id: newTicketId,
      orderId: order.id,
      ticketCode: newTicketCode,
      qrPayload,
      qrPayloadHash: signature,
      attendeeName: oldTicket.attendeeName,
      status: 'valid',
      sessionTitle: params.newSessionTitle,
      cityName: oldTicket.cityName,
      dateStr: resolvedDateStr,
      timeStr: resolvedTimeStr,
      pdfUrl,
      replacedTicketCode: oldTicket.ticketCode,
      createdAt: nowIso,
    };

    order.tickets.push(newTicket);

    // Synchronize corresponding order item if found
    if (Array.isArray(order.items)) {
      const matchingItem = order.items.find((i) => i.title === oldSession);
      if (matchingItem) {
        matchingItem.title = params.newSessionTitle;
        matchingItem.date = resolvedDateStr;
        matchingItem.time = resolvedTimeStr;
      }
    }

    // Rebuild order.items & itemsSummary to match active tickets
    this.rebuildOrderItemsAndSummary(order);

    // Save state
    memoryOrders.set(order.orderNumber, order);
    memoryOrders.set(order.id, order);
    saveLocalStore();

    // Persist swap to Mollie metadata for persistent cloud storage across Vercel cold starts
    try {
      await MollieService.updateOrderMetadata(order.orderNumber, {
        swappedTickets: [{
          originalCode: oldTicket.ticketCode,
          newCode: newTicketCode,
          newTitle: params.newSessionTitle,
          newDate: resolvedDateStr,
          newTime: resolvedTimeStr,
        }],
      }, order.festivalId || 'gent');
    } catch (err: any) {
      console.warn('[Mollie Sync] Fout bij syncen van ticket omruiling:', err.message);
    }

    // 3. Save swap audit trail in DB if available
    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        await db.update(schema.issuedTickets)
          .set({
            status: 'swapped',
            swappedToTicketId: newTicketId,
            swapReason: oldTicket.swapReason,
            swappedAt: new Date(nowIso),
          })
          .where(eq(schema.issuedTickets.ticketCode, oldTicket.ticketCode));

        await db.insert(schema.issuedTickets).values({
          id: newTicket.id,
          orderItemId: order.items[0]?.id || oldTicket.id,
          orderId: order.id,
          ticketCode: newTicket.ticketCode,
          qrPayloadHash: newTicket.qrPayloadHash,
          attendeeName: newTicket.attendeeName,
          status: newTicket.status,
          pdfUrl: newTicket.pdfUrl,
          createdAt: new Date(nowIso),
        });

        await db.insert(schema.ticketSwaps).values({
          id: crypto.randomUUID(),
          orderId: order.id,
          originalTicketCode: oldTicket.ticketCode,
          newTicketCode: newTicket.ticketCode,
          oldSessionTitle: oldSession,
          newSessionTitle: params.newSessionTitle,
          adminEmail: params.adminEmail,
          reason: params.reason,
          priceDiffCents: params.priceDiffCents || 0,
        });
      }
    } catch (e: any) {
      console.warn('Could not save swap audit to DB:', e.message);
    }

    // 4. Sync tag update to GoHighLevel in background
    const baseUrl = params.publicBaseUrl || 'https://tickets.whiskyfestival.nl';
    GhlSyncService.syncTicketSwap({
      customerEmail: order.customerEmail,
      orderNumber: order.orderNumber,
      oldSessionTitle: oldSession,
      newSessionTitle: params.newSessionTitle,
      newDownloadUrl: `${baseUrl}${pdfUrl}`,
    }).catch((err) => {
      console.warn('GHL ticket swap sync error:', err.message);
    });

    return {
      success: true,
      oldTicket,
      newTicket,
      order,
    };
  }

  /**
   * Annuleren van een individueel ticket
   */
  static async cancelTicket(ticketCode: string, reason = 'Geannuleerd door beheerder'): Promise<{
    success: boolean;
    error?: string;
    ticket?: StoredIssuedTicket;
    order?: StoredOrder;
  }> {
    const match = await this.findTicket(ticketCode);
    if (!match) {
      return { success: false, error: 'Ticket niet gevonden.' };
    }

    const { order, ticket } = match;
    ticket.status = 'cancelled';
    ticket.swapReason = reason;

    // Rebuild order.items & itemsSummary so cancelled tickets are removed from active order totals
    this.rebuildOrderItemsAndSummary(order);

    memoryOrders.set(order.orderNumber, order);
    memoryOrders.set(order.id, order);
    saveLocalStore();

    // Persist to Mollie metadata for persistent cloud storage across Vercel cold starts
    try {
      await MollieService.updateOrderMetadata(order.orderNumber, {
        cancelledTicketCodes: [ticket.ticketCode],
      }, order.festivalId || 'gent');
    } catch (err: any) {
      console.warn('[Mollie Sync] Fout bij syncen van ticket annulering:', err.message);
    }

    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        await db.update(schema.issuedTickets)
          .set({ status: 'cancelled', swapReason: reason })
          .where(eq(schema.issuedTickets.ticketCode, ticket.ticketCode));
      }
    } catch (e: any) {
      console.warn('Could not update cancelled ticket in DB:', e.message);
    }

    return { success: true, ticket, order };
  }

  /**
   * Annuleren van een volledige bestelling en al haar tickets
   */
  static async cancelOrder(orderNumber: string, reason = 'Geannuleerd door beheerder'): Promise<{
    success: boolean;
    error?: string;
    order?: StoredOrder;
  }> {
    const order = await this.findOrder(orderNumber);
    if (!order) {
      return { success: false, error: 'Bestelling niet gevonden.' };
    }

    this.ensureOrderTickets(order);

    order.status = 'cancelled';
    if (Array.isArray(order.tickets)) {
      for (const t of order.tickets) {
        t.status = 'cancelled';
        t.swapReason = reason;
      }
    }

    this.rebuildOrderItemsAndSummary(order);

    memoryOrders.set(order.orderNumber, order);
    memoryOrders.set(order.id, order);
    saveLocalStore();

    // Persist to Mollie metadata for persistent cloud storage across Vercel cold starts
    try {
      await MollieService.updateOrderMetadata(order.orderNumber, {
        orderStatus: 'cancelled',
        cancelledTicketCodes: order.tickets.map((t) => t.ticketCode),
      }, order.festivalId || 'gent');
    } catch (err: any) {
      console.warn('[Mollie Sync] Fout bij syncen van order annulering:', err.message);
    }

    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        const updatedRows = await db.update(schema.orders)
          .set({ status: 'cancelled' })
          .where(eq(schema.orders.orderNumber, order.orderNumber))
          .returning({ id: schema.orders.id });
        const dbOrderId = updatedRows[0]?.id || (/^[0-9a-f-]{36}$/i.test(order.id) ? order.id : null);
        if (dbOrderId) {
          await db.update(schema.issuedTickets)
            .set({ status: 'cancelled', swapReason: reason })
            .where(eq(schema.issuedTickets.orderId, dbOrderId));
        }
      }
    } catch (e: any) {
      console.warn('Could not update cancelled order in DB:', e.message);
    }

    return { success: true, order };
  }

  /**
   * Handmatig een ticket of masterclass toevoegen aan een bestaande bestelling (€0,- cadeau / relatiegeschenk)
   */
  static async addTicketToOrder(params: {
    orderNumber: string;
    sessionTitle: string;
    attendeeName?: string;
    cityName?: string;
    dateStr?: string;
    timeStr?: string;
    reason?: string;
    adminEmail?: string;
    publicBaseUrl?: string;
  }): Promise<{
    success: boolean;
    error?: string;
    ticket?: StoredIssuedTicket;
    order?: StoredOrder;
  }> {
    const order = await this.findOrder(params.orderNumber);
    if (!order) {
      return { success: false, error: 'Bestelling niet gevonden in het systeem.' };
    }

    const { dateStr, timeStr, cityName } = OrdersRepository.resolveSessionDateTime(
      params.cityName || order.festivalId || 'gent',
      params.sessionTitle,
      params.dateStr,
      params.timeStr
    );

    const ticketIndex = (order.tickets?.length || 0) + 1;
    const cleanOrderNumber = order.orderNumber.replace('#', '');
    const ticketCode = `#${cleanOrderNumber}-${ticketIndex}`;
    const attendeeName = params.attendeeName?.trim() || order.customerName;

    const qrPayload = buildQrPayload({
      ticketCode,
      cityName,
      sessionTitle: params.sessionTitle,
      attendeeName,
    });

    const signature = generateTicketSignature(ticketCode, cityName, params.sessionTitle, attendeeName);
    const cleanCode = ticketCode.replace('#', '');
    const pdfUrl = `/api/tickets/${encodeURIComponent(cleanCode)}/pdf?city=${encodeURIComponent(cityName)}&orderNumber=${encodeURIComponent(cleanOrderNumber)}&name=${encodeURIComponent(attendeeName)}&title=${encodeURIComponent(params.sessionTitle)}&date=${encodeURIComponent(dateStr)}&time=${encodeURIComponent(timeStr)}`;

    const nowIso = new Date().toISOString();
    const newTicket: StoredIssuedTicket = {
      id: crypto.randomUUID(),
      orderId: order.id,
      ticketCode,
      qrPayload,
      qrPayloadHash: signature,
      attendeeName,
      status: 'valid',
      sessionTitle: params.sessionTitle,
      cityName,
      dateStr,
      timeStr,
      pdfUrl,
      swapReason: params.reason ? `Handmatig toegevoegd: ${params.reason}` : 'Handmatig toegevoegd (€0,- Cadeau / Comp)',
      createdAt: nowIso,
    };

    if (!Array.isArray(order.tickets)) {
      order.tickets = [];
    }
    order.tickets.push(newTicket);

    // Also add to order.items so order summaries & emails show the added ticket
    const isMasterclass = params.sessionTitle.toLowerCase().includes('masterclass');
    const newItem: StoredOrderItem = {
      id: crypto.randomUUID(),
      orderId: order.id,
      ticketTypeId: `comp-${Date.now()}`,
      title: params.sessionTitle,
      quantity: 1,
      unitPriceCents: 0,
      category: isMasterclass ? 'masterclass' : 'entree',
      date: dateStr,
      time: timeStr,
      delivery: params.reason ? `Cadeau: ${params.reason}` : 'Handmatig Cadeau (€0,-)',
    };
    if (!Array.isArray(order.items)) {
      order.items = [];
    }
    order.items.push(newItem);

    // Ensure order is marked paid
    if (order.status !== 'paid') {
      order.status = 'paid';
      order.paidAt = nowIso;
    }

    // Rebuild order.items & itemsSummary to match active tickets
    this.rebuildOrderItemsAndSummary(order);

    // Persist
    memoryOrders.set(order.orderNumber, order);
    memoryOrders.set(order.id, order);
    saveLocalStore();

    // Persist to DB if connected
    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        await db.insert(schema.issuedTickets).values({
          id: newTicket.id,
          orderItemId: newItem.id,
          orderId: order.id,
          ticketCode: newTicket.ticketCode,
          qrPayloadHash: newTicket.qrPayloadHash,
          attendeeName: newTicket.attendeeName,
          status: newTicket.status,
          pdfUrl: newTicket.pdfUrl,
          createdAt: new Date(nowIso),
        }).onConflictDoNothing();
      }
    } catch (e: any) {
      console.warn('Could not insert manually added ticket in DB:', e.message);
    }

    // Sync tag update to GHL in background
    const baseUrl = params.publicBaseUrl || 'https://whiskytix.whiskyfestival.nl';
    GhlSyncService.syncTicketSwap({
      customerEmail: order.customerEmail,
      orderNumber: order.orderNumber,
      oldSessionTitle: 'Handmatige Toevoeging',
      newSessionTitle: params.sessionTitle,
      newDownloadUrl: `${baseUrl}${pdfUrl}`,
    }).catch((err) => {
      console.warn('GHL ticket add sync error:', err.message);
    });

    return { success: true, ticket: newTicket, order };
  }

  /**
   * Volledig nieuwe bestelling / gastuitnodiging aanmaken (€0,- comp order)
   */
  static async createManualOrder(params: {
    customerName: string;
    customerEmail: string;
    customerPhone?: string;
    city: 'gent' | 'denhaag' | 'amsterdam';
    sessionTitle: string;
    ticketTypeId?: string;
    quantity: number;
    reason: string;
    notes?: string;
    adminEmail?: string;
    dateStr?: string;
    timeStr?: string;
    publicBaseUrl?: string;
  }): Promise<{
    success: boolean;
    error?: string;
    order?: StoredOrder;
  }> {
    if (!params.customerName?.trim() || !params.customerEmail?.trim()) {
      return { success: false, error: 'Klantnaam en e-mailadres zijn verplicht.' };
    }
    if (!params.sessionTitle?.trim()) {
      return { success: false, error: 'Sessie of masterclass titel is verplicht.' };
    }

    const city = (params.city || 'gent') as 'gent' | 'denhaag' | 'amsterdam';
    const { dateStr, timeStr, cityName } = OrdersRepository.resolveSessionDateTime(
      city,
      params.sessionTitle,
      params.dateStr,
      params.timeStr
    );

    const randomDigits = Math.floor(10000 + Math.random() * 90000);
    const compYear = '2027';
    const orderNumber = `#WF-${compYear}-COMP-${randomDigits}`;
    const orderId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const qty = Math.max(1, Math.min(Number(params.quantity) || 1, 50));
    const isMasterclass = params.sessionTitle.toLowerCase().includes('masterclass');

    const reasonText = params.reason || 'VIP / Gast';
    const noteText = params.notes?.trim() ? ` — Notitie: ${params.notes.trim()}` : '';

    const orderItem: StoredOrderItem = {
      id: crypto.randomUUID(),
      orderId,
      ticketTypeId: params.ticketTypeId?.trim() || `comp-${city}-${Date.now()}`,
      title: params.sessionTitle,
      quantity: qty,
      unitPriceCents: 0,
      category: isMasterclass ? 'masterclass' : 'entree',
      date: dateStr,
      time: timeStr,
      delivery: `Uitnodiging: ${reasonText}${noteText}`,
    };

    const tickets: StoredIssuedTicket[] = [];
    const cleanOrderNumber = orderNumber.replace('#', '');

    for (let i = 1; i <= qty; i++) {
      const ticketCode = `${orderNumber}-${i}`;
      const attendeeName = qty > 1 ? `${params.customerName.trim()} (Gast ${i})` : params.customerName.trim();

      const qrPayload = buildQrPayload({
        ticketCode,
        cityName,
        sessionTitle: params.sessionTitle,
        attendeeName,
      });

      const signature = generateTicketSignature(ticketCode, cityName, params.sessionTitle, attendeeName);
      const cleanCode = ticketCode.replace('#', '');
      const pdfUrl = `/api/tickets/${encodeURIComponent(cleanCode)}/pdf?city=${encodeURIComponent(cityName)}&orderNumber=${encodeURIComponent(cleanOrderNumber)}&name=${encodeURIComponent(attendeeName)}&title=${encodeURIComponent(params.sessionTitle)}&date=${encodeURIComponent(dateStr)}&time=${encodeURIComponent(timeStr)}`;

      tickets.push({
        id: crypto.randomUUID(),
        orderId,
        ticketTypeId: orderItem.ticketTypeId,
        ticketCode,
        qrPayload,
        qrPayloadHash: signature,
        attendeeName,
        status: 'valid',
        sessionTitle: params.sessionTitle,
        cityName,
        dateStr,
        timeStr,
        pdfUrl,
        swapReason: `Handmatige uitnodiging: ${reasonText}${noteText}`,
        createdAt: nowIso,
      });
    }

    const order: StoredOrder = {
      id: orderId,
      orderNumber,
      festivalId: city,
      customerName: params.customerName.trim(),
      customerEmail: params.customerEmail.trim().toLowerCase(),
      customerPhone: params.customerPhone?.trim() || undefined,
      subtotalCents: 0,
      discountCents: 0,
      totalCents: 0,
      status: 'paid',
      paymentMethod: `comp:${(params.reason || 'gastuitnodiging').toLowerCase()}`,
      createdAt: nowIso,
      paidAt: nowIso,
      expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
      items: [orderItem],
      tickets,
    };

    // Save locally
    memoryOrders.set(order.orderNumber, order);
    memoryOrders.set(order.id, order);
    saveLocalStore();

    // Trigger realtime sync to GoHighLevel (awaited so serverless functions do not freeze mid-request)
    try {
      const syncRes = await GhlSyncService.syncPaidOrder(order);
      if (syncRes.success) {
        order.ghlSynced = true;
        order.ghlContactId = syncRes.contactId;
        order.ghlSyncedAt = new Date().toISOString();
      }
    } catch (err: any) {
      console.warn('[GHL Sync] Fout bij sync van handmatige order:', err.message);
    }

    // Persist to DB if connected
    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        await db.insert(schema.festivals).values({
          id: order.festivalId,
          name: order.festivalId === 'denhaag'
            ? 'International Whisky Festival Den Haag'
            : order.festivalId === 'gent'
            ? 'International Whisky Festival Gent'
            : 'International Whisky Festival Amsterdam',
          city: order.festivalId === 'denhaag' ? 'Den Haag' : order.festivalId === 'gent' ? 'Gent' : 'Amsterdam',
          currency: 'EUR',
          supportEmail: 'info@whiskyfestival.nl',
        }).onConflictDoNothing();

        await db.insert(schema.orders).values({
          id: order.id,
          orderNumber: order.orderNumber,
          festivalId: order.festivalId,
          customerName: order.customerName,
          customerEmail: order.customerEmail,
          customerPhone: order.customerPhone || null,
          subtotalCents: 0,
          discountCents: 0,
          totalCents: 0,
          status: 'paid',
          paymentMethod: order.paymentMethod,
          ghlContactId: order.ghlContactId || null,
          createdAt: new Date(nowIso),
          expiresAt: new Date(order.expiresAt),
        }).onConflictDoNothing();

        await db.insert(schema.ticketTypes).values({
          id: orderItem.ticketTypeId,
          festivalId: order.festivalId,
          category: orderItem.category || 'entree',
          title: orderItem.title || 'Festival Entreeticket',
          priceCents: 0,
          totalAvailable: 5000,
          totalSold: 0,
        }).onConflictDoNothing();

        await db.insert(schema.orderItems).values({
          id: orderItem.id,
          orderId: order.id,
          ticketTypeId: orderItem.ticketTypeId,
          quantity: orderItem.quantity,
          unitPriceCents: 0,
          metadata: JSON.stringify({
            title: orderItem.title,
            category: orderItem.category,
            date: orderItem.date,
            time: orderItem.time,
            delivery: orderItem.delivery,
          }),
        }).onConflictDoNothing();

        for (const t of tickets) {
          await db.insert(schema.issuedTickets).values({
            id: t.id,
            orderItemId: orderItem.id,
            orderId: order.id,
            ticketCode: t.ticketCode,
            qrPayloadHash: t.qrPayloadHash,
            attendeeName: t.attendeeName,
            status: t.status,
            pdfUrl: t.pdfUrl,
            createdAt: new Date(nowIso),
          }).onConflictDoNothing();
        }
      }
    } catch (e: any) {
      console.warn('Could not insert manual comp order in DB:', e.message);
    }

    return { success: true, order };
  }

  private static inFlightCheckInCodes = new Set<string>();

  /**
   * Check in a ticket (scanner verification) with atomic DB update & multi-door race protection
   */
  static async checkInTicket(
    ticketCode: string,
    options?: { gate?: string; scannerDevice?: string; scannedAtIso?: string; isOfflineSync?: boolean }
  ): Promise<{
    success: boolean;
    ticket?: StoredIssuedTicket;
    error?: string;
  }> {
    const cleanLockKey = (ticketCode || '').trim().replace(/^#/, '').toUpperCase();
    if (!cleanLockKey) {
      return { success: false, error: 'Geen geldige ticketcode opgegeven.' };
    }

    // Synchrone lock vóór de allereerste await: als twee deurscanners exact in dezelfde milliseconde scannen,
    // wint alleen de eerste en wordt de tweede direct tegengehouden.
    if (this.inFlightCheckInCodes.has(cleanLockKey)) {
      return {
        success: false,
        error: 'AL GESCAND! Dit ticket wordt op dit moment al bij een deur ingecheckt.',
      };
    }
    this.inFlightCheckInCodes.add(cleanLockKey);

    try {
      const match = await this.findTicket(ticketCode);
      if (!match) {
        return { success: false, error: 'Ticket niet gevonden in systeem.' };
      }

      const { order, ticket } = match;

      if (ticket.status === 'checked_in') {
        return {
          success: false,
          ticket,
          error: `AL GESCAND! Dit ticket is al ingecheckt op ${ticket.checkedInAt || 'eerder moment'}.`,
        };
      }

      if (ticket.status === 'swapped') {
        return {
          success: false,
          ticket,
          error: `TICKET VERVALLEN! Dit ticket is omgeruild (${ticket.swapReason || 'Niet meer geldig'}).`,
        };
      }

      if (ticket.status === 'cancelled') {
        return {
          success: false,
          ticket,
          error: 'TICKET GEANNULEERD! Dit ticket is ongeldig gemaakt.',
        };
      }

      const checkInTimestamp = options?.scannedAtIso || new Date().toISOString();

      // Zet status synchroon in-memory op checked_in vóór de async DB-operatie
      ticket.status = 'checked_in';
      ticket.checkedInAt = checkInTimestamp;
      memoryOrders.set(order.orderNumber, order);
      memoryOrders.set(order.id, order);

      // Atomaire update in PostgreSQL/Supabase indien gekoppeld (voorkomt race condition tussen verschillende Vercel instances)
      try {
        const dbStatus = await checkDbConnection();
        if (dbStatus.ok) {
          const updatedRows = await db
            .update(schema.issuedTickets)
            .set({
              status: 'checked_in',
              checkedInAt: new Date(checkInTimestamp),
            })
            .where(
              and(
                eq(schema.issuedTickets.ticketCode, ticket.ticketCode),
                eq(schema.issuedTickets.status, 'valid')
              )
            )
            .returning();

          if (updatedRows.length === 0) {
            const existingDbRows = await db
              .select()
              .from(schema.issuedTickets)
              .where(eq(schema.issuedTickets.ticketCode, ticket.ticketCode));
            if (existingDbRows.length > 0 && existingDbRows[0].status === 'checked_in') {
              ticket.checkedInAt = existingDbRows[0].checkedInAt
                ? existingDbRows[0].checkedInAt.toISOString()
                : checkInTimestamp;
              saveLocalStore();
              return {
                success: false,
                ticket,
                error: `AL GESCAND! Dit ticket is zojuist al bij een andere deur ingecheckt.`,
              };
            }
          } else {
            await db
              .insert(schema.scanLogs)
              .values({
                ticketId: updatedRows[0].id,
                scannerDevice: options?.scannerDevice || 'PWA Scanner',
                entranceGate: options?.gate || 'Hoofdingang · Deur 1',
                scannedAt: new Date(checkInTimestamp),
                isOfflineSync: Boolean(options?.isOfflineSync),
              })
              .catch(() => {});
          }
        }
      } catch (dbErr: any) {
        // Fallback naar in-memory store
      }

      saveLocalStore();
      return { success: true, ticket };
    } finally {
      this.inFlightCheckInCodes.delete(cleanLockKey);
    }
  }

  /**
   * Controleert en herstelt betaalde bestellingen die tijdens een piek nog niet naar het CRM zijn gesynchroniseerd
   */
  static async retryUnsyncedOrders(festivalId?: string): Promise<{
    checked: number;
    retried: number;
    succeeded: number;
  }> {
    const all = this.listOrders().filter(
      (o) =>
        o.status === 'paid' &&
        o.ghlSynced === false &&
        (!festivalId || o.festivalId === festivalId)
    );
    let succeeded = 0;
    for (const order of all) {
      const res = await GhlSyncService.syncPaidOrder(order, undefined, {
        skipInventoryIncrement: true,
      });
      if (res.success) {
        order.ghlSynced = true;
        order.ghlContactId = res.contactId;
        order.ghlSyncedAt = new Date().toISOString();
        memoryOrders.set(order.orderNumber, order);
        memoryOrders.set(order.id, order);
        succeeded++;
      }
    }
    if (succeeded > 0) {
      saveLocalStore();
    }
    return {
      checked: all.length,
      retried: all.length,
      succeeded,
    };
  }

  /**
   * List all stored orders
   */
  static listOrders(): StoredOrder[] {
    return Array.from(new Map(Array.from(memoryOrders.values()).map((o) => [o.orderNumber, o])).values())
      .filter((o) => !o.orderNumber.startsWith('#WF-GENT-'));
  }

  /**
   * List all stored orders asynchronously with Supabase as deterministic Single Source of Truth.
   * Uses in-flight promise deduplication so concurrent dashboard/chart requests share 1 DB roundtrip,
   * syncs status changes (including cancelled/refunded) into memoryOrders, and throws on cold-start
   * DB outage instead of silently serving partial totals.
   */
  private static lastFullDbHydrateAt = 0;
  private static inFlightDbHydrate: Promise<StoredOrder[]> | null = null;

  static async listOrdersAsync(forceRefresh = false): Promise<StoredOrder[]> {
    const now = Date.now();
    if (!forceRefresh && this.lastFullDbHydrateAt > 0 && now - this.lastFullDbHydrateAt < 10000) {
      return this.listOrders();
    }
    if (this.inFlightDbHydrate) {
      return this.inFlightDbHydrate;
    }

    this.inFlightDbHydrate = (async () => {
      try {
        const dbStatus = await checkDbConnection();
        if (!dbStatus.ok) {
          const requireDb = isVercel || Boolean(process.env.DATABASE_URL);
          if (requireDb && this.lastFullDbHydrateAt === 0) {
            throw new Error(dbStatus.message || 'Database tijdelijk niet bereikbaar');
          }
          return this.listOrders();
        }

        const allDbRows = await db.select().from(schema.orders);
        const dbByOrderNum = new Map(allDbRows.map((r) => [r.orderNumber, r]));

        // Synchronize status, environment, refunds, and chargebacks from Supabase into cached orders
        for (const row of allDbRows) {
          const mem = memoryOrders.get(row.orderNumber);
          if (mem) {
            if (mem.status !== row.status) {
              mem.status = row.status;
              if (row.status === 'cancelled' || row.status === 'refunded' || row.status === 'expired' || row.status === 'failed') {
                if (Array.isArray(mem.tickets)) {
                  mem.tickets.forEach((t) => { t.status = 'cancelled'; });
                }
              }
            }
            const isTestRow =
              row.environment === 'test' ||
              Boolean(row.molliePaymentId && String(row.molliePaymentId).startsWith('tr_test_'));
            mem.environment = isTestRow ? 'test' : 'live';
            mem.refundedCents = row.refundedCents || 0;
            mem.chargebackCents = row.chargebackCents || 0;
            if (row.lastMollieSyncAt) mem.lastMollieSyncAt = row.lastMollieSyncAt.toISOString();
            if (row.paidAt && !mem.paidAt) mem.paidAt = row.paidAt.toISOString();
            if (row.discountCents !== mem.discountCents) mem.discountCents = row.discountCents;
          }
        }

        // Remove stale memory-only live orders that no longer match DB paid state
        for (const [key, mem] of Array.from(memoryOrders.entries())) {
          if (mem.environment === 'live' && !dbByOrderNum.has(mem.orderNumber) && String(mem.id || '').startsWith('tr_')) {
            memoryOrders.delete(key);
          }
        }

        const paidRows = allDbRows.filter((r) => r.status === 'paid');
        const rowsToHydrate = paidRows.filter((r) => {
          const mem = memoryOrders.get(r.orderNumber);
          return !mem || !mem.tickets || mem.tickets.length === 0 || (mem.tickets.length > 0 && !mem.tickets[0].ticketTypeId);
        });

        // Also hydrate recent non-paid orders (last 48h or cancelled/refunded) that are not in memory yet
        const cutoffMs = Date.now() - 48 * 60 * 60 * 1000;
        const nonPaidToHydrate = allDbRows.filter((r) => {
          if (r.status === 'paid') return false;
          if (memoryOrders.has(r.orderNumber)) return false;
          return r.status === 'cancelled' || r.status === 'refunded' || r.createdAt.getTime() >= cutoffMs;
        });

        const missingRows = [...rowsToHydrate, ...nonPaidToHydrate];
        if (missingRows.length > 0) {
          const missingIds = missingRows.map((r) => r.id);
          const [allItems, allTickets, allTicketTypes] = await Promise.all([
            db.select().from(schema.orderItems).where(inArray(schema.orderItems.orderId, missingIds)),
            db.select().from(schema.issuedTickets).where(inArray(schema.issuedTickets.orderId, missingIds)),
            db.select().from(schema.ticketTypes),
          ]);

          const ttMap = new Map(allTicketTypes.map((tt) => [tt.id, tt]));
          const itemsByOrder = new Map<string, typeof allItems>();
          for (const it of allItems) {
            const list = itemsByOrder.get(it.orderId) || [];
            list.push(it);
            itemsByOrder.set(it.orderId, list);
          }
          const ticketsByOrder = new Map<string, typeof allTickets>();
          for (const tk of allTickets) {
            const list = ticketsByOrder.get(tk.orderId) || [];
            list.push(tk);
            ticketsByOrder.set(tk.orderId, list);
          }

          for (const row of missingRows) {
            const rawItems = itemsByOrder.get(row.id) || [];
            const rawTickets = ticketsByOrder.get(row.id) || [];
            let hydratedPortalBaseUrl: string | undefined = undefined;

            const hydratedItems: StoredOrderItem[] = rawItems.map((i) => {
              let title = '';
              let category = 'entree';
              let timeslot = '';
              let delivery = '';
              let date = '';
              let time = '';
              if (i.metadata) {
                try {
                  const meta = typeof i.metadata === 'string' ? JSON.parse(i.metadata) : i.metadata;
                  if (meta.title) title = meta.title;
                  if (meta.category) category = meta.category;
                  if (meta.timeslot) timeslot = meta.timeslot;
                  if (meta.delivery) delivery = meta.delivery;
                  if (meta.date) date = meta.date;
                  if (meta.time) time = meta.time;
                  if (meta.portalBaseUrl && !hydratedPortalBaseUrl) {
                    hydratedPortalBaseUrl = String(meta.portalBaseUrl);
                  }
                } catch {}
              }
              if (!title || /^[a-f0-9]{24}$/i.test(title)) {
                const tt = ttMap.get(i.ticketTypeId);
                if (tt?.title) title = tt.title;
              }
              if (!title) title = i.ticketTypeId;
              return {
                id: i.id,
                orderId: i.orderId,
                ticketTypeId: i.ticketTypeId,
                title,
                category,
                timeslot,
                delivery,
                date,
                time,
                quantity: i.quantity,
                unitPriceCents: i.unitPriceCents,
              };
            });

            const hydratedTickets: StoredIssuedTicket[] = rawTickets.map((t) => {
              const parentItem = hydratedItems.find((it) => it.id === t.orderItemId);
              let sessionTitle = parentItem?.title || ttMap.get(parentItem?.ticketTypeId || '')?.title || 'Festival Entreeticket';
              let dateStr = parentItem?.date || '';
              let timeStr = parentItem?.time || parentItem?.timeslot || '';
              if (!dateStr || !timeStr) {
                const resolved = OrdersRepository.resolveSessionDateTime(
                  row.festivalId,
                  sessionTitle,
                  dateStr,
                  timeStr
                );
                if (!dateStr) dateStr = resolved.dateStr;
                if (!timeStr) timeStr = resolved.timeStr;
              }
              const cleanTitle = sessionTitle
                .replace(/\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*[-–—]\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*(?:uur)?/gi, '')
                .trim();
              return {
                id: t.id,
                orderId: t.orderId,
                ticketTypeId: parentItem?.ticketTypeId,
                ticketCode: t.ticketCode,
                qrPayload: buildQrPayload({
                  ticketCode: t.ticketCode,
                  cityName: row.festivalId,
                  sessionTitle: cleanTitle || sessionTitle,
                  attendeeName: t.attendeeName,
                }),
                qrPayloadHash: t.qrPayloadHash,
                attendeeName: t.attendeeName,
                status: t.status,
                sessionTitle: cleanTitle || sessionTitle,
                cityName: row.festivalId,
                dateStr,
                timeStr,
                pdfUrl: t.pdfUrl || '',
                checkedInAt: t.checkedInAt ? t.checkedInAt.toISOString() : null,
                swappedToTicketId: t.swappedToTicketId || undefined,
                swapReason: t.swapReason || undefined,
                swappedAt: t.swappedAt ? t.swappedAt.toISOString() : undefined,
                createdAt: t.createdAt.toISOString(),
              };
            });

            const isTestPayment =
              row.environment === 'test' ||
              Boolean(row.molliePaymentId && String(row.molliePaymentId).startsWith('tr_test_'));
            const hydrated: StoredOrder = {
              id: row.id,
              orderNumber: row.orderNumber,
              festivalId: row.festivalId,
              customerName: row.customerName,
              customerEmail: row.customerEmail,
              customerPhone: row.customerPhone || undefined,
              portalBaseUrl: hydratedPortalBaseUrl,
              subtotalCents: row.subtotalCents,
              discountCents: row.discountCents,
              totalCents: row.totalCents,
              refundedCents: row.refundedCents || 0,
              chargebackCents: row.chargebackCents || 0,
              discountCodeId: row.discountCodeId || null,
              status: row.status,
              molliePaymentId: row.molliePaymentId || null,
              paymentMethod: row.paymentMethod || null,
              createdAt: row.createdAt.toISOString(),
              paidAt: row.paidAt ? row.paidAt.toISOString() : null,
              expiresAt: row.expiresAt.toISOString(),
              lastMollieSyncAt: row.lastMollieSyncAt ? row.lastMollieSyncAt.toISOString() : null,
              items: hydratedItems,
              tickets: hydratedTickets,
              environment: isTestPayment ? 'test' : 'live',
            };

            memoryOrders.set(hydrated.orderNumber, hydrated);
            memoryOrders.set(hydrated.id, hydrated);
          }
        }

        // Only update timestamp AFTER database hydration actually succeeded!
        this.lastFullDbHydrateAt = Date.now();
        return this.listOrders();
      } catch (err) {
        console.error('[OrdersRepository] listOrdersAsync DB error:', err);
        const requireDb = isVercel || Boolean(process.env.DATABASE_URL);
        if (requireDb && this.lastFullDbHydrateAt === 0) {
          throw err;
        }
        return this.listOrders();
      } finally {
        this.inFlightDbHydrate = null;
      }
    })();

    return this.inFlightDbHydrate;
  }

  /**
   * List all issued tickets flattened across all orders (for Ticket & QR Monitor page)
   */
  static listAllTickets(): Array<StoredIssuedTicket & {
    orderNumber: string;
    customerName: string;
    customerEmail: string;
    customerPhone?: string;
    festivalId: string;
  }> {
    const allOrders = this.listOrders();
    const result: Array<StoredIssuedTicket & {
      orderNumber: string;
      customerName: string;
      customerEmail: string;
      customerPhone?: string;
      festivalId: string;
    }> = [];

    for (const o of allOrders) {
      for (const t of o.tickets) {
        result.push({
          ...t,
          orderNumber: o.orderNumber,
          customerName: o.customerName,
          customerEmail: o.customerEmail,
          customerPhone: o.customerPhone,
          festivalId: o.festivalId,
        });
      }
    }

    // Sort newest first
    return result.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
}

/**
 * Parses comma-separated itemsSummary string into structured items with quantities and clean titles
 * Example: "1x Entreeticket Zondagmiddag, 1x Masterclass • Dada Chapel Distillery, 1x Masterclass • The House of Suntory"
 */
export function parseItemsSummary(summary?: string): Array<{ quantity: number; title: string }> {
  if (!summary || !summary.trim()) {
    return [{ quantity: 1, title: 'Festival Entreeticket' }];
  }

  const parts = summary.split(',').map((p) => p.trim()).filter(Boolean);
  const items: Array<{ quantity: number; title: string }> = [];

  for (const part of parts) {
    const qtyMatch = part.match(/^(\d+)x\s*(.*)$/i);
    if (qtyMatch) {
      items.push({
        quantity: parseInt(qtyMatch[1], 10) || 1,
        title: qtyMatch[2].trim() || 'Festival Entreeticket',
      });
    } else {
      items.push({
        quantity: 1,
        title: part,
      });
    }
  }

  return items.length > 0 ? items : [{ quantity: 1, title: summary.trim() }];
}
