import { createContext, useCallback, useContext, useEffect, useState } from 'react';

/** The data layer (Supabase in the app, a fake in tests). */
const RepoContext = createContext(null);
/** "Now" for the 15-day rule (tests fix it). */
const ClockContext = createContext(() => new Date());

export function AppContext({ repo, clock, children }) {
  return (
    <RepoContext.Provider value={repo}>
      <ClockContext.Provider value={clock ?? (() => new Date())}>{children}</ClockContext.Provider>
    </RepoContext.Provider>
  );
}

export const useRepo = () => useContext(RepoContext);
export const useClock = () => useContext(ClockContext);

/**
 * Loads data once and on reload(): { data, error, loading, reload }.
 * `version` lets other screens ask for a refresh (e.g. after approving).
 */
export function useLoad(load, version = 0) {
  const [tick, setTick] = useState(0);
  const key = `${tick}:${version}`;
  // The last finished load; `loading` while it belongs to an older key (the
  // old data stays on screen meanwhile, so nothing jumps).
  const [state, setState] = useState({ key: null, data: undefined, error: null });
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    let alive = true;
    load().then(
      (data) => alive && setState({ key, data, error: null }),
      (error) => alive && setState({ key, data: undefined, error }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { data: state.data, error: state.error, loading: state.key !== key, reload };
}
