import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Ticket,
  ShoppingBag,
  CreditCard,
  Receipt,
  Calendar,
  MapPin,
  ChevronRight,
  ArrowRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  Building2,
} from 'lucide-react';
import { Order, getOrderNetCents } from '../data/mockData';
import { OrderDetailDrawer } from '../components/OrderDetailDrawer';
import { useLiveCatalog } from '../data/festivalCatalog';
import { useEnvironment } from '../context/EnvironmentContext';
import { MollieEnvToggle } from '../components/MollieEnvToggle';

interface AdminDashboardPageProps {
  selectedCity: string;
  onCityChange: (city: string) => void;
}

interface MollieStatus {
  activeMode: 'test' | 'live';
  hasLiveKey: boolean;
  hasTestKey: boolean;
}

const CITY_THEMES: Record<string, {
  primary: string;
  gradientClass: string;
  progressBar: string;
}> = {
  gent: {
    primary: '#1E3A8A',
    gradientClass: 'bg-gradient-to-br from-[#172554] via-[#1E3A8A] to-[#1D4ED8]',
    progressBar: 'bg-[#1E3A8A]',
  },
  denhaag: {
    primary: '#006448',
    gradientClass: 'bg-gradient-to-br from-[#003B2A] via-[#006448] to-[#047857]',
    progressBar: 'bg-[#006448]',
  },
  amsterdam: {
    primary: '#8C0223',
    gradientClass: 'bg-gradient-to-br from-[#5C0117] via-[#8C0223] to-[#B91C1C]',
    progressBar: 'bg-[#8C0223]',
  },
};

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({
  selectedCity,
  onCityChange,
}) => {
  const navigate = useNavigate();
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSyncingMollie, setIsSyncingMollie] = useState<boolean>(false);
  const { env: mollieEnv, setEnv: setMollieEnv } = useEnvironment();
  const [mollieStatus, setMollieStatus] = useState<MollieStatus | null>(null);

  // Live GoHighLevel Custom Objects Catalogus & Zaalcapaciteiten
  const { stats: ghlStats, loading: ghlLoading, refresh: refreshGhlCatalog } = useLiveCatalog('all');

  // Fetch real orders from API based on active environment (test vs live)
  const fetchIdRef = React.useRef(0);
  const fetchOrders = async (env: 'test' | 'live', isRetry = false) => {
    const reqId = ++fetchIdRef.current;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/admin/orders?env=${env}`);
      if (reqId !== fetchIdRef.current) return;
      if (res.ok) {
        const data = await res.json();
        if (reqId !== fetchIdRef.current) return;
        if (data.success && Array.isArray(data.orders)) {
          setOrders(data.orders);
        }
      } else if (!isRetry) {
        setTimeout(() => fetchOrders(env, true), 1500);
        return;
      }
    } catch (err) {
      if (reqId !== fetchIdRef.current) return;
      console.error('Fout bij ophalen van orders:', err);
      if (!isRetry) {
        setTimeout(() => fetchOrders(env, true), 1500);
        return;
      }
    } finally {
      if (reqId === fetchIdRef.current) {
        setIsLoading(false);
      }
    }
  };

  // Fetch Mollie credentials status
  const fetchMollieStatus = async () => {
    try {
      const res = await fetch('/api/admin/mollie/status');
      const data = await res.json();
      if (data.success) {
        setMollieStatus(data);
      }
    } catch (err) {
      console.error('Fout bij ophalen Mollie status:', err);
    }
  };

  const handleSyncMollie = async () => {
    if (isSyncingMollie) return;
    setIsSyncingMollie(true);
    try {
      await fetch('/api/admin/sync-mollie', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ city: selectedCity, env: mollieEnv }),
      });
      await fetchOrders(mollieEnv);
    } catch (err) {
      console.error('Fout bij Mollie synchronisatie:', err);
    } finally {
      setIsSyncingMollie(false);
    }
  };

  useEffect(() => {
    fetchOrders(mollieEnv);
    fetchMollieStatus();
  }, [mollieEnv]);

  // Filter orders based on active city selector
  const displayedOrders = useMemo(() => {
    if (selectedCity === 'all') return orders;
    return orders.filter((o) => o.city === selectedCity);
  }, [orders, selectedCity]);

  // Aggregated KPIs from real paid orders
  const paidOrders = useMemo(() => {
    return displayedOrders.filter((o) => o.status === 'paid');
  }, [displayedOrders]);

  const totalRevenueCents = useMemo(() => {
    return paidOrders.reduce((acc, o) => acc + getOrderNetCents(o), 0);
  }, [paidOrders]);

  const totalRefundedCents = useMemo(() => {
    return paidOrders.reduce((acc, o) => acc + (o.refundedCents || 0) + (o.chargebackCents || 0), 0);
  }, [paidOrders]);

  const countActiveTickets = (o: Order) => {
    if (!Array.isArray(o.tickets) || o.tickets.length === 0) return 1;
    return o.tickets.filter((t: any) => t.status !== 'cancelled' && t.status !== 'swapped').length;
  };

  const totalTicketsSold = useMemo(() => {
    return paidOrders.reduce((acc, o) => acc + countActiveTickets(o), 0);
  }, [paidOrders]);

  const totalOrdersCount = paidOrders.length;

  const averageOrderValueCents = useMemo(() => {
    return totalOrdersCount > 0 ? Math.round(totalRevenueCents / totalOrdersCount) : 0;
  }, [totalRevenueCents, totalOrdersCount]);

  // Festival specific real metrics
  const festivalsData = useMemo(() => {
    // Gent: Connected with Mollie
    const gentPaid = orders.filter((o) => o.city === 'gent' && o.status === 'paid');
    const gentRevCents = gentPaid.reduce((acc, o) => acc + getOrderNetCents(o), 0);
    const gentTickets = gentPaid.reduce((acc, o) => acc + countActiveTickets(o), 0);
    const gentTotal = ghlStats?.gent?.totalCapacity || 2475;
    const gentPct = ((gentTickets / gentTotal) * 100).toFixed(1);

    // Den Haag: Connected with Mollie
    const dhPaid = orders.filter((o) => o.city === 'denhaag' && o.status === 'paid');
    const dhRevCents = dhPaid.reduce((acc, o) => acc + getOrderNetCents(o), 0);
    const dhTickets = dhPaid.reduce((acc, o) => acc + countActiveTickets(o), 0);
    const dhTotal = ghlStats?.denhaag?.totalCapacity || 7840;
    const dhPct = ((dhTickets / dhTotal) * 100).toFixed(1);

    // Amsterdam: Connected with Mollie
    const amsPaid = orders.filter((o) => o.city === 'amsterdam' && o.status === 'paid');
    const amsRevCents = amsPaid.reduce((acc, o) => acc + getOrderNetCents(o), 0);
    const amsTickets = amsPaid.reduce((acc, o) => acc + countActiveTickets(o), 0);
    const amsTotal = ghlStats?.amsterdam?.totalCapacity || 1320;
    const amsPct = ((amsTickets / amsTotal) * 100).toFixed(1);

    return [
      {
        id: 'gent',
        name: 'Gents Whisky Festival',
        edition: '26e Editie',
        location: 'De Oude Vismijn Gent',
        dates: '1 en 2 Okt 2027',
        isLive: true,
        accountInfo: 'Eigen Mollie Account (Gent)',
        statusLabel: mollieEnv === 'live' ? 'Mollie Live Actief' : 'Mollie Testmodus',
        statusType: mollieEnv === 'live' ? 'live' : 'test',
        revenueCents: gentRevCents,
        ticketsSold: gentTickets,
        ticketsTotal: gentTotal,
        pct: gentPct,
        vipNote: 'Vroegboeking actief',
        ticketTypesCount: ghlStats?.gent?.ticketTypesCount || 16,
      },
      {
        id: 'denhaag',
        name: 'International Whisky Festival Den Haag',
        edition: '26e Editie',
        location: 'Grote Kerk Den Haag',
        dates: '12, 13 en 14 Nov 2027',
        isLive: true,
        accountInfo: 'Highland Consultancy B.V. (NL)',
        statusLabel: mollieEnv === 'live' ? 'Mollie Live Actief' : 'Mollie Testmodus',
        statusType: mollieEnv === 'live' ? 'live' : 'test',
        revenueCents: dhRevCents,
        ticketsSold: dhTickets,
        ticketsTotal: dhTotal,
        pct: dhPct,
        vipNote: 'Verkoop actief',
        ticketTypesCount: ghlStats?.denhaag?.ticketTypesCount || 118,
      },
      {
        id: 'amsterdam',
        name: 'Amsterdam Whisky Festival',
        edition: 'Editie 2027',
        location: 'De Hallen Amsterdam',
        dates: 'Zaterdag 16 Jan 2027',
        isLive: true,
        accountInfo: 'Highland Consultancy B.V. (NL)',
        statusLabel: mollieEnv === 'live' ? 'Mollie Live Actief' : 'Mollie Testmodus',
        statusType: mollieEnv === 'live' ? 'live' : 'test',
        revenueCents: amsRevCents,
        ticketsSold: amsTickets,
        ticketsTotal: amsTotal,
        pct: amsPct,
        vipNote: 'Verkoop actief',
        ticketTypesCount: ghlStats?.amsterdam?.ticketTypesCount || 8,
      },
    ];
  }, [orders, mollieEnv, ghlStats]);

  const displayedFestivals = useMemo(() => {
    if (selectedCity === 'all') return festivalsData;
    return festivalsData.filter((f) => f.id === selectedCity);
  }, [festivalsData, selectedCity]);

  // Overall max tickets across displayed festivals
  const totalTicketsMax = useMemo(() => {
    return displayedFestivals.reduce((acc, f) => acc + f.ticketsTotal, 0);
  }, [displayedFestivals]);

  const soldPercentage = totalTicketsMax > 0 
    ? ((totalTicketsSold / totalTicketsMax) * 100).toFixed(1) 
    : '0.0';

  return (
    <div className="space-y-6 sm:space-y-8 font-sans">
      {/* 1. Header & Live Mode Switcher */}
      <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-4 sm:p-6 shadow-[4px_4px_0px_rgba(29,28,26,0.9)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-3xl font-extrabold text-[#1D1C1A] tracking-tight">
            3-Steden Festival Cockpit
          </h1>
          <p className="text-xs sm:text-sm text-[#4c5752] mt-0.5 font-medium">
            Centraal inzicht in omzet, zaalcapaciteit en tickets.
          </p>
        </div>

        {/* Controls: Mollie Test/Live & Leadfabriek CRM Sync */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2.5 shrink-0 flex-wrap">
          {/* Leadfabriek CRM Catalogus Sync Knop */}
          <button
            type="button"
            onClick={() => refreshGhlCatalog()}
            disabled={ghlLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-[#1D1C1A] bg-[#FCFAF7] hover:bg-[#d8e7e2] text-[#1D1C1A] shadow-[2px_2px_0px_rgba(29,28,26,0.9)] cursor-pointer text-xs font-bold transition-all disabled:opacity-50"
            title="Herlaad live tickets en zaalcapaciteiten direct uit het Leadfabriek CRM"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#006448] ${ghlLoading ? 'animate-spin' : ''}`} />
            <span>{ghlLoading ? 'CRM laden...' : 'Leadfabriek CRM Sync'}</span>
          </button>

          {/* Mollie Directe Pariteit Sync Knop */}
          <button
            type="button"
            onClick={handleSyncMollie}
            disabled={isSyncingMollie}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-[#1D1C1A] bg-[#FCFAF7] hover:bg-[#d8e7e2] text-[#1D1C1A] shadow-[2px_2px_0px_rgba(29,28,26,0.9)] cursor-pointer text-xs font-bold transition-all disabled:opacity-50"
            title="Synchroniseer directe betalingen en terugbetalingen met Mollie"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#006448] ${isSyncingMollie ? 'animate-spin' : ''}`} />
            <span>{isSyncingMollie ? 'Mollie sync...' : 'Mollie Sync'}</span>
          </button>

          <MollieEnvToggle />

          <button
            onClick={() => fetchOrders(mollieEnv)}
            disabled={isLoading}
            className="p-2 rounded-lg border-2 border-[#1D1C1A] bg-[#FAF7F2] text-[#1D1C1A] hover:bg-[#d8e7e2] shadow-[2px_2px_0px_rgba(29,28,26,0.8)] cursor-pointer disabled:opacity-50"
            title="Ververs live gegevens"
          >
            <RefreshCw className={`w-4 h-4 text-[#006448] ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 2. FINANCIEEL OVERZICHT (4 kolommen met echte Mollie data) */}
      <div>
        <div className="flex items-center justify-between mb-2.5 sm:mb-3">
          <h2 className="text-sm font-extrabold text-[#1D1C1A] flex items-center gap-1.5 sm:gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#006448]"></span>
            Financieel overzicht{' '}
            <span className="text-[#4c5752] font-semibold">
              {selectedCity === 'all' ? '(Alle steden)' : `(${displayedFestivals[0]?.name})`}
            </span>
          </h2>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          {/* KPI 1: Totale Omzet */}
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded p-3.5 sm:p-5 shadow-[3px_3px_0px_rgba(29,28,26,0.9)] sm:shadow-[4px_4px_0px_rgba(29,28,26,0.9)]">
            <div className="flex items-center justify-between text-[#4c5752] mb-1">
              <span className="text-xs font-bold truncate">
                Netto omzet
              </span>
              <div className="w-6 h-6 sm:w-7 sm:h-7 rounded bg-[#d8e7e2] text-[#006448] flex items-center justify-center font-bold text-xs border border-[#8ba198]">
                €
              </div>
            </div>
            <div className="text-base sm:text-2xl lg:text-3xl font-extrabold text-[#006448] tracking-tight leading-tight break-words">
              € {(totalRevenueCents / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className="mt-1 sm:mt-2 text-xs font-medium text-[#4c5752] truncate">
              {paidOrders.length} transacties
              {totalRefundedCents > 0
                ? ` · € ${(totalRefundedCents / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} retour`
                : ''}
            </div>
          </div>

          {/* KPI 2: Tickets Verkocht */}
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded p-3.5 sm:p-5 shadow-[3px_3px_0px_rgba(29,28,26,0.9)] sm:shadow-[4px_4px_0px_rgba(29,28,26,0.9)]">
            <div className="flex items-center justify-between text-[#4c5752] mb-1">
              <span className="text-xs font-bold truncate">
                Tickets verkocht
              </span>
              <div className="w-6 h-6 sm:w-7 sm:h-7 rounded bg-[#d8e7e2] text-[#006448] flex items-center justify-center font-bold text-xs border border-[#8ba198]">
                <Ticket className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#006448]" />
              </div>
            </div>
            <div className="text-lg sm:text-2xl lg:text-3xl font-extrabold text-[#1D1C1A] tracking-tight">
              {totalTicketsSold.toLocaleString('nl-NL')}{' '}
              <span className="text-xs sm:text-sm font-semibold text-[#4c5752]">/ {totalTicketsMax.toLocaleString('nl-NL')}</span>
            </div>
            {/* Progress Bar */}
            <div className="w-full bg-[#c1d4ce] h-1.5 sm:h-2 rounded-full mt-1.5 sm:mt-2 overflow-hidden">
              <div
                className="bg-[#006448] h-full rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(0.5, parseFloat(soldPercentage)))}%` }}
              ></div>
            </div>
            <div className="mt-1 text-xs font-medium text-[#4c5752] text-right">
              {soldPercentage}% bezet
            </div>
          </div>

          {/* KPI 3: Actieve Bestellingen */}
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded p-3.5 sm:p-5 shadow-[3px_3px_0px_rgba(29,28,26,0.9)] sm:shadow-[4px_4px_0px_rgba(29,28,26,0.9)]">
            <div className="flex items-center justify-between text-[#4c5752] mb-1">
              <span className="text-xs font-bold truncate">
                Bestellingen
              </span>
              <div className="w-6 h-6 sm:w-7 sm:h-7 rounded bg-[#d8e7e2] text-[#006448] flex items-center justify-center font-bold text-xs border border-[#8ba198]">
                <ShoppingBag className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#006448]" />
              </div>
            </div>
            <div className="text-lg sm:text-2xl lg:text-3xl font-extrabold text-[#1D1C1A] tracking-tight">
              {totalOrdersCount}{' '}
              <span className="text-xs sm:text-sm font-semibold text-[#4c5752]">betaald</span>
            </div>
            <div className="mt-1 sm:mt-2 text-xs font-medium text-[#4c5752] truncate">
              {paidOrders[0]?.orderNumber ? (
                <>Laatste: <span className="font-bold text-[#006448]">{paidOrders[0].orderNumber}</span></>
              ) : (
                'Geen actieve bestellingen'
              )}
            </div>
          </div>

          {/* KPI 4: Gemiddelde Orderwaarde (AOV) */}
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded p-3.5 sm:p-5 shadow-[3px_3px_0px_rgba(29,28,26,0.9)] sm:shadow-[4px_4px_0px_rgba(29,28,26,0.9)]">
            <div className="flex items-center justify-between text-[#4c5752] mb-1">
              <span className="text-xs font-bold truncate">
                Gem. bestelling
              </span>
              <div className="w-6 h-6 sm:w-7 sm:h-7 rounded bg-[#caac8e] text-[#1D1C1A] flex items-center justify-center font-bold text-xs border border-[#1D1C1A]">
                <CreditCard className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#1D1C1A]" />
              </div>
            </div>
            <div className="text-lg sm:text-2xl lg:text-3xl font-extrabold text-[#1D1C1A] tracking-tight">
              € {(averageOrderValueCents / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className="mt-1 sm:mt-2 text-xs font-medium text-[#4c5752] truncate">
              Per bestelling
            </div>
          </div>
        </div>
      </div>

      {/* 3. FESTIVAL LOCATIES OVERZICHT */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-extrabold text-[#1D1C1A] flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#006448]"></span>
            Festivals
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
          {displayedFestivals.map((fest) => {
            const theme = CITY_THEMES[fest.id] || CITY_THEMES.denhaag;
            return (
              <div
                key={fest.id}
                className={`${theme.gradientClass} border-2 border-[#1D1C1A] rounded-lg shadow-[4px_4px_0px_rgba(29,28,26,0.9)] flex flex-col justify-between overflow-hidden hover:-translate-y-0.5 transition-all`}
              >
                <div className="p-4 sm:p-5 flex flex-col flex-1 justify-between">
                  <div>
                    <h3 className="font-extrabold text-base sm:text-lg text-white tracking-tight mb-2 drop-shadow-sm">
                      {fest.name}
                    </h3>

                    <div className="text-xs text-[#FAF7F2]/90 space-y-1 mb-3 sm:mb-4 font-medium">
                      <div className="flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-[#caac8e] shrink-0" />
                        <span>{fest.dates}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#caac8e] shrink-0" />
                        <span className="truncate">{fest.location}</span>
                      </div>
                    </div>

                    {/* Financial & Ticket Line Details (Enclosed card) */}
                    <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded p-3 space-y-2 mb-3 sm:mb-4 shadow-[2px_2px_0px_rgba(29,28,26,0.9)] text-[#1D1C1A]">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#4c5752] font-bold">Omzet</span>
                        <span className="font-extrabold text-[#1D1C1A]">
                          € {(fest.revenueCents / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#4c5752] font-bold">Tickets</span>
                        <span className="font-extrabold text-[#1D1C1A]">
                          {fest.ticketsSold.toLocaleString('nl-NL')} / {fest.ticketsTotal.toLocaleString('nl-NL')} ({fest.pct}%)
                        </span>
                      </div>
                      <div className="w-full bg-[#c1d4ce] h-1.5 rounded-full overflow-hidden">
                        <div
                          className={`${theme.progressBar} h-full rounded-full transition-all duration-500`}
                          style={{ width: `${Math.min(100, Math.max(fest.ticketsSold > 0 ? 1 : 0, parseFloat(fest.pct)))}%` }}
                        ></div>
                      </div>
                    </div>
                  </div>

                  {/* City Manage Button */}
                  <button
                    onClick={() => {
                      navigate(`/admin/festival/${fest.id}`);
                    }}
                    className="w-full py-2.5 px-3 rounded text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer border-2 border-[#1D1C1A] shadow-[2px_2px_0px_rgba(29,28,26,0.9)] transition-all bg-[#FCFAF7] hover:bg-white text-[#1D1C1A] active:translate-y-0.5 group"
                  >
                    <span>Open {fest.id === 'denhaag' ? 'Den Haag' : fest.id === 'amsterdam' ? 'Amsterdam' : 'Gent'}</span>
                    <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. RECENTE BESTELLINGEN */}
      <div>
        <div className="flex items-center justify-between mb-2.5 sm:mb-3">
          <h2 className="text-sm font-extrabold text-[#1D1C1A] flex items-center gap-1.5 sm:gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#006448]"></span>
            Recente bestellingen
          </h2>

          <Link
            to="/admin/festival/gent/orders"
            className="text-xs font-bold text-[#006448] hover:underline flex items-center gap-1"
          >
            <span>Alle bestellingen</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* Empty State */}
        {displayedOrders.length === 0 ? (
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-8 sm:p-12 text-center shadow-[4px_4px_0px_rgba(29,28,26,0.9)]">
            <div className="w-12 h-12 rounded-full bg-[#d8e7e2] text-[#006448] flex items-center justify-center mx-auto mb-3 border border-[#8ba198]">
              <Receipt className="w-6 h-6" />
            </div>
            <h3 className="font-extrabold text-base sm:text-lg text-[#1D1C1A]">
              {mollieEnv === 'live' ? 'Nog geen live bestellingen ontvangen' : 'Geen bestellingen gevonden'}
            </h3>
            <p className="text-xs sm:text-sm text-[#4c5752] max-w-md mx-auto mt-1.5 font-medium">
              {mollieEnv === 'live'
                ? 'Zodra de eerste bezoeker via Mollie Live afrekent, verschijnt de bestelling direct hier in de cockpit.'
                : 'Schakel naar Mollie Test om de 14 proefbestellingen van Gent te bekijken, of plaats een nieuwe testorder.'}
            </p>
            {mollieEnv === 'live' && (
              <div className="mt-4">
                <button
                  onClick={() => setMollieEnv('test')}
                  className="btn-letterpress-outline px-4 py-2 rounded text-xs font-extrabold"
                >
                  Bekijk Testorders
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* MOBILE CARDS STREAM (< 768px) */}
            <div className="block md:hidden space-y-3">
              {displayedOrders.slice(0, 10).map((order) => (
                <div
                  key={order.id}
                  onClick={() => setSelectedOrder(order)}
                  className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-3.5 shadow-[3px_3px_0px_rgba(29,28,26,0.9)] space-y-2 active:bg-[#FAF7F2] cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-extrabold text-[#006448] bg-[#d8e7e2] px-2 py-0.5 rounded border border-[#8ba198]">
                      {order.orderNumber}
                    </span>
                    <span className="bg-[#FAF7F2] text-[#4c5752] border border-[#c1d4ce] text-[10px] font-extrabold px-2 py-0.5 rounded uppercase">
                      {order.cityName}
                    </span>
                  </div>

                  <div>
                    <div className="text-sm font-extrabold text-[#1D1C1A]">{order.customerName}</div>
                    <div className="text-xs text-[#4c5752] font-medium">{order.itemsSummary}</div>
                  </div>

                  <div className="pt-2 border-t border-[#c1d4ce] flex items-center justify-between">
                    <span className="font-extrabold text-sm text-[#1D1C1A]">
                      € {(order.totalCents / 100).toFixed(2).replace('.', ',')}
                    </span>

                    <div className="flex items-center gap-2">
                      {order.status === 'paid' ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
                          <CheckCircle2 className="w-3 h-3" /> Betaald
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300">
                          <Clock className="w-3 h-3" /> In afw.
                        </span>
                      )}

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedOrder(order);
                        }}
                        className="btn-letterpress-gold px-2 py-0.5 rounded text-[10px] font-extrabold"
                      >
                        Details
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* DESKTOP TABLE VIEW (>= 768px) */}
            <div className="hidden md:block bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg shadow-[4px_4px_0px_rgba(29,28,26,0.9)] overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FAF7F2] border-b-2 border-[#1D1C1A] text-[#4c5752] font-extrabold uppercase tracking-wider">
                    <th className="py-3 px-4">Order #</th>
                    <th className="py-3 px-4">Klantnaam</th>
                    <th className="py-3 px-4">Stad</th>
                    <th className="py-3 px-4 text-center">Items</th>
                    <th className="py-3 px-4">Bedrag</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actie</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#c1d4ce]">
                  {displayedOrders.slice(0, 10).map((order) => (
                    <tr
                      key={order.id}
                      className="hover:bg-[#FAF7F2] transition-colors cursor-pointer"
                      onClick={() => setSelectedOrder(order)}
                    >
                      <td className="py-3 px-4 font-mono font-extrabold text-[#006448]">
                        {order.orderNumber}
                      </td>
                      <td className="py-3 px-4 font-bold text-[#1D1C1A]">
                        {order.customerName}
                        <span className="block text-[11px] font-normal text-[#4c5752]">
                          {order.customerEmail}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className="bg-[#d8e7e2] text-[#006448] px-2 py-0.5 rounded font-bold text-[11px] border border-[#8ba198]">
                          {order.cityName}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="font-mono font-extrabold text-xs bg-[#FAF7F2] border border-[#c1d4ce] px-2.5 py-0.5 rounded text-[#1D1C1A]">
                          {(() => {
                            const ticketCount = order.tickets ? order.tickets.length : 0;
                            const summaryCount = order.itemsSummary
                              ? order.itemsSummary.split(',').reduce((sum, p) => {
                                  const m = p.match(/(\d+)x/i);
                                  return sum + (m ? parseInt(m[1], 10) : 1);
                                }, 0)
                              : 0;
                            const itemsCount = Array.isArray(order.items)
                              ? order.items.reduce((sum, it) => sum + (Number(it.quantity || it.qty) || 1), 0)
                              : 0;
                            return Math.max(ticketCount, summaryCount, itemsCount, 1);
                          })()}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-extrabold text-[#1D1C1A]">
                        € {(order.totalCents / 100).toFixed(2).replace('.', ',')}
                      </td>
                      <td className="py-3 px-4">
                        {order.status === 'paid' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
                            <CheckCircle2 className="w-3 h-3" /> Betaald
                          </span>
                        ) : (order.status as string) === 'cancelled' || (order.status as string) === 'canceled' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-rose-800 bg-rose-100 px-2 py-0.5 rounded-full border border-rose-300">
                            <Clock className="w-3 h-3" /> Geannuleerd
                          </span>
                        ) : (order.status as string) === 'expired' || (order.status as string) === 'failed' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-gray-700 bg-gray-100 px-2 py-0.5 rounded-full border border-gray-300">
                            <Clock className="w-3 h-3" /> Verlopen
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300">
                            <Clock className="w-3 h-3" /> In afwachting
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedOrder(order);
                          }}
                          className="btn-letterpress-gold px-2.5 py-1 rounded text-[11px] font-extrabold cursor-pointer"
                        >
                          Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Slide-out Order Detail Drawer */}
      <OrderDetailDrawer order={selectedOrder} onClose={() => setSelectedOrder(null)} />
    </div>
  );
};
