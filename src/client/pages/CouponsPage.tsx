import React, { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import {
  Ticket,
  Gift,
  Plus,
  CheckCircle,
  X,
  Percent,
  Trash2,
  PauseCircle,
  Download,
  Mail,
  ChevronDown,
  ChevronRight,
  Clock,
} from 'lucide-react';

interface GiftCardTx {
  id: string;
  giftCardCode: string;
  orderNumber: string | null;
  type: 'issued' | 'redeemed' | 'refund' | 'manual';
  amountCents: number;
  balanceAfterCents: number;
  note: string | null;
  createdAt: string;
}
import { INITIAL_FESTIVALS, Coupon } from '../data/mockData';
import { getCityTheme } from '../data/cityThemes';

function cityIdToLabel(cityId?: string): string {
  const s = (cityId || '').toLowerCase();
  if (s === 'denhaag') return 'Den Haag';
  if (s === 'gent') return 'Gent';
  if (s === 'amsterdam') return 'Amsterdam';
  return 'Alle Festivals';
}

function couponMatchesFestival(couponCity: string, festivalId?: string): boolean {
  if (!festivalId || festivalId === 'all') return true;
  const normFest = festivalId.toLowerCase().replace(/[\s_-]/g, '');
  const normCity = (couponCity || 'Alle Festivals').toLowerCase().replace(/[\s_-]/g, '');

  if (normCity === 'allefestivals' || normCity === 'all') return true;
  if (normFest.includes('haag') && normCity.includes('haag')) return true;
  if (normFest.includes('gent') && normCity.includes('gent')) return true;
  if (normFest.includes('amsterdam') && normCity.includes('amsterdam')) return true;
  return normCity.includes(normFest) || normFest.includes(normCity);
}

function formatEur(cents: number): string {
  return `€ ${(Math.max(0, cents) / 100).toFixed(2).replace('.', ',')}`;
}

export const CouponsPage: React.FC = () => {
  const { cityId } = useParams<{ cityId?: string }>();
  const activeFestival = cityId ? INITIAL_FESTIVALS.find((f) => f.id === cityId) : null;
  const cityTheme = getCityTheme(cityId);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [activeTab, setActiveTab] = useState<'promo' | 'giftcards'>('promo');
  const [isLoading, setIsLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isGiftModalOpen, setIsGiftModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [resendingCode, setResendingCode] = useState<string | null>(null);
  const [expandedGiftCode, setExpandedGiftCode] = useState<string | null>(null);
  const [giftTxCache, setGiftTxCache] = useState<Record<string, GiftCardTx[]>>({});
  const [giftTxLoading, setGiftTxLoading] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // New promo coupon form state
  const [newCode, setNewCode] = useState('');
  const [newCity, setNewCity] = useState<string>(() => cityIdToLabel(cityId));
  const [newType, setNewType] = useState<'percentage' | 'fixed_amount'>('percentage');
  const [newValue, setNewValue] = useState<number>(10);
  const [newMaxUses, setNewMaxUses] = useState<number>(200);
  const [newValidUntil, setNewValidUntil] = useState<string>('2027-12-31');

  // New manual gift card form state
  const defaultGiftExpiry = () => {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 2);
    return d.toISOString().slice(0, 10);
  };
  const [gcAmountEur, setGcAmountEur] = useState<number>(50);
  const [gcCity, setGcCity] = useState<string>('Alle Festivals');
  const [gcDeliveryMode, setGcDeliveryMode] = useState<'self' | 'recipient'>('self');
  const [gcBuyerName, setGcBuyerName] = useState('');
  const [gcBuyerEmail, setGcBuyerEmail] = useState('');
  const [gcRecipientName, setGcRecipientName] = useState('');
  const [gcRecipientEmail, setGcRecipientEmail] = useState('');
  const [gcMessage, setGcMessage] = useState('');
  const [gcValidUntil, setGcValidUntil] = useState<string>(defaultGiftExpiry);
  const [gcSendEmailNow, setGcSendEmailNow] = useState<boolean>(true);

  useEffect(() => {
    setNewCity(cityIdToLabel(cityId));
  }, [cityId]);

  const loadCoupons = async () => {
    try {
      const res = await fetch('/api/coupons', { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data && Array.isArray(data.coupons)) {
        setCoupons(data.coupons);
        setErrorMessage(null);
      } else {
        setErrorMessage(
          data?.error || 'Kon de kortingscodes niet ophalen uit de database. Ververs de pagina.'
        );
      }
    } catch {
      setErrorMessage('Verbinding met de server mislukt bij het laden van kortingscodes.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadCoupons();
  }, [cityId]);

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = newCode.toUpperCase().trim();
    if (!cleanCode || isSaving) return;

    setIsSaving(true);
    setErrorMessage(null);
    const payload = {
      code: cleanCode,
      city: newCity,
      type: newType,
      value: newType === 'percentage' ? Math.round(newValue) : Math.round(newValue * 100),
      maxUses: newMaxUses,
      validUntil: newValidUntil,
    };

    try {
      const res = await fetch('/api/coupons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.coupon) {
        setCoupons((prev) => [
          data.coupon,
          ...prev.filter((c) => c.code.toUpperCase() !== data.coupon.code.toUpperCase()),
        ]);
        setIsModalOpen(false);
        setNewCode('');
        setIsSaving(false);
        return;
      }
      setErrorMessage(data?.error || 'Kon de kortingscode niet opslaan in de database. Probeer het opnieuw.');
    } catch {
      setErrorMessage('Verbinding met de server mislukt bij het opslaan van de kortingscode.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateManualGiftCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || gcAmountEur < 1) return;
    setIsSaving(true);
    setErrorMessage(null);
    setStatusNotice(null);

    try {
      const res = await fetch('/api/gift-cards/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountEur: gcAmountEur,
          city: gcCity,
          festivalId: cityId || 'denhaag',
          deliveryMode: gcDeliveryMode,
          buyerName: gcBuyerName.trim() || 'Whisky Festival Organisatie',
          buyerEmail: gcBuyerEmail.trim() || undefined,
          recipientName: gcRecipientName.trim() || undefined,
          recipientEmail: gcDeliveryMode === 'recipient' ? gcRecipientEmail.trim() || undefined : undefined,
          personalMessage: gcMessage.trim() || undefined,
          validUntil: gcValidUntil,
          sendEmailNow: gcSendEmailNow,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.coupon) {
        setCoupons((prev) => [
          data.coupon,
          ...prev.filter((c) => c.code.toUpperCase() !== data.coupon.code.toUpperCase()),
        ]);
        setIsGiftModalOpen(false);
        setGcBuyerName('');
        setGcBuyerEmail('');
        setGcRecipientName('');
        setGcRecipientEmail('');
        setGcMessage('');
        const emailNote = gcSendEmailNow
          ? data.emailResult?.buyerSent || data.emailResult?.recipientSent
            ? ' en direct gemaild'
            : ' (opgeslagen, e-mail kon niet worden verstuurd)'
          : '';
        setStatusNotice(`Cadeaubon ${data.coupon.code} (${formatEur(data.coupon.initialAmountCents || data.coupon.value)}) is aangemaakt${emailNote}.`);
        return;
      }
      setErrorMessage(data?.error || 'Kon de cadeaubon niet aanmaken.');
    } catch {
      setErrorMessage('Verbinding met de server mislukt bij het aanmaken van de cadeaubon.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleResendGiftCard = async (coupon: Coupon) => {
    if (resendingCode) return;
    setResendingCode(coupon.code);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const res = await fetch(`/api/gift-cards/${encodeURIComponent(coupon.code)}/resend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target: 'auto',
          festivalId: cityId || 'denhaag',
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        const recipients: string[] = [];
        if (data.buyerSent && coupon.buyerEmail) recipients.push(coupon.buyerEmail);
        if (data.recipientSent && coupon.recipientEmail) recipients.push(coupon.recipientEmail);
        setStatusNotice(`Cadeaubon ${coupon.code} opnieuw verstuurd naar ${recipients.join(' en ') || 'contact'}.`);
      } else {
        setErrorMessage(
          data?.errors?.join(' ') || data?.error || 'Kon de cadeaubon-mail niet opnieuw versturen.'
        );
      }
    } catch {
      setErrorMessage('Netwerkfout bij het opnieuw versturen van de cadeaubon.');
    } finally {
      setResendingCode(null);
    }
  };

  const toggleGiftAccordion = async (code: string) => {
    if (expandedGiftCode === code) {
      setExpandedGiftCode(null);
      return;
    }
    setExpandedGiftCode(code);
    if (!giftTxCache[code]) {
      setGiftTxLoading(code);
      try {
        const res = await fetch(`/api/gift-cards/${encodeURIComponent(code)}/transactions`);
        const data = await res.json().catch(() => null);
        if (res.ok && Array.isArray(data?.transactions)) {
          setGiftTxCache((prev) => ({ ...prev, [code]: data.transactions }));
        } else {
          setGiftTxCache((prev) => ({ ...prev, [code]: [] }));
        }
      } catch {
        setGiftTxCache((prev) => ({ ...prev, [code]: [] }));
      } finally {
        setGiftTxLoading(null);
      }
    }
  };

  const formatTxType = (t: GiftCardTx['type']) => {
    if (t === 'redeemed') return 'Verzilverd';
    if (t === 'manual') return 'Handmatig uitgegeven';
    if (t === 'refund') return 'Terugboeking';
    return 'Uitgegeven';
  };

  const formatDateNl = (raw?: string) => {
    if (!raw) return '-';
    const m = String(raw).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : raw;
  };

  const handleToggleActive = async (coupon: Coupon) => {
    const nextState = !coupon.isActive;
    setErrorMessage(null);
    setCoupons((prev) =>
      prev.map((c) => (c.id === coupon.id || c.code === coupon.code ? { ...c, isActive: nextState } : c))
    );
    try {
      const res = await fetch(`/api/coupons/${encodeURIComponent(coupon.code)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: nextState }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.coupon) {
        setCoupons((prev) => prev.map((c) => (c.code === data.coupon.code ? data.coupon : c)));
        return;
      }
      setErrorMessage(data?.error || 'Kon de status van deze code niet wijzigen.');
      await loadCoupons();
    } catch {
      setErrorMessage('Kon de status van deze code niet opslaan.');
      await loadCoupons();
    }
  };

  const handleDeleteCoupon = async (coupon: Coupon) => {
    setErrorMessage(null);
    setCoupons((prev) => prev.filter((c) => c.code !== coupon.code && c.id !== coupon.id));
    try {
      const res = await fetch(`/api/coupons/${encodeURIComponent(coupon.code)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setErrorMessage(data?.error || 'Kon de code niet verwijderen.');
        await loadCoupons();
      }
    } catch {
      setErrorMessage('Verbinding mislukt bij het verwijderen van de code.');
      await loadCoupons();
    }
  };

  const cityScopedAll = coupons.filter((c) => couponMatchesFestival(c.city, activeFestival?.id));
  const promoCoupons = cityScopedAll.filter((c) => !c.isGiftCard);
  const giftCards = cityScopedAll.filter((c) => Boolean(c.isGiftCard));

  const totalIssuedCents = giftCards.reduce((sum, g) => sum + (g.initialAmountCents ?? g.value), 0);
  const totalRemainingCents = giftCards.reduce(
    (sum, g) => sum + (g.remainingAmountCents ?? g.value),
    0
  );
  const totalRedeemedCents = Math.max(0, totalIssuedCents - totalRemainingCents);

  return (
    <div className="space-y-6 font-sans">
      {/* Header */}
      <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-6 shadow-[4px_4px_0px_rgba(29,28,26,0.9)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className={`text-xs font-extrabold px-2.5 py-0.5 rounded border ${cityTheme.badgeClass}`}>
              {activeFestival ? `${activeFestival.city} · Kortingscodes & Cadeaubonnen` : 'Centraal voucherbeheer'}
            </span>
          </div>
          <h1 className="text-2xl font-extrabold text-[#1D1C1A] tracking-tight">
            Kortingscodes & cadeaubonnen
          </h1>
          <p className="text-xs sm:text-sm text-[#4c5752] mt-0.5 font-medium">
            Beheer actiecodes én verkochte cadeaubonnen met automatisch restsaldo voor alle festivalwebsites.
          </p>
        </div>

        {activeTab === 'promo' ? (
          <button
            type="button"
            onClick={() => {
              setNewCity(cityIdToLabel(cityId));
              setErrorMessage(null);
              setIsModalOpen(true);
            }}
            className="btn-letterpress w-full sm:w-auto px-4 py-2.5 rounded-lg text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-[#e4d5c4]" />
            <span>Nieuwe kortingscode aanmaken</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setErrorMessage(null);
              setStatusNotice(null);
              setIsGiftModalOpen(true);
            }}
            className="btn-letterpress w-full sm:w-auto px-4 py-2.5 rounded-lg text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Gift className="w-4 h-4 text-[#e4d5c4]" />
            <span>Handmatig cadeaubon aanmaken</span>
          </button>
        )}
      </div>

      {/* Sub-tab switcher: Kortingscodes | Cadeaubonnen */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => setActiveTab('promo')}
          className={`px-4 py-2.5 rounded-lg border-2 border-[#1D1C1A] text-xs font-extrabold flex items-center gap-2 transition-all cursor-pointer ${
            activeTab === 'promo'
              ? 'text-white shadow-[3px_3px_0px_#1D1C1A]'
              : 'bg-[#FCFAF7] text-[#1D1C1A] hover:bg-[#FAF7F2]'
          }`}
          style={activeTab === 'promo' ? { backgroundColor: cityTheme.primary } : undefined}
        >
          <Ticket className="w-4 h-4" />
          <span>Kortingscodes</span>
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
              activeTab === 'promo' ? 'bg-white/20 text-white' : 'bg-[#1D1C1A]/10 text-[#1D1C1A]'
            }`}
          >
            {promoCoupons.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('giftcards')}
          className={`px-4 py-2.5 rounded-lg border-2 border-[#1D1C1A] text-xs font-extrabold flex items-center gap-2 transition-all cursor-pointer ${
            activeTab === 'giftcards'
              ? 'text-white shadow-[3px_3px_0px_#1D1C1A]'
              : 'bg-[#FCFAF7] text-[#1D1C1A] hover:bg-[#FAF7F2]'
          }`}
          style={activeTab === 'giftcards' ? { backgroundColor: cityTheme.primary } : undefined}
        >
          <Gift className="w-4 h-4" />
          <span>Cadeaubonnen</span>
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
              activeTab === 'giftcards' ? 'bg-white/20 text-white' : 'bg-[#1D1C1A]/10 text-[#1D1C1A]'
            }`}
          >
            {giftCards.length}
          </span>
        </button>
      </div>

      {statusNotice && (
        <div className="bg-emerald-50 border-2 border-emerald-700 text-emerald-900 rounded-lg px-4 py-3 text-xs font-bold flex items-center justify-between gap-3">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="p-1 rounded hover:bg-emerald-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMessage && !isModalOpen && !isGiftModalOpen && (
        <div className="bg-red-50 border-2 border-red-700 text-red-900 rounded-lg px-4 py-3 text-xs font-bold flex items-center justify-between gap-3">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="p-1 rounded hover:bg-red-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: REGULIERE KORTINGSCODES */}
      {activeTab === 'promo' && (
        <>
          {!isLoading && promoCoupons.length === 0 ? (
            <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-8 sm:p-12 shadow-[4px_4px_0px_rgba(29,28,26,0.9)] text-center">
              <div className="max-w-md mx-auto space-y-2.5">
                <Ticket className="w-10 h-10 text-[#caac8e] mx-auto opacity-70" />
                <h3 className="font-extrabold text-[#1D1C1A] text-base">
                  Nog geen kortingscodes {activeFestival ? `voor ${activeFestival.city}` : ''}
                </h3>
                <p className="text-xs text-[#4c5752] leading-relaxed">
                  Gebruik de knop &ldquo;Nieuwe kortingscode aanmaken&rdquo; om een percentage- of bedragskorting toe te voegen die direct werkt op de ticketshop.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Mobile Promo Cards */}
              <div className="block md:hidden space-y-3">
                {promoCoupons.map((c) => (
                  <div
                    key={c.code}
                    className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-4 shadow-[3px_3px_0px_rgba(29,28,26,0.9)] space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className={`font-mono font-extrabold text-sm px-2.5 py-1 rounded border ${cityTheme.badgeClass}`}>
                        {c.code}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(c)}
                          className="cursor-pointer"
                          title={c.isActive ? 'Klik om te pauzeren' : 'Klik om te activeren'}
                        >
                          {c.isActive ? (
                            <span className="inline-flex items-center gap-1 text-xs font-extrabold text-emerald-800 bg-emerald-100 px-2.5 py-0.5 rounded-full border border-emerald-300">
                              <CheckCircle className="w-3 h-3" /> Actief
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-extrabold text-amber-800 bg-amber-50 px-2.5 py-0.5 rounded-full border border-amber-300">
                              <PauseCircle className="w-3 h-3" /> Gepauzeerd
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCoupon(c)}
                          className="p-1.5 rounded text-red-800 hover:bg-red-50 transition-colors cursor-pointer"
                          title="Verwijderen"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                      <div>
                        <span className="text-[#4c5752] block font-semibold text-[11px]">Korting:</span>
                        <span className={`font-extrabold text-sm ${cityTheme.textClass} inline-flex items-center gap-0.5`}>
                          {c.type === 'percentage' ? (
                            <>
                              <Percent className="w-3.5 h-3.5" /> {c.value}%
                            </>
                          ) : (
                            <>{formatEur(c.value)}</>
                          )}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#4c5752] block font-semibold text-[11px]">Geldig voor:</span>
                        <span className="font-bold text-[#1D1C1A]">{c.city}</span>
                      </div>
                      <div>
                        <span className="text-[#4c5752] block font-semibold text-[11px]">Gebruikt:</span>
                        <span className="font-bold text-[#1D1C1A]">
                          {c.usedCount} / {c.maxUses} keer
                        </span>
                      </div>
                      <div>
                        <span className="text-[#4c5752] block font-semibold text-[11px]">Totale korting:</span>
                        <span className={`font-extrabold ${cityTheme.textClass}`}>
                          {formatEur(c.totalDiscountGrantedCents)}
                        </span>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-[#c1d4ce] flex items-center justify-between text-xs text-[#4c5752] font-semibold">
                      <span>
                        Geldig tot: <strong>{c.validUntil}</strong>
                      </span>
                      <span className={`${cityTheme.textClass} font-bold`}>Live gesynchroniseerd</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Promo Table */}
              <div className="hidden md:block bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg shadow-[4px_4px_0px_rgba(29,28,26,0.9)] overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FAF7F2] border-b-2 border-[#1D1C1A] text-[#4c5752] font-extrabold">
                      <th className="py-3.5 px-4">Code</th>
                      <th className="py-3.5 px-4">Geldig voor</th>
                      <th className="py-3.5 px-4">Korting</th>
                      <th className="py-3.5 px-4">Gebruikt</th>
                      <th className="py-3.5 px-4">Totale korting</th>
                      <th className="py-3.5 px-4">Geldig tot</th>
                      <th className="py-3.5 px-4">Status</th>
                      <th className="py-3.5 px-4 text-right">Actie</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#c1d4ce]">
                    {promoCoupons.map((c) => (
                      <tr key={c.code} className="hover:bg-[#FAF7F2] transition-colors">
                        <td className="py-3 px-4">
                          <span className={`font-mono font-extrabold text-sm px-2.5 py-0.5 rounded border ${cityTheme.badgeClass}`}>
                            {c.code}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-bold text-[#1D1C1A]">{c.city}</td>
                        <td className="py-3 px-4 font-extrabold text-[#1D1C1A]">
                          {c.type === 'percentage' ? (
                            <span className={`inline-flex items-center gap-1 ${cityTheme.textClass}`}>
                              <Percent className="w-3.5 h-3.5" /> {c.value}%
                            </span>
                          ) : (
                            <span className={`inline-flex items-center gap-1 ${cityTheme.textClass}`}>
                              {formatEur(c.value)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-bold text-[#1D1C1A]">
                          {c.usedCount} / {c.maxUses} keer
                        </td>
                        <td className={`py-3 px-4 font-extrabold ${cityTheme.textClass}`}>
                          {formatEur(c.totalDiscountGrantedCents)}
                        </td>
                        <td className="py-3 px-4 text-[#4c5752] font-semibold">{c.validUntil}</td>
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => handleToggleActive(c)}
                            className="cursor-pointer"
                            title={c.isActive ? 'Klik om te pauzeren' : 'Klik om te activeren'}
                          >
                            {c.isActive ? (
                              <span className="inline-flex items-center gap-1 text-xs font-extrabold text-emerald-800 bg-emerald-100 px-2.5 py-0.5 rounded-full border border-emerald-300 hover:bg-emerald-200 transition-colors">
                                <CheckCircle className="w-3 h-3" /> Actief
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs font-extrabold text-amber-800 bg-amber-50 px-2.5 py-0.5 rounded-full border border-amber-300 hover:bg-amber-100 transition-colors">
                                <PauseCircle className="w-3 h-3" /> Gepauzeerd
                              </span>
                            )}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteCoupon(c)}
                            className="px-2.5 py-1 rounded text-xs font-bold text-red-800 hover:bg-red-50 inline-flex items-center gap-1 transition-colors cursor-pointer"
                            title="Kortingscode verwijderen"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Verwijderen</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      {/* TAB 2: CADEAUBONNEN MET RESTSALDO */}
      {activeTab === 'giftcards' && (
        <div className="space-y-4">
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-4 shadow-[3px_3px_0px_rgba(29,28,26,0.9)]">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#4c5752]">
                Totaal uitgegeven
              </span>
              <div className="text-2xl font-extrabold text-[#1D1C1A] mt-1">
                {formatEur(totalIssuedCents)}
              </div>
              <span className="text-[11px] font-semibold text-[#4c5752]">
                {giftCards.length} cadeaubon{giftCards.length === 1 ? '' : 'nen'}
              </span>
            </div>

            <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-4 shadow-[3px_3px_0px_rgba(29,28,26,0.9)]">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#4c5752]">
                Totaal ingewisseld
              </span>
              <div className={`text-2xl font-extrabold mt-1 ${cityTheme.textClass}`}>
                {formatEur(totalRedeemedCents)}
              </div>
              <span className="text-[11px] font-semibold text-[#4c5752]">
                Verrekend op bestellingen
              </span>
            </div>

            <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-4 shadow-[3px_3px_0px_rgba(29,28,26,0.9)]">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#4c5752]">
                Openstaand saldo
              </span>
              <div className="text-2xl font-extrabold text-[#1D1C1A] mt-1">
                {formatEur(totalRemainingCents)}
              </div>
              <span className="text-[11px] font-semibold text-[#4c5752]">
                Nog vrij besteedbaar tegoed
              </span>
            </div>
          </div>

          {!isLoading && giftCards.length === 0 ? (
            <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg p-8 sm:p-12 shadow-[4px_4px_0px_rgba(29,28,26,0.9)] text-center">
              <div className="max-w-md mx-auto space-y-2.5">
                <Gift className="w-10 h-10 text-[#caac8e] mx-auto opacity-70" />
                <h3 className="font-extrabold text-[#1D1C1A] text-base">
                  Nog geen cadeaubonnen uitgegeven
                </h3>
                <p className="text-xs text-[#4c5752] leading-relaxed">
                  Zodra een bezoeker een cadeaubon koopt op een van de websites, of je er zelf een aanmaakt, verschijnt deze hier met live restsaldo en PDF-download.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Mobile Gift Cards (Accordion) */}
              <div className="block md:hidden space-y-2.5">
                {giftCards.map((g) => {
                  const initCents = g.initialAmountCents ?? g.value;
                  const remCents = g.remainingAmountCents ?? g.value;
                  const pct = initCents > 0 ? Math.round((remCents / initCents) * 100) : 0;
                  const isSpent = remCents <= 0;
                  const isOpen = expandedGiftCode === g.code;
                  const txs = giftTxCache[g.code] || [];
                  const pdfHref = `/api/gift-cards/${encodeURIComponent(g.code)}/pdf?city=${encodeURIComponent(cityId || 'denhaag')}`;
                  return (
                    <div
                      key={g.code}
                      className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg shadow-[3px_3px_0px_rgba(29,28,26,0.9)] overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleGiftAccordion(g.code)}
                        className="w-full p-3.5 text-left flex items-center justify-between gap-2 cursor-pointer hover:bg-[#FAF7F2] transition-colors"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4 text-[#4c5752] shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[#4c5752] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <span className={`font-mono font-bold text-xs px-2 py-0.5 rounded border ${cityTheme.badgeClass}`}>
                              {g.code}
                            </span>
                            <div className="text-xs font-semibold text-[#1D1C1A] truncate mt-1">
                              {g.buyerName || 'Onbekend'} · <span className={cityTheme.textClass}>{formatEur(remCents)}</span>{' '}
                              <span className="text-[#4c5752] font-normal">/ {formatEur(initCents)}</span>
                            </div>
                          </div>
                        </div>
                        {isSpent ? (
                          <span className="shrink-0 text-[11px] font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-300">
                            Besteed
                          </span>
                        ) : g.isActive ? (
                          <span className="shrink-0 text-[11px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
                            Actief
                          </span>
                        ) : (
                          <span className="shrink-0 text-[11px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-300">
                            Gepauzeerd
                          </span>
                        )}
                      </button>

                      {isOpen && (
                        <div className="px-4 pb-4 pt-3 border-t border-[#d8d0c5] bg-[#FAF7F2] space-y-3 text-xs">
                          <div>
                            <div className="flex items-center justify-between font-semibold mb-1">
                              <span className={cityTheme.textClass}>Openstaand: {formatEur(remCents)}</span>
                              <span className="text-[#4c5752]">Waarde: {formatEur(initCents)}</span>
                            </div>
                            <div className="w-full h-1.5 bg-[#E8E2D8] rounded-full overflow-hidden">
                              <div
                                className="h-full"
                                style={{ width: `${pct}%`, backgroundColor: cityTheme.primary }}
                              />
                            </div>
                          </div>

                          <div className="space-y-1 text-[#4c5752]">
                            <div>
                              <strong className="text-[#1D1C1A]">Koper:</strong> {g.buyerName || '-'}{' '}
                              {g.buyerEmail ? `(${g.buyerEmail})` : ''}
                            </div>
                            <div>
                              <strong className="text-[#1D1C1A]">Ontvanger:</strong>{' '}
                              {g.recipientName || g.recipientEmail
                                ? `${g.recipientName || ''} ${g.recipientEmail ? `(${g.recipientEmail})` : ''}`.trim()
                                : 'Zelf ontvangen / uit te reiken'}
                            </div>
                            <div>
                              <strong className="text-[#1D1C1A]">Bezorging:</strong>{' '}
                              {g.deliveryMode === 'recipient' ? 'Direct gemaild aan ontvanger' : 'Naar koper gemaild'} · Geldig t/m {formatDateNl(g.validUntil)}
                            </div>
                            {g.sourceOrderNumber && (
                              <div>
                                <strong className="text-[#1D1C1A]">Bestelling:</strong> {g.sourceOrderNumber}
                              </div>
                            )}
                            {g.personalMessage && (
                              <div className="italic bg-white border border-[#d8d0c5] rounded p-2 text-[#1D1C1A]">
                                &ldquo;{g.personalMessage}&rdquo;
                              </div>
                            )}
                          </div>

                          {txs.length > 0 && (
                            <div className="pt-2 border-t border-[#d8d0c5] space-y-1">
                              <div className="text-[11px] font-bold uppercase tracking-wider text-[#4c5752]">
                                Transacties
                              </div>
                              {txs.map((tx) => (
                                <div key={tx.id} className="flex items-center justify-between text-[11px]">
                                  <span>
                                    {formatTxType(tx.type)} {tx.orderNumber ? `(${tx.orderNumber})` : ''}
                                  </span>
                                  <span className="font-semibold text-[#1D1C1A]">
                                    {tx.type === 'redeemed' ? '-' : '+'}
                                    {formatEur(tx.amountCents)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="pt-2 border-t border-[#d8d0c5] flex flex-wrap items-center gap-2">
                            <a
                              href={pdfHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1.5 rounded border border-[#1D1C1A]/30 bg-white text-xs font-semibold text-[#1D1C1A] inline-flex items-center gap-1"
                            >
                              <Download className="w-3.5 h-3.5" /> PDF
                            </a>
                            {(g.buyerEmail || g.recipientEmail) && (
                              <button
                                type="button"
                                disabled={resendingCode === g.code}
                                onClick={() => handleResendGiftCard(g)}
                                className="px-2.5 py-1.5 rounded border border-[#1D1C1A]/30 bg-white text-xs font-semibold text-[#1D1C1A] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Mail className="w-3.5 h-3.5" />
                                {resendingCode === g.code ? 'Versturen...' : 'Opnieuw mailen'}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Gift Cards Accordion Table (strictly 1-line summary rows + expandable details) */}
              <div className="hidden md:block bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg shadow-[4px_4px_0px_rgba(29,28,26,0.9)] overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FAF7F2] border-b-2 border-[#1D1C1A] text-[#4c5752] font-semibold">
                      <th className="py-3 px-4 w-8"></th>
                      <th className="py-3 px-3">Code</th>
                      <th className="py-3 px-3">Saldo</th>
                      <th className="py-3 px-3">Koper</th>
                      <th className="py-3 px-3">Geldig t/m</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-4 text-right">Acties</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#d8d0c5]">
                    {giftCards.map((g) => {
                      const initCents = g.initialAmountCents ?? g.value;
                      const remCents = g.remainingAmountCents ?? g.value;
                      const spentCents = Math.max(0, initCents - remCents);
                      const pct = initCents > 0 ? Math.round((remCents / initCents) * 100) : 0;
                      const isSpent = remCents <= 0;
                      const isOpen = expandedGiftCode === g.code;
                      const txs = giftTxCache[g.code] || [];
                      const pdfHref = `/api/gift-cards/${encodeURIComponent(g.code)}/pdf?city=${encodeURIComponent(cityId || 'denhaag')}`;
                      return (
                        <React.Fragment key={g.code}>
                          <tr
                            onClick={() => toggleGiftAccordion(g.code)}
                            className={`transition-colors cursor-pointer ${isOpen ? 'bg-[#FAF7F2]' : 'hover:bg-[#FAF7F2]/70'}`}
                          >
                            <td className="py-3.5 pl-4 pr-1 align-middle text-[#4c5752]">
                              {isOpen ? (
                                <ChevronDown className="w-4 h-4" />
                              ) : (
                                <ChevronRight className="w-4 h-4" />
                              )}
                            </td>
                            <td className="py-3.5 px-3 align-middle whitespace-nowrap">
                              <span className={`font-mono font-bold text-xs px-2.5 py-1 rounded border ${cityTheme.badgeClass}`}>
                                {g.code}
                              </span>
                            </td>
                            <td className="py-3.5 px-3 align-middle whitespace-nowrap">
                              <span className={`font-bold text-sm ${cityTheme.textClass}`}>
                                {formatEur(remCents)}
                              </span>
                              <span className="text-[#4c5752] font-medium ml-1.5">
                                / {formatEur(initCents)}
                              </span>
                            </td>
                            <td className="py-3.5 px-3 align-middle whitespace-nowrap font-semibold text-[#1D1C1A]">
                              {g.buyerName || 'Onbekend'}
                            </td>
                            <td className="py-3.5 px-3 align-middle whitespace-nowrap text-[#4c5752] font-medium">
                              {formatDateNl(g.validUntil)}
                            </td>
                            <td
                              className="py-3.5 px-3 align-middle whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {isSpent ? (
                                <span className="inline-flex items-center text-[11px] font-semibold text-slate-700 bg-slate-100 px-2.5 py-0.5 rounded-full border border-slate-300">
                                  Volledig besteed
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleToggleActive(g)}
                                  className="cursor-pointer"
                                  title={g.isActive ? 'Klik om te pauzeren' : 'Klik om te activeren'}
                                >
                                  {g.isActive ? (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-100 px-2.5 py-0.5 rounded-full border border-emerald-300 hover:bg-emerald-200">
                                      <CheckCircle className="w-3 h-3" /> Actief
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 px-2.5 py-0.5 rounded-full border border-amber-300 hover:bg-amber-100">
                                      <PauseCircle className="w-3 h-3" /> Gepauzeerd
                                    </span>
                                  )}
                                </button>
                              )}
                            </td>
                            <td
                              className="py-3.5 px-4 align-middle whitespace-nowrap text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <a
                                  href={pdfHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2.5 py-1 rounded border border-[#1D1C1A]/20 bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#1D1C1A] inline-flex items-center gap-1"
                                  title="Download Cadeaubon PDF"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>PDF</span>
                                </a>
                                {(g.buyerEmail || g.recipientEmail) && (
                                  <button
                                    type="button"
                                    disabled={resendingCode === g.code}
                                    onClick={() => handleResendGiftCard(g)}
                                    className="px-2.5 py-1 rounded border border-[#1D1C1A]/20 bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#1D1C1A] inline-flex items-center gap-1 cursor-pointer"
                                    title="Cadeaubon-mail opnieuw versturen"
                                  >
                                    <Mail className="w-3.5 h-3.5" />
                                    <span>{resendingCode === g.code ? '...' : 'Mail'}</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {isOpen && (
                            <tr className="bg-[#FAF7F2]">
                              <td colSpan={7} className="px-5 py-4 border-t border-[#e2d9cc]">
                                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                                  {/* Kolom 1: Koper, Ontvanger & Bezorging */}
                                  <div className="bg-white border border-[#e2d9cc] rounded-lg p-3.5 space-y-2">
                                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#4c5752]">
                                      Gegevens & bezorging
                                    </div>
                                    <dl className="space-y-1.5 text-xs">
                                      <div className="flex justify-between gap-2">
                                        <dt className="text-[#4c5752]">Koper</dt>
                                        <dd className="font-semibold text-[#1D1C1A] text-right">
                                          {g.buyerName || '-'}
                                        </dd>
                                      </div>
                                      {g.buyerEmail && (
                                        <div className="flex justify-between gap-2">
                                          <dt className="text-[#4c5752]">E-mail koper</dt>
                                          <dd className="text-[#1D1C1A] text-right break-all">{g.buyerEmail}</dd>
                                        </div>
                                      )}
                                      <div className="flex justify-between gap-2">
                                        <dt className="text-[#4c5752]">Ontvanger</dt>
                                        <dd className="font-semibold text-[#1D1C1A] text-right">
                                          {g.recipientName || 'Zelf ontvangen'}
                                        </dd>
                                      </div>
                                      {g.recipientEmail && (
                                        <div className="flex justify-between gap-2">
                                          <dt className="text-[#4c5752]">E-mail ontvanger</dt>
                                          <dd className="text-[#1D1C1A] text-right break-all">{g.recipientEmail}</dd>
                                        </div>
                                      )}
                                      <div className="flex justify-between gap-2 pt-1 border-t border-[#f0eae0]">
                                        <dt className="text-[#4c5752]">Levering</dt>
                                        <dd className="font-semibold text-[#1D1C1A] text-right">
                                          {g.deliveryMode === 'recipient'
                                            ? 'Direct gemaild aan ontvanger'
                                            : 'Naar koper gemaild'}
                                        </dd>
                                      </div>
                                      <div className="flex justify-between gap-2">
                                        <dt className="text-[#4c5752]">Herkomst</dt>
                                        <dd className="text-[#1D1C1A] text-right">
                                          {g.sourceOrderNumber || 'Handmatig aangemaakt'} · {g.city}
                                        </dd>
                                      </div>
                                    </dl>
                                  </div>

                                  {/* Kolom 2: Saldo & Persoonlijk bericht */}
                                  <div className="bg-white border border-[#e2d9cc] rounded-lg p-3.5 space-y-2.5">
                                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#4c5752]">
                                      Saldo-overzicht
                                    </div>
                                    <div>
                                      <div className="flex items-baseline justify-between mb-1.5">
                                        <span className={`text-base font-bold ${cityTheme.textClass}`}>
                                          {formatEur(remCents)}
                                        </span>
                                        <span className="text-[11px] text-[#4c5752]">
                                          {formatEur(spentCents)} besteed van {formatEur(initCents)}
                                        </span>
                                      </div>
                                      <div className="w-full h-2 bg-[#E8E2D8] rounded-full overflow-hidden">
                                        <div
                                          className="h-full transition-all"
                                          style={{ width: `${pct}%`, backgroundColor: cityTheme.primary }}
                                        />
                                      </div>
                                    </div>
                                    {g.personalMessage ? (
                                      <div className="pt-2 border-t border-[#f0eae0]">
                                        <div className="text-[11px] font-semibold text-[#4c5752] mb-1">
                                          Persoonlijk bericht
                                        </div>
                                        <p className="text-xs italic text-[#1D1C1A] leading-relaxed">
                                          &ldquo;{g.personalMessage}&rdquo;
                                        </p>
                                      </div>
                                    ) : (
                                      <div className="pt-2 border-t border-[#f0eae0] text-[11px] text-[#4c5752]">
                                        Geen persoonlijk bericht toegevoegd.
                                      </div>
                                    )}
                                  </div>

                                  {/* Kolom 3: Transactiegeschiedenis */}
                                  <div className="bg-white border border-[#e2d9cc] rounded-lg p-3.5 space-y-2">
                                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#4c5752] flex items-center gap-1.5">
                                      <Clock className="w-3.5 h-3.5" />
                                      <span>Transactiegeschiedenis</span>
                                    </div>
                                    {giftTxLoading === g.code ? (
                                      <p className="text-xs text-[#4c5752]">Transacties laden...</p>
                                    ) : txs.length === 0 ? (
                                      <p className="text-xs text-[#4c5752]">Nog geen transacties geregistreerd.</p>
                                    ) : (
                                      <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                                        {txs.map((tx) => (
                                          <div
                                            key={tx.id}
                                            className="flex items-start justify-between gap-2 pb-1.5 border-b border-[#f0eae0] last:border-b-0 last:pb-0"
                                          >
                                            <div>
                                              <div className="font-semibold text-[#1D1C1A]">
                                                {formatTxType(tx.type)}
                                              </div>
                                              <div className="text-[11px] text-[#4c5752]">
                                                {formatDateNl(tx.createdAt)}
                                                {tx.orderNumber ? ` · ${tx.orderNumber}` : ''}
                                              </div>
                                            </div>
                                            <div className="text-right shrink-0">
                                              <div
                                                className={`font-bold ${
                                                  tx.type === 'redeemed' ? 'text-amber-800' : cityTheme.textClass
                                                }`}
                                              >
                                                {tx.type === 'redeemed' ? '-' : '+'}
                                                {formatEur(tx.amountCents)}
                                              </div>
                                              <div className="text-[10px] text-[#4c5752]">
                                                Saldo: {formatEur(tx.balanceAfterCents)}
                                              </div>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Modal 1: Nieuwe reguliere kortingscode aanmaken */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#1D1C1A]/60 overflow-y-auto">
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-xl shadow-xl max-w-md w-full my-auto max-h-[92vh] flex flex-col overflow-hidden font-sans">
            <div
              className="text-white px-5 py-4 border-b-2 border-[#1D1C1A] flex items-center justify-between shrink-0"
              style={{ backgroundColor: cityTheme.primary }}
            >
              <h3 className="font-extrabold text-sm text-white">Nieuwe kortingscode aanmaken</h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded hover:bg-black/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateCoupon} className="p-5 space-y-4 overflow-y-auto">
              {errorMessage && (
                <div className="bg-red-50 border border-red-400 text-red-900 rounded-lg px-3 py-2 text-xs font-bold">
                  {errorMessage}
                </div>
              )}
              <div>
                <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">Kortingscode</label>
                <input
                  type="text"
                  required
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="Bijv. VRIENDEN10 of VIP2027"
                  className="w-full px-3 py-2.5 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-sm font-mono font-bold uppercase focus:outline-none"
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">Type korting</label>
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as 'percentage' | 'fixed_amount')}
                    className="w-full px-3 py-2.5 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-bold focus:outline-none"
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed_amount">Vast bedrag (€)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">
                    {newType === 'percentage' ? 'Percentage (%)' : 'Bedrag in euro (€)'}
                  </label>
                  <input
                    type="number"
                    step={newType === 'percentage' ? '1' : '0.5'}
                    min="1"
                    required
                    value={newValue}
                    onChange={(e) => setNewValue(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2.5 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-bold focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">Geldig voor festival</label>
                <select
                  value={newCity}
                  onChange={(e) => setNewCity(e.target.value)}
                  className="w-full px-3 py-2.5 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-bold focus:outline-none"
                >
                  <option value="Alle Festivals">Alle Festivals</option>
                  <option value="Den Haag">Alleen Den Haag</option>
                  <option value="Gent">Alleen Gent</option>
                  <option value="Amsterdam">Alleen Amsterdam</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">Max. aantal keer</label>
                  <input
                    type="number"
                    min="1"
                    value={newMaxUses}
                    onChange={(e) => setNewMaxUses(parseInt(e.target.value) || 1)}
                    className="w-full px-3 py-2.5 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-bold focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">Geldig tot en met</label>
                  <input
                    type="date"
                    value={newValidUntil}
                    onChange={(e) => setNewValidUntil(e.target.value)}
                    className="w-full px-3 py-2.5 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-bold focus:outline-none"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-[#c1d4ce] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg text-xs font-bold text-[#4c5752] hover:text-[#1D1C1A] cursor-pointer"
                >
                  Annuleren
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="btn-letterpress px-4 py-2.5 rounded-lg text-xs font-extrabold cursor-pointer"
                >
                  {isSaving ? 'Opslaan...' : 'Kortingscode opslaan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Handmatig cadeaubon aanmaken */}
      {isGiftModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#1D1C1A]/60 overflow-y-auto">
          <div className="bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-xl shadow-xl max-w-lg w-full my-auto max-h-[92vh] flex flex-col overflow-hidden font-sans">
            <div
              className="text-white px-5 py-4 border-b-2 border-[#1D1C1A] flex items-center justify-between shrink-0"
              style={{ backgroundColor: cityTheme.primary }}
            >
              <h3 className="font-extrabold text-sm text-white">Handmatig cadeaubon aanmaken</h3>
              <button
                type="button"
                onClick={() => setIsGiftModalOpen(false)}
                className="p-1 rounded hover:bg-black/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateManualGiftCard} className="p-5 space-y-4 overflow-y-auto">
              {errorMessage && (
                <div className="bg-red-50 border border-red-400 text-red-900 rounded-lg px-3 py-2 text-xs font-bold">
                  {errorMessage}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">Bedrag in euro (€)</label>
                  <input
                    type="number"
                    min="1"
                    max="2500"
                    step="0.5"
                    required
                    value={gcAmountEur}
                    onChange={(e) => setGcAmountEur(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2.5 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-sm font-extrabold focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">Geldig voor</label>
                  <select
                    value={gcCity}
                    onChange={(e) => setGcCity(e.target.value)}
                    className="w-full px-3 py-2.5 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-bold focus:outline-none"
                  >
                    <option value="Alle Festivals">Alle Festivals (DH, AMS & Gent)</option>
                    <option value="Den Haag">Alleen Den Haag</option>
                    <option value="Amsterdam">Alleen Amsterdam</option>
                    <option value="Gent">Alleen Gent</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1.5">Bezorgwijze</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setGcDeliveryMode('self')}
                    className={`px-3 py-2 rounded-lg border-2 text-xs font-bold text-left cursor-pointer ${
                      gcDeliveryMode === 'self'
                        ? 'border-[#1D1C1A] bg-[#FAF7F2]'
                        : 'border-[#DED6C9] bg-white text-[#4c5752]'
                    }`}
                  >
                    Naar koper (zelf geven)
                  </button>
                  <button
                    type="button"
                    onClick={() => setGcDeliveryMode('recipient')}
                    className={`px-3 py-2 rounded-lg border-2 text-xs font-bold text-left cursor-pointer ${
                      gcDeliveryMode === 'recipient'
                        ? 'border-[#1D1C1A] bg-[#FAF7F2]'
                        : 'border-[#DED6C9] bg-white text-[#4c5752]'
                    }`}
                  >
                    Direct naar ontvanger
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">Naam koper / afzender</label>
                  <input
                    type="text"
                    value={gcBuyerName}
                    onChange={(e) => setGcBuyerName(e.target.value)}
                    placeholder="Bijv. Sophie Wapenaar"
                    className="w-full px-3 py-2 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-semibold focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">E-mail koper</label>
                  <input
                    type="email"
                    value={gcBuyerEmail}
                    onChange={(e) => setGcBuyerEmail(e.target.value)}
                    placeholder="naam@voorbeeld.nl"
                    className="w-full px-3 py-2 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-semibold focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">
                    Naam ontvanger (op PDF)
                  </label>
                  <input
                    type="text"
                    value={gcRecipientName}
                    onChange={(e) => setGcRecipientName(e.target.value)}
                    placeholder="Bijv. Jan de Vries"
                    className="w-full px-3 py-2 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-semibold focus:outline-none"
                  />
                </div>
                {gcDeliveryMode === 'recipient' ? (
                  <div>
                    <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">E-mail ontvanger</label>
                    <input
                      type="email"
                      required
                      value={gcRecipientEmail}
                      onChange={(e) => setGcRecipientEmail(e.target.value)}
                      placeholder="ontvanger@voorbeeld.nl"
                      className="w-full px-3 py-2 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-semibold focus:outline-none"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">Geldig tot en met</label>
                    <input
                      type="date"
                      value={gcValidUntil}
                      onChange={(e) => setGcValidUntil(e.target.value)}
                      className="w-full px-3 py-2 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-semibold focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-extrabold text-[#1D1C1A] mb-1">
                  Persoonlijk bericht (optioneel, max. 200 tekens)
                </label>
                <textarea
                  rows={2}
                  maxLength={200}
                  value={gcMessage}
                  onChange={(e) => setGcMessage(e.target.value)}
                  placeholder="Veel plezier op het Whisky Festival!"
                  className="w-full px-3 py-2 bg-[#FAF7F2] border-2 border-[#1D1C1A] rounded-lg text-xs font-semibold focus:outline-none resize-none"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-bold text-[#1D1C1A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={gcSendEmailNow}
                  onChange={(e) => setGcSendEmailNow(e.target.checked)}
                  className="w-4 h-4 accent-[#1D1C1A]"
                />
                <span>Direct per e-mail versturen zodra de bon is aangemaakt</span>
              </label>

              <div className="pt-3 border-t border-[#c1d4ce] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsGiftModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg text-xs font-bold text-[#4c5752] hover:text-[#1D1C1A] cursor-pointer"
                >
                  Annuleren
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="btn-letterpress px-4 py-2.5 rounded-lg text-xs font-extrabold cursor-pointer"
                >
                  {isSaving ? 'Aanmaken...' : 'Cadeaubon uitgeven'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
