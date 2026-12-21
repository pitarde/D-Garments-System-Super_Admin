import { useState } from 'react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { useLanguage } from '../i18n/index.jsx';
import { useConfirm } from '../components/ui.jsx';
import { OverviewPage } from './OverviewPage.jsx';
import { RequestsPage } from './RequestsPage.jsx';
import { AccountsPage } from './AccountsPage.jsx';
import { CatalogPage } from './CatalogPage.jsx';
import { Icon } from '../components/icons.jsx';

/**
 * Menu icons = the app's Material icons (Ken, 2026-12-21: one icon set for
 * the app and the portal). Outlined when not selected, filled when
 * selected – like the app's bottom bar. Same meaning, same icon:
 * home = Home/Overview, groups = people (Dina's Employees, Accounts),
 * how_to_reg = sign-up requests, checkroom = styles and prices.
 */
const tabs = [
  { id: 'overview', label: 'navOverview', icon: 'home' },
  { id: 'requests', label: 'navRequests', icon: 'how_to_reg' },
  { id: 'accounts', label: 'navAccounts', icon: 'groups' },
  { id: 'catalog', label: 'navCatalog', icon: 'checkroom' },
];
const tabIcon = (x, on) => (on ? x.icon : `${x.icon}_outlined`);

/**
 * Signed-in layout (GPT's Module 1 draft): navy side menu from 840 px, a
 * bottom menu below that; top bar with the page name, language, the Super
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

  const logOut = async () => {
    const ok = await confirm({
      title: t('logoutConfirmTitle'),
      body: t('logoutConfirmBody'),
      confirmLabel: t('logout'),
    });
    if (ok) await auth.signOut();
  };

  const current = tabs.find((x) => x.id === tab);

  return (
    <div className="shell">
      <nav className="side-nav" aria-label={t('portalSubtitle')}>
        <div className="side-brand">
          <div className="side-logo">
            <img src="/logo_mark.png" alt="" />
          </div>
          <div>
            <div className="side-brand-name">{t('brandName')}</div>
            <div className="side-brand-sub">{t('portalSubtitle')}</div>
          </div>
        </div>
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            className={`side-item${tab === x.id ? ' side-item-on' : ''}`}
            aria-current={tab === x.id ? 'page' : undefined}
            onClick={() => setTab(x.id)}
          >
            <span aria-hidden="true" className="side-icon">
              <Icon name={tabIcon(x, tab === x.id)} size={22} />
            </span>
            {t(x.label)}
          </button>
        ))}
      </nav>

      <div className="shell-main">
        <header className="top-bar">
          <div className="top-title">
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
          {tab === 'overview' && <OverviewPage me={me} version={version} onOpen={setTab} />}
          {tab === 'requests' && <RequestsPage version={version} onChanged={changed} />}
          {tab === 'accounts' && <AccountsPage me={me} version={version} onChanged={changed} />}
          {tab === 'catalog' && <CatalogPage version={version} onChanged={changed} />}
        </main>
      </div>

      <nav className="bottom-nav" aria-label={t('portalSubtitle')}>
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            className={`bottom-item${tab === x.id ? ' bottom-item-on' : ''}`}
            aria-current={tab === x.id ? 'page' : undefined}
            onClick={() => setTab(x.id)}
          >
            <Icon name={tabIcon(x, tab === x.id)} size={24} />
            <span>{t(x.label)}</span>
          </button>
        ))}
      </nav>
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
      {items.map(({ label, value, tone }) => (
        <div className="metric" key={label}>
          <span className="metric-label">{label}</span>
          <b className={`metric-value${tone ? ` metric-${tone}` : ''}`}>{value}</b>
        </div>
      ))}
    </div>
  );
}
