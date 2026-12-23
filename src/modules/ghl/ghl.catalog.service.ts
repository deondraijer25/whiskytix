/**
 * GoHighLevel (GHL) Festival Catalog Service
 * Realtime ophalen en synchroniseren van festival tickets, zaalcapaciteiten en sessies uit GHL Custom Objects
 * Met In-Flight Request Deduplicatie & In-Memory Atomic Sold Updates voor piekbelasting (Zondagnacht 00:00).
 */

import { queryClient, checkDbConnection } from '../../db/index.js';

export interface LiveCatalogItem {
  id: string;
  city: 'gent' | 'denhaag' | 'amsterdam';
  category: 'entree' | 'masterclass' | 'special';
  rawCategory?: string;
  title: string;
  dateStr: string;
  timeStr: string;
  originalPriceEur: number;
  location: string;
  description?: string;
  isSoldOut?: boolean;
  isHidden?: boolean;
  statusBadge?: string;
  capacity?: number;
  sold?: number;
  statusText?: string;
  extra?: string;
  bookingType?: string;
  day?: string;
  daypart?: string;
  ambassadorName?: string;
  ambassadorTitle?: string;
  ambassadorBio?: string;
  duration?: string;
  tastingLineup?: string[];
}

export interface CityCatalogStats {
  city: 'gent' | 'denhaag' | 'amsterdam';
  cityName: string;
  totalCapacity: number;
  totalSold: number;
  ticketTypesCount: number;
  soldPercentage: string;
}

export interface CatalogResponse {
  success: boolean;
  source: 'ghl_live' | 'cache' | 'fallback';
  timestamp: string;
  totalRecords: number;
  stats: Record<'gent' | 'denhaag' | 'amsterdam', CityCatalogStats>;
  items: LiveCatalogItem[];
}

const GHL_API_BASE = 'https://services.leadconnectorhq.com';
const GHL_API_KEY = process.env.GHL_API_KEY || 'pit-150d6114-ac2c-4cf7-9d5c-ffc20499c790';
const GHL_LOCATION_ID = process.env.GHL_LOCATION_ID || '1OZ9uxIBFoxwbheVC5iN';
const GHL_TICKETS_OBJECT_KEY = process.env.GHL_TICKETS_SCHEMA_ID || 'custom_objects.festival_tickets';

const CACHE_TTL_MS = 15 * 1000; // 15 seconden in-memory cache voor realtime GHL sync (sold-counts worden direct in-memory bijgewerkt)

let inMemoryCache: {
  timestamp: number;
  items: LiveCatalogItem[];
  stats: Record<'gent' | 'denhaag' | 'amsterdam', CityCatalogStats>;
} | null = null;

// Deduplicatie van gelijktijdige catalogus-aanvragen tijdens piekbelasting (bijv. 500 bezoekers om 00:00 uur)
let inFlightCatalogPromise: Promise<{
  items: LiveCatalogItem[];
  stats: Record<'gent' | 'denhaag' | 'amsterdam', CityCatalogStats>;
  timestamp: number;
}> | null = null;

function parseGhlBoolean(val: any): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'ja' || s === 'true' || s === '1' || s === 'yes';
  }
  return Boolean(val);
}

function resolveCity(rawCity: string): 'gent' | 'denhaag' | 'amsterdam' {
  const c = (rawCity || '').toLowerCase().trim();
  if (c.includes('haag') || c.includes('den_haag') || c.includes('den-haag')) return 'denhaag';
  if (c.includes('amsterdam') || c.includes('adam')) return 'amsterdam';
  return 'gent';
}

function resolveCategory(rawCategory: string): 'entree' | 'masterclass' | 'special' {
  const c = (rawCategory || '').toLowerCase().trim();
  if (c === 'entree') return 'entree';
  if (c === 'masterclass') return 'masterclass';
  return 'special';
}

function calculateCityStats(
  items: LiveCatalogItem[]
): Record<'gent' | 'denhaag' | 'amsterdam', CityCatalogStats> {
  const cities: ('gent' | 'denhaag' | 'amsterdam')[] = ['gent', 'denhaag', 'amsterdam'];
  const cityNames = {
    gent: 'Gents Whisky Festival',
    denhaag: 'International Whisky Festival Den Haag',
    amsterdam: 'Amsterdam Whisky Festival',
  };

  const result = {} as Record<'gent' | 'denhaag' | 'amsterdam', CityCatalogStats>;

  for (const city of cities) {
    const cityItems = items.filter((i) => i.city === city && !i.isHidden);
    const totalCapacity = cityItems.reduce((acc, i) => acc + (i.capacity || 0), 0);
    const totalSold = cityItems.reduce((acc, i) => acc + (i.sold || 0), 0);
    const pct = totalCapacity > 0 ? ((totalSold / totalCapacity) * 100).toFixed(1) : '0.0';

    result[city] = {
      city,
      cityName: cityNames[city],
      totalCapacity,
      totalSold,
      ticketTypesCount: cityItems.length,
      soldPercentage: pct,
    };
  }

  return result;
}

export class GhlCatalogService {
  /**
   * Haalt de live tickets en capaciteiten op uit GoHighLevel Custom Objects
   * met In-Flight Request Deduplicatie zodat honderden gelijktijdige bezoekers
   * slechts 1 achterliggende CRM-call veroorzaken.
   */
  static async getCatalog(cityFilter?: string, forceRefresh = false): Promise<CatalogResponse> {
    const now = Date.now();

    // 1. Direct uit geheugen serveren als cache vers is (< 60s)
    if (!forceRefresh && inMemoryCache && now - inMemoryCache.timestamp < CACHE_TTL_MS) {
      return this.formatCatalogResponse(inMemoryCache.items, inMemoryCache.stats, inMemoryCache.timestamp, 'cache', cityFilter);
    }

    // 2. Stale-While-Revalidate bij lopend verzoek: als er al een refresh bezig is, wacht op diezelfde belofte
    try {
      if (!inFlightCatalogPromise) {
        inFlightCatalogPromise = this.fetchLiveCatalogFromGhl().finally(() => {
          inFlightCatalogPromise = null;
        });
      }

      const fresh = await inFlightCatalogPromise;
      return this.formatCatalogResponse(fresh.items, fresh.stats, fresh.timestamp, 'ghl_live', cityFilter);
    } catch (err: any) {
      console.warn('[GHL Catalog] Kon live tickets niet ophalen uit GHL, gebruik cache of fallback:', err.message);

      if (inMemoryCache) {
        return this.formatCatalogResponse(
          inMemoryCache.items,
          inMemoryCache.stats,
          inMemoryCache.timestamp,
          'cache',
          cityFilter
        );
      }

      return {
        success: false,
        source: 'fallback',
        timestamp: new Date().toISOString(),
        totalRecords: 0,
        stats: {
          gent: {
            city: 'gent',
            cityName: 'Gents Whisky Festival',
            totalCapacity: 2360,
            totalSold: 0,
            ticketTypesCount: 16,
            soldPercentage: '0.0',
          },
          denhaag: {
            city: 'denhaag',
            cityName: 'International Whisky Festival Den Haag',
            totalCapacity: 7663,
            totalSold: 0,
            ticketTypesCount: 118,
            soldPercentage: '0.0',
          },
          amsterdam: {
            city: 'amsterdam',
            cityName: 'Amsterdam Whisky Festival',
            totalCapacity: 1320,
            totalSold: 0,
            ticketTypesCount: 8,
            soldPercentage: '0.0',
          },
        },
        items: [],
      };
    }
  }

  private static formatCatalogResponse(
    items: LiveCatalogItem[],
    stats: Record<'gent' | 'denhaag' | 'amsterdam', CityCatalogStats>,
    timestamp: number,
    source: 'ghl_live' | 'cache',
    cityFilter?: string
  ): CatalogResponse {
    let filtered = items;
    if (cityFilter && cityFilter !== 'all') {
      const resolved = resolveCity(cityFilter);
      filtered = filtered.filter((i) => i.city === resolved);
    }
    return {
      success: true,
      source,
      timestamp: new Date(timestamp).toISOString(),
      totalRecords: filtered.length,
      stats,
      items: filtered,
    };
  }

  private static async fetchLiveCatalogFromGhl(): Promise<{
    items: LiveCatalogItem[];
    stats: Record<'gent' | 'denhaag' | 'amsterdam', CityCatalogStats>;
    timestamp: number;
  }> {
    const url = `${GHL_API_BASE}/objects/${GHL_TICKETS_OBJECT_KEY}/records/search`;
    const records: any[] = [];
    let page = 1;
    while (page <= 5) {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${GHL_API_KEY}`,
          Version: '2021-07-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          locationId: GHL_LOCATION_ID,
          page,
          pageLimit: 250,
          searchAfter: [],
        }),
      });

      if (!response.ok) {
        throw new Error(`Leadfabriek CRM Search endpoint status ${response.status} ${response.statusText}`);
      }

      const json = (await response.json()) as any;
      const pageRecs = json.customObjectRecords || json.records || [];
      records.push(...pageRecs);
      if (pageRecs.length < 250 || records.length >= (json.total || 0)) break;
      page++;
    }

    if (!Array.isArray(records) || records.length === 0) {
      throw new Error('Geen records ontvangen uit Leadfabriek CRM Custom Objects');
    }

    // Haal realtime betaalde ticketaantallen op uit Whiskytix PostgreSQL zodat /api/catalog
    // altijd 100% synchroon loopt met de werkelijke verkoop (ook als GHL achterloopt).
    const dbPaidByTicketId = new Map<string, number>();
    try {
      const dbStatus = await checkDbConnection();
      if (dbStatus.ok) {
        const rows = await queryClient`
          SELECT oi.ticket_type_id, SUM(oi.quantity)::int AS sold_qty
          FROM order_items oi
          JOIN orders o ON o.id = oi.order_id
          WHERE o.status = 'paid'
            AND oi.ticket_type_id IS NOT NULL
          GROUP BY oi.ticket_type_id
        `;
        for (const row of rows) {
          if (row.ticket_type_id) {
            dbPaidByTicketId.set(String(row.ticket_type_id), Number(row.sold_qty) || 0);
          }
        }
      }
    } catch (dbErr: any) {
      console.warn('[GHL Catalog] Kon betaalde aantallen uit DB niet ophalen, val terug op GHL sold:', dbErr?.message || dbErr);
    }

    const parsedItems: LiveCatalogItem[] = records.map((r: any) => {
      const p = r.properties || r;
      const capacity = parseInt(p.capacity, 10) || 0;
      const ghlSold = parseInt(p.sold, 10) || 0;
      const dbSold = r.id ? (dbPaidByTicketId.get(String(r.id)) || 0) : 0;
      const sold = Math.max(ghlSold, dbSold);
      const rawBadge = String(p.status_badge || '').toLowerCase().trim();
      const isSoldOut =
        parseGhlBoolean(p.is_sold_out) ||
        rawBadge === 'sold_out' ||
        rawBadge === 'sold-out' ||
        (capacity > 0 && sold >= capacity);

      const rawCity = p.festival_city || p.festival_slug || p.city || 'gent';
      const city = resolveCity(rawCity);
      const category = resolveCategory(p.category);

      const cleanTitle = (p.title || 'Ticket')
        .replace(/\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*[-–—]\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*(?:uur)?/gi, '')
        .trim();

      const price =
        typeof p.price === 'number'
          ? p.price
          : parseFloat(p.price) || parseFloat(p.ticket_price) || 0;

      let tastingLineup: string[] | undefined = undefined;
      if (p.tasting_lineup) {
        tastingLineup = Array.isArray(p.tasting_lineup)
          ? p.tasting_lineup
          : String(p.tasting_lineup)
              .split(/[\n,]+/)
              .map((s: string) => s.trim())
              .filter(Boolean);
      }

      return {
        id: r.id || `ghl-tix-${Math.random().toString(36).substring(2, 9)}`,
        city,
        category,
        rawCategory: p.category,
        title: cleanTitle,
        dateStr: p.date_label || 'Datum volgt',
        timeStr: p.time_label || 'Tijd volgt',
        originalPriceEur: price,
        location:
          p.location ||
          (city === 'gent'
            ? 'De Oude Vismijn, Gent'
            : city === 'denhaag'
            ? 'Grote Kerk Den Haag'
            : 'De Hallen, Amsterdam'),
        description: p.ticket_description || p.description || '',
        extra: p.ticket_description || p.description || '',
        capacity,
        sold,
        isSoldOut,
        isHidden: rawBadge === 'hidden',
        statusBadge: rawBadge || undefined,
        statusText: isSoldOut
          ? 'Uitverkocht'
          : rawBadge === 'hidden'
          ? 'Concept (Verborgen)'
          : rawBadge === 'selling_fast'
          ? 'selling-fast'
          : p.status_badge || undefined,
        bookingType: p.booking_type || 'vrij_te_boeken',
        day: p.day || 'all',
        daypart: p.daypart || 'all',
        ambassadorName: p.ambassador_name || undefined,
        ambassadorTitle: p.ambassador_title || undefined,
        ambassadorBio: p.ambassador_bio || undefined,
        duration: p.duration || p.session_duration || undefined,
        tastingLineup,
      };
    });

    const stats = calculateCityStats(parsedItems);
    const now = Date.now();

    inMemoryCache = {
      timestamp: now,
      items: parsedItems,
      stats,
    };

    console.info(
      `[GHL Catalog] Succesvol ${parsedItems.length} live tickets ingeladen uit GHL (Gent: ${stats.gent.totalCapacity}, DH: ${stats.denhaag.totalCapacity}, Ams: ${stats.amsterdam.totalCapacity})`
    );

    return inMemoryCache;
  }

  /**
   * Geeft een gecachet catalogus-item terug (indien aanwezig) om extra CRM GET-calls te besparen
   */
  static getCachedTicketItem(ticketRecordId: string): LiveCatalogItem | undefined {
    if (!inMemoryCache || !ticketRecordId) return undefined;
    return inMemoryCache.items.find((it) => it.id === ticketRecordId);
  }

  /**
   * Werkt de verkoopteller van een specifiek ticket direct in-memory bij zonder de hele cache te wissen!
   * Hierdoor blijft /api/catalog bij 500 gelijktijdige kopers altijd < 10ms snel.
   */
  static incrementCachedSold(
    ticketRecordId: string,
    addedQty: number
  ): { newSold: number; capacity: number; isSoldOut: boolean } | null {
    if (!inMemoryCache || !ticketRecordId) return null;
    const item = inMemoryCache.items.find((it) => it.id === ticketRecordId);
    if (!item) return null;

    const currentSold = item.sold || 0;
    const capacity = item.capacity || 0;
    const newSold = currentSold + addedQty;
    const isSoldOut = capacity > 0 && newSold >= capacity;

    item.sold = newSold;
    item.isSoldOut = isSoldOut;
    if (isSoldOut) {
      item.statusText = 'Uitverkocht';
    }

    inMemoryCache.stats = calculateCityStats(inMemoryCache.items);
    return { newSold, capacity, isSoldOut };
  }

  /**
   * Werkt capaciteit en/of uitverkocht-status van een specifiek ticket direct bij in GHL Custom Objects
   * en in de in-memory cache zodat zowel Whiskytix als de websites de wijziging direct overnemen.
   */
  static async updateTicketInGhl(
    ticketRecordId: string,
    updates: { capacity?: number; isSoldOut?: boolean }
  ): Promise<{ success: boolean; capacity?: number; isSoldOut?: boolean; error?: string }> {
    if (!ticketRecordId || ticketRecordId.startsWith('unlisted::')) {
      return { success: false, error: 'Geen geldig GHL ticket-ID' };
    }

    const properties: Record<string, any> = {};
    if (typeof updates.capacity === 'number' && Number.isFinite(updates.capacity) && updates.capacity >= 0) {
      properties.capacity = Math.round(updates.capacity);
    }
    if (typeof updates.isSoldOut === 'boolean') {
      properties.is_sold_out = updates.isSoldOut ? 'ja' : 'nee';
      properties.status_badge = updates.isSoldOut ? 'sold_out' : 'none';
    }

    if (Object.keys(properties).length === 0) {
      return { success: false, error: 'Geen wijzigingen opgegeven' };
    }

    const recordUrl = `${GHL_API_BASE}/objects/${GHL_TICKETS_OBJECT_KEY}/records/${encodeURIComponent(ticketRecordId)}?locationId=${encodeURIComponent(GHL_LOCATION_ID)}`;
    const response = await fetch(recordUrl, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${GHL_API_KEY}`,
        Version: '2021-07-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ properties }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return {
        success: false,
        error: `GHL update mislukt (${response.status}): ${errText.slice(0, 150)}`,
      };
    }

    if (inMemoryCache) {
      const item = inMemoryCache.items.find((it) => it.id === ticketRecordId);
      if (item) {
        if (typeof properties.capacity === 'number') item.capacity = properties.capacity;
        if (typeof properties.is_sold_out === 'string') {
          const soldOutBool = properties.is_sold_out === 'ja';
          item.isSoldOut = soldOutBool;
          item.statusText = soldOutBool ? 'Uitverkocht' : undefined;
        }
        inMemoryCache.stats = calculateCityStats(inMemoryCache.items);
      }
    }

    return {
      success: true,
      capacity: properties.capacity,
      isSoldOut: typeof updates.isSoldOut === 'boolean' ? updates.isSoldOut : undefined,
    };
  }

  /**
   * Haalt alle standhouders op uit GHL Custom Object (custom_objects.festival_standhouders)
   * met 15s in-memory cache voor snelle live synchronisatie op de festivalwebsites.
   */
  static async getStands(
    cityFilter?: string,
    forceRefresh = false
  ): Promise<{
    success: boolean;
    source: 'ghl_live' | 'cache';
    timestamp: string;
    totalRecords: number;
    items: Array<{
      recordId: string;
      id: string;
      city: 'gent' | 'denhaag' | 'amsterdam';
      name: string;
      category: string;
      brands: string[];
      description: string;
      hall: string;
      isNotOnMap: boolean;
      isAvailable: boolean;
    }>;
  }> {
    const now = Date.now();
    const ghlStandsCache = (GhlCatalogService as any).__standsCache as
      | { timestamp: number; items: any[] }
      | undefined;

    let allStands: any[];
    let source: 'ghl_live' | 'cache' = 'cache';

    if (!forceRefresh && ghlStandsCache && now - ghlStandsCache.timestamp < CACHE_TTL_MS) {
      allStands = ghlStandsCache.items;
    } else {
      source = 'ghl_live';
      const standsObjectKey = 'custom_objects.festival_standhouders';
      const searchUrl = `${GHL_API_BASE}/objects/${standsObjectKey}/records/search`;
      const rawRecords: any[] = [];
      let page = 1;

      while (page <= 5) {
        const res = await fetch(searchUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${GHL_API_KEY}`,
            Version: '2021-07-28',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            locationId: GHL_LOCATION_ID,
            page,
            pageLimit: 100,
            searchAfter: [],
          }),
        });
        if (!res.ok) break;
        const json: any = await res.json();
        const batch = json.customObjectRecords || json.records || [];
        if (!Array.isArray(batch) || batch.length === 0) break;
        rawRecords.push(...batch);
        if (batch.length < 100) break;
        page += 1;
      }

      allStands = rawRecords.map((r: any) => {
        const p = r.properties || r;
        const rawBrands = p.brands || '';
        const brands = Array.isArray(rawBrands)
          ? rawBrands.map((b: any) => String(b).trim()).filter(Boolean)
          : String(rawBrands)
              .split(',')
              .map((b: string) => b.trim())
              .filter(Boolean);
        const name = String(p.name || 'Standhouder').trim();
        const isNotOnMap = parseGhlBoolean(p.is_not_on_map);
        const isAvailable =
          parseGhlBoolean(p.is_available) || name.toLowerCase().includes('nog te verkopen');
        const city = resolveCity(String(p.festival_city || p.festival_slug || ''));

        return {
          recordId: r.id,
          id: String(p.stand_id || r.id).trim(),
          city,
          name,
          category: String(p.category || 'world').toLowerCase().trim(),
          brands,
          description: String(p.stand_description || p.description || '').trim(),
          hall: String(p.hall || (isNotOnMap ? 'Niet op plattegrond' : '')).trim(),
          isNotOnMap,
          isAvailable,
        };
      });

      (GhlCatalogService as any).__standsCache = {
        timestamp: now,
        items: allStands,
      };
    }

    let filtered = allStands;
    if (cityFilter && cityFilter !== 'all') {
      const targetCity = resolveCity(cityFilter);
      filtered = allStands.filter((s) => s.city === targetCity);
    }

    return {
      success: true,
      source,
      timestamp: new Date(now).toISOString(),
      totalRecords: filtered.length,
      items: filtered,
    };
  }

  /**
   * Leegt de catalogus cache (alleen bij handmatige admin refresh)
   */
  static clearCache() {
    inMemoryCache = null;
    (GhlCatalogService as any).__standsCache = undefined;
  }
}
