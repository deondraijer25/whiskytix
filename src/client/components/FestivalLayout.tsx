import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  LayoutDashboard,
  ShoppingBag,
  Layers,
  Activity,
  Ticket,
  QrCode,
  LogOut,
  ChevronDown,
  Menu,
  X,
  Building2,
  Users,
} from 'lucide-react';
import { INITIAL_FESTIVALS } from '../data/mockData';
import { getCityTheme } from '../data/cityThemes';
import { FestivalBadgeLogo } from './FestivalBadgeLogo';
import { Footer } from './Footer';
import { useEnvironment } from '../context/EnvironmentContext';

const CITY_THEMES: Record<string, {
  primary: string;
  dotColor: string;
  activeTabBg: string;
  iconActiveColor: string;
  iconColor: string;
}> = {
  gent: {
    primary: '#1E3A8A',
    dotColor: 'bg-[#1E3A8A]',
    activeTabBg: 'bg-[#1E3A8A] text-white',
    iconActiveColor: 'text-[#BFDBFE]',
    iconColor: 'text-[#1E3A8A]',
  },
  denhaag: {
    primary: '#006448',
    dotColor: 'bg-[#006448]',
    activeTabBg: 'bg-[#006448] text-white',
    iconActiveColor: 'text-[#e4d5c4]',
    iconColor: 'text-[#006448]',
  },
  amsterdam: {
    primary: '#8C0223',
    dotColor: 'bg-[#8C0223]',
    activeTabBg: 'bg-[#8C0223] text-white',
    iconActiveColor: 'text-[#FECDD3]',
    iconColor: 'text-[#8C0223]',
  },
};

interface FestivalLayoutProps {
  children: React.ReactNode;
}

export const FestivalLayout: React.FC<FestivalLayoutProps> = ({ children }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { cityId = 'denhaag' } = useParams<{ cityId: string }>();
  const { env: mollieEnv } = useEnvironment();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [cityDropdownOpen, setCityDropdownOpen] = useState(false);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);

  const cityDropdownRef = useRef<HTMLDivElement>(null);
  const userDropdownRef = useRef<HTMLDivElement>(null);

  const currentFestival =
    INITIAL_FESTIVALS.find((f: any) => f.id === cityId) || INITIAL_FESTIVALS[0];

  const theme = CITY_THEMES[cityId] || CITY_THEMES.denhaag;

  const authData = useMemo(() => {
    try {
      const raw = localStorage.getItem('whiskytix_auth');
      if (raw) return JSON.parse(raw);
    } catch {
      // fallback
    }
    return { user: 'Deon Draijer', email: 'beheer@whiskyfestival.nl', role: 'admin' };
  }, []);

  const initials = useMemo(() => {
    const userName = String(authData?.user || 'DD').trim();
    const parts = userName.split(/\s+/);
    if (parts.length >= 2 && parts[0] && parts[parts.length - 1]) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return userName.slice(0, 2).toUpperCase() || 'DD';
  }, [authData]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (cityDropdownRef.current && !cityDropdownRef.current.contains(target)) {
        setCityDropdownOpen(false);
      }
      if (userDropdownRef.current && !userDropdownRef.current.contains(target)) {
        setUserDropdownOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setCityDropdownOpen(false);
        setUserDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const festivalNavItems = [
    {
      label: 'Overzicht',
      path: `/admin/festival/${cityId}`,
      exact: true,
      icon: LayoutDashboard,
    },
    {
      label: 'Bestellingen',
      path: `/admin/festival/${cityId}/orders`,
      icon: ShoppingBag,
    },
    {
      label: 'Zaalcapaciteit',
      path: `/admin/festival/${cityId}/inventory`,
      icon: Layers,
    },
    {
      label: 'Deurmonitor',
      path: `/admin/festival/${cityId}/door`,
      icon: Activity,
    },
    {
      label: 'Kortingscodes',
      path: `/admin/festival/${cityId}/coupons`,
      icon: Ticket,
    },
    {
      label: 'Ticket & QR',
      path: `/admin/festival/${cityId}/tickets`,
      icon: QrCode,
    },
  ];

  const handleLogout = () => {
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    localStorage.removeItem('whiskytix_auth');
    navigate('/admin/login');
  };

  const handleCitySwitch = (newCityId: string) => {
    setCityDropdownOpen(false);
    // Keep current subpage if possible
    const currentSubPage = location.pathname.split('/').pop() || 'orders';
    const targetSubPage = ['orders', 'inventory', 'door', 'coupons', 'tickets'].includes(currentSubPage)
      ? targetSubPageOrDefault(currentSubPage)
      : '';
    if (targetSubPage) {
      navigate(`/admin/festival/${newCityId}/${targetSubPage}`);
    } else {
      navigate(`/admin/festival/${newCityId}`);
    }
  };

  function targetSubPageOrDefault(sub: string) {
    return sub;
  }

  const cityTheme = getCityTheme(cityId);

  return (
    <div
      className="min-h-screen bg-[#FAF7F2] bg-parchment-pattern flex flex-col font-sans text-[#1D1C1A] overflow-x-clip"
      style={
        {
          '--city-primary': cityTheme.primary,
          '--city-light': cityTheme.light,
          '--city-border': cityTheme.border,
        } as React.CSSProperties
      }
    >
      {/* Main Header: 2-Level Festival Hub Navigation */}
      <div className="bg-[#FCFAF7] border-b-2 border-[#1D1C1A] shadow-sm sticky top-0 z-40">
        {/* Level 1: Global Platform Bar & Festival Switcher */}
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 sm:h-20">
            
            {/* Left: Whiskytix Logo + Back to Cockpit & Active Festival Breadcrumb */}
            <div className="flex items-center gap-1.5 sm:gap-4 min-w-0">
              <Link to="/admin" title="Centrale Cockpit" className="focus:outline-none shrink-0">
                <FestivalBadgeLogo cityId="whiskytix" className="-mb-6 sm:-mb-8" />
              </Link>

              <div className="flex items-center gap-1 sm:gap-2 pl-1.5 sm:pl-3 border-l-2 border-[#c1d4ce] min-w-0">
                <Link
                  to="/admin"
                  className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded text-xs font-bold text-[#4c5752] hover:text-[#1D1C1A] hover:bg-[#FAF7F2] transition-all group shrink-0"
                  title="Terug naar Centrale Cockpit"
                >
                  <ArrowLeft className={`w-3.5 h-3.5 group-hover:-translate-x-0.5 transition-transform ${cityTheme.textClass}`} />
                  <span className="hidden sm:inline">Cockpit</span>
                </Link>
                <span className="hidden sm:inline text-[#c1d4ce] font-bold">/</span>
                <span className="hidden sm:flex text-xs font-extrabold text-[#1D1C1A] items-center gap-1.5 truncate">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${theme.dotColor}`}></span>
                  <span className="hidden md:inline">{currentFestival.name}</span>
                  <span className="md:hidden truncate">{cityId === 'denhaag' ? 'Den Haag' : cityId === 'amsterdam' ? 'Amsterdam' : 'Gent'} Hub</span>
                </span>
              </div>
            </div>

            {/* Right: City Switcher, Quick Scanner & Profile Dropdown */}
            <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
              {/* Fast City Switcher */}
              <div className="relative" ref={cityDropdownRef}>
                <button
                  type="button"
                  onClick={() => setCityDropdownOpen(!cityDropdownOpen)}
                  aria-expanded={cityDropdownOpen}
                  className={`h-9 sm:h-10 bg-[#FAF7F2] ${cityTheme.hoverBg} border-2 border-[#1D1C1A] px-2 sm:px-3 rounded font-bold text-xs text-[#1D1C1A] flex items-center gap-1.5 sm:gap-2 shadow-[2px_2px_0px_rgba(29,28,26,0.9)] cursor-pointer transition-all shrink-0`}
                  title="Wissel van festival locatie"
                >
                  <Building2 className={`w-4 h-4 ${cityTheme.textClass}`} />
                  <span className="hidden md:inline text-[#4c5752] font-semibold">Kies een HUB:</span>
                  <span className={`${cityTheme.textClass} font-extrabold`}>
                    {cityId === 'denhaag' ? 'Den Haag' : cityId === 'amsterdam' ? 'Amsterdam' : 'Gent'}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#4c5752]" />
                </button>

                {cityDropdownOpen && (
                  <div className="fixed inset-x-3 top-16 sm:top-auto sm:inset-x-auto sm:absolute sm:right-0 mt-2 sm:w-64 bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg shadow-xl py-1 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                    <div className="px-3 py-2 border-b border-[#c1d4ce] text-xs font-bold text-[#4c5752]">
                      Kies een HUB
                    </div>
                    {INITIAL_FESTIVALS.map((fest: any) => {
                      const festTheme = getCityTheme(fest.id);
                      return (
                        <button
                          key={fest.id}
                          type="button"
                          onClick={() => handleCitySwitch(fest.id)}
                          className={`w-full text-left px-3 py-2.5 text-xs font-bold flex items-center justify-between hover:bg-[#FAF7F2] cursor-pointer transition-colors ${
                            fest.id === cityId
                              ? `${festTheme.activeRowClass} font-extrabold`
                              : 'text-[#1D1C1A]'
                          }`}
                        >
                          <div>
                            <div className="font-extrabold">{fest.name}</div>
                            <div className="text-[11px] text-[#4c5752]">{fest.dates}</div>
                          </div>
                          {fest.id === cityId && (
                            <span className={`text-[10px] ${festTheme.activeBtnClass} px-1.5 py-0.5 rounded font-bold`}>
                              Actief
                            </span>
                          )}
                        </button>
                      );
                    })}
                    <div className="border-t border-[#c1d4ce] my-1"></div>
                    <Link
                      to="/admin/iws-leden"
                      onClick={() => setCityDropdownOpen(false)}
                      className="w-full text-left px-3 py-2.5 text-xs font-bold flex items-center justify-between hover:bg-[#FAF7F2] text-[#1D1C1A] transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-[#774d35] shrink-0" />
                        <div>
                          <div className="font-extrabold">IWS Ledenbestand</div>
                          <div className="text-[11px] text-[#4c5752]">International Whisky Society</div>
                        </div>
                      </div>
                      <span className="text-[10px] bg-[#774d35] text-[#fff5dc] px-1.5 py-0.5 rounded font-extrabold">
                        IWS
                      </span>
                    </Link>
                  </div>
                )}
              </div>

              {/* Quick Scanner PWA Button */}
              <Link
                to={`/admin/festival/${cityId}/scan`}
                className={`hidden md:flex h-10 items-center gap-2 px-3 rounded border-2 border-[#1D1C1A] ${theme.activeTabBg} text-xs font-bold shadow-[2px_2px_0px_rgba(29,28,26,0.9)] transition-all cursor-pointer shrink-0`}
                title={`Deurscanner ${currentFestival.name}`}
              >
                <QrCode className={`w-4 h-4 ${theme.iconActiveColor}`} />
                <span>Scanner</span>
              </Link>

              {/* User Profile & Settings Dropdown (desktop >= lg; op mobiel/tablet onder Menu) */}
              <div className="hidden lg:block relative" ref={userDropdownRef}>
                <button
                  type="button"
                  onClick={() => setUserDropdownOpen(!userDropdownOpen)}
                  aria-expanded={userDropdownOpen}
                  className={`h-9 sm:h-10 flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 rounded border-2 border-[#1D1C1A] transition-all cursor-pointer shrink-0 shadow-[2px_2px_0px_rgba(29,28,26,0.9)] ${
                    userDropdownOpen
                      ? cityTheme.softBg
                      : `bg-[#FAF7F2] ${cityTheme.hoverBg}`
                  }`}
                  title="Beheerder Profiel & Instellingen"
                >
                  <div className="w-6 h-6 rounded bg-[#caac8e] border border-[#1D1C1A] flex items-center justify-center font-extrabold text-[11px] text-[#1D1C1A] shrink-0">
                    {initials}
                  </div>
                  <span className="text-xs font-extrabold text-[#1D1C1A] hidden sm:inline">
                    {authData.user || 'Deon Draijer'}
                  </span>
                  <ChevronDown
                    className={`hidden sm:block w-3.5 h-3.5 text-[#4c5752] transition-transform duration-200 ${
                      userDropdownOpen ? `rotate-180 ${cityTheme.textClass}` : ''
                    }`}
                  />
                </button>

                {userDropdownOpen && (
                  <div className="fixed inset-x-3 top-16 sm:top-auto sm:inset-x-auto sm:absolute sm:right-0 mt-2 sm:w-64 bg-[#FCFAF7] border-2 border-[#1D1C1A] rounded-lg shadow-xl py-1 z-50 font-sans">
                    <div className="px-4 py-3 border-b border-[#c1d4ce] bg-[#FAF7F2]">
                      <div className="text-xs font-extrabold text-[#1D1C1A] truncate">
                        {authData.user || 'Deon Draijer'}
                      </div>
                      <div className="text-xs text-[#4c5752] font-medium truncate mt-0.5">
                        {authData.email || 'beheer@whiskyfestival.nl'}
                      </div>
                      <div className={`mt-1.5 inline-flex items-center px-2 py-0.5 rounded text-[9px] font-extrabold uppercase tracking-wider border ${cityTheme.badgeClass}`}>
                        {authData.role === 'admin' ? 'Superadmin Rechten' : 'Scanner / Beheer'}
                      </div>
                    </div>

                    <div className="py-1">
                      <Link
                        to="/admin/users"
                        onClick={() => setUserDropdownOpen(false)}
                        className={`flex items-center gap-2.5 px-4 py-2.5 text-xs font-bold transition-colors ${
                          location.pathname === '/admin/users'
                            ? `${cityTheme.softBg} ${cityTheme.textClass} font-extrabold`
                            : 'text-[#1D1C1A] hover:bg-[#FAF7F2]'
                        }`}
                      >
                        <Users className={`w-4 h-4 ${cityTheme.textClass}`} />
                        <div className="flex-1">
                          <div className="font-extrabold">Beheerders & Team</div>
                          <div className="text-[10px] text-[#4c5752] font-normal">
                            Accounts, rollen & scanner PINs
                          </div>
                        </div>
                      </Link>

                      <Link
                        to={`/admin/festival/${cityId}/scan`}
                        onClick={() => setUserDropdownOpen(false)}
                        className="flex md:hidden items-center gap-2.5 px-4 py-2.5 text-xs font-bold text-[#1D1C1A] hover:bg-[#FAF7F2] hover:text-[#006448] transition-colors"
                      >
                        <QrCode className={`w-4 h-4 ${theme.iconColor}`} />
                        <div className="flex-1">
                          <div className="font-extrabold">Deurscanner {currentFestival.city}</div>
                          <div className="text-[10px] text-[#4c5752] font-normal">
                            Mobiele camera ticket scanner
                          </div>
                        </div>
                      </Link>
                    </div>

                    <div className="border-t border-[#c1d4ce] my-1"></div>

                    <div className="p-1">
                      <button
                        type="button"
                        onClick={() => {
                          setUserDropdownOpen(false);
                          handleLogout();
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-xs font-extrabold text-red-800 hover:bg-red-50 hover:text-red-900 rounded transition-colors text-left cursor-pointer"
                      >
                        <LogOut className="w-4 h-4 text-red-700" />
                        <span>Veilig Uitloggen</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Mobile hamburger toggle */}
              <button
                type="button"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                className="lg:hidden p-1.5 sm:p-2 rounded border-2 border-[#1D1C1A] bg-[#FAF7F2] text-[#1D1C1A] shadow-[2px_2px_0px_rgba(29,28,26,0.8)] cursor-pointer"
                aria-label="Menu"
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Level 2: Dedicated Festival Hub Sub-navigation Tabs with Dynamic Festival Theme */}
        <div className="hidden lg:block bg-[#FCFAF7] border-t border-[#c1d4ce]/80">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
            <nav className="flex items-center justify-end gap-1.5 xl:gap-2 py-2 pl-36 overflow-x-auto scrollbar-none">
              {festivalNavItems.map((item) => {
                const isActive = item.exact
                  ? location.pathname === item.path || location.pathname === `${item.path}/overview`
                  : location.pathname.startsWith(item.path);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all shrink-0 ${
                      isActive
                        ? `${theme.activeTabBg} border-2 border-[#1D1C1A] shadow-[2px_2px_0px_rgba(29,28,26,0.9)]`
                        : 'text-[#4c5752] hover:text-[#1D1C1A] hover:bg-[#FAF7F2] border border-transparent'
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 ${isActive ? theme.iconActiveColor : theme.iconColor}`} />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
        </div>

        {/* Mobile Menu Dropdown */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t-2 border-[#1D1C1A] bg-[#FCFAF7] p-4 space-y-2.5 shadow-xl max-h-[calc(100vh-4rem)] overflow-y-auto">
            {/* Profielblok */}
            <div className="flex items-center gap-3 p-3 rounded-lg bg-[#FAF7F2] border-2 border-[#1D1C1A] shadow-[2px_2px_0px_rgba(29,28,26,0.9)]">
              <div className="w-9 h-9 rounded bg-[#caac8e] border-2 border-[#1D1C1A] flex items-center justify-center font-extrabold text-xs text-[#1D1C1A] shrink-0">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-extrabold text-[#1D1C1A] truncate">
                  {authData.user || 'Deon Draijer'}
                </div>
                <div className="text-[11px] text-[#4c5752] font-medium truncate">
                  {authData.email || 'beheer@whiskyfestival.nl'}
                </div>
              </div>
              <span className="shrink-0 inline-flex items-center px-2 py-0.5 rounded text-[9px] font-extrabold uppercase tracking-wider bg-[#d8e7e2] text-[#006448] border border-[#8ba198]">
                {authData.role === 'admin' ? 'Admin' : 'Scanner'}
              </span>
            </div>

            <div className="flex items-center justify-between pt-1 pb-1 border-b border-[#c1d4ce]">
              <span className="text-xs font-bold text-[#4c5752]">
                Navigatie {currentFestival.edition}:
              </span>
              <span className={`text-[10px] text-white px-2 py-0.5 rounded font-bold ${theme.dotColor}`}>
                {mollieEnv === 'live' ? 'Live verkoop' : 'Testomgeving'}
              </span>
            </div>

            <Link
              to="/admin"
              onClick={() => setMobileMenuOpen(false)}
              className="flex items-center gap-2.5 px-3 py-2 rounded font-bold text-xs text-[#1D1C1A] bg-[#FAF7F2] border-2 border-[#c1d4ce]"
            >
              <ArrowLeft className="w-4 h-4 text-[#006448]" />
              <span>Terug naar Centrale Cockpit</span>
            </Link>

            {festivalNavItems.map((item) => {
              const isActive = item.exact
                ? location.pathname === item.path || location.pathname === `${item.path}/overview`
                : location.pathname.startsWith(item.path);
              const Icon = item.icon;
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded font-bold text-xs border-2 transition-all ${
                    isActive
                      ? `${theme.activeTabBg} border-[#1D1C1A] shadow-[2px_2px_0px_rgba(29,28,26,0.9)]`
                      : 'bg-[#FAF7F2] text-[#4c5752] border-[#c1d4ce]'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${isActive ? theme.iconActiveColor : theme.iconColor}`} />
                  <span>{item.label}</span>
                </Link>
              );
            })}

            <div className="pt-2 border-t border-[#c1d4ce] space-y-2">
              <Link
                to={`/admin/festival/${cityId}/scan`}
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-2 px-3 py-2 rounded font-extrabold text-xs ${theme.activeTabBg} border-2 border-[#1D1C1A]`}
              >
                <QrCode className="w-4 h-4" />
                <span>Open scanner {currentFestival.city}</span>
              </Link>
              <Link
                to="/admin/users"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center gap-2 px-3 py-2 rounded font-bold text-xs text-[#1D1C1A] bg-[#FAF7F2] border-2 border-[#c1d4ce] hover:border-[#1D1C1A]"
              >
                <Users className="w-4 h-4 text-[#006448]" />
                <span>Beheerders & Team</span>
              </Link>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  handleLogout();
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-extrabold text-red-800 hover:bg-red-50 hover:text-red-900 rounded cursor-pointer"
              >
                <LogOut className="w-4 h-4 text-red-700" />
                <span>Veilig Uitloggen</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 pt-14 sm:pt-16 md:pt-20 lg:pt-8 pb-3 sm:pb-6 lg:pb-8">
        {children}
      </main>

      {/* Footer */}
      <Footer className="pb-24 lg:pb-8" />

      {/* Mobile Bottom Dock Bar */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#FCFAF7] border-t-2 border-[#1D1C1A] px-1 sm:px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] shadow-[0px_-4px_10px_rgba(0,0,0,0.08)] grid grid-cols-6 gap-0.5 items-center">
        <Link
          to={`/admin/festival/${cityId}`}
          className={`flex flex-col items-center py-1 px-0.5 sm:px-2 min-w-0 rounded font-extrabold text-[9px] sm:text-[10px] ${
            location.pathname === `/admin/festival/${cityId}` || location.pathname === `/admin/festival/${cityId}/overview`
              ? theme.iconColor
              : 'text-[#4c5752]'
          }`}
        >
          <LayoutDashboard className="w-4 h-4 mb-0.5 shrink-0" />
          <span className="truncate w-full text-center">Overzicht</span>
        </Link>
        <Link
          to={`/admin/festival/${cityId}/orders`}
          className={`flex flex-col items-center py-1 px-0.5 sm:px-2 min-w-0 rounded font-extrabold text-[9px] sm:text-[10px] ${
            location.pathname.includes('/orders') ? theme.iconColor : 'text-[#4c5752]'
          }`}
        >
          <ShoppingBag className="w-4 h-4 mb-0.5 shrink-0" />
          <span className="truncate w-full text-center">Orders</span>
        </Link>
        <Link
          to={`/admin/festival/${cityId}/inventory`}
          className={`flex flex-col items-center py-1 px-0.5 sm:px-2 min-w-0 rounded font-extrabold text-[9px] sm:text-[10px] ${
            location.pathname.includes('/inventory') ? theme.iconColor : 'text-[#4c5752]'
          }`}
        >
          <Layers className="w-4 h-4 mb-0.5 shrink-0" />
          <span className="truncate w-full text-center">Zalen</span>
        </Link>
        <Link
          to={`/admin/festival/${cityId}/door`}
          className={`flex flex-col items-center py-1 px-0.5 sm:px-2 min-w-0 rounded font-extrabold text-[9px] sm:text-[10px] ${
            location.pathname.includes('/door') ? theme.iconColor : 'text-[#4c5752]'
          }`}
        >
          <Activity className="w-4 h-4 mb-0.5 shrink-0" />
          <span className="truncate w-full text-center">Deur</span>
        </Link>
        <Link
          to={`/admin/festival/${cityId}/scan`}
          className={`flex flex-col items-center py-1 px-0.5 sm:px-2 min-w-0 rounded-lg font-extrabold text-[9px] sm:text-[10px] ${theme.activeTabBg} border border-[#1D1C1A] shadow-[1px_1px_0px_rgba(29,28,26,0.9)]`}
        >
          <QrCode className="w-4 h-4 mb-0.5 shrink-0" />
          <span className="truncate w-full text-center">Scanner</span>
        </Link>
        <Link
          to="/admin"
          className="flex flex-col items-center py-1 px-0.5 sm:px-2 min-w-0 rounded font-extrabold text-[9px] sm:text-[10px] text-[#4c5752]"
        >
          <ArrowLeft className="w-4 h-4 mb-0.5 shrink-0" />
          <span className="truncate w-full text-center">Cockpit</span>
        </Link>
      </div>
    </div>
  );
};
