import { pgTable, text, timestamp, integer, boolean, uuid, index, pgEnum } from 'drizzle-orm/pg-core';

export const festivalIdEnum = pgEnum('festival_id', ['denhaag', 'gent', 'amsterdam']);
export const orderStatusEnum = pgEnum('order_status', ['pending', 'paid', 'expired', 'failed', 'refunded', 'cancelled']);
export const ticketStatusEnum = pgEnum('ticket_status', ['valid', 'checked_in', 'cancelled', 'swapped']);
export const discountTypeEnum = pgEnum('discount_type', ['percentage', 'fixed_amount']);
export const userRoleEnum = pgEnum('user_role', ['admin', 'organizer', 'scanner']);

// 1. Festivals (Multi-City Tenancy)
export const festivals = pgTable('festivals', {
  id: festivalIdEnum('id').primaryKey(),
  name: text('name').notNull(),
  city: text('city').notNull(),
  currency: text('currency').default('EUR').notNull(),
  mollieProfileId: text('mollie_profile_id'),
  mollieApiKey: text('mollie_api_key'),
  supportEmail: text('support_email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 2. Festival Sessies
export const sessions = pgTable('sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  festivalId: festivalIdEnum('festival_id').references(() => festivals.id).notNull(),
  name: text('name').notNull(),
  date: text('date').notNull(), // ISO YYYY-MM-DD
  startTime: text('start_time').notNull(), // HH:mm
  endTime: text('end_time').notNull(), // HH:mm
  capacityMax: integer('capacity_max').notNull(),
  capacitySold: integer('capacity_sold').default(0).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
}, (table) => ({
  festivalIdx: index('session_festival_idx').on(table.festivalId),
}));

// 3. Ticket Types & Add-ons
export const ticketTypes = pgTable('ticket_types', {
  id: text('id').primaryKey(),
  festivalId: festivalIdEnum('festival_id').references(() => festivals.id).notNull(),
  sessionId: uuid('session_id').references(() => sessions.id),
  category: text('category').notNull(),
  title: text('title').notNull(),
  subtitle: text('subtitle'),
  priceCents: integer('price_cents').notNull(),
  vatRate: integer('vat_rate').default(21).notNull(),
  totalAvailable: integer('total_available').notNull(),
  totalSold: integer('total_sold').default(0).notNull(),
  maxPerOrder: integer('max_per_order').default(10).notNull(),
  isAddon: boolean('is_addon').default(false).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
}, (table) => ({
  festivalCatIdx: index('ticket_festival_cat_idx').on(table.festivalId, table.category),
}));

// 4. Kortingscodes & Vouchers (inclusief Cadeaubonnen met restsaldo)
export const discountCodes = pgTable('discount_codes', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').unique().notNull(),
  festivalId: text('festival_id').default('all').notNull(),
  discountType: discountTypeEnum('discount_type').notNull(),
  discountValue: integer('discount_value').notNull(),
  minOrderCents: integer('min_order_cents').default(0).notNull(),
  maxUses: integer('max_uses'),
  currentUses: integer('current_uses').default(0).notNull(),
  totalDiscountGrantedCents: integer('total_discount_granted_cents').default(0).notNull(),
  validFrom: timestamp('valid_from'),
  validUntil: timestamp('valid_until'),
  isActive: boolean('is_active').default(true).notNull(),
  isGiftCard: boolean('is_gift_card').default(false).notNull(),
  initialAmountCents: integer('initial_amount_cents'),
  remainingAmountCents: integer('remaining_amount_cents'),
  buyerName: text('buyer_name'),
  buyerEmail: text('buyer_email'),
  recipientName: text('recipient_name'),
  recipientEmail: text('recipient_email'),
  personalMessage: text('personal_message'),
  deliveryMode: text('delivery_mode').default('self'),
  sourceOrderNumber: text('source_order_number'),
  createdAt: timestamp('created_at').defaultNow(),
});

// 4b. Cadeaubon Saldo- & Bestedingslog
export const giftCardTransactions = pgTable('gift_card_transactions', {
  id: uuid('id').defaultRandom().primaryKey(),
  discountCodeId: uuid('discount_code_id').references(() => discountCodes.id),
  code: text('code').notNull(),
  orderNumber: text('order_number'),
  festivalId: text('festival_id'),
  type: text('type').notNull(), // 'issued' | 'redeemed' | 'refunded' | 'manual'
  amountCents: integer('amount_cents').notNull(),
  balanceAfterCents: integer('balance_after_cents').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  codeIdx: index('gift_card_tx_code_idx').on(table.code),
}));

// 5. Bestellingen (#WF-XXXXX reeks)
export const orders = pgTable('orders', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderNumber: text('order_number').unique().notNull(),
  festivalId: festivalIdEnum('festival_id').references(() => festivals.id).notNull(),
  customerName: text('customer_name').notNull(),
  customerEmail: text('customer_email').notNull(),
  customerPhone: text('customer_phone'),
  subtotalCents: integer('subtotal_cents').notNull(),
  discountCents: integer('discount_cents').default(0).notNull(),
  totalCents: integer('total_cents').notNull(),
  refundedCents: integer('refunded_cents').default(0).notNull(),
  chargebackCents: integer('chargeback_cents').default(0).notNull(),
  environment: text('environment').default('live').notNull(),
  discountCodeId: uuid('discount_code_id').references(() => discountCodes.id),
  molliePaymentId: text('mollie_payment_id').unique(),
  status: orderStatusEnum('status').default('pending').notNull(),
  paymentMethod: text('payment_method'),
  ghlContactId: text('ghl_contact_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  paidAt: timestamp('paid_at'),
  expiresAt: timestamp('expires_at').notNull(),
  lastMollieSyncAt: timestamp('last_mollie_sync_at'),
}, (table) => ({
  emailIdx: index('orders_email_idx').on(table.customerEmail),
  mollieIdx: index('orders_mollie_idx').on(table.molliePaymentId),
  envFestStatusIdx: index('orders_env_fest_status_idx').on(table.environment, table.festivalId, table.status),
}));

// 6. Bestelde Items
export const orderItems = pgTable('order_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderId: uuid('order_id').references(() => orders.id).notNull(),
  ticketTypeId: text('ticket_type_id').references(() => ticketTypes.id).notNull(),
  quantity: integer('quantity').notNull(),
  unitPriceCents: integer('unit_price_cents').notNull(),
  metadata: text('metadata'),
});

// 7. Uitgegeven Individuele E-Tickets
export const issuedTickets = pgTable('issued_tickets', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderItemId: uuid('order_item_id').references(() => orderItems.id).notNull(),
  orderId: uuid('order_id').references(() => orders.id).notNull(),
  ticketCode: text('ticket_code').unique().notNull(),
  qrPayloadHash: text('qr_payload_hash').notNull(),
  attendeeName: text('attendee_name').notNull(),
  status: ticketStatusEnum('status').default('valid').notNull(),
  checkedInAt: timestamp('checked_in_at'),
  pdfUrl: text('pdf_url'),
  swappedToTicketId: text('swapped_to_ticket_id'),
  swapReason: text('swap_reason'),
  swappedAt: timestamp('swapped_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  qrHashIdx: index('ticket_qr_hash_idx').on(table.qrPayloadHash),
  orderIdx: index('ticket_order_idx').on(table.orderId),
}));

// 8. Ticket Inruil & Wijzigings Audit Log (Swaps & Exchanges)
export const ticketSwaps = pgTable('ticket_swaps', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderId: uuid('order_id').references(() => orders.id).notNull(),
  originalTicketCode: text('original_ticket_code').notNull(),
  newTicketCode: text('new_ticket_code').notNull(),
  oldSessionTitle: text('old_session_title').notNull(),
  newSessionTitle: text('new_session_title').notNull(),
  oldTicketTypeId: text('old_ticket_type_id'),
  newTicketTypeId: text('new_ticket_type_id'),
  adminEmail: text('admin_email').notNull(),
  reason: text('reason'),
  priceDiffCents: integer('price_diff_cents').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. Scan Logs & Audit Trail
export const scanLogs = pgTable('scan_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  ticketId: uuid('ticket_id').references(() => issuedTickets.id).notNull(),
  scannedByUserId: uuid('scanned_by_user_id'),
  scannerDevice: text('scanner_device'),
  entranceGate: text('entrance_gate').notNull(),
  scannedAt: timestamp('scanned_at').notNull(),
  isOfflineSync: boolean('is_offline_sync').default(false).notNull(),
  syncedAt: timestamp('synced_at').defaultNow().notNull(),
});

// 10. Systeemgebruikers (Admins & Scanners)
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').unique().notNull(),
  passwordHash: text('password_hash').notNull(),
  role: userRoleEnum('role').notNull(),
  pinCode: text('pin_code'),
  assignedFestivalId: festivalIdEnum('assigned_festival_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
