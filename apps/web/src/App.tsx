import { lazy, Suspense, useEffect } from 'react';
import { HashRouter, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { BarChart3, BriefcaseBusiness, Flame, LogOut, Fuel, Gauge, HandCoins, Home, Fingerprint, Package, Settings as SettingsIcon, ShoppingCart, Users, Wallet, Wine } from 'lucide-react';
import { useStore } from './lib/store';
import { cn } from './lib/util';
import type { TKey } from './lib/i18n';
import { BrandMark, brandIconUrl } from './components/BrandMark';
import { Login, SetupNeeded, Splash, SyncBadge } from './components/Gate';
import Dashboard from './pages/Dashboard';
import DaySheet from './pages/DaySheet';
import Closing from './pages/Closing';
import Dues from './pages/Dues';
import SettingsPage from './pages/Settings';
import Staff from './pages/Staff';
import Punch from './pages/Punch';
import Team from './pages/Team';
import { staffSession } from './lib/attendance';
import LpgSheet from './pages/LpgSheet';
import LpgReports from './pages/LpgReports';
import { lpgSettings } from './lib/lpg';
import { wineSettings } from './lib/wine';
import WineSheet from './pages/WineSheet';
import WineSell from './pages/WineSell';
import WineStock from './pages/WineStock';
import WineReports from './pages/WineReports';
import type { Business } from './lib/types';

// Charts are heavy – load the reports page on demand.
const Reports = lazy(() => import('./pages/Reports'));

const NAV: { to: string; key: TKey; short?: TKey; icon: typeof Home }[] = [
  { to: '/', key: 'navHome', icon: Home },
  { to: '/sheet', key: 'navSheet', short: 'navSheetShort', icon: Gauge },
  { to: '/closing', key: 'navClosing', short: 'navClosingShort', icon: Wallet },
  { to: '/dues', key: 'navDues', icon: HandCoins },
  { to: '/staff', key: 'navStaff', icon: Users },
  { to: '/reports', key: 'navReports', icon: BarChart3 },
];

const LPG_NAV: typeof NAV = [
  { to: '/lpg', key: 'navLpgSheet', short: 'navLpgSheetShort', icon: Flame },
  { to: '/lpg/reports', key: 'navLpgReports', short: 'navLpgReportsShort', icon: BarChart3 },
];

const WINE_NAV: typeof NAV = [
  { to: '/wine/sell', key: 'navWineSell', short: 'navWineSellShort', icon: ShoppingCart },
  { to: '/wine', key: 'navWineSheet', short: 'navWineSheetShort', icon: Wine },
  { to: '/wine/stock', key: 'navWineStock', short: 'navWineStockShort', icon: Package },
  { to: '/wine/reports', key: 'navWineReports', short: 'navWineReportsShort', icon: BarChart3 },
];

const HOME: Record<Business, string> = { petrol: '/', lpg: '/lpg', wine: '/wine/sell' };
const businessOfPath = (p: string): Business => (p.startsWith('/lpg') ? 'lpg' : p.startsWith('/wine') ? 'wine' : 'petrol');

/** Petrol ⇄ LPG switch. Each business has its own pages; Settings is shared. */
function BusinessToggle({ className, compact }: { className?: string; compact?: boolean }) {
  const { business, setBusiness, allowedBusinesses, t } = useStore();
  const navigate = useNavigate();
  const pick = (b: Business) => {
    if (b === business) return;
    setBusiness(b);
    navigate(HOME[b]);
  };
  const all: { b: Business; label: string; Icon: typeof Fuel; on: string }[] = [
    { b: 'petrol', label: t('bizPetrol'), Icon: Fuel, on: 'bg-brand text-brand-ink' },
    { b: 'lpg', label: t('bizLpg'), Icon: Flame, on: 'bg-cng text-white' },
    { b: 'wine', label: t('bizWine'), Icon: Wine, on: 'bg-premium text-white' },
  ];
  const opts = all.filter((o) => allowedBusinesses.includes(o.b));
  return (
    <div role="radiogroup" aria-label="Business" className={cn('grid rounded-xl border border-line bg-sunk p-1', className)} style={{ gridTemplateColumns: `repeat(${opts.length}, minmax(0, 1fr))` }}>
      {opts.map(({ b, label, Icon, on }) => (
        <button
          key={b}
          role="radio"
          aria-checked={business === b}
          onClick={() => pick(b)}
          className={cn(
            'flex items-center justify-center gap-1.5 rounded-lg font-bold transition',
            compact ? 'gap-1 px-2 py-1.5 text-[11px]' : 'px-2 py-2 text-sm',
            business === b ? `${on} shadow-card` : 'text-ink-2 hover:text-ink'
          )}
        >
          <Icon className={cn('shrink-0', compact ? 'h-3.5 w-3.5' : 'h-4 w-4')} />
          {label}
        </button>
      ))}
    </div>
  );
}

/** Keep the switch in step with the page being viewed (e.g. a link straight to /lpg). */
function useBusinessFromRoute() {
  const { business, setBusiness, allowedBusinesses } = useStore();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (pathname === '/settings' || pathname === '/team' || pathname === '/punch') return;
    const b = businessOfPath(pathname);
    // A manager of one part never lands on another part's pages.
    if (!allowedBusinesses.includes(b)) {
      navigate(HOME[allowedBusinesses[0]], { replace: true });
      return;
    }
    if (b !== business) setBusiness(b);
  }, [pathname, business, setBusiness, allowedBusinesses, navigate]);
}

function useThemeSync() {
  const { data } = useStore();
  const pref = data.settings.theme;
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = pref === 'dark' || (pref === 'system' && mq.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [pref]);
  useEffect(() => {
    document.documentElement.lang = data.settings.language;
  }, [data.settings.language]);
}

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

/** Undo / info messages (also shown on the staff app). */
function Toasts({ className = 'bottom-40 lg:bottom-24' }: { className?: string }) {
  const { toasts, dismissToast } = useStore();
  return (
    <div className={cn('no-print pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4', className)}>
      {toasts.map((ts) => (
        <div
          key={ts.id}
          role="status"
          className={cn('rise pointer-events-auto flex items-center gap-3 rounded-xl py-2.5 pl-4 pr-2 text-sm font-semibold shadow-lift', ts.tone === 'ok' ? 'bg-ink text-bg' : 'bg-warn text-white', !ts.action && 'pr-4')}
        >
          {ts.text}
          {ts.action && (
            <button
              className="rounded-lg bg-bg/15 px-3 py-1 font-bold text-brand hover:bg-bg/25"
              onClick={() => {
                ts.action!.run();
                dismissToast(ts.id);
              }}
            >
              {ts.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function StaffShell() {
  return (
    <>
      <Punch />
      <Toasts className="bottom-24" />
    </>
  );
}

function Shell() {
  const { data, t, cloud, business, role, userName, logout } = useStore();
  const { pathname } = useLocation();
  const manager = role === 'manager';
  // Settings are the owner's alone; a manager sees the team (read only).
  const ownerLinks = [{ to: '/team', key: 'teamTitle' as TKey, icon: Fingerprint }, ...(manager ? [] : [{ to: '/settings', key: 'navSettings' as TKey, icon: SettingsIcon }])];
  const managerChip = manager && (
    <button className="chip border border-line bg-surface px-2.5 py-1 text-ink-2 hover:text-bad" onClick={() => confirm(t('signOut') + '?') && logout()} title={t('signOut')}>
      <BriefcaseBusiness className="h-3.5 w-3.5" /> <span className="max-w-[96px] truncate">{userName || t('roleManager')}</span> <LogOut className="h-3.5 w-3.5" />
    </button>
  );
  useThemeSync();
  useBusinessFromRoute();
  const isLpg = business === 'lpg';
  const isWine = business === 'wine';
  const nav = isLpg ? LPG_NAV : isWine ? WINE_NAV : NAV;
  const bottomNav = business === 'petrol' || manager ? nav : [...nav, { to: '/settings', key: 'navSettings' as TKey, icon: SettingsIcon }];
  const title = isLpg ? lpgSettings(data).businessName : isWine ? wineSettings(data).shopName : data.settings.stationName;
  const tagline = t(isLpg ? 'appTaglineLpg' : isWine ? 'appTaglineWine' : 'appTagline');
  // Browser tab follows the business on screen: its name and its icon.
  useEffect(() => {
    document.title = `${title} · Fuel Ledger`;
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (link) link.href = brandIconUrl(business);
  }, [title, business]);

  // Staff punch page works on its own login – never behind the owner login.
  if (pathname === '/punch') return <StaffShell />;
  if (cloud.mode === 'checking') return <Splash />;
  if (cloud.mode === 'cloud' && cloud.missing.length) return <SetupNeeded missing={cloud.missing} />;
  // A staff member logged in on this phone goes straight to their punch screen.
  if (cloud.mode === 'cloud' && cloud.needLogin) return staffSession.get() ? <StaffShell /> : <Login />;
  if (cloud.mode === 'cloud' && !cloud.loaded) {
    return cloud.status === 'error' || cloud.status === 'offline' ? (
      <SetupNeeded missing={[cloud.error ?? t('cantReach')]} />
    ) : (
      <Splash />
    );
  }

  return (
    <div className="min-h-screen lg:flex">
      <ScrollTop />
      {/* Desktop rail */}
      <aside className="no-print sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-line bg-surface/70 px-4 py-6 backdrop-blur lg:flex">
        <div className="flex items-center gap-3 px-2">
          <BrandMark business={business} className="h-10 w-10 shrink-0" />
          <div className="min-w-0">
            <div className="truncate font-display text-[15px] font-extrabold leading-tight">{title}</div>
            <div className="truncate text-xs text-ink-3">{tagline}</div>
          </div>
        </div>
        <BusinessToggle className="mt-6" />
        <nav className="mt-4 flex flex-col gap-1">
          {[...nav, ...ownerLinks].map(({ to, key, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/' || to === '/lpg' || to === '/wine'}
              className={({ isActive }) =>
                cn(
                  'group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition',
                  isActive ? 'bg-ink text-bg' : 'text-ink-2 hover:bg-sunk hover:text-ink'
                )
              }
            >
              <Icon className="h-[18px] w-[18px]" />
              {t(key)}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto space-y-2 rounded-xl border border-dashed border-line p-3 text-xs leading-relaxed text-ink-3">
          <SyncBadge />
          {managerChip}
          {cloud.mode === 'local' && <div>{t('savedLocal')}</div>}
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Mobile top bar */}
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line bg-bg/85 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark business={business} className="h-8 w-8 shrink-0" />
            <div className="hidden truncate font-display text-[15px] font-extrabold sm:block">{title}</div>
          </div>
          <BusinessToggle compact className="shrink-0" />
          <div className="flex items-center gap-1">
          <SyncBadge compact />
          <NavLink to="/team" className={({ isActive }) => cn('btn-quiet px-2', isActive && 'bg-sunk text-ink')} aria-label={t('teamTitle')} title={t('teamTitle')}>
            <Fingerprint className="h-5 w-5" />
          </NavLink>
          {manager ? (
            managerChip
          ) : (
            <>
              <NavLink to="/settings" className={({ isActive }) => cn('btn-quiet', isActive && 'bg-sunk text-ink')} aria-label={t('navSettings')}>
                <SettingsIcon className="h-5 w-5" />
              </NavLink>
            </>
          )}
          </div>
        </header>

        <main className="print-full mx-auto w-full max-w-6xl px-4 pb-28 pt-5 sm:px-6 lg:px-10 lg:pb-12 lg:pt-8">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/sheet" element={<DaySheet />} />
            <Route path="/closing" element={<Closing />} />
            <Route path="/dues" element={<Dues />} />
            <Route path="/staff" element={<Staff />} />
            <Route path="/reports" element={<Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-sunk" />}><Reports /></Suspense>} />
            <Route path="/lpg" element={<LpgSheet />} />
            <Route path="/lpg/reports" element={<LpgReports />} />
            <Route path="/wine" element={<WineSheet />} />
            <Route path="/wine/sell" element={<WineSell />} />
            <Route path="/wine/stock" element={<WineStock />} />
            <Route path="/wine/reports" element={<WineReports />} />
            <Route path="/team" element={<Team />} />
            <Route path="/settings" element={manager ? <Dashboard /> : <SettingsPage />} />
            <Route path="*" element={<Dashboard />} />
          </Routes>
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <div className="mx-auto grid max-w-lg" style={{ gridTemplateColumns: `repeat(${bottomNav.length}, minmax(0, 1fr))` }}>
          {bottomNav.map(({ to, key, short, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/' || to === '/lpg' || to === '/wine'}
              className={({ isActive }) =>
                cn('relative flex flex-col items-center gap-1 py-2.5 text-[10.5px] font-semibold transition', isActive ? 'text-brand' : 'text-ink-3')
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && <span className="absolute top-0 h-0.5 w-8 rounded-full bg-brand" />}
                  <Icon className="h-5 w-5" />
                  <span className="max-w-full truncate px-0.5">{t(short ?? key)}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>

      <Toasts />
    </div>
  );
}

export default function App() {
  return (
    <HashRouter>
      <Shell />
    </HashRouter>
  );
}
