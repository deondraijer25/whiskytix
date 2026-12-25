import Fastify, { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import { checkDbConnection, db } from './db/index.js';
import * as schema from './db/schema.js';
import { eq } from 'drizzle-orm';
import { generateTicketPdf, generateTicketsBundlePdf, isLegacyFooEventsTicket, type TicketPdfOptions } from './modules/tickets/pdf.service.js';
import { generateQrSvg, generateQrPngDataUrl, generateRawQrSvg, generateRawQrPngDataUrl } from './modules/tickets/qr.service.js';
import { registerCheckoutRoutes } from './modules/checkout/checkout.routes.js';
import { registerCatalogRoutes } from './modules/catalog/catalog.routes.js';
import { registerConscriboRoutes } from './modules/conscribo/conscribo.routes.js';
import { registerEnqueteRoutes } from './modules/ghl/enquete.routes.js';
import { registerNewsletterRoutes } from './modules/ghl/newsletter.routes.js';
import { startStockCleanupWorker, runStockCleanup } from './modules/orders/stock-cleanup.worker.js';
import { reconcileMollieWithSupabase } from './modules/payments/mollie-reconcile.service.js';
import { UsersRepository } from './modules/auth/users.repository.js';
import { OrdersRepository } from './modules/orders/orders.repository.js';
import { GhlCatalogService } from './modules/ghl/ghl.catalog.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function buildServer(): Promise<FastifyInstance> {
  const server = Fastify({
    logger: true,
  });

  // 1. CORS plugin
  await server.register(cors, {
    origin: true,
    credentials: true,
  });

  // 2. Cookie plugin for secure HttpOnly session tokens
  await server.register(cookie, {
    secret: process.env.SCANNER_HMAC_SECRET || 'whiskytix_cookie_secret_2026',
    parseOptions: {},
  });

  // 3. Rate-limiting plugin (Peak-ready protection; login route has its own strict 5/min limit)
  await server.register(rateLimit, {
    max: 1500,
    timeWindow: '1 minute',
  });

  // 3b. Support application/json with empty bodies (prevents FST_ERR_CTP_EMPTY_JSON_BODY 400 Bad Request)
  server.removeContentTypeParser('application/json');
  server.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (_req, body, done) => {
      try {
        const raw = typeof body === 'string' ? body.trim() : '';
        if (!raw) {
          done(null, {});
          return;
        }
        done(null, JSON.parse(raw));
      } catch (err: any) {
        err.statusCode = 400;
        done(err, undefined);
      }
    }
  );

  // 3c. Support application/x-www-form-urlencoded for Mollie webhooks (POST id=tr_...)
  server.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_req, body, done) => {
      try {
        const params = new URLSearchParams(typeof body === 'string' ? body : String(body || ''));
        const parsed: Record<string, string> = {};
        for (const [k, v] of params.entries()) {
          parsed[k] = v;
        }
        done(null, parsed);
      } catch (err: any) {
        done(err, undefined);
      }
    }
  );

  // 4. API Endpoints
  // Health check
  // Vercel Cron endpoint for 15-minute stock hold cleanup
  server.get('/api/cron/stock-cleanup', async (request, reply) => {
    const result = await runStockCleanup();
    return reply.send({ ok: true, ...result, timestamp: new Date().toISOString() });
  });

  // Vercel Cron endpoint for 10-minute Mollie <-> Supabase live parity reconciliation
  server.get('/api/cron/mollie-reconcile', async (request, reply) => {
    try {
      const query = (request.query || {}) as { limit?: string; city?: string };
      const limit = Math.min(1000, Math.max(50, Number(query.limit) || 250));
      const rawCity = String(query.city || 'all').toLowerCase();
      const festivalId: 'all' | 'denhaag' | 'amsterdam' | 'gent' =
        rawCity === 'denhaag' || rawCity === 'amsterdam' || rawCity === 'gent' ? rawCity : 'all';
      const summary = await reconcileMollieWithSupabase({ limitPerAccount: limit, festivalId });
      return reply.send(summary);
    } catch (err: any) {
      server.log.error({ err }, '[Cron mollie-reconcile] Failed');
      return reply.status(500).send({ ok: false, error: err?.message || 'Reconciliatie mislukt' });
    }
  });

  server.get('/api/health', async (request, reply) => {
    const dbStatus = await checkDbConnection();
    return {
      status: 'ok',
      service: 'whiskytix',
      environment: process.env.NODE_ENV || 'development',
      timestamp: new Date().toISOString(),
      database: dbStatus,
    };
  });

  // Helper to extract authenticated user from cookie
  const getAuthenticatedUser = (request: any) => {
    const sessionCookie = request.cookies.whiskytix_session;
    if (!sessionCookie || !sessionCookie.startsWith('session_token_')) return null;
    try {
      const emailBase64 = sessionCookie.replace('session_token_', '');
      const email = Buffer.from(emailBase64, 'base64').toString('utf8');
      const user = UsersRepository.getByEmail(email);
      if (user) {
        const { passwordHash, ...safe } = user;
        return safe;
      }
      return { email, name: 'Beheerder', role: 'admin' };
    } catch {
      return null;
    }
  };

  // Rate-limited Auth endpoint (max 5 requests per minute per IP)
  server.post(
    '/api/auth/login',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '1 minute',
        },
      },
    },
    async (request, reply) => {
      const body = request.body as any;
      const { email, password, rememberMe } = body || {};

      if (!email || !password) {
        return reply.status(400).send({ error: 'E-mailadres en wachtwoord zijn verplicht.' });
      }

      // Verify credentials against UsersRepository (bcrypt hash + storage)
      const verifiedUser = await UsersRepository.verifyCredentials(email, password);

      if (!verifiedUser) {
        return reply.status(401).send({ error: 'Onjuist e-mailadres of wachtwoord.' });
      }

      // Set secure session cookie
      reply.setCookie('whiskytix_session', 'session_token_' + Buffer.from(verifiedUser.email).toString('base64'), {
        path: '/',
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: rememberMe ? 60 * 60 * 24 * 30 : 60 * 60 * 8, // 30 days or 8 hours
      });

      return reply.send({
        success: true,
        user: verifiedUser,
      });
    }
  );

  // Logout endpoint
  server.post('/api/auth/logout', async (request, reply) => {
    reply.clearCookie('whiskytix_session', { path: '/' });
    return reply.send({ success: true });
  });

  // Current user endpoint
  server.get('/api/auth/me', async (request, reply) => {
    const user = getAuthenticatedUser(request);
    if (!user) {
      return reply.status(401).send({ authenticated: false });
    }
    return reply.send({
      authenticated: true,
      user,
    });
  });

  // --- Admin Users & Team Management Endpoints ---

  // GET /api/admin/users - List all users
  server.get('/api/admin/users', async (request, reply) => {
    const users = UsersRepository.getAll();
    return reply.send({ success: true, users });
  });

  // POST /api/admin/users - Create new administrator or scanner
  server.post('/api/admin/users', async (request, reply) => {
    const body = request.body as any;
    const { name, email, password, role, pinCode, assignedFestivalId } = body || {};

    if (!name || !email || !password) {
      return reply.status(400).send({ error: 'Naam, e-mailadres en wachtwoord zijn verplicht.' });
    }

    if (password.length < 6) {
      return reply.status(400).send({ error: 'Het wachtwoord moet minimaal 6 tekens lang zijn.' });
    }

    try {
      const newUser = await UsersRepository.create({
        name,
        email,
        password,
        role: role || 'admin',
        pinCode: pinCode || '2026',
        assignedFestivalId: assignedFestivalId || 'all',
      });
      return reply.status(201).send({ success: true, user: newUser });
    } catch (err: any) {
      return reply.status(400).send({ error: err.message });
    }
  });

  // PUT /api/admin/users/:id - Update user details, role, password or PIN
  server.put('/api/admin/users/:id', async (request, reply) => {
    const params = request.params as { id: string };
    const body = request.body as any;

    try {
      const updatedUser = await UsersRepository.update(params.id, body);
      return reply.send({ success: true, user: updatedUser });
    } catch (err: any) {
      return reply.status(400).send({ error: err.message });
    }
  });

  // DELETE /api/admin/users/:id - Delete a user
  server.delete('/api/admin/users/:id', async (request, reply) => {
    const params = request.params as { id: string };
    const currentUser = getAuthenticatedUser(request);

    try {
      const success = await UsersRepository.delete(params.id, currentUser?.email);
      if (!success) {
        return reply.status(404).send({ error: 'Gebruiker niet gevonden.' });
      }
      return reply.send({ success: true, message: 'Gebruiker succesvol verwijderd.' });
    } catch (err: any) {
      return reply.status(400).send({ error: err.message });
    }
  });

  // Official Vector A4 PDF E-Ticket Generator endpoint
  server.get('/api/tickets/:ticketCode/pdf', async (request, reply) => {
    const params = request.params as { ticketCode: string };
    const query = (request.query || {}) as Record<string, string>;

    const cleanCode = params.ticketCode ? decodeURIComponent(params.ticketCode) : 'WF-2026-84387-1';
    const formattedCode = cleanCode.startsWith('#') ? cleanCode : `#${cleanCode}`;

    // Lookup existing ticket / order in repository if available
    const matched = await OrdersRepository.findTicket(cleanCode);
    const order = matched?.order;
    const ticket = matched?.ticket;

    const resolvedCity = (ticket?.cityName || order?.festivalId || query.city || 'denhaag').toLowerCase();
    const resolvedOrderNumber = (order?.orderNumber || query.orderNumber || 'WF1861').replace(/^#+/, '');
    const resolvedAttendeeName = ticket?.attendeeName || query.name || order?.customerName || 'Deon Draijer';

    let rawSessionTitle = ticket?.sessionTitle || query.title || (order?.items && order.items[0]?.title) ||
      (query.session === 'masterclass'
        ? 'ZONDAGMIDDAG + MASTERCLASS'
        : query.session === 'zaterdag_middag'
        ? 'ZATERDAGMIDDAG SESSIE'
        : 'VIP SESSIE — VRIJDAG');

    // If rawSessionTitle is a 24-character hex ID (e.g. from GoHighLevel product ID), look up real title
    if (/^[a-f0-9]{24}$/i.test(rawSessionTitle)) {
      const foundItem = order?.items?.find((it) => it.ticketTypeId === rawSessionTitle && it.title && !/^[a-f0-9]{24}$/i.test(it.title));
      if (foundItem) {
        rawSessionTitle = foundItem.title;
      } else {
        try {
          const dbStatus = await checkDbConnection();
          if (dbStatus.ok) {
            const ttRows = await db
              .select()
              .from(schema.ticketTypes)
              .where(eq(schema.ticketTypes.id, rawSessionTitle));
            if (ttRows.length > 0 && ttRows[0].title) {
              rawSessionTitle = ttRows[0].title;
            }
          }
        } catch {}
      }
    }

    const titleLower = rawSessionTitle.toLowerCase();
    const cleanSessionTitle = rawSessionTitle.replace(/\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*[-–—]\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*(?:uur)?/gi, '').trim();

    let crmFallbackDate = '';
    let crmFallbackTime = '';
    if ((!ticket?.timeStr || !ticket?.dateStr) && ticket?.ticketTypeId && /^[a-f0-9]{20,30}$/i.test(ticket.ticketTypeId)) {
      try {
        const cached = GhlCatalogService.getCachedTicketItem(ticket.ticketTypeId);
        const crmItem = cached || (await GhlCatalogService.getCatalog(resolvedCity)).items.find((ci) => ci.id === ticket.ticketTypeId);
        if (crmItem) {
          crmFallbackDate = crmItem.dateStr || '';
          crmFallbackTime = crmItem.timeStr || '';
        }
      } catch {}
    }

    const resolvedSession = OrdersRepository.resolveSessionDateTime(
      resolvedCity,
      rawSessionTitle,
      ticket?.dateStr || crmFallbackDate || query.date || (order?.items && order.items[0]?.date),
      ticket?.timeStr || crmFallbackTime || query.time || (order?.items && (order.items[0]?.timeslot || order.items[0]?.time))
    );
    const timeStr = ticket?.timeStr || resolvedSession.timeStr;
    const dateStr = ticket?.dateStr || resolvedSession.dateStr;

    // Calculate itemNumber if multiple tickets in order
    let itemNumber = query.itemNumber;
    if (!itemNumber && order && order.tickets.length > 0) {
      const idx = order.tickets.findIndex((t) => t.ticketCode === formattedCode || t.ticketCode.replace(/^#/, '') === cleanCode.replace(/^#/, ''));
      if (idx !== -1) {
        itemNumber = `${idx + 1}/${order.tickets.length}`;
      } else {
        itemNumber = `1/${order.tickets.length}`;
      }
    }
    if (!itemNumber) itemNumber = '1/1';

    const pdfBytes = await generateTicketPdf({
      ticketCode: formattedCode,
      orderNumber: resolvedOrderNumber,
      attendeeName: resolvedAttendeeName,
      cityName: resolvedCity,
      sessionTitle: cleanSessionTitle,
      dateStr,
      timeStr,
      itemNumber,
      ticketStatus: (query.status as any) || ticket?.status || 'valid',
    });

    reply.header('Content-Type', 'application/pdf');
    reply.header(
      'Content-Disposition',
      `inline; filename="E-Ticket-${cleanCode.replace('#', '')}.pdf"`
    );
    return reply.send(Buffer.from(pdfBytes));
  });

  // Official Multi-Page Bundled A4 PDF Generator endpoint for an entire order
  server.get('/api/orders/:orderNumber/pdf', async (request, reply) => {
    const params = request.params as { orderNumber: string };
    const query = (request.query || {}) as Record<string, string>;

    const cleanOrderNumber = params.orderNumber
      ? decodeURIComponent(params.orderNumber).replace(/^#+/, '').trim()
      : 'WF1861';

    let order = await OrdersRepository.findOrder(cleanOrderNumber);
    if (!order) {
      order = await OrdersRepository.findOrder(`#${cleanOrderNumber}`);
    }

    const resolvedCity = (query.city || order?.festivalId || 'gent').toLowerCase();
    const resolvedAttendeeName = query.name || order?.customerName || 'Bezoeker';

    let ticketsToRender: TicketPdfOptions[] = [];

    let parsedQueryTickets: any[] | null = null;
    if (query.tickets) {
      try {
        const parsed = JSON.parse(decodeURIComponent(query.tickets));
        if (Array.isArray(parsed) && parsed.length > 0) {
          parsedQueryTickets = parsed;
        }
      } catch (err) {
        console.error('Fout bij parsen query.tickets:', err);
      }
    }

    // Check if the customer has multiple paid orders for this city so bundled PDF includes all active tickets
    // Skip cross-order merging when caller explicitly requests ?onlyOrder=true (e.g. Whiskytix admin OrderDetailDrawer)
    const onlyOrder = query.onlyOrder === 'true' || query.onlyOrder === '1';
    let allCustomerActiveTickets: any[] = [];
    if (!onlyOrder && order?.customerEmail) {
      try {
        const customerOrders = await OrdersRepository.findOrdersByEmail(order.customerEmail, resolvedCity);
        const paidCustomerOrders = customerOrders.filter((o) => o.status === 'paid');
        if (paidCustomerOrders.length > 1) {
          const seenCodes = new Set<string>();
          for (const po of paidCustomerOrders) {
            const poOrderNum = (po.orderNumber || cleanOrderNumber).replace(/^#/, '');
            for (const t of (po.tickets || [])) {
              if (t.status !== 'cancelled' && t.status !== 'swapped') {
                const codeKey = (t.ticketCode || '').replace(/^#/, '');
                if (codeKey && !seenCodes.has(codeKey)) {
                  seenCodes.add(codeKey);
                  allCustomerActiveTickets.push({ ...t, orderNumber: poOrderNum });
                }
              }
            }
          }
        }
      } catch (e) {}
    }

    const singleOrderActive = order?.tickets
      ? order.tickets.filter((t) => t.status !== 'cancelled' && t.status !== 'swapped')
      : [];

    if (parsedQueryTickets && parsedQueryTickets.length > singleOrderActive.length) {
      ticketsToRender = parsedQueryTickets.map((t: any, idx: number) => ({
        ticketCode: t.ticketCode ? (t.ticketCode.startsWith('#') ? t.ticketCode : `#${t.ticketCode}`) : `#${cleanOrderNumber}-${idx + 1}`,
        orderNumber: (t.orderNumber || cleanOrderNumber).replace(/^#/, ''),
        attendeeName: t.attendeeName || resolvedAttendeeName,
        cityName: t.cityName || resolvedCity,
        sessionTitle: t.sessionTitle || t.title || 'Festival Entreeticket',
        dateStr: t.dateStr || t.date,
        timeStr: t.timeStr || t.time,
        itemNumber: t.itemNumber || `${idx + 1}/${parsedQueryTickets!.length}`,
        ticketStatus: t.ticketStatus || t.status || 'valid',
      }));
    } else if (allCustomerActiveTickets.length > singleOrderActive.length) {
      ticketsToRender = allCustomerActiveTickets.map((t, idx) => ({
        ticketCode: t.ticketCode.startsWith('#') ? t.ticketCode : `#${t.ticketCode}`,
        orderNumber: (t.orderNumber || cleanOrderNumber).replace(/^#/, ''),
        attendeeName: t.attendeeName || resolvedAttendeeName,
        cityName: t.cityName || resolvedCity,
        sessionTitle: t.sessionTitle,
        dateStr: t.dateStr,
        timeStr: t.timeStr,
        itemNumber: `${idx + 1}/${allCustomerActiveTickets.length}`,
        ticketStatus: t.status || 'valid',
      }));
    } else if (order && order.tickets && order.tickets.length > 0) {
      const list = singleOrderActive.length > 0 ? singleOrderActive : order.tickets;
      ticketsToRender = list.map((t, idx) => ({
        ticketCode: t.ticketCode.startsWith('#') ? t.ticketCode : `#${t.ticketCode}`,
        orderNumber: cleanOrderNumber,
        attendeeName: t.attendeeName || resolvedAttendeeName,
        cityName: t.cityName || resolvedCity,
        sessionTitle: t.sessionTitle,
        dateStr: t.dateStr,
        timeStr: t.timeStr,
        itemNumber: `${idx + 1}/${list.length}`,
        ticketStatus: t.status,
      }));
    } else if (order && order.items && order.items.length > 0) {
      let tIdx = 1;
      const totalQty = order.items.reduce((acc, it) => acc + (it.quantity || 1), 0);
      for (const item of order.items) {
        for (let q = 0; q < (item.quantity || 1); q++) {
          ticketsToRender.push({
            ticketCode: `#${cleanOrderNumber}-${tIdx}`,
            orderNumber: cleanOrderNumber,
            attendeeName: resolvedAttendeeName,
            cityName: resolvedCity,
            sessionTitle: item.title,
            dateStr: item.date,
            timeStr: item.timeslot || item.time,
            itemNumber: `${tIdx}/${totalQty}`,
            ticketStatus: 'valid',
          });
          tIdx++;
        }
      }
    } else if (parsedQueryTickets && parsedQueryTickets.length > 0) {
      ticketsToRender = parsedQueryTickets.map((t: any, idx: number) => ({
        ticketCode: t.ticketCode ? (t.ticketCode.startsWith('#') ? t.ticketCode : `#${t.ticketCode}`) : `#${cleanOrderNumber}-${idx + 1}`,
        orderNumber: (t.orderNumber || cleanOrderNumber).replace(/^#/, ''),
        attendeeName: t.attendeeName || resolvedAttendeeName,
        cityName: t.cityName || resolvedCity,
        sessionTitle: t.sessionTitle || t.title || 'Festival Entreeticket',
        dateStr: t.dateStr || t.date,
        timeStr: t.timeStr || t.time,
        itemNumber: t.itemNumber || `${idx + 1}/${parsedQueryTickets!.length}`,
        ticketStatus: t.ticketStatus || t.status || 'valid',
      }));
    }

    if (ticketsToRender.length === 0) {
      ticketsToRender.push({
        ticketCode: `#${cleanOrderNumber}-1`,
        orderNumber: cleanOrderNumber,
        attendeeName: resolvedAttendeeName,
        cityName: resolvedCity,
        sessionTitle: query.title || 'Festival Entreeticket',
        dateStr: query.date,
        timeStr: query.time,
        itemNumber: '1/1',
        ticketStatus: 'valid',
      });
    }

    // Sanitize and resolve any hex IDs in session titles
    for (const t of ticketsToRender) {
      if (t.sessionTitle && /^[a-f0-9]{24}$/i.test(t.sessionTitle)) {
        try {
          const dbStatus = await checkDbConnection();
          if (dbStatus.ok) {
            const ttRows = await db
              .select()
              .from(schema.ticketTypes)
              .where(eq(schema.ticketTypes.id, t.sessionTitle));
            if (ttRows.length > 0 && ttRows[0].title) {
              t.sessionTitle = ttRows[0].title;
            }
          }
        } catch {}
      }
      t.sessionTitle = (t.sessionTitle || 'Festival Entreeticket')
        .replace(/\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*[-–—]\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*(?:uur)?/gi, '')
        .trim();
    }

    const bundlePdfBytes = await generateTicketsBundlePdf(ticketsToRender);

    reply.header('Content-Type', 'application/pdf');
    reply.header(
      'Content-Disposition',
      `inline; filename="E-Tickets-Bundel-${cleanOrderNumber}.pdf"`
    );
    return reply.send(Buffer.from(bundlePdfBytes));
  });

  // Official POST Bundled A4 PDF Generator endpoint
  server.post('/api/tickets/bundle/pdf', async (request, reply) => {
    const body = (request.body || {}) as {
      orderNumber?: string;
      cityName?: string;
      tickets?: TicketPdfOptions[];
    };
    const cleanOrderNumber = (body.orderNumber || 'WF1861').replace(/^#+/, '').trim();
    const tickets = body.tickets || [];
    if (tickets.length === 0) {
      return reply.status(400).send({ error: 'Geen tickets opgegeven voor bundel.' });
    }
    const bundlePdfBytes = await generateTicketsBundlePdf(tickets);
    reply.header('Content-Type', 'application/pdf');
    reply.header(
      'Content-Disposition',
      `inline; filename="E-Tickets-Bundel-${cleanOrderNumber}.pdf"`
    );
    return reply.send(Buffer.from(bundlePdfBytes));
  });

  // Official Cryptographic Vector SVG QR Code endpoint
  server.get('/api/tickets/:ticketCode/qr.svg', async (request, reply) => {
    const params = request.params as { ticketCode: string };
    const query = (request.query || {}) as Record<string, string>;

    const cleanCode = params.ticketCode ? decodeURIComponent(params.ticketCode) : 'WF-2026-84387-1';
    const formattedCode = cleanCode.startsWith('#') ? cleanCode : `#${cleanCode}`;

    const matched = await OrdersRepository.findTicket(cleanCode);
    const order = matched?.order;
    const ticket = matched?.ticket;

    const resolvedCity = (query.city || ticket?.cityName || order?.festivalId || 'gent').toLowerCase();
    const resolvedAttendeeName = query.name || ticket?.attendeeName || order?.customerName || 'Bezoeker';
    const rawSessionTitle = query.title || ticket?.sessionTitle || (order?.items && order.items[0]?.title) || 'VIP SESSIE - VRIJDAG';
    const cleanSessionTitle = rawSessionTitle.replace(/\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*-\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*(?:uur)?/gi, '').trim();

    const isLegacy = isLegacyFooEventsTicket(resolvedCity, order?.orderNumber || query.orderNumber, cleanCode);
    const svg = isLegacy
      ? await generateRawQrSvg(cleanCode.replace(/^#+/, ''))
      : await generateQrSvg({
          ticketCode: formattedCode,
          cityName: resolvedCity,
          sessionTitle: cleanSessionTitle,
          attendeeName: resolvedAttendeeName,
        });

    reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
    reply.header('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
    reply.header('Access-Control-Allow-Origin', '*');
    return reply.send(svg);
  });

  // Alias /qr to /qr.svg
  server.get('/api/tickets/:ticketCode/qr', async (request, reply) => {
    const params = request.params as { ticketCode: string };
    const queryString = new URLSearchParams((request.query || {}) as Record<string, string>).toString();
    return reply.redirect(`/api/tickets/${encodeURIComponent(params.ticketCode)}/qr.svg${queryString ? `?${queryString}` : ''}`);
  });

  // PNG QR Code endpoint
  server.get('/api/tickets/:ticketCode/qr.png', async (request, reply) => {
    const params = request.params as { ticketCode: string };
    const query = (request.query || {}) as Record<string, string>;

    const cleanCode = params.ticketCode ? decodeURIComponent(params.ticketCode) : 'WF-2026-84387-1';
    const formattedCode = cleanCode.startsWith('#') ? cleanCode : `#${cleanCode}`;

    const matched = await OrdersRepository.findTicket(cleanCode);
    const order = matched?.order;
    const ticket = matched?.ticket;

    const resolvedCity = (query.city || ticket?.cityName || order?.festivalId || 'gent').toLowerCase();
    const resolvedAttendeeName = query.name || ticket?.attendeeName || order?.customerName || 'Bezoeker';
    const rawSessionTitle = query.title || ticket?.sessionTitle || (order?.items && order.items[0]?.title) || 'VIP SESSIE - VRIJDAG';
    const cleanSessionTitle = rawSessionTitle.replace(/\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*-\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*(?:uur)?/gi, '').trim();

    const isLegacy = isLegacyFooEventsTicket(resolvedCity, order?.orderNumber || query.orderNumber, cleanCode);
    const dataUrl = isLegacy
      ? await generateRawQrPngDataUrl(cleanCode.replace(/^#+/, ''), 400)
      : await generateQrPngDataUrl({
          ticketCode: formattedCode,
          cityName: resolvedCity,
          sessionTitle: cleanSessionTitle,
          attendeeName: resolvedAttendeeName,
        }, 400);

    const base64Data = dataUrl.split(',')[1];
    const imgBuffer = Buffer.from(base64Data, 'base64');

    reply.header('Content-Type', 'image/png');
    reply.header('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
    reply.header('Access-Control-Allow-Origin', '*');
    return reply.send(imgBuffer);
  });

  // Direct redirect from /ticket to the PDF stream
  server.get('/ticket', async (request, reply) => {
    const query = (request.query || {}) as Record<string, string>;
    const code = query.code || query.id || 'WF-2026-84387-1';
    const cleanCode = code.replace('#', '');
    const queryString = new URLSearchParams(query).toString();
    return reply.redirect(`/api/tickets/${encodeURIComponent(cleanCode)}/pdf${queryString ? `?${queryString}` : ''}`);
  });

  server.get('/ticket/:ticketCode', async (request, reply) => {
    const params = request.params as { ticketCode: string };
    const query = (request.query || {}) as Record<string, string>;
    const cleanCode = (params.ticketCode || 'WF-2026-84387-1').replace('#', '');
    const queryString = new URLSearchParams(query).toString();
    return reply.redirect(`/api/tickets/${encodeURIComponent(cleanCode)}/pdf${queryString ? `?${queryString}` : ''}`);
  });

  // Direct redirect handler for WhatsApp buttons & universal redirects
  server.get('/r', async (request, reply) => {
    const query = (request.query || {}) as Record<string, string>;
    const targetUrl = query.url || query.target || query.to;
    if (targetUrl) {
      return reply.redirect(targetUrl);
    }
    return reply.redirect('/api/health');
  });

  // Direct order PDF shortlink: /pdf/:orderNumber
  server.get('/pdf/:orderNumber', async (request, reply) => {
    const params = request.params as { orderNumber: string };
    const query = (request.query || {}) as Record<string, string>;
    const cleanOrderNumber = (params.orderNumber || '').replace(/^#+/, '').trim();
    const queryString = new URLSearchParams(query).toString();
    return reply.redirect(`/api/orders/${encodeURIComponent(cleanOrderNumber)}/pdf${queryString ? `?${queryString}` : ''}`);
  });

  // Direct download shortlink with hash fallback HTML
  server.get('/download', async (request, reply) => {
    reply.header('Content-Type', 'text/html; charset=utf-8');
    return reply.send(`<!DOCTYPE html><html><head><title>E-Tickets Downloaden</title><script>
      var h = window.location.hash.replace(/^#+/, '').trim();
      var p = new URLSearchParams(window.location.search);
      var code = p.get('order') || p.get('code') || h;
      var city = (p.get('city') || p.get('festivalId') || '').toLowerCase();
      if (code) {
        var qs = city ? ('?city=' + encodeURIComponent(city)) : '';
        window.location.replace('/api/orders/' + encodeURIComponent(code.replace(/^#+/, '')) + '/pdf' + qs);
      } else if (city === 'denhaag' || city === 'amsterdam') {
        window.location.replace('https://whiskyfestival.nl/inloggen');
      } else {
        window.location.replace('https://whiskyfestival.be/inloggen');
      }
    </script></head><body><p style="font-family:sans-serif;text-align:center;padding:2rem;">Uw e-tickets worden geopend...</p></body></html>`);
  });

  // 5. Catalog, Checkout & Payment Routes
  await registerCatalogRoutes(server);
  await registerCheckoutRoutes(server);
  await registerConscriboRoutes(server);
  await registerEnqueteRoutes(server);
  await registerNewsletterRoutes(server);

  // Start background 15-minute stock hold cleanup
  startStockCleanupWorker();

  // 6. Statische bestanden serveren indien client build aanwezig is
  const possibleDistPaths = [
    path.join(process.cwd(), 'dist'),
    path.join(__dirname, '..', 'dist'),
    path.join(__dirname, 'dist'),
  ];
  const distPath = possibleDistPaths.find((p) => fs.existsSync(p) && fs.existsSync(path.join(p, 'index.html')));

  if (distPath) {
    await server.register(fastifyStatic, {
      root: distPath,
      prefix: '/',
    });

    const assetsDir = path.join(distPath, 'assets');
    const findLatestAsset = (pattern: RegExp): string | null => {
      try {
        if (!fs.existsSync(assetsDir)) return null;
        const files = fs.readdirSync(assetsDir);
        const match = files.find((f) => pattern.test(f));
        return match ? path.join(assetsDir, match) : null;
      } catch {
        return null;
      }
    };

    // SPA fallback route & legacy asset compatibility alias
    server.setNotFoundHandler((request, reply) => {
      const url = request.raw.url || '';

      // Legacy/stale asset aliasing: if an old cached index.html requests an old bundle hash that was replaced,
      // dynamically serve the current bundle instead of 404ing!
      if (url.includes('/assets/index-') && url.endsWith('.js')) {
        const latestJsPath = findLatestAsset(/^index-.*\.js$/);
        if (latestJsPath && fs.existsSync(latestJsPath)) {
          reply.header('Content-Type', 'application/javascript; charset=utf-8');
          reply.header('Cache-Control', 'public, max-age=0, must-revalidate');
          return reply.send(fs.readFileSync(latestJsPath));
        }
      }

      if (url.includes('/assets/index-') && url.endsWith('.css')) {
        const latestCssPath = findLatestAsset(/^index-.*\.css$/);
        if (latestCssPath && fs.existsSync(latestCssPath)) {
          reply.header('Content-Type', 'text/css; charset=utf-8');
          reply.header('Cache-Control', 'public, max-age=0, must-revalidate');
          return reply.send(fs.readFileSync(latestCssPath));
        }
      }

      // Other static files that are truly missing
      if (
        url.startsWith('/api') ||
        url.startsWith('/assets') ||
        url.match(/\.(js|css|map|json|png|jpg|jpeg|svg|ico|woff|woff2|ttf|eot)$/i)
      ) {
        return reply.status(404).send({ error: 'Niet gevonden' });
      }

      // Serve index.html with strictly NO caching so clients always receive latest asset hashes
      try {
        const indexPath = path.join(distPath, 'index.html');
        if (fs.existsSync(indexPath)) {
          const indexHtml = fs.readFileSync(indexPath, 'utf-8');
          reply.header('Content-Type', 'text/html; charset=utf-8');
          reply.header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0, s-maxage=0');
          reply.header('Pragma', 'no-cache');
          reply.header('Expires', '0');
          reply.removeHeader('etag');
          reply.removeHeader('last-modified');
          return reply.send(indexHtml);
        }
      } catch (e) {
        server.log.error(e as any, 'Could not serve index.html');
      }

      return reply.status(404).send({ error: 'Niet gevonden' });
    });
  }

  return server;
}
