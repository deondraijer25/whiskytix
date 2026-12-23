import React, { useState, useEffect, useMemo } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  Ticket,
  ShoppingBag,
  CreditCard,
  Receipt,
  Calendar,
  Clock,
  ArrowRight,
  CheckCircle2,
  Layers,
  Activity,
  QrCode,
  Search,
  RefreshCw,
} from 'lucide-react';
import {
  INITIAL_FESTIVALS,
  INITIAL_SESSIONS,
  Order,
  SessionCapacity,
  getOrderNetCents,
} from '../data/mockData';
import { OrderDetailDrawer } from '../components/OrderDetailDrawer';
import { useEnvironment } from '../context/EnvironmentContext';
import { MollieEnvToggle } from '../components/MollieEnvToggle';
import { SalesYoYChartCard } from '../components/SalesYoYChartCard';
import { useLiveCatalog } from '../data/festivalCatalog';

const CITY_THEMES: Record<string, {
  primary: string;
  gradientClass: string;
  dotColor: string;
  progressBar: string;
  accentText: string;
  badgeBg: string;
  badgeBorder: string;
  buttonBg: string;
}> = {
  gent: {
    primary: '#1E3A8A',
    gradientClass: 'bg-gradient-to-br from-[#172554] via-[#1E3A8A] to-[#1D4ED8]',
    dotColor: 'bg-[#1E3A8A]',
    progressBar: 'bg-[#1E3A8A]',
    accentText: 'text-[#1E3A8A]',
    badgeBg: 'bg-[#EBF3FB]',
    badgeBorder: 'border-[#BFDBFE]',
    buttonBg: 'bg-[#1E3A8A]',
  },
  denhaag: {
    primary: '#006448',
    gradientClass: 'bg-gradient-to-br from-[#003B2A] via-[#006448] to-[#047857]',
    dotColor: 'bg-[#006448]',
    progressBar: 'bg-[#006448]',
    accentText: 'text-[#006448]',
    badgeBg: 'bg-[#d8e7e2]',
    badgeBorder: 'border-[#8ba198]',
    buttonBg: 'bg-[#006448]',
  },
  amsterdam: {
    primary: '#8C0223',
    gradientClass: 'bg-gradient-to-br from-[#5C0117] via-[#8C0223] to-[#B91C1C]',
    dotColor: 'bg-[#8C0223]',
    progressBar: 'bg-[#8C0223]',
    accentText: 'text-[#8C0223]',
    badgeBg: 'bg-[#FCE8EC]',
    badgeBorder: 'border-[#F5B7C2]',
    buttonBg: 'bg-[#8C0223]',
  },
};

export const FestivalOverviewPage: React.FC = () => {
  const { cityId = 'gent' } = useParams<{ cityId?: string }>();
  const navigate = useNavigate();
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const { env: mollieEnv } = useEnvironment();
  const { items: liveCatalogItems, stats: liveCatalogStats } = useLiveCatalog(cityId);
  const fetchIdRef = React.useRef(0);

  const theme = CITY_THEMES[cityId] || CITY_THEMES.denhaag;

  const activeFestival = useMemo(() => {
    return INITIAL_FESTIVALS.find((f: any) => f.id === cityId) || INITIAL_FESTIVALS[0];
  }, [cityId]);

  const fetchOrders = async (targetEnv?: 'test' | 'live', isRetry = false) => {
    const reqId = ++fetchIdRef.current;
    setIsLoading(true);
    const activeEnv = targetEnv || mollieEnv;
    try {
      const res = await fetch(`/api/admin/orders?festivalId=${cityId}&env=${activeEnv}`);
      if (reqId !== fetchIdRef.current) return;
      if (res.ok) {
        const data = await res.json();
        if (reqId !== fetchIdRef.current) return;
        if (data.success && Array.isArray(data.orders)) {
          setOrders(data.orders);
        }
      } else if (!isRetry) {
        setTimeout(() => fetchOrders(activeEnv, true), 1500);
        return;
      }
    } catch (err) {
      if (reqId !== fetchIdRef.current) return;
      console.error('Fout bij ophalen van orders:', err);
      if (!isRetry) {
        setTimeout(() => fetchOrders(activeEnv, true), 1500);
        return;
      }
    } finally {
      if (reqId === fetchIdRef.current) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchOrders(mollieEnv);
  }, [cityId, mollieEnv]);

  // Real paid orders for this festival
  const paidOrders = useMemo(() => {
    return orders.filter((o) => o.status === 'paid');
  }, [orders]);

  const totalRevenueCents = useMemo(() => {
    return paidOrders.reduce((acc, o) => acc + getOrderNetCents(o), 0);
  }, [paidOrders]);

  const totalRefundedCents = useMemo(() => {
    return paidOrders.reduce((acc, o) => acc + (o.refundedCents || 0) + (o.chargebackCents || 0), 0);
  }, [paidOrders]);

  const totalTicketsSold = useMemo(() => {
    return paidOrders.reduce((acc, o) => {
      if (!Array.isArray(o.tickets) || o.tickets.length === 0) return acc + 1;
      const activeCount = o.tickets.filter((t: any) => t.status !== 'cancelled' && t.status !== 'swapped').length;
      return acc + activeCount;
    }, 0);
  }, [paidOrders]);

  const liveCityCap = (liveCatalogStats as any)?.[cityId]?.totalCapacity;
  const totalMax = liveCityCap && liveCityCap > 0 ? liveCityCap : activeFestival.ticketsTotal;
  const soldPct = totalMax > 0 ? ((totalTicketsSold / totalMax) * 100).toFixed(1) : '0.0';
  const totalOrdersCount = paidOrders.length;
  const averageOrderValueCents = totalOrdersCount > 0 ? Math.round(totalRevenueCents / totalOrdersCount) : 0;

  // Real capacity calculation for sessions directly from live Leadfabriek CRM catalog (1-on-1 match)
  const sessions = useMemo<SessionCapacity[]>(() => {
    const liveEntreeItems = (liveCatalogItems || []).filter(
      (ci: any) => ci.category === 'entree' && !ci.isHidden && ci.statusBadge !== 'hidden'
    );

    const sourceSessions: Array<{ id: string; city: any; name: string; day: string; time: string; max: number; isSoldOut?: boolean }> =
      liveEntreeItems.length > 0
        ? liveEntreeItems.map((ci: any) => ({
            id: ci.id,
            city: cityId,
            name: ci.title || 'Entree Sessie',
            day: ci.dateStr || 'Datum volgt',
            time: (ci.timeStr || '').replace(/\s*uur\s*$/i, '').trim() || '13:00 - 17:00',
            max: Number(ci.capacity) || 550,
            isSoldOut: Boolean(ci.isSoldOut),
          }))
        : INITIAL_SESSIONS.filter((s: any) => s.city === cityId).map((s: any) => ({
            ...s,
            time: String(s.time || '').replace(/\s*uur\s*$/i, '').trim(),
          }));

    sourceSessions.sort((a, b) => {
      const aStr = `${a.day} ${a.name}`.toLowerCase();
      const bStr = `${b.day} ${b.name}`.toLowerCase();
      const da = aStr.includes('vrijdag') ? 1 : aStr.includes('zaterdag') ? 2 : aStr.includes('zondag') ? 3 : 9;
      const db = bStr.includes('vrijdag') ? 1 : bStr.includes('zaterdag') ? 2 : bStr.includes('zondag') ? 3 : 9;
      if (da !== db) return da - db;
      const aVip = aStr.includes('vip') ? 0 : 1;
      const bVip = bStr.includes('vip') ? 0 : 1;
      if (aVip !== bVip) return aVip - bVip;
      return a.time.localeCompare(b.time);
    });

    return sourceSessions.map((session) => {
      const sName = session.name.toLowerCase();
      const isVip = sName.includes('vip');
      const isVrAvond = sName.includes('vrijdag') && sName.includes('avond');
      const isZaMiddag = sName.includes('zaterdag') && sName.includes('middag');
      const isZaAvond = sName.includes('zaterdag') && sName.includes('avond');
      const isZoMiddag = sName.includes('zondag');

      let soldCount = 0;
      paidOrders.forEach((o) => {
        if (Array.isArray(o.tickets)) {
          o.tickets.forEach((t: any) => {
            if (t.status === 'cancelled' || t.status === 'swapped') return;
            // 1. Primary exact match by GHL ticketTypeId
            if (t.ticketTypeId && session.id && t.ticketTypeId === session.id) {
              soldCount++;
              return;
            }
            const ts = (t.session || '').toLowerCase();
            if (!ts || ts.includes('masterclass') || ts.includes('botteling') || ts.includes('munt') || ts.includes('glencairn') || ts.includes('tram') || ts.includes('boot') || ts.includes('rondleiding') || ts.includes('warehouse') || ts.includes('trail') || ts.includes('vaten') || ts.includes('workshop')) {
              return;
            }
            if (
              (isVip && ts.includes('vip')) ||
              (isVrAvond && ts.includes('vrijdag') && !ts.includes('vip')) ||
              (isZaMiddag && (ts.includes('zaterdag') || ts.includes('16 januari')) && ts.includes('middag')) ||
              (isZaAvond && (ts.includes('zaterdag') || ts.includes('16 januari')) && ts.includes('avond')) ||
              (isZoMiddag && ts.includes('zondag')) ||
              ts.includes(sName.replace(' sessie', '').replace('entree ', ''))
            ) {
              soldCount++;
            }
          });
        }
      });
      return {
        ...session,
        sold: soldCount,
        reserved: 0,
        isSoldOut: Boolean(session.isSoldOut) || (session.max > 0 && soldCount >= session.max),
      };
    });
  }, [cityId, paidOrders, liveCatalogItems]);

  const isPrelaunch = false;

  return (
    <div className="space-y-6 sm:space-y-8 font-sans">
      {/* 1. Header Hero Banner */}
      <div className={`${theme.gradientClass} border-2 border-[#1D1C1A] rounded-lg p-5 sm:p-6 shadow-[4px_4px_0px_rgba(29,28,26,0.9)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-white`}>
        <div>
          <h1 className="text-xl sm:text-3xl font-extrabold text-white tracking-tight drop-shadow-sm">
            {activeFestival.name}
          </h1>
          <p className="text-xs sm:text-sm text-[#FAF7F2]/90 mt-1 font-medium">
            {activeFestival.location} · {activeFestival.dates}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <MollieEnvToggle />

          <button
            onClick={() => fetchOrders(mollieEnv)}
            disabled={isLoading}
            className="p-2 rounded border-2 border-[#1D1C1A] bg-[#FCFAF7] hover:bg-white text-[#1D1C1A] shadow-[2px_2px_0px_rgba(29,28,26,0.9)] cursor-pointer disabled:opacity-50 transition-all active:translate-y-0.5"
            title="Ververs gegevens"
          >
            <RefreshCw className={`w-4 h-4 text-[#1D1C1A] ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Pre-launch notification banner for Den Haag & Amsterdam */}
      {isPrelaunch && (
        <div className="bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg p-4 shadow-[3px_3px_0px_rgba(29,28,26,0.9)] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded bg-[#caac8e] border border-[#1D1C1A] flex items-center justify-center font-bold text-sm text-[#1D1C1A] shrink-0">
              ℹ
            </div>
            <div>
              <div className="text-xs font-extrabold text-[#1D1C1A]">
                Verkoopstatus: In voorbereiding
              </div>
              <div className="text-xs text-[#4c5752] font-medium mt-0.5">
                Voor {activeFestival.name} zijn nog geen tickets te koop aangeboden. Zodra het gezamenlijke Mollie account wordt geactiveerd, start de verkoop.
              </div>
            </div>
          </div>
          <Link
            to={`/admin/festival/${cityId}/inventory`}
            className="btn-letterpress-gold px-3 py-1.5 rounded text-xs font-bold shrink-0 hidden sm:inline-block"
          >
            Zaalcapaciteit inrichten
          </Link>
        </div>
      )}

      {/* 2. TOP 4 FINANCIËLE & VERKOOP KPI'S */}
      <div>
        <div className="flex items-center justify-between mb-2.5 sm:mb-3">
          <h2 className="text-sm font-extrabold text-[#1D1C1A] flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${theme.dotColor}`}></span>
            Kerncijfers
          </h2>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          {/* KPI 1: Omzet */}
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded p-3.5 sm:p-5 shadow-[3px_3px_0px_rgba(29,28,26,0.9)]">
            <div className="flex items-center justify-between text-[#4c5752] mb-1">
              <span className="text-xs font-bold truncate">
                Netto omzet
              </span>
              <div className={`w-6 h-6 rounded ${theme.badgeBg} ${theme.accentText} flex items-center justify-center font-bold text-xs border ${theme.badgeBorder}`}>
                €
              </div>
            </div>
            <div className={`text-base sm:text-2xl lg:text-3xl font-extrabold ${theme.accentText} tracking-tight leading-tight break-words`}>
              € {(totalRevenueCents / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className="mt-1 text-xs font-medium text-[#4c5752] truncate">
              {isPrelaunch
                ? 'Kaartverkoop opent binnenkort'
                : `${paidOrders.length} transacties${
                    totalRefundedCents > 0
                      ? ` · € ${(totalRefundedCents / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} retour`
                      : ''
                  }`}
            </div>
          </div>

          {/* KPI 2: Tickets Verkocht */}
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded p-3.5 sm:p-5 shadow-[3px_3px_0px_rgba(29,28,26,0.9)]">
            <div className="flex items-center justify-between text-[#4c5752] mb-1">
              <span className="text-xs font-bold truncate">
                Tickets verkocht
              </span>
              <div className={`w-6 h-6 rounded ${theme.badgeBg} ${theme.accentText} flex items-center justify-center font-bold text-xs border ${theme.badgeBorder}`}>
                <Ticket className={`w-3.5 h-3.5 ${theme.accentText}`} />
              </div>
            </div>
            <div className="text-lg sm:text-2xl lg:text-3xl font-extrabold text-[#1D1C1A] tracking-tight">
              {totalTicketsSold.toLocaleString('nl-NL')}{' '}
              <span className="text-xs sm:text-sm font-semibold text-[#4c5752]">
                / {totalMax.toLocaleString('nl-NL')}
              </span>
            </div>
            <div className="w-full bg-[#c1d4ce] h-2 rounded-full mt-2 overflow-hidden">
              <div
                className={`${theme.progressBar} h-full rounded-full transition-all duration-500`}
                style={{ width: `${Math.min(100, Math.max(totalTicketsSold > 0 ? 1 : 0, parseFloat(soldPct)))}%` }}
              ></div>
            </div>
            <div className="mt-1 text-xs font-medium text-[#4c5752] text-right">
              {soldPct}% bezet
            </div>
          </div>

          {/* KPI 3: Aantal Bestellingen */}
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded p-3.5 sm:p-5 shadow-[3px_3px_0px_rgba(29,28,26,0.9)]">
            <div className="flex items-center justify-between text-[#4c5752] mb-1">
              <span className="text-xs font-bold truncate">
                Bestellingen
              </span>
              <div className={`w-6 h-6 rounded ${theme.badgeBg} ${theme.accentText} flex items-center justify-center font-bold text-xs border ${theme.badgeBorder}`}>
                <ShoppingBag className={`w-3.5 h-3.5 ${theme.accentText}`} />
              </div>
            </div>
            <div className="text-lg sm:text-2xl lg:text-3xl font-extrabold text-[#1D1C1A] tracking-tight">
              {totalOrdersCount}{' '}
              <span className="text-xs sm:text-sm font-semibold text-[#4c5752]">betaald</span>
            </div>
            <div className="mt-1 text-xs font-medium text-[#4c5752] truncate">
              {paidOrders[0]?.orderNumber ? `Laatste: ${paidOrders[0].orderNumber}` : 'Geen actieve bestellingen'}
            </div>
          </div>

          {/* KPI 4: Gemiddelde Orderwaarde (AOV) */}
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded p-3.5 sm:p-5 shadow-[3px_3px_0px_rgba(29,28,26,0.9)]">
            <div className="flex items-center justify-between text-[#4c5752] mb-1">
              <span className="text-xs font-bold truncate">
                Gem. bestelling
              </span>
              <div className="w-6 h-6 rounded bg-[#caac8e] text-[#1D1C1A] flex items-center justify-center font-bold text-xs border border-[#1D1C1A]">
                <CreditCard className="w-3.5 h-3.5 text-[#1D1C1A]" />
              </div>
            </div>
            <div className="text-lg sm:text-2xl lg:text-3xl font-extrabold text-[#1D1C1A] tracking-tight">
              € {(averageOrderValueCents / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className="mt-1 text-xs font-medium text-[#4c5752]">
              Per bestelling
            </div>
          </div>
        </div>
      </div>

      {/* 2B. PAGINABREDE VERKOOPGRAFIEK: DIT JAAR T.O.V. VORIG JAAR */}
      <SalesYoYChartCard
        cityId={cityId}
        festivalName={activeFestival.name}
        mollieEnv={mollieEnv}
        paidOrders={paidOrders}
      />

      {/* 3. DE SESSIE-THERMOMETER: Voortgang per Dagdeel */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-extrabold text-[#1D1C1A] flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${theme.dotColor}`}></span>
            Bezetting per sessie
          </h2>

          <Link
            to={`/admin/festival/${cityId}/inventory`}
            className={`text-xs font-bold ${theme.accentText} hover:underline flex items-center gap-1 shrink-0`}
          >
            <span>Zaalcapaciteit beheren</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
          {sessions.map((session) => {
            const pct = Math.min(100, Math.round((session.sold / session.max) * 100));
            const remaining = Math.max(0, session.max - session.sold);
            const isFull = session.isSoldOut || remaining === 0;

            return (
              <div
                key={session.id}
                className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-4 shadow-[3px_3px_0px_rgba(29,28,26,0.9)] flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold text-[#4c5752] bg-[#FAF7F2] border border-[#c1d4ce] px-2 py-0.5 rounded">
                      {session.day}
                    </span>
                    {isFull ? (
                      <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-300">
                        Uitverkocht
                      </span>
                    ) : (
                      <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${theme.badgeBg} ${theme.accentText} border ${theme.badgeBorder}`}>
                        {remaining} vrij
                      </span>
                    )}
                  </div>

                  <h3 className="font-extrabold text-base text-[#1D1C1A] tracking-tight">
                    {session.name}
                  </h3>
                  <div className="flex items-center gap-1 text-xs text-[#4c5752] font-semibold mb-3">
                    <Clock className={`w-3.5 h-3.5 ${theme.accentText}`} />
                    <span>{session.time.toLowerCase().includes('uur') ? session.time : `${session.time} uur`}</span>
                  </div>

                  {/* Progress Meter */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="text-[#4c5752]">Verkocht:</span>
                      <span className="text-[#1D1C1A]">
                        <strong>{session.sold.toLocaleString('nl-NL')}</strong> / {session.max.toLocaleString('nl-NL')} ({pct}%)
                      </span>
                    </div>
                    <div className="w-full bg-[#c1d4ce] h-2 rounded-full overflow-hidden">
                      <div
                        className={`${theme.progressBar} h-full rounded-full transition-all duration-300`}
                        style={{ width: `${Math.min(100, Math.max(session.sold > 0 ? 1 : 0, pct))}%` }}
                      ></div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. RECENTE BESTELLINGEN */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-extrabold text-[#1D1C1A] flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${theme.dotColor}`}></span>
            Recente bestellingen
          </h2>
          <Link
            to={`/admin/festival/${cityId}/orders`}
            className={`text-xs font-bold ${theme.accentText} hover:underline flex items-center gap-1`}
          >
            <span>Alle bestellingen</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {orders.length === 0 ? (
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-8 text-center shadow-[3px_3px_0px_rgba(29,28,26,0.9)]">
            <div className={`w-10 h-10 rounded-full ${theme.badgeBg} ${theme.accentText} flex items-center justify-center mx-auto mb-2 border ${theme.badgeBorder}`}>
              <Receipt className="w-5 h-5" />
            </div>
            <div className="font-extrabold text-sm text-[#1D1C1A]">
              Nog geen bestellingen
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Order Cards (< md) */}
            <div className="block md:hidden space-y-2.5">
              {orders.slice(0, 8).map((order) => {
                const ticketCount = (() => {
                  const tCount = order.tickets ? order.tickets.length : 0;
                  const summaryCount = order.itemsSummary
                    ? order.itemsSummary.split(',').reduce((sum: number, p: string) => {
                        const m = p.match(/(\d+)x/i);
                        return sum + (m ? parseInt(m[1], 10) : 1);
                      }, 0)
                    : 0;
                  const itemsCount = Array.isArray(order.items)
                    ? order.items.reduce((sum: number, it: any) => sum + (Number(it.quantity || it.qty) || 1), 0)
                    : 0;
                  return Math.max(tCount, summaryCount, itemsCount, 1);
                })();

                return (
                  <div
                    key={order.id}
                    onClick={() => setSelectedOrder(order)}
                    className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-3.5 shadow-[3px_3px_0px_rgba(29,28,26,0.9)] space-y-2 active:bg-[#FAF7F2] cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className={`font-sans tabular-nums font-extrabold text-xs ${theme.accentText}`}>
                        {order.orderNumber}
                      </span>
                      {order.status === 'paid' ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
                          <CheckCircle2 className="w-3 h-3" /> Betaald
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300">
                          In afwachting
                        </span>
                      )}
                    </div>
                    <div className="font-bold text-sm text-[#1D1C1A] break-words">
                      {order.customerName}
                    </div>
                    <div className="pt-2 border-t border-[#c1d4ce] flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-sm text-[#1D1C1A]">
                          € {(getOrderNetCents(order) / 100).toFixed(2).replace('.', ',')}
                        </span>
                        <span className="font-extrabold text-[11px] bg-[#FAF7F2] border border-[#c1d4ce] px-2 py-0.5 rounded text-[#1D1C1A]">
                          {ticketCount} {ticketCount === 1 ? 'ticket' : 'tickets'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedOrder(order);
                        }}
                        className="btn-letterpress-gold px-3 py-1.5 rounded text-xs font-bold cursor-pointer"
                      >
                        Details
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Orders Table (>= md) */}
            <div className="hidden md:block bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg shadow-[3px_3px_0px_rgba(29,28,26,0.9)] overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FAF7F2] border-b-2 border-[#1D1C1A] text-[#4c5752] font-bold">
                    <th className="py-2.5 px-3">Order</th>
                    <th className="py-2.5 px-3">Klant</th>
                    <th className="py-2.5 px-3 text-center">Tickets</th>
                    <th className="py-2.5 px-3">Bedrag</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Actie</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#c1d4ce]">
                  {orders.slice(0, 8).map((order) => {
                    const ticketCount = (() => {
                      const tCount = order.tickets ? order.tickets.length : 0;
                      const summaryCount = order.itemsSummary
                        ? order.itemsSummary.split(',').reduce((sum: number, p: string) => {
                            const m = p.match(/(\d+)x/i);
                            return sum + (m ? parseInt(m[1], 10) : 1);
                          }, 0)
                        : 0;
                      const itemsCount = Array.isArray(order.items)
                        ? order.items.reduce((sum: number, it: any) => sum + (Number(it.quantity || it.qty) || 1), 0)
                        : 0;
                      return Math.max(tCount, summaryCount, itemsCount, 1);
                    })();

                    return (
                    <tr
                      key={order.id}
                      className="hover:bg-[#FAF7F2] transition-colors cursor-pointer"
                      onClick={() => setSelectedOrder(order)}
                    >
                      <td className={`py-2.5 px-3 font-sans tabular-nums font-extrabold ${theme.accentText}`}>
                        {order.orderNumber}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-[#1D1C1A]">
                        {order.customerName}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span className="font-extrabold text-xs bg-[#FAF7F2] border border-[#c1d4ce] px-2.5 py-0.5 rounded text-[#1D1C1A]">
                          {ticketCount}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-extrabold text-[#1D1C1A]">
                        € {(getOrderNetCents(order) / 100).toFixed(2).replace('.', ',')}
                      </td>
                      <td className="py-2.5 px-3">
                        {order.status === 'paid' ? (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
                            <CheckCircle2 className="w-3 h-3" /> Betaald
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300">
                            In afwachting
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedOrder(order);
                          }}
                          className="btn-letterpress-gold px-2.5 py-0.5 rounded text-xs font-bold cursor-pointer"
                        >
                          Details
                        </button>
                      </td>
                    </tr>
                  );
                })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Order Detail Drawer */}
      <OrderDetailDrawer
        order={selectedOrder}
        cityId={cityId}
        onClose={() => setSelectedOrder(null)}
      />
    </div>
  );
};
