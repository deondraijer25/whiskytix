export interface Festival {
  id: 'all' | 'denhaag' | 'amsterdam' | 'gent';
  city: string;
  name: string;
  edition: string;
  location: string;
  dates: string;
  status: 'live' | 'earlybird' | 'soldout';
  statusLabel: string;
  revenueCents: number;
  ticketsSold: number;
  ticketsTotal: number;
  vipStatus: string;
  vipSold: number;
  vipTotal: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  city: 'denhaag' | 'amsterdam' | 'gent';
  cityName: string;
  itemsSummary: string;
  totalCents: number;
  refundedCents?: number;
  chargebackCents?: number;
  netCents?: number;
  status: 'paid' | 'pending' | 'refunded' | 'expired' | 'canceled' | 'cancelled';
  createdAt: string;
  environment?: 'test' | 'live';
  tickets: {
    code: string;
    type: string;
    session: string;
    attendeeName: string;
    status: 'valid' | 'checked_in' | 'cancelled';
  }[];
  items?: any[];
}

export function getOrderNetCents(order: Pick<Order, 'totalCents' | 'refundedCents' | 'chargebackCents' | 'netCents'>): number {
  if (typeof order.netCents === 'number') return Math.max(0, order.netCents);
  return Math.max(0, (order.totalCents || 0) - (order.refundedCents || 0) - (order.chargebackCents || 0));
}

export interface SessionCapacity {
  id: string;
  city: 'denhaag' | 'amsterdam' | 'gent';
  name: string;
  day: string;
  time: string;
  sold: number;
  max: number;
  isSoldOut: boolean;
  category: 'regulier' | 'vip' | 'masterclass';
}

export interface Coupon {
  id: string;
  code: string;
  city: string;
  type: 'percentage' | 'fixed_amount';
  value: number; // percentage or cents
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

export interface ScanLog {
  id: string;
  ticketCode: string;
  attendeeName: string;
  sessionName: string;
  city: string;
  gate: string;
  volunteerName: string;
  scannedAt: string;
  status: 'valid' | 'duplicate' | 'wrong_session';
}

export const INITIAL_FESTIVALS: Festival[] = [
  {
    id: 'gent',
    city: 'Gent',
    name: 'Gents Whisky Festival',
    edition: '26e Editie (2027)',
    location: 'De Oude Vismijn Gent',
    dates: '1 en 2 oktober 2027',
    status: 'live',
    statusLabel: 'Verkoop actief',
    revenueCents: 0,
    ticketsSold: 0,
    ticketsTotal: 2475,
    vipStatus: 'Vroegboeking actief',
    vipSold: 0,
    vipTotal: 550,
  },
  {
    id: 'denhaag',
    city: 'Den Haag',
    name: 'International Whisky Festival Den Haag',
    edition: '26e Editie (2027)',
    location: 'Grote Kerk Den Haag',
    dates: '12, 13 en 14 november 2027',
    status: 'live',
    statusLabel: 'Verkoop actief',
    revenueCents: 0,
    ticketsSold: 0,
    ticketsTotal: 7840,
    vipStatus: 'Verkoop actief',
    vipSold: 0,
    vipTotal: 850,
  },
  {
    id: 'amsterdam',
    city: 'Amsterdam',
    name: 'Amsterdam Whisky Festival',
    edition: 'Editie 2027',
    location: 'De Hallen Amsterdam',
    dates: 'Zaterdag 16 januari 2027',
    status: 'live',
    statusLabel: 'Verkoop actief',
    revenueCents: 0,
    ticketsSold: 0,
    ticketsTotal: 1320,
    vipStatus: 'Verkoop actief',
    vipSold: 0,
    vipTotal: 560,
  },
];

export const INITIAL_ORDERS: Order[] = [];

export const INITIAL_SESSIONS: SessionCapacity[] = [
  // Gent (Actief)
  {
    id: 'gent-vrijdag-vroeg',
    city: 'gent',
    name: 'Entree Vrijdagavond',
    day: 'Vrijdag 1 oktober 2027',
    time: '19:00 - 23:00',
    sold: 0,
    max: 650,
    isSoldOut: false,
    category: 'regulier',
  },
  {
    id: 'gent-zat-middag',
    city: 'gent',
    name: 'Entree Zaterdagmiddag',
    day: 'Zaterdag 2 oktober 2027',
    time: '13:00 - 17:00',
    sold: 0,
    max: 750,
    isSoldOut: false,
    category: 'regulier',
  },
  {
    id: 'gent-zat-avond',
    city: 'gent',
    name: 'Entree Zaterdagavond',
    day: 'Zaterdag 2 oktober 2027',
    time: '19:00 - 23:00',
    sold: 0,
    max: 750,
    isSoldOut: false,
    category: 'regulier',
  },

  // Den Haag (Actief — 12 t/m 14 november 2027)
  {
    id: 'dh-vrij-vip',
    city: 'denhaag',
    name: 'VIP Sessie - Vrijdagmiddag',
    day: 'Vrijdag 12 november 2027',
    time: '13:00 - 17:00',
    sold: 0,
    max: 850,
    isSoldOut: false,
    category: 'vip',
  },
  {
    id: 'dh-vrij-avond',
    city: 'denhaag',
    name: 'Entree Vrijdagavond',
    day: 'Vrijdag 12 november 2027',
    time: '19:00 - 23:00',
    sold: 0,
    max: 1250,
    isSoldOut: false,
    category: 'regulier',
  },
  {
    id: 'dh-zat-middag',
    city: 'denhaag',
    name: 'Entree Zaterdagmiddag',
    day: 'Zaterdag 13 november 2027',
    time: '13:00 - 17:00',
    sold: 0,
    max: 1250,
    isSoldOut: false,
    category: 'regulier',
  },
  {
    id: 'dh-zat-avond',
    city: 'denhaag',
    name: 'Entree Zaterdagavond',
    day: 'Zaterdag 13 november 2027',
    time: '19:00 - 23:00',
    sold: 0,
    max: 1250,
    isSoldOut: false,
    category: 'regulier',
  },
  {
    id: 'dh-zon-middag',
    city: 'denhaag',
    name: 'Entree Zondagmiddag',
    day: 'Zondag 14 november 2027',
    time: '13:00 - 17:00',
    sold: 0,
    max: 1250,
    isSoldOut: false,
    category: 'regulier',
  },

  // Amsterdam (Actief — Zaterdag 16 januari 2027)
  {
    id: 'ams-zat-middag',
    city: 'amsterdam',
    name: 'Entree Zaterdagmiddag',
    day: 'Zaterdag 16 januari 2027',
    time: '13:00 - 17:00',
    sold: 0,
    max: 560,
    isSoldOut: false,
    category: 'regulier',
  },
  {
    id: 'ams-zat-avond',
    city: 'amsterdam',
    name: 'Entree Zaterdagavond',
    day: 'Zaterdag 16 januari 2027',
    time: '19:00 - 23:00',
    sold: 0,
    max: 560,
    isSoldOut: false,
    category: 'regulier',
  },
];

export const INITIAL_COUPONS: Coupon[] = [
  {
    id: 'coup-new10',
    code: 'NEW10',
    city: 'Alle Festivals',
    type: 'percentage',
    value: 10,
    usedCount: 0,
    maxUses: 1000,
    totalDiscountGrantedCents: 0,
    validUntil: '2027-12-31',
    isActive: true,
  },
];

export const INITIAL_SCAN_LOGS: ScanLog[] = [];
