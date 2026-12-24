import { useT } from '../i18n/index.jsx';
import { Brand } from './LoginPage.jsx';

/**
 * Any address except the portal's own (Ken, 2026-12-24): someone who types or
 * changes a link sees this. Nothing is read from the server here.
 */
export function NotFoundPage() {
  const t = useT();
  return (
    <div className="auth-page">
      <Brand />
      <main className="auth-main">
        <div className="auth-stage">
          <div className="auth-view">
            <div className="auth-form">
              <h1 className="auth-title">{t('notFoundTitle')}</h1>
              <p className="auth-lead">{t('notFoundBody')}</p>
              <a className="btn btn-primary btn-block auth-submit" href="/">
                {t('notFoundButton')}
              </a>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
