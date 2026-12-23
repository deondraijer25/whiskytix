import React, { useState, useEffect, useMemo } from 'react';
import { X, Mail, Download, RefreshCw, CheckCircle, Clock, AlertTriangle, ShieldCheck, User, Phone, Calendar, Plus, Ticket, Tag, Check, Search } from 'lucide-react';
import { Order } from '../data/mockData';
import { getFestivalCatalog, useLiveCatalog, FestivalCatalogItem, formatEuro } from '../data/festivalCatalog';

function formatPurchaseDateTime(dateStr?: string): string {
  if (!dateStr) return 'Onbekend';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const datePart = d.toLocaleDateString('nl-NL', {
      timeZone: 'Europe/Amsterdam',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const timePart = d.toLocaleTimeString('nl-NL', {
      timeZone: 'Europe/Amsterdam',
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${datePart} om ${timePart} uur`;
  } catch {
    return dateStr;
  }
}

interface OrderDetailDrawerProps {
  order: Order | null;
  cityId?: string;
  onClose: () => void;
  onOrderUpdated?: () => void;
}

const DRAWER_THEMES: Record<string, {
  primary: string;
  headerBg: string;
  headerBadgeBg: string;
  textPrimary: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  btnPrimary: string;
  accentSubtle: string;
  ring: string;
}> = {
  gent: {
    primary: '#1E3A8A',
    headerBg: 'bg-[#1E3A8A]',
    headerBadgeBg: 'bg-[#BFDBFE] text-[#1E3A8A] border-[#93C5FD]',
    textPrimary: 'text-[#1E3A8A]',
    badgeBg: 'bg-[#EBF3FB]',
    badgeText: 'text-[#1E3A8A]',
    badgeBorder: 'border-[#BFDBFE]',
    btnPrimary: 'bg-[#1E3A8A] hover:bg-[#172554] text-white',
    accentSubtle: 'text-[#BFDBFE]',
    ring: 'focus:ring-[#1E3A8A]',
  },
  denhaag: {
    primary: '#006448',
    headerBg: 'bg-[#006448]',
    headerBadgeBg: 'bg-[#d8e7e2] text-[#006448] border-[#8ba198]',
    textPrimary: 'text-[#006448]',
    badgeBg: 'bg-[#d8e7e2]',
    badgeText: 'text-[#006448]',
    badgeBorder: 'border-[#8ba198]',
    btnPrimary: 'bg-[#006448] hover:bg-[#00523b] text-white',
    accentSubtle: 'text-[#d8e7e2]',
    ring: 'focus:ring-[#006448]',
  },
  amsterdam: {
    primary: '#8C0223',
    headerBg: 'bg-[#8C0223]',
    headerBadgeBg: 'bg-[#FECDD3] text-[#8C0223] border-[#FDA4AF]',
    textPrimary: 'text-[#8C0223]',
    badgeBg: 'bg-[#FCE8EC]',
    badgeText: 'text-[#8C0223]',
    badgeBorder: 'border-[#F5B7C2]',
    btnPrimary: 'bg-[#8C0223] hover:bg-[#70021c] text-white',
    accentSubtle: 'text-[#FECDD3]',
    ring: 'focus:ring-[#8C0223]',
  },
};

export const OrderDetailDrawer: React.FC<OrderDetailDrawerProps> = ({ order, cityId, onClose, onOrderUpdated }) => {
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [swapModalTicket, setSwapModalTicket] = useState<any | null>(null);
  const [selectedSwapItemId, setSelectedSwapItemId] = useState<string>('');
  const [targetSession, setTargetSession] = useState<string>('');
  const [swapReason, setSwapReason] = useState<string>('Klantverzoek via support');
  const [swapCategoryFilter, setSwapCategoryFilter] = useState<'all' | 'entree' | 'masterclass' | 'special'>('all');
  const [swapSearchQuery, setSwapSearchQuery] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [localTickets, setLocalTickets] = useState<any[] | null>(null);

  // Reset local overrides when order changes or updates
  useEffect(() => {
    setLocalTickets(null);
  }, [order?.orderNumber, order?.tickets]);

  // Add comp / gift ticket modal states (using official catalog)
  const [showAddTicketModal, setShowAddTicketModal] = useState<boolean>(false);
  const [selectedCatalogItem, setSelectedCatalogItem] = useState<FestivalCatalogItem | null>(null);
  const [catalogFilterTab, setCatalogFilterTab] = useState<'all' | 'entree' | 'masterclass' | 'special'>('all');
  const [addAttendeeName, setAddAttendeeName] = useState<string>('');
  const [addReason, setAddReason] = useState<string>('VIP / Zakenrelatie');
  const [isSubmittingAddTicket, setIsSubmittingAddTicket] = useState<boolean>(false);

  // Compute live effective tickets
  const effectiveTickets: any[] = useMemo(() => {
    if (!order) return [];
    if (localTickets) return localTickets;
    const isOrderPaid = order.status === 'paid';
    const isOrderDead =
      order.status === 'refunded' ||
      order.status === 'cancelled' ||
      order.status === 'expired' ||
      order.status === 'failed' ||
      (order.status as any) === 'canceled';
    const unpaidFallbackStatus = isOrderDead ? 'cancelled' : 'pending_payment';

    let base = Array.isArray(order.tickets) && order.tickets.length > 0
      ? order.tickets.map((t: any) => ({
          ...t,
          status: isOrderPaid ? t.status : unpaidFallbackStatus,
        }))
      : [];

    const hasMashedSingleTicket =
      base.length === 1 &&
      ((base[0].session && (base[0].session.includes(',') || base[0].session.includes('1x'))) ||
        (order.itemsSummary && order.itemsSummary.includes(',')));

    if (base.length === 0 || hasMashedSingleTicket) {
      const summary = order.itemsSummary || (base[0] ? base[0].session : '');
      const cleanNum = (order.orderNumber || 'WF').replace('#', '');
      const parts = (summary || '').split(',').map((p: string) => p.trim()).filter(Boolean);
      const parsed: any[] = [];
      let ticketIndex = 1;

      for (const part of parts) {
        const qMatch = part.match(/^(\d+)x\s*(.*)$/i);
        const qty = qMatch ? parseInt(qMatch[1], 10) || 1 : 1;
        const title = qMatch ? qMatch[2].trim() || 'Entreeticket' : part;
        const isMc = title.toLowerCase().includes('masterclass');

        for (let q = 0; q < qty; q++) {
          parsed.push({
            code: `#${cleanNum}-${ticketIndex}`,
            type: isMc ? 'Masterclass' : 'Entreeticket',
            session: title,
            attendeeName: order.customerName,
            status: isOrderPaid ? 'valid' : unpaidFallbackStatus,
          });
          ticketIndex++;
        }
      }
      if (parsed.length > 0) {
        return parsed;
      }
    }
    return base;
  }, [order, localTickets]);

  // Compute dynamic items summary derived from live active tickets
  const summaryItems = useMemo(() => {
    const active = effectiveTickets.filter((t: any) => t.status === 'valid' || t.status === 'checked_in');
    if (active.length > 0) {
      const counts: Record<string, number> = {};
      for (const t of active) {
        const title = t.session || t.sessionTitle || t.type || 'Toegangsticket';
        counts[title] = (counts[title] || 0) + 1;
      }
      return Object.entries(counts).map(([title, quantity]) => ({
        quantity,
        title,
      }));
    }

    if (!order?.itemsSummary) return [];
    return order.itemsSummary
      .split(',')
      .map((part) => {
        const p = part.trim();
        const m = p.match(/^(\d+)x\s*(.*)$/i);
        if (m) {
          return {
            quantity: parseInt(m[1], 10) || 1,
            title: m[2].trim(),
          };
        }
        return {
          quantity: 1,
          title: p,
        };
      })
      .filter((it) => Boolean(it.title));
  }, [effectiveTickets, order?.itemsSummary]);

  // Resolve dynamic city theme
  const resolvedCityKey = (
    cityId ||
    (order?.city || '') ||
    (order?.cityName || '')
  ).toLowerCase().includes('gent')
    ? 'gent'
    : (cityId || (order?.city || '') || (order?.cityName || '')).toLowerCase().includes('amsterdam')
    ? 'amsterdam'
    : 'denhaag';

  const theme = DRAWER_THEMES[resolvedCityKey] || DRAWER_THEMES.denhaag;

  const { items: catalog } = useLiveCatalog(resolvedCityKey as any);
  const selectedSwapItem = useMemo(() => {
    return catalog.find((i) => i.id === selectedSwapItemId) || catalog.find((i) => i.title === targetSession) || catalog[0] || null;
  }, [catalog, selectedSwapItemId, targetSession]);

  const entrees = useMemo(() => catalog.filter((i) => i.category === 'entree'), [catalog]);
  const masterclasses = useMemo(() => catalog.filter((i) => i.category === 'masterclass'), [catalog]);
  const specials = useMemo(() => catalog.filter((i) => i.category === 'special'), [catalog]);

  const filteredSwapCatalogItems = useMemo(() => {
    return catalog.filter((item) => {
      if (swapCategoryFilter !== 'all' && item.category !== swapCategoryFilter) {
        return false;
      }
      if (swapSearchQuery.trim()) {
        const q = swapSearchQuery.toLowerCase().trim();
        const matchTitle = item.title.toLowerCase().includes(q);
        const matchDate = item.dateStr.toLowerCase().includes(q);
        const matchTime = item.timeStr.toLowerCase().includes(q);
        return matchTitle || matchDate || matchTime;
      }
      return true;
    });
  }, [catalog, swapCategoryFilter, swapSearchQuery]);

  if (!order) return null;

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const handleResendEmail = async () => {
    setIsProcessing(true);
    try {
      const cleanOrderNumber = order.orderNumber.replace(/^#+/, '');
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(cleanOrderNumber)}/resend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`E-Tickets voor ${order.orderNumber} opnieuw verzonden naar ${order.customerEmail} via het Leadfabriek CRM!`);
      } else {
        showToast(`Fout bij opnieuw verzenden: ${data.error || 'Kon Leadfabriek CRM verzending niet starten'}`);
      }
    } catch {
      showToast('Netwerkfout bij het opnieuw verzenden van de e-tickets.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownloadPdf = () => {
    const activeTickets = effectiveTickets.filter((t) => t.status !== 'cancelled' && t.status !== 'swapped');
    const cleanOrderNum = (order.orderNumber || '').replace(/^#+/, '').trim();
    if (!cleanOrderNum) {
      showToast('Geen geldig bestelnummer gevonden voor PDF-download.');
      return;
    }
    const countLabel = activeTickets.length > 0 ? `${activeTickets.length} e-ticket(s)` : 'e-tickets';
    showToast(`Bundel-PDF (#${cleanOrderNum}, ${countLabel}) wordt geopend...`);
    window.open(
      `/api/orders/${encodeURIComponent(cleanOrderNum)}/pdf?city=${encodeURIComponent(resolvedCityKey)}&name=${encodeURIComponent(order.customerName)}&onlyOrder=true`,
      '_blank'
    );
  };

  const handleRefund = async () => {
    if (window.confirm(`Weet u zeker dat u bestelling ${order.orderNumber} wilt annuleren en de voorraad wilt teruggeven?`)) {
      setIsProcessing(true);
      try {
        const cleanOrderNumber = order.orderNumber.replace(/^#+/, '');
        const res = await fetch(`/api/admin/orders/${encodeURIComponent(cleanOrderNumber)}/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Geannuleerd en voorraad teruggegeven via beheer' }),
        });
        const data = await res.json();
        if (res.ok && data.success) {
          showToast(`Bestelling ${order.orderNumber} is geannuleerd. Zaalvoorraad direct teruggegeven.`);
          const updated = effectiveTickets.map((t) => ({ ...t, status: 'cancelled' }));
          setLocalTickets(updated);
          if (onOrderUpdated) onOrderUpdated();
        } else {
          showToast(`Fout bij annuleren: ${data.error || 'Onbekende fout'}`);
        }
      } catch (err: any) {
        showToast(`Fout: ${err.message}`);
      } finally {
        setIsProcessing(false);
      }
    }
  };

  const handleSwapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!swapModalTicket) return;
    setIsProcessing(true);
    const rawCode = swapModalTicket.code.replace('#', '');
    const chosenTitle = selectedSwapItem?.title || targetSession;
    const chosenDateStr = selectedSwapItem?.dateStr;
    const chosenTimeStr = selectedSwapItem?.timeStr;
    try {
      const res = await fetch(`/api/admin/tickets/${encodeURIComponent(rawCode)}/swap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          newSessionTitle: chosenTitle,
          newSessionName: chosenTitle,
          newDateStr: chosenDateStr,
          newTimeStr: chosenTimeStr,
          reason: swapReason,
          adminEmail: 'beheer@whiskyfestival.nl',
        }),
      });
      const data = await res.json();
      const newTicket = data.newTicket || (data.data && data.data.newTicket);
      if (res.ok && (data.success || data.ok) && newTicket) {
        showToast(`Ticket succesvol omgeruild! Nieuwe code: ${newTicket.ticketCode}`);
        const cleanNewCode = newTicket.ticketCode.startsWith('#') ? newTicket.ticketCode : `#${newTicket.ticketCode}`;
        const newCodeWithoutHash = cleanNewCode.replace(/^#+/, '');
        // Update local tickets list
        const updated = effectiveTickets.map(t => {
          if (t.code === swapModalTicket.code || t.code.replace('#', '') === rawCode) {
            return {
              ...t,
              status: 'swapped',
              replacedBy: newCodeWithoutHash,
              swappedToTicketCode: cleanNewCode,
            };
          }
          return t;
        });
        const isMc = chosenTitle.toLowerCase().includes('masterclass');
        // Add new swapped ticket
        updated.push({
          code: cleanNewCode,
          type: isMc ? 'Masterclass' : 'Entreeticket',
          session: chosenTitle,
          attendeeName: newTicket.attendeeName || swapModalTicket.attendeeName || order.customerName,
          status: 'valid',
          dateStr: newTicket.dateStr || chosenDateStr,
          timeStr: newTicket.timeStr || chosenTimeStr,
        });
        setLocalTickets(updated);
        setSwapModalTicket(null);
        if (onOrderUpdated) onOrderUpdated();
      } else {
        showToast(`Fout bij omruilen: ${data.error || 'Onbekende fout'}`);
      }
    } catch (err: any) {
      showToast(`Fout bij omruilen: ${err.message}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleCancelSingleTicket = async (ticket: any) => {
    if (!window.confirm(`Weet u zeker dat u ticket ${ticket.code} wilt annuleren? De QR-code wordt direct ongeldig gemaakt en 1 plek komt terug vrij.`)) {
      return;
    }
    const rawCode = ticket.code.replace('#', '');
    try {
      const res = await fetch(`/api/admin/tickets/${encodeURIComponent(rawCode)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Handmatig geannuleerd via orderbeheer' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        const updated = effectiveTickets.map(t => {
          if (t.code === ticket.code) return { ...t, status: 'cancelled' };
          return t;
        });
        setLocalTickets(updated);
        showToast(`Ticket ${ticket.code} is geannuleerd en QR is ongeldig gemaakt.`);
        if (onOrderUpdated) onOrderUpdated();
      } else {
        showToast(data.error || 'Fout bij annuleren van ticket.');
      }
    } catch (err: any) {
      showToast('Netwerkfout bij annuleren van ticket.');
    }
  };

  const handleAddTicketSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCatalogItem) {
      showToast('Selecteer een ticket of masterclass uit de lijst.');
      return;
    }
    setIsSubmittingAddTicket(true);
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(order.orderNumber)}/add-ticket`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionTitle: selectedCatalogItem.title,
          attendeeName: addAttendeeName.trim() || order.customerName,
          reason: addReason.trim() || 'VIP / Zakenrelatie',
          cityName: order.cityName || resolvedCityKey,
          dateStr: selectedCatalogItem.dateStr,
          timeStr: selectedCatalogItem.timeStr,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`Ticket "${selectedCatalogItem.title}" succesvol toegevoegd aan bestelling!`);
        setShowAddTicketModal(false);
        const newTicket = data.ticket;
        const updated = [...effectiveTickets, {
          code: newTicket.ticketCode,
          type: newTicket.sessionTitle.toLowerCase().includes('masterclass') ? 'Masterclass' : 'Entreeticket',
          session: newTicket.sessionTitle,
          attendeeName: newTicket.attendeeName,
          status: 'valid',
        }];
        setLocalTickets(updated);
        if (onOrderUpdated) onOrderUpdated();
      } else {
        showToast(`Fout bij toevoegen: ${data.error || 'Onbekende fout'}`);
      }
    } catch (err: any) {
      showToast(`Fout bij toevoegen: ${err.message}`);
    } finally {
      setIsSubmittingAddTicket(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] overflow-hidden flex justify-end bg-black/50 backdrop-blur-xs transition-opacity animate-in fade-in duration-200">
      <div className="w-full sm:max-w-xl bg-[#FCFAF7] border-l-2 sm:border-l-3 border-[#1D1C1A] shadow-2xl h-full flex flex-col justify-between overflow-hidden">
        {/* Drawer Header */}
        <div className={`p-4 sm:p-6 ${theme.headerBg} text-white border-b-2 border-[#1D1C1A] flex items-center justify-between shrink-0`}>
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded bg-[#1D1C1A] border border-[#caac8e] flex items-center justify-center font-extrabold text-xs sm:text-sm text-[#caac8e] shrink-0">
              #WF
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-extrabold text-base sm:text-lg text-[#FAF7F2]">{order.orderNumber}</h3>
                <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded border uppercase ${theme.headerBadgeBg}`}>
                  {order.cityName}
                </span>
              </div>
              <p className={`text-[11px] sm:text-xs ${theme.accentSubtle}`}>
                Mollie Betaalreferentie • Status:{' '}
                {order.status === 'paid'
                  ? 'Betaald'
                  : order.status === 'pending' || (order.status as any) === 'open'
                  ? 'In afwachting (Nog niet betaald)'
                  : order.status === 'expired'
                  ? 'Verlopen (Niet betaald)'
                  : order.status === 'cancelled' || (order.status as any) === 'canceled'
                  ? 'Geannuleerd (Niet betaald)'
                  : order.status === 'failed'
                  ? 'Mislukt (Niet betaald)'
                  : order.status === 'refunded'
                  ? 'Terugbetaald / Geannuleerd'
                  : order.status}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-black/20 text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Drawer Toast Notification */}
        {toastMessage && (
          <div className={`m-3 sm:m-4 p-3 border-2 rounded text-xs font-extrabold flex items-center gap-2 ${theme.badgeBg} ${theme.badgeBorder} ${theme.textPrimary} shadow-sm`}>
            <CheckCircle className="w-4 h-4 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}

        {/* Drawer Body Content (Scrollable independently) */}
        <div className="p-4 sm:p-6 space-y-5 flex-1 overflow-y-auto">
          {/* Klantgegevens Card */}
          <div className="bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg p-4 shadow-[3px_3px_0px_rgba(29,28,26,0.15)]">
            <h4 className={`text-xs font-extrabold uppercase tracking-wider mb-3 flex items-center gap-1.5 ${theme.textPrimary}`}>
              <User className="w-4 h-4" /> Klant- & Contactgegevens
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-[#4c5752] block font-semibold text-[11px]">Klantnaam:</span>
                <span className="font-extrabold text-[#1D1C1A] text-sm">{order.customerName}</span>
              </div>
              <div>
                <span className="text-[#4c5752] block font-semibold text-[11px]">E-mailadres:</span>
                <span className="font-bold text-[#1D1C1A] break-all">{order.customerEmail}</span>
              </div>
              <div>
                <span className="text-[#4c5752] block font-semibold text-[11px]">Telefoon:</span>
                <span className="font-bold text-[#1D1C1A]">{order.customerPhone || 'Niet opgegeven'}</span>
              </div>
              <div>
                <span className="text-[#4c5752] block font-semibold text-[11px]">Aankoopmoment:</span>
                <span className="font-bold text-[#1D1C1A] flex items-center gap-1.5" title={order.createdAt}>
                  <Calendar className={`w-3.5 h-3.5 ${theme.textPrimary}`} /> {formatPurchaseDateTime(order.createdAt)}
                </span>
              </div>
            </div>
          </div>

          {/* Besteloverzicht & Financiële Specificatie */}
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-4 shadow-[2px_2px_0px_rgba(29,28,26,0.15)] space-y-3">
            <div className="pb-3 border-b border-[#c1d4ce]">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#1D1C1A] block mb-2">
                Besteloverzicht:
              </span>
              {summaryItems.length === 0 ? (
                <div className="text-xs text-[#4c5752] font-medium">Geen items gespecificeerd</div>
              ) : (
                <ul className="space-y-1.5">
                  {summaryItems.map((item, idx) => {
                    const isMc = item.title.toLowerCase().includes('masterclass');
                    return (
                      <li key={idx} className="flex items-center justify-between text-xs bg-[#FAF7F2] border border-[#c1d4ce] rounded px-2.5 py-1.5">
                        <span className="font-semibold text-[#1D1C1A] flex items-center gap-2">
                          <span className="font-mono font-extrabold text-[11px] bg-white border border-[#1D1C1A] px-1.5 py-0.5 rounded shadow-[1px_1px_0px_rgba(29,28,26,0.6)] text-[#006448]">
                            {item.quantity}x
                          </span>
                          <span className="font-bold text-[#1D1C1A]">{item.title}</span>
                        </span>
                        <span className={`text-[9px] font-extrabold uppercase px-2 py-0.5 rounded border tracking-wider ${
                          isMc ? 'bg-[#EBF3FB] text-[#1E3A8A] border-[#BFDBFE]' : 'bg-[#d8e7e2] text-[#006448] border-[#8ba198]'
                        }`}>
                          {isMc ? 'Masterclass' : 'Entree'}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            {(() => {
              const rawSubtotal = Number((order as any).subtotalCents) || 0;
              const rawDiscount = Number((order as any).discountCents) || 0;
              const iwsLidnr = (order as any).iwsLidnummer;
              const effectiveSubtotal = rawSubtotal > 0 ? rawSubtotal : order.totalCents + rawDiscount;
              const afterDiscount = Math.max(0, effectiveSubtotal - rawDiscount);
              const serviceFeeCents = Math.max(0, order.totalCents - afterDiscount);

              if (rawDiscount > 0 || serviceFeeCents > 0) {
                return (
                  <div className="space-y-1 pb-2.5 border-b border-[#c1d4ce] text-xs">
                    <div className="flex items-center justify-between text-[#4c5752] font-semibold">
                      <span>Subtotaal tickets:</span>
                      <span>€ {(effectiveSubtotal / 100).toFixed(2).replace('.', ',')}</span>
                    </div>
                    {rawDiscount > 0 && (
                      <div className="flex items-center justify-between text-[#006448] font-extrabold">
                        <span className="flex items-center gap-1.5">
                          <Tag className="w-3.5 h-3.5" />
                          {iwsLidnr
                            ? `IWS Ledenkorting (Lidnr. #${iwsLidnr}):`
                            : rawDiscount === 5500 || rawDiscount === 3950 || rawDiscount === 3995
                            ? 'IWS Ledenkorting (1x Gratis Ticket):'
                            : 'Toegepaste Korting:'}
                        </span>
                        <span>- € {(rawDiscount / 100).toFixed(2).replace('.', ',')}</span>
                      </div>
                    )}
                    {serviceFeeCents > 0 && (
                      <div className="flex items-center justify-between text-[#4c5752] font-semibold">
                        <span>Servicekosten:</span>
                        <span>€ {(serviceFeeCents / 100).toFixed(2).replace('.', ',')}</span>
                      </div>
                    )}
                  </div>
                );
              }
              return null;
            })()}
            <div className="flex items-center justify-between pt-0.5">
              <span className="text-xs sm:text-sm font-extrabold text-[#1D1C1A]">Totaalbedrag (incl. BTW):</span>
              <span className={`text-base sm:text-lg font-extrabold ${theme.textPrimary}`}>
                € {(order.totalCents / 100).toFixed(2).replace('.', ',')}
              </span>
            </div>
            {((order.refundedCents || 0) + (order.chargebackCents || 0)) > 0 && (
              <div className="mt-2 pt-2 border-t border-[#c1d4ce] space-y-1 text-xs">
                <div className="flex items-center justify-between text-rose-700 font-extrabold">
                  <span>Terugbetaald via Mollie:</span>
                  <span>- € {(((order.refundedCents || 0) + (order.chargebackCents || 0)) / 100).toFixed(2).replace('.', ',')}</span>
                </div>
                <div className="flex items-center justify-between text-[#1D1C1A] font-extrabold">
                  <span>Netto ontvangen:</span>
                  <span>€ {(Math.max(0, order.totalCents - (order.refundedCents || 0) - (order.chargebackCents || 0)) / 100).toFixed(2).replace('.', ',')}</span>
                </div>
              </div>
            )}
          </div>

          {/* Uitgegeven E-Tickets Breakdown */}
          <div>
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#1D1C1A] mb-3 flex items-center justify-between">
              <span>
                {order.status === 'paid'
                  ? `Uitgegeven E-Tickets (${effectiveTickets.length})`
                  : `Winkelwagen Items (Nog géén E-Tickets uitgegeven)`}
              </span>
              <span className={`text-[11px] font-bold ${order.status === 'paid' ? 'text-[#4c5752]' : 'text-amber-800'}`}>
                {order.status === 'paid' ? 'HMAC Beveiligd' : 'Niet Betaald'}
              </span>
            </h4>

            {effectiveTickets.length === 0 ? (
              <p className="text-xs text-gray-500 italic p-4 bg-gray-50 rounded border border-dashed border-gray-300 text-center">
                Geen individuele toegangskaarten voor deze bestelling (bijvoorbeeld losse merchandise/festivalfles).
              </p>
            ) : (
              <div className="space-y-3">
                {effectiveTickets.map((t, idx) => {
                  const isSwapped = t.status === 'swapped';
                  const isPendingPayment = t.status === 'pending_payment' || (order.status !== 'paid' && t.status !== 'cancelled');
                  const isCancelled = t.status === 'cancelled';
                  const isValid = order.status === 'paid' && !isSwapped && !isCancelled && !isPendingPayment;

                  return (
                    <div
                      key={idx}
                      className={`p-3.5 border-2 rounded-lg space-y-2.5 shadow-[2px_2px_0px_rgba(29,28,26,0.15)] transition-colors ${
                        isSwapped
                          ? 'bg-amber-50/60 border-amber-400 opacity-90'
                          : isPendingPayment
                          ? 'bg-amber-50/50 border-amber-300 opacity-90'
                          : isCancelled
                          ? 'bg-red-50/50 border-red-300 opacity-75'
                          : 'bg-[#FAF7F2] border-[#1D1C1A]'
                      }`}
                    >
                      {/* Top Row: Ticket Code & Attendee + Status Badge */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`font-mono text-xs font-extrabold px-2 py-0.5 rounded border shrink-0 ${
                              isSwapped
                                ? 'bg-amber-100 text-amber-900 border-amber-400 line-through'
                                : isPendingPayment
                                ? 'bg-amber-100 text-amber-900 border-amber-400'
                                : isCancelled
                                ? 'bg-red-100 text-red-800 border-red-400 line-through'
                                : `${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`
                            }`}
                          >
                            {t.code}
                          </span>
                          <span className={`text-xs font-extrabold truncate ${isCancelled ? 'line-through text-gray-500' : 'text-[#1D1C1A]'}`}>
                            {t.attendeeName}
                          </span>
                        </div>

                        {/* Status Badge right-aligned at top */}
                        <div className="shrink-0">
                          {isValid && (
                            <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`}>
                              <CheckCircle className="w-3 h-3" /> GELDIG
                            </span>
                          )}
                          {isPendingPayment && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-400">
                              <Clock className="w-3 h-3" /> WACHT OP BETALING
                            </span>
                          )}
                          {isSwapped && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-400">
                              <RefreshCw className="w-3 h-3" /> OMGERUILD
                            </span>
                          )}
                          {isCancelled && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-red-100 text-red-800 border border-red-400">
                              <X className="w-3 h-3" /> {order.status === 'paid' ? 'GEANNULEERD' : 'NIET BETAALD / VERLOPEN'}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Middle: Session details */}
                      <div className="text-[11px] text-[#4c5752] font-semibold">
                        {(() => {
                          const session = t.session || '';
                          const type = t.type || '';
                          const isRedundant =
                            !type ||
                            session.toLowerCase().startsWith(type.toLowerCase()) ||
                            type.toLowerCase() === session.toLowerCase();
                          return isRedundant ? session : `${type} • ${session}`;
                        })()}
                        {isSwapped && (t.replacedBy || t.swappedToTicketCode) && (
                          <div className="text-[10px] text-amber-800 font-bold flex items-center gap-1 mt-0.5">
                            <span>↳ Vervangen door ticket #{String(t.replacedBy || t.swappedToTicketCode).replace(/^#+/, '')}</span>
                          </div>
                        )}
                      </div>

                      {/* Bottom Row: Actions Bar */}
                      {isValid && (
                        <div className="pt-2 border-t border-[#c1d4ce]/70 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <a
                              href={`/api/tickets/${encodeURIComponent(t.code.replace('#', ''))}/pdf?city=${resolvedCityKey}&name=${encodeURIComponent(t.attendeeName)}&title=${encodeURIComponent(t.session)}&date=${encodeURIComponent(t.dateStr || '')}&time=${encodeURIComponent(t.timeStr || '')}&orderNumber=${encodeURIComponent(order.orderNumber)}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border-2 border-[#1D1C1A] bg-white hover:bg-[#FAF7F2] text-[#1D1C1A] text-xs font-extrabold shadow-[2px_2px_0px_rgba(29,28,26,0.9)] transition-all cursor-pointer"
                              title="Bekijk of download ticket PDF"
                            >
                              <Download className="w-3.5 h-3.5 text-[#4c5752]" />
                              <span>Ticket PDF ↗</span>
                            </a>

                            <button
                              type="button"
                              onClick={() => {
                                setSwapModalTicket(t);
                                const currentLower = (t.session || '').toLowerCase();
                                const altItem = catalog.find((i) => !i.title.toLowerCase().includes(currentLower.slice(0, 8))) || catalog[0];
                                if (altItem) {
                                  setSelectedSwapItemId(altItem.id);
                                  setTargetSession(altItem.title);
                                }
                                setSwapReason('Klantverzoek via support wegens verhindering');
                              }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border-2 border-[#1D1C1A] bg-[#caac8e] hover:bg-[#b89a7c] text-[#1D1C1A] text-xs font-extrabold shadow-[2px_2px_0px_rgba(29,28,26,0.9)] transition-all cursor-pointer"
                              title="Ruil dit ticket om voor een andere sessie"
                            >
                              <RefreshCw className="w-3 h-3 text-[#1D1C1A]" />
                              <span>Omruilen</span>
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleCancelSingleTicket(t)}
                            className="text-[11px] font-bold text-red-700 hover:text-red-900 hover:underline px-2 py-1 transition-colors cursor-pointer"
                            title="Annuleer alleen dit ticket"
                          >
                            Annuleren
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Quick Action: Add Comp / Gift Ticket directly to this order */}
            <div className="mt-3">
              <button
                type="button"
                onClick={() => {
                  const items = getFestivalCatalog(resolvedCityKey as any);
                  setSelectedCatalogItem(items[0] || null);
                  setCatalogFilterTab('all');
                  setAddAttendeeName(order.customerName);
                  setAddReason('VIP / Zakenrelatie');
                  setShowAddTicketModal(true);
                }}
                className="w-full py-2.5 px-3 rounded border-2 border-dashed border-[#006448] bg-[#FAF7F2] hover:bg-[#d8e7e2]/60 text-[#006448] text-xs font-black flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[2px_2px_0px_rgba(0,100,72,0.15)] hover:shadow-[2px_2px_0px_rgba(29,28,26,0.8)]"
              >
                <Plus className="w-4 h-4" />
                <span>+ Ticket of Masterclass Toevoegen (Kosteloos / Relatiegeschenk)</span>
              </button>
            </div>
          </div>
        </div>

        {/* Drawer Bottom Action Buttons (Sticky at bottom for quick thumb reach) */}
        <div className="p-4 sm:p-6 bg-[#FAF7F2] border-t-2 border-[#1D1C1A] space-y-2.5 shrink-0 shadow-[0_-4px_12px_rgba(29,28,26,0.06)]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#4c5752] mb-1">
            Snelle Beheerder Acties:
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              onClick={handleResendEmail}
              className={`py-2.5 px-3 rounded border-2 border-[#1D1C1A] text-xs font-extrabold flex items-center justify-center gap-1.5 text-center shadow-[2px_2px_0px_rgba(29,28,26,0.9)] cursor-pointer transition-all ${theme.btnPrimary}`}
            >
              <Mail className="w-4 h-4" />
              <span>Verstuur E-Tickets Opnieuw</span>
            </button>

            <button
              onClick={handleDownloadPdf}
              className="py-2.5 px-3 rounded border-2 border-[#1D1C1A] bg-[#caac8e] hover:bg-[#b89a7c] text-[#1D1C1A] text-xs font-extrabold flex items-center justify-center gap-1.5 text-center shadow-[2px_2px_0px_rgba(29,28,26,0.9)] cursor-pointer transition-all"
            >
              <Download className="w-4 h-4 text-[#1D1C1A]" />
              <span>Download Alle E-Tickets (PDF)</span>
            </button>
          </div>

          <button
            onClick={handleRefund}
            className="w-full py-2 px-3 rounded border-2 border-red-800 text-red-800 hover:bg-red-50 text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors text-center cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Annuleren & Voorraad Teruggeven</span>
          </button>
        </div>

        {/* Inline Omruil Modal */}
        {swapModalTicket && (
          <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
            <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg shadow-[6px_6px_0px_rgba(29,28,26,0.9)] max-w-2xl w-full p-5 sm:p-6 animate-in zoom-in-95 duration-150 my-6 flex flex-col max-h-[92vh]">
              {/* Header */}
              <div className="flex items-center justify-between pb-3 border-b-2 border-[#1D1C1A] shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded bg-[#FAF7F2] border-2 border-[#1D1C1A] flex items-center justify-center text-[#1D1C1A] shrink-0 shadow-[2px_2px_0px_rgba(29,28,26,0.9)]">
                    <RefreshCw className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-extrabold text-[#1D1C1A]">Ticket Inruilen / Wijzigen</h3>
                    <p className="text-xs text-[#4c5752]">Directe heruitgifte van een nieuwe sessie met unieke QR-code</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSwapModalTicket(null)}
                  className="p-1.5 text-gray-500 hover:text-black rounded cursor-pointer"
                  title="Sluiten"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSwapSubmit} className="flex-1 overflow-y-auto pr-1 mt-4 space-y-4 text-xs font-sans">
                {/* 1. Vergelijkingsbalk: Huidig Ticket vs Nieuwe Keuze */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg shadow-[2px_2px_0px_rgba(29,28,26,0.15)] text-xs">
                  {/* Links: Huidig ticket */}
                  <div className="space-y-1 sm:border-r sm:border-[#c1d4ce] sm:pr-3">
                    <div className="text-[10px] font-bold text-[#4c5752] uppercase tracking-wider">
                      Huidig Ticket (Vervalt direct):
                    </div>
                    <div className="font-mono font-bold text-red-800 text-xs flex items-center gap-1.5">
                      <span>{swapModalTicket.code}</span>
                      <span className="text-[9px] font-sans font-extrabold uppercase px-1.5 py-0.5 rounded bg-red-100 text-red-900 border border-red-200">
                        Wordt Gedeactiveerd
                      </span>
                    </div>
                    <div className="font-extrabold text-[#1D1C1A] text-sm leading-tight">
                      {swapModalTicket.session}
                    </div>
                    <div className="text-[11px] text-[#4c5752]">
                      Kaarthouder: <strong className="text-[#1D1C1A]">{swapModalTicket.attendeeName}</strong>
                    </div>
                  </div>

                  {/* Rechts: Nieuw gekozen sessie */}
                  <div className="space-y-1 sm:pl-1">
                    <div className="text-[10px] font-bold text-[#4c5752] uppercase tracking-wider">
                      Nieuwe Keuze (Nieuwe Barcode):
                    </div>
                    {selectedSwapItem ? (
                      <>
                        <div className="text-xs flex items-center gap-1.5">
                          <span className="font-sans font-black text-[#006448]">Nieuwe QR-code</span>
                          {selectedSwapItem.isSoldOut ? (
                            <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-[#FAF0E6] text-[#8C3A00] border border-[#E0B896]">
                              Directie Vrijstelling
                            </span>
                          ) : (
                            <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-[#d8e7e2] text-[#006448] border border-[#8ba198]">
                              Beschikbaar
                            </span>
                          )}
                        </div>
                        <div className="font-extrabold text-[#1D1C1A] text-sm leading-tight">
                          {selectedSwapItem.title}
                        </div>
                        <div className="text-[11px] text-[#4c5752]">
                          {selectedSwapItem.dateStr} • {selectedSwapItem.timeStr}
                        </div>
                      </>
                    ) : (
                      <div className="text-gray-400 italic text-xs pt-1">
                        Selecteer hieronder de gewenste sessie
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. Zoekbalk & Categorie Tabs */}
                <div className="space-y-2 pt-1 border-t border-[#c1d4ce]">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <label className="text-xs font-extrabold uppercase text-[#1D1C1A]">
                      Kies Vervangende Sessie of Masterclass: <span className="text-red-600">*</span>
                    </label>

                    {/* Filter Tabs */}
                    <div className="flex flex-wrap gap-1 bg-[#FAF7F2] p-1 border-2 border-[#1D1C1A] rounded">
                      <button
                        type="button"
                        onClick={() => setSwapCategoryFilter('all')}
                        className={`px-2.5 py-1 rounded text-[11px] font-extrabold transition-all cursor-pointer ${
                          swapCategoryFilter === 'all'
                            ? 'bg-[#006448] text-white shadow-[1px_1px_0px_rgba(29,28,26,0.9)]'
                            : 'text-[#4c5752] hover:text-[#1D1C1A]'
                        }`}
                      >
                        Alle ({catalog.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSwapCategoryFilter('entree')}
                        className={`px-2.5 py-1 rounded text-[11px] font-extrabold transition-all cursor-pointer ${
                          swapCategoryFilter === 'entree'
                            ? 'bg-[#006448] text-white shadow-[1px_1px_0px_rgba(29,28,26,0.9)]'
                            : 'text-[#4c5752] hover:text-[#1D1C1A]'
                        }`}
                      >
                        Entrees ({entrees.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSwapCategoryFilter('masterclass')}
                        className={`px-2.5 py-1 rounded text-[11px] font-extrabold transition-all cursor-pointer ${
                          swapCategoryFilter === 'masterclass'
                            ? 'bg-[#006448] text-white shadow-[1px_1px_0px_rgba(29,28,26,0.9)]'
                            : 'text-[#4c5752] hover:text-[#1D1C1A]'
                        }`}
                      >
                        Masterclasses ({masterclasses.length})
                      </button>
                      {specials.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSwapCategoryFilter('special')}
                          className={`px-2.5 py-1 rounded text-[11px] font-extrabold transition-all cursor-pointer ${
                            swapCategoryFilter === 'special'
                              ? 'bg-[#006448] text-white shadow-[1px_1px_0px_rgba(29,28,26,0.9)]'
                              : 'text-[#4c5752] hover:text-[#1D1C1A]'
                          }`}
                        >
                          Specials ({specials.length})
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Zoekbalk */}
                  <div className="relative">
                    <Search className="w-4 h-4 text-[#8ba198] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={swapSearchQuery}
                      onChange={(e) => setSwapSearchQuery(e.target.value)}
                      placeholder="Zoek op titel, dag of tijd (bijv. 'CVH', 'Zaterdag', 'Dada')..."
                      className="w-full pl-9 pr-8 py-2 bg-white border-2 border-[#1D1C1A] rounded text-xs font-semibold text-[#1D1C1A] focus:outline-none focus:ring-2 focus:ring-[#006448]"
                    />
                    {swapSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setSwapSearchQuery('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5 cursor-pointer"
                        title="Wissen"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* 3. Scrollbare Kaartenlijst (GEEN lelijke select dropdown meer!) */}
                <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
                  {filteredSwapCatalogItems.length === 0 ? (
                    <div className="p-4 text-center text-xs text-[#4c5752] font-semibold bg-white rounded border border-[#c1d4ce]">
                      Geen sessies of masterclasses gevonden voor "{swapSearchQuery}".
                    </div>
                  ) : (
                    filteredSwapCatalogItems.map((item) => {
                      const isSelected = selectedSwapItemId === item.id || (!selectedSwapItemId && targetSession === item.title);
                      const isSoldOut = !!item.isSoldOut;

                      return (
                        <div
                          key={item.id}
                          onClick={() => {
                            setSelectedSwapItemId(item.id);
                            setTargetSession(item.title);
                          }}
                          className={`p-2.5 rounded-lg border-2 transition-all cursor-pointer flex items-center justify-between gap-3 ${
                            isSelected
                              ? 'bg-[#FAF7F2] border-[#006448] shadow-[2px_2px_0px_rgba(0,100,72,0.8)] ring-1 ring-[#006448]'
                              : 'bg-white border-[#c1d4ce] hover:border-[#1D1C1A]'
                          }`}
                        >
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border ${
                                  item.category === 'masterclass'
                                    ? 'bg-[#e4d5c4] text-[#543b20] border-[#caac8e]'
                                    : item.category === 'special'
                                    ? 'bg-[#eedccb] text-[#6d4c1d] border-[#caac8e]'
                                    : 'bg-[#d8e7e2] text-[#006448] border-[#8ba198]'
                                }`}
                              >
                                {item.category === 'masterclass'
                                  ? 'MASTERCLASS'
                                  : item.category === 'special'
                                  ? 'SPECIAL'
                                  : 'ENTREETICKET'}
                              </span>

                              {isSoldOut ? (
                                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#FAF0E6] text-[#8C3A00] border border-[#E0B896]">
                                  Uitverkocht — Directie Vrijstelling
                                </span>
                              ) : (
                                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#d8e7e2] text-[#006448] border border-[#8ba198]">
                                  Beschikbaar
                                </span>
                              )}

                              <div className="flex items-center gap-1 text-[11px] text-[#4c5752] font-semibold">
                                <Calendar className="w-3 h-3 text-[#006448]" />
                                <span>{item.dateStr}</span>
                                <span className="text-[#8ba198]">•</span>
                                <Clock className="w-3 h-3 text-[#006448]" />
                                <span>{item.timeStr}</span>
                              </div>
                            </div>

                            <div className="text-xs font-extrabold text-[#1D1C1A] leading-tight">
                              {item.title}
                            </div>
                          </div>

                          <div className="shrink-0 flex items-center gap-2">
                            {isSelected ? (
                              <div className="w-6 h-6 rounded-full bg-[#006448] text-white flex items-center justify-center shadow-xs">
                                <Check className="w-3.5 h-3.5" />
                              </div>
                            ) : (
                              <div className="w-6 h-6 rounded-full border-2 border-[#c1d4ce]" />
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* 4. Directie Vrijstelling Alert */}
                {selectedSwapItem?.isSoldOut && (
                  <div className="p-2.5 bg-[#FAF0E6] border border-[#E0B896] rounded text-xs text-[#8C3A00]">
                    <strong>Directie Vrijstelling:</strong> Deze sessie is uitverkocht voor publiek en wordt omgeruild via de directiereserve.
                  </div>
                )}

                {/* 5. Reden van Wijziging */}
                <div>
                  <label className="block text-xs font-extrabold uppercase text-[#1D1C1A] mb-1">
                    Reden van Wijziging (voor administratie):
                  </label>
                  <input
                    type="text"
                    value={swapReason}
                    onChange={(e) => setSwapReason(e.target.value)}
                    placeholder="Bijv. Klant kon niet op zaterdag, omgeboekt"
                    className="w-full p-2.5 bg-white border-2 border-[#1D1C1A] rounded text-xs font-medium text-[#1D1C1A] focus:outline-none focus:ring-2 focus:ring-[#006448]"
                  />
                </div>

                {/* 6. Waarschuwing Invalidering oude barcode */}
                <div className="p-2.5 bg-[#FAF7F2] border border-[#c1d4ce] rounded text-[11px] text-[#4c5752] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-[#1D1C1A]">Directe Invalidering:</strong> De oude QR-code ({swapModalTicket.code}) wordt per direct <strong>geïnvalideerd</strong> aan de deur. De bezoeker ontvangt een nieuw ticket met een verse QR-code.
                  </div>
                </div>

                {/* 7. Actieknoppen */}
                <div className="flex gap-2 pt-2 border-t border-[#c1d4ce] shrink-0">
                  <button
                    type="button"
                    onClick={() => setSwapModalTicket(null)}
                    className="flex-1 py-2.5 rounded border-2 border-[#1D1C1A] bg-white text-xs font-extrabold text-[#1D1C1A] hover:bg-gray-100 shadow-[2px_2px_0px_rgba(29,28,26,0.8)] cursor-pointer"
                  >
                    Annuleren
                  </button>
                  <button
                    type="submit"
                    disabled={isProcessing || !selectedSwapItem}
                    className="flex-1 py-2.5 rounded border-2 border-[#1D1C1A] bg-[#caac8e] hover:bg-[#b89b7d] text-[#1D1C1A] text-xs font-black shadow-[2px_2px_0px_rgba(29,28,26,0.9)] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-all"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isProcessing ? 'animate-spin' : ''}`} />
                    <span>{isProcessing ? 'Omruilen Verwerken...' : 'Omruiling Definitief Bevestigen'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal: Ticket of Masterclass toevoegen (Kosteloos verstrekt) */}
        {showAddTicketModal && (
          <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
            <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg shadow-[6px_6px_0px_rgba(29,28,26,0.9)] max-w-2xl w-full p-5 sm:p-6 animate-in zoom-in-95 duration-150 my-6 flex flex-col max-h-[92vh]">
              {/* Modal Header */}
              <div className="flex items-center justify-between pb-3 border-b-2 border-[#1D1C1A] shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className={`w-9 h-9 rounded bg-[#FAF7F2] border-2 border-[#1D1C1A] flex items-center justify-center ${theme.textPrimary} shrink-0 shadow-[2px_2px_0px_rgba(29,28,26,0.9)]`}>
                    <Ticket className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-extrabold text-[#1D1C1A]">Ticket of Masterclass Toevoegen</h3>
                    <p className="text-xs text-[#4c5752]">Kosteloos toevoegen als relatiegeschenk of vrijkaart voor {order.customerName}</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowAddTicketModal(false)}
                  className="p-1.5 text-gray-500 hover:text-black rounded cursor-pointer"
                  title="Sluiten"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleAddTicketSubmit} className="flex-1 overflow-y-auto pr-1 mt-4 space-y-4 text-xs font-sans">
                {/* Bestelling Info Bar */}
                <div className="p-3 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs flex flex-wrap items-center justify-between gap-2 shadow-[2px_2px_0px_rgba(29,28,26,0.2)]">
                  <div>
                    <span className="text-[#4c5752] font-semibold">Bestelling: </span>
                    <strong className="font-sans font-bold text-[#1D1C1A]">{order.orderNumber}</strong>
                  </div>
                  <div>
                    <span className="text-[#4c5752] font-semibold">Festival: </span>
                    <span className={`font-bold ${theme.textPrimary} uppercase tracking-wider text-[11px] ${theme.badgeBg} px-2 py-0.5 rounded border ${theme.badgeBorder}`}>{order.cityName || resolvedCityKey}</span>
                  </div>
                  <div>
                    <span className="text-[#4c5752] font-semibold">Tarief: </span>
                    <span className={`font-extrabold ${theme.textPrimary} ${theme.badgeBg} px-2 py-0.5 rounded text-[11px] border ${theme.badgeBorder}`}>Kosteloos (€ 0,00)</span>
                  </div>
                </div>

                {/* Filter Tabs & Session Selector */}
                <div className="space-y-2 pt-1 border-t border-[#c1d4ce]">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <label className="text-xs font-extrabold uppercase text-[#1D1C1A]">
                      Selecteer Sessie of Masterclass: <span className="text-red-600">*</span>
                    </label>

                    {/* Filter Tabs (NO emojis) */}
                    <div className="flex flex-wrap items-center gap-1 bg-[#FAF7F2] p-1 border-2 border-[#1D1C1A] rounded">
                      <button
                        type="button"
                        onClick={() => {
                          setCatalogFilterTab('all');
                          const allItems = getFestivalCatalog(resolvedCityKey as any);
                          if (allItems.length > 0) setSelectedCatalogItem(allItems[0]);
                        }}
                        className={`px-2.5 py-1 rounded text-[11px] font-extrabold transition-all cursor-pointer ${
                          catalogFilterTab === 'all'
                            ? 'bg-[#006448] text-white shadow-[1px_1px_0px_rgba(29,28,26,0.9)]'
                            : 'text-[#4c5752] hover:text-[#1D1C1A]'
                        }`}
                      >
                        Alle ({getFestivalCatalog(resolvedCityKey as any).length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCatalogFilterTab('entree');
                          const entrees = getFestivalCatalog(resolvedCityKey as any).filter((i) => i.category === 'entree' || i.category === 'special');
                          if (entrees.length > 0) setSelectedCatalogItem(entrees[0]);
                        }}
                        className={`px-2.5 py-1 rounded text-[11px] font-extrabold transition-all cursor-pointer ${
                          catalogFilterTab === 'entree'
                            ? 'bg-[#006448] text-white shadow-[1px_1px_0px_rgba(29,28,26,0.9)]'
                            : 'text-[#4c5752] hover:text-[#1D1C1A]'
                        }`}
                      >
                        Entrees ({getFestivalCatalog(resolvedCityKey as any).filter((i) => i.category === 'entree' || i.category === 'special').length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCatalogFilterTab('masterclass');
                          const mcs = getFestivalCatalog(resolvedCityKey as any).filter((i) => i.category === 'masterclass');
                          if (mcs.length > 0) setSelectedCatalogItem(mcs[0]);
                        }}
                        className={`px-2.5 py-1 rounded text-[11px] font-extrabold transition-all cursor-pointer ${
                          catalogFilterTab === 'masterclass'
                            ? 'bg-[#006448] text-white shadow-[1px_1px_0px_rgba(29,28,26,0.9)]'
                            : 'text-[#4c5752] hover:text-[#1D1C1A]'
                        }`}
                      >
                        Masterclasses ({getFestivalCatalog(resolvedCityKey as any).filter((i) => i.category === 'masterclass').length})
                      </button>
                    </div>
                  </div>

                  {/* Dropdown Selector */}
                  <select
                    value={selectedCatalogItem?.id || ''}
                    onChange={(e) => {
                      const all = getFestivalCatalog(resolvedCityKey as any);
                      const found = all.find((i) => i.id === e.target.value);
                      if (found) setSelectedCatalogItem(found);
                    }}
                    className="w-full p-2.5 bg-white border-2 border-[#1D1C1A] rounded text-xs font-bold text-[#1D1C1A] focus:outline-none focus:ring-2 focus:ring-[#006448]"
                  >
                    {getFestivalCatalog(resolvedCityKey as any)
                      .filter((item) => catalogFilterTab === 'all' || item.category === catalogFilterTab || (catalogFilterTab === 'entree' && item.category === 'special'))
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.dateStr} • {item.timeStr} — {item.title} (Normale waarde: {formatEuro(item.originalPriceEur)}){item.isSoldOut ? ' [UITVERKOCHT — Directie Vrijstelling]' : ''}
                        </option>
                      ))}
                  </select>

                  {/* Live Ticket Preview Card */}
                  {selectedCatalogItem && (
                    <div className="p-3.5 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg shadow-[2px_2px_0px_rgba(29,28,26,0.15)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded border ${
                              selectedCatalogItem.category === 'masterclass'
                                ? 'bg-[#e4d5c4] text-[#543b20] border-[#caac8e]'
                                : selectedCatalogItem.category === 'special'
                                ? 'bg-[#eedccb] text-[#6d4c1d] border-[#caac8e]'
                                : 'bg-[#d8e7e2] text-[#006448] border-[#8ba198]'
                            }`}
                          >
                            {selectedCatalogItem.category === 'masterclass'
                              ? 'MASTERCLASS'
                              : selectedCatalogItem.category === 'special'
                              ? 'VIP & ARRANGEMENT'
                              : 'ENTREETICKET'}
                          </span>
                          {selectedCatalogItem.isSoldOut && (
                            <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded border bg-[#FAF0E6] text-[#8C3A00] border-[#E0B896]">
                              Uitverkocht — Directie Vrijstelling
                            </span>
                          )}
                          <div className="flex items-center gap-1 text-[11px] text-[#4c5752] font-semibold">
                            <Calendar className="w-3.5 h-3.5 text-[#006448]" />
                            <span>{selectedCatalogItem.dateStr}</span>
                            <span className="text-[#8ba198]">•</span>
                            <Clock className="w-3.5 h-3.5 text-[#006448]" />
                            <span>{selectedCatalogItem.timeStr}</span>
                          </div>
                        </div>
                        <div className="text-sm font-extrabold text-[#1D1C1A]">
                          {selectedCatalogItem.title}
                        </div>
                        {selectedCatalogItem.location && (
                          <div className="text-[11px] text-[#4c5752]">
                            Locatie: {selectedCatalogItem.location}
                          </div>
                        )}
                      </div>

                      <div className="text-left sm:text-right shrink-0 bg-white sm:bg-transparent p-2 sm:p-0 rounded border sm:border-0 border-[#c1d4ce] w-full sm:w-auto">
                        <div className="text-[11px] text-[#4c5752] font-semibold">
                          Normale waarde:{' '}
                          <span className="line-through font-bold">
                            {formatEuro(selectedCatalogItem.originalPriceEur)}
                          </span>
                        </div>
                        <div className="text-xs font-black text-[#006448]">
                          Kosteloos verstrekt (€ 0,00)
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Form fields: Attendee & Reason in 2 columns */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-[#c1d4ce]">
                  <div>
                    <label className="block text-xs font-extrabold uppercase text-[#1D1C1A] mb-1">
                      Naam op Ticket:
                    </label>
                    <input
                      type="text"
                      value={addAttendeeName}
                      onChange={(e) => setAddAttendeeName(e.target.value)}
                      placeholder="Naam van de bezoeker"
                      className="w-full p-2.5 bg-white border-2 border-[#1D1C1A] rounded text-xs font-medium text-[#1D1C1A] focus:outline-none focus:ring-2 focus:ring-[#006448]"
                    />
                    <p className="text-[10px] text-[#4c5752] mt-1">Standaard de naam van de hoofdkoper.</p>
                  </div>

                  <div>
                    <label className="block text-xs font-extrabold uppercase text-[#1D1C1A] mb-1">
                      Type Gast / Reden:
                    </label>
                    <select
                      value={addReason}
                      onChange={(e) => setAddReason(e.target.value)}
                      className="w-full p-2.5 bg-white border-2 border-[#1D1C1A] rounded text-xs font-bold text-[#1D1C1A] focus:outline-none focus:ring-2 focus:ring-[#006448]"
                    >
                      <option value="VIP / Zakenrelatie">VIP / Zakenrelatie</option>
                      <option value="Cadeau van organisatie">Cadeau van organisatie</option>
                      <option value="Spreker / Masterclass Host">Spreker / Masterclass Host</option>
                      <option value="Pers & Media">Pers & Media</option>
                      <option value="Organisatie & Crew">Organisatie & Crew</option>
                      <option value="Vrijkaart / Winactie">Vrijkaart / Winactie</option>
                    </select>
                  </div>
                </div>

                <div className="p-3 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-[11px] text-[#4c5752] space-y-1 shadow-[2px_2px_0px_rgba(29,28,26,0.15)]">
                  <div className="font-extrabold text-[#1D1C1A] flex items-center gap-1.5">
                    <CheckCircle className="w-3.5 h-3.5 text-[#006448]" />
                    Direct Beschikbaar & Scanbaar:
                  </div>
                  <div>• Het ticket wordt direct toegevoegd aan bestelling <strong>{order.orderNumber}</strong>.</div>
                  <div>• De bezoeker ziet dit ticket direct in zijn/haar online portaal.</div>
                  <div>• Direct geldig voor ingangscontrole aan de kassa & downloadbaar als A4 PDF.</div>
                </div>

                <div className="flex gap-2 pt-2 border-t border-[#c1d4ce] shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowAddTicketModal(false)}
                    className="flex-1 py-2.5 rounded border-2 border-[#1D1C1A] bg-white text-xs font-extrabold text-[#1D1C1A] hover:bg-gray-100 shadow-[2px_2px_0px_rgba(29,28,26,0.8)] cursor-pointer"
                  >
                    Annuleren
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingAddTicket || !selectedCatalogItem}
                    className={`flex-1 py-2.5 rounded border-2 border-[#1D1C1A] ${theme.btnPrimary} text-xs font-black shadow-[2px_2px_0px_rgba(29,28,26,0.9)] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50`}
                  >
                    <Ticket className="w-4 h-4" />
                    <span>{isSubmittingAddTicket ? 'Toevoegen...' : 'Ticket Toevoegen aan Bestelling'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
