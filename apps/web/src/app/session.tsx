import { useQueryClient } from '@tanstack/react-query';
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createApi, type Api, type User } from './api.js';

type State =
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'signed-out' }
  | { status: 'signed-in'; user: User };
interface Session {
  api: Api;
  base: string;
  state: State;
}
const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = use(SessionContext);
  if (!session) throw new Error('useSession requires SessionProvider');
  return session;
}

/** One per tenant. Give it `key={base}` so that nothing carries over between tenants. */
export function SessionProvider({ base, children }: { base: string; children: ReactNode }) {
  const queries = useQueryClient();
  const [state, setState] = useState<State>({ status: 'loading' });
  const api = useMemo(
    () =>
      createApi({
        base,
        onUser: (user) => {
          if (!user) queries.clear(); // the next user must not see cached data
          setState(user ? { status: 'signed-in', user } : { status: 'signed-out' });
        },
      }),
    [base, queries],
  );
  useEffect(() => {
    const resume = () => {
      setState({ status: 'loading' });
      api.resume().catch(() => setState({ status: 'error', retry: resume }));
    };
    resume();
  }, [api]);
  const value = useMemo(() => ({ api, base, state }), [api, base, state]);
  return <SessionContext value={value}>{children}</SessionContext>;
}
