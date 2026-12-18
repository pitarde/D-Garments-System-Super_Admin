import { LanguageProvider } from './i18n/index.jsx';
import { AppContext } from './lib/context.jsx';
import { DialogHost, Spinner } from './components/ui.jsx';
import { AuthProvider, useAuth } from './auth/AuthProvider.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { Shell } from './pages/Shell.jsx';

/** The whole portal. Tests pass a fake `repo`, a fixed `clock` and a link. */
export function App({ repo, clock, startupLink, initialLang = 'en' }) {
  return (
    <LanguageProvider initial={initialLang}>
      <AppContext repo={repo} clock={clock}>
        <DialogHost>
          <AuthProvider startupLink={startupLink}>
            <PortalGate />
          </AuthProvider>
        </DialogHost>
      </AppContext>
    </LanguageProvider>
  );
}

/** Sign-in page, "set a new password", or the portal. */
function PortalGate() {
  const { state } = useAuth();
  switch (state.status) {
    case 'recovery':
      return <LoginPage recovery />;
    case 'signedOut':
      return <LoginPage key={String(state.error)} initialError={state.error ?? null} />;
    case 'signedIn':
      return <Shell me={state.me} />;
    default:
      return (
        <div className="loading-screen">
          <Spinner label="Loading" />
        </div>
      );
  }
}
