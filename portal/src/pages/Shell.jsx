import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { useLanguage } from '../i18n/index.jsx';
import { useConfirm } from '../components/ui.jsx';
import { OverviewPage } from './OverviewPage.jsx';
import { RequestsPage } from './RequestsPage.jsx';
import { AccountsPage } from './AccountsPage.jsx';
import { CatalogPage } from './CatalogPage.jsx';
import { WorkPayPage } from './WorkPayPage.jsx';
import { AnalyticsPage } from './AnalyticsPage.jsx';
import { ReportsPage } from './ReportsPage.jsx';
import { AuditPage } from './AuditPage.jsx';
import { useRepo } from '../lib/context.jsx';
import { Icon } from '../components/icons.jsx';

/**
 * Menu icons = the app's Material icons (Ken, 2026-12-21: one icon set for
 * the app and the portal). Outlined when not selected, filled when
 * selected – like the app's bottom bar. Same meaning, same icon:
 * home = Home/Overview, groups = people (Dina's Employees, Accounts),
 * how_to_reg = sign-up requests, checkroom = styles and prices,
 * payments = work and payments (Module 4), fact_check = audit trail,
 * bar_chart = analytics (Module 5), summarize = reports (Module 6).
 */
const tabs = [
  { id: 'overview', label: 'navOverview', icon: 'home' },
  { id: 'requests', label: 'navRequests', icon: 'how_to_reg' },
  { id: 'accounts', label: 'navAccounts', icon: 'groups' },
  { id: 'catalog', label: 'navCatalog', icon: 'checkroom' },
  { id: 'workpay', label: 'navWorkPay', icon: 'payments' },
  { id: 'analytics', label: 'navAnalytics', icon: 'bar_chart' },
  { id: 'reports', label: 'navReports', icon: 'summarize' },
  { id: 'audit', label: 'navAudit', icon: 'fact_check' },
];

/**
 * Ken's M4-01 note (2026-12-21): one side bar, the items grouped under a
 * title (no bottom menu). On a narrow window the same side bar slides in
 * from the left with the ☰ menu button.
 */
const groups = [
  { title: null, ids: ['overview'] },
  { title: 'navGroupPeople', ids: ['requests', 'accounts'] },
  { title: 'navGroupProduction', ids: ['catalog', 'workpay', 'analytics'] },
  { title: 'navGroupRecords', ids: ['reports', 'audit'] },
];

/**
 * Pages with a red count (Ken, 2026-12-22). Accounts counts only NEW
 * accounts; Catalog and Audit trail have no count.
 */
const countedPages = ['overview', 'requests', 'accounts', 'workpay'];
const tabIcon = (x, on) => (on ? x.icon : `${x.icon}_outlined`);

/**
 * Signed-in layout: the navy side bar (grouped, with red counts – Ken's
 * M4-01 and M4-10 notes) is always on the left from 840 px; below that it
 * slides in with the ☰ button. Top bar: page name, language, the Super
 * Admin's name (from 600 px) and Log out (asks first).
 */
export function Shell({ me }) {
  const { t, lang, setLang } = useLanguage();
  const auth = useAuth();
  const confirm = useConfirm();
  const [tab, setTab] = useState('overview');
  // Bumped after changes so every page reloads its data.
  const [version, setVersion] = useState(0);
  const changed = () => setVersion((v) => v + 1);
  // Overview's warnings open Work & pay already filtered (e.g. 'offline').
  const [workPayFlag, setWorkPayFlag] = useState(null);
  const repo = useRepo();
  const pending = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Ken's M4-10 note: red counts – new things per page since it was opened.
  const [badges, setBadges] = useState({});
  const tabRef = useRef(tab);
  useEffect(() => {
    tabRef.current = tab;
  }, [tab]);

  useEffect(() => {
    if (!repo.badges) return undefined;
    let alive = true;
    repo.badges().then(
      (counts) => {
        if (!alive) return;
        const page = tabRef.current;
        if (counts[page] > 0) {
          // New things on the page that is open: seen now.
          repo.markSeen(page).catch(() => {});
          counts = { ...counts, [page]: 0 };
        }
        setBadges(counts);
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [repo, version]);

  // The page on screen is seen (its count goes away).
  useEffect(() => {
    if (!repo.markSeen || !countedPages.includes(tab)) return;
    repo.markSeen(tab).catch(() => {});
  }, [repo, tab]);

  // Esc closes the slide-in menu.
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  // Module 4 (Ken: real time): any change on the server reloads the open
  // page; changes that arrive together are grouped (0.4 s).
  useEffect(() => {
    if (!repo.listen) return undefined;
    const stop = repo.listen(() => {
      clearTimeout(pending.current);
      pending.current = setTimeout(() => setVersion((v) => v + 1), 400);
    });
    return () => {
      clearTimeout(pending.current);
      stop();
    };
  }, [repo]);

  const openTab = (id, flag = null) => {
    setWorkPayFlag(flag);
    setTab(id);
    setMenuOpen(false);
  };

  const logOut = async () => {
    const ok = await confirm({
      title: t('logoutConfirmTitle'),
      body: t('logoutConfirmBody'),
      confirmLabel: t('logout'),
    });
    if (ok) await auth.signOut();
  };

  const current = tabs.find((x) => x.id === tab);
  // The page on screen never shows a count (it is being seen).
  const counts = { ...badges, [tab]: 0 };

  return (
    <div className="shell">
      {menuOpen && <div className="nav-backdrop" onClick={() => setMenuOpen(false)} aria-hidden="true" />}
      <nav
        id="side-nav"
        className={`side-nav${menuOpen ? ' side-nav-open' : ''}`}
        aria-label={t('portalSubtitle')}
      >
        <div className="side-brand">
          <div className="side-logo">
            <img src="/logo_mark.png" alt="" />
          </div>
          <div>
            <div className="side-brand-name">{t('brandName')}</div>
            <div className="side-brand-sub">{t('portalSubtitle')}</div>
          </div>
        </div>
        {groups.map((g) => (
          <div className="side-group" key={g.title ?? 'main'}>
            {g.title && <div className="side-group-title">{t(g.title)}</div>}
            {g.ids.map((id) => {
              const x = tabs.find((y) => y.id === id);
              const count = countedPages.includes(id) ? (counts[id] ?? 0) : 0;
              return (
                <button
                  key={id}
                  type="button"
                  className={`side-item${tab === id ? ' side-item-on' : ''}`}
                  aria-current={tab === id ? 'page' : undefined}
                  aria-label={count > 0 ? `${t(x.label)} (${t('newCount', { count })})` : undefined}
                  onClick={() => openTab(id)}
                >
                  <span aria-hidden="true" className="side-icon">
                    <Icon name={tabIcon(x, tab === id)} size={22} />
                  </span>
                  <span className="side-label">{t(x.label)}</span>
                  {count > 0 && (
                    <span className="count-badge" aria-hidden="true">
                      {count > 99 ? '99+' : count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="shell-main">
        <header className="top-bar">
          <div className="top-title">
            <button
              type="button"
              className="menu-btn"
              aria-label={t('openMenu')}
              aria-expanded={menuOpen}
              aria-controls="side-nav"
              onClick={() => setMenuOpen(true)}
            >
              <Icon name="menu" size={24} />
              {countedPages.some((id) => counts[id] > 0) && <span className="menu-dot" aria-hidden="true" />}
            </button>
            <span className="crumb">{t('portalSubtitle')} /</span> <b>{t(current.label)}</b>
          </div>
          <div className="top-actions">
            <button
              type="button"
              className="btn btn-outline btn-small"
              aria-label={t('languageLabel')}
              title={t('languageLabel')}
              onClick={() => setLang(lang === 'en' ? 'fil' : 'en')}
            >
              <Icon name="language" size={18} />
              {lang === 'en' ? 'EN · FIL' : 'FIL · EN'}
            </button>
            <span className="top-user">
              {me.fullName} · {t('superAdmin')}
            </span>
            <button type="button" className="btn btn-outline btn-small" onClick={logOut}>
              <Icon name="logout" size={18} />
              {t('logout')}
            </button>
          </div>
        </header>

        <main className="page-area">
          {tab === 'overview' && <OverviewPage me={me} version={version} onOpen={openTab} />}
          {tab === 'requests' && <RequestsPage version={version} onChanged={changed} />}
          {tab === 'accounts' && <AccountsPage me={me} version={version} onChanged={changed} />}
          {tab === 'catalog' && <CatalogPage version={version} onChanged={changed} />}
          {tab === 'workpay' && <WorkPayPage key={workPayFlag ?? 'all'} version={version} flag={workPayFlag} />}
          {tab === 'analytics' && <AnalyticsPage version={version} onOpen={openTab} />}
          {tab === 'reports' && <ReportsPage version={version} />}
          {tab === 'audit' && <AuditPage version={version} />}
        </main>
      </div>

    </div>
  );
}

/** Standard page head: eyebrow-free title + subtitle, optional main action. */
export function PageHead({ title, subtitle, action }) {
  return (
    <div className="page-head">
      <div>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

/** Headline numbers: all in one row on wide content, two per row otherwise. */
export function Metrics({ items }) {
  return (
    <div className="metrics" data-count={items.length}>
      {items.map(({ label, value, tone, note }) => (
        <div className="metric" key={label}>
          <span className="metric-label">{label}</span>
          <b className={`metric-value${tone ? ` metric-${tone}` : ''}`}>{value}</b>
          {note && <span className="small muted">{note}</span>}
        </div>
      ))}
    </div>
  );
}
