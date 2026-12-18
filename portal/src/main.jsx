import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// startupLink is read before the Supabase client is created (see supabase.js).
import { startupLink } from './lib/startupLink.js';
import { isSupabaseConfigured, supabase } from './lib/supabase.js';
import { createSupabaseRepository } from './lib/repository.js';
import { App } from './App.jsx';
import './styles.css';

const root = createRoot(document.getElementById('root'));

if (!isSupabaseConfigured) {
  root.render(
    <p style={{ padding: 24, fontFamily: 'system-ui' }}>
      Supabase is not set up: copy <code>.env.example</code> to <code>.env.local</code> and fill in the
      project URL and the publishable key.
    </p>,
  );
} else {
  const repo = createSupabaseRepository(supabase);
  root.render(
    <StrictMode>
      <App repo={repo} startupLink={startupLink} />
    </StrictMode>,
  );
}
