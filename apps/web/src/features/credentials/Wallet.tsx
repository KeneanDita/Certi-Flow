import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from '../../app/api.js';
import { useSession } from '../../app/session.js';
import { Alert, Button, Page, Skeleton } from '../../components/index.js';
import {
  download,
  formatDate,
  pollWhilePreparing,
  STATUS_LABEL,
  type Credential,
  type Paged,
} from './credentials.js';

export function Wallet() {
  const { api } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const query = useInfiniteQuery({
    queryKey: ['credentials'],
    queryFn: ({ pageParam }) =>
      api.get<Paged<Credential>>(`/credentials${pageParam ? `?cursor=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchInterval: (q) => pollWhilePreparing(q.state.data?.pages.flatMap((p) => p.items)),
  });
  const run = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not work. Try again.');
    }
  };
  const share = (c: Credential) =>
    run(async () => {
      if (!c.verifyUrl) return;
      if (navigator.share) {
        await navigator.share({ title: c.programTitle, url: c.verifyUrl }).catch((e: unknown) => {
          if (!(e instanceof DOMException && e.name === 'AbortError')) throw e; // they cancelled
        });
      } else {
        await navigator.clipboard.writeText(c.verifyUrl);
        setNotice('Verification link copied.');
      }
    });

  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Page title="My credentials">
      {error && <Alert>{error}</Alert>}
      <p role="status">{notice}</p>
      {query.isPending && <Skeleton label="Loading credentials" />}
      {query.isError && <Alert>{query.error.message}</Alert>}
      {query.isSuccess && items.length === 0 && <p>You have no credentials yet.</p>}
      <ul className="space-y-4">
        {items.map((c) => (
          <li key={c.id} className="rounded border border-gray-300 p-4">
            <h2 className="text-lg font-semibold">{c.programTitle}</h2>
            <p>
              <strong>{STATUS_LABEL[c.status]}</strong> · Issued {formatDate(c.issuedAt)} ·{' '}
              {c.expiresAt ? `Expires ${formatDate(c.expiresAt)}` : 'Does not expire'}
            </p>
            <p className="text-sm text-gray-700">{c.publicId}</p>
            <div className="mt-3 flex gap-3">
              {c.fileReady ? (
                <Button
                  aria-label={`Download ${c.programTitle}`}
                  onClick={() => void run(() => download(api, c.id))}
                >
                  Download
                </Button>
              ) : (
                c.status !== 'revoked' && <p role="status">Preparing your certificate…</p>
              )}
              {c.verifyUrl && c.status !== 'revoked' && (
                <Button
                  variant="secondary"
                  aria-label={`Share ${c.programTitle}`}
                  onClick={() => void share(c)}
                >
                  Share
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {query.hasNextPage && (
        <Button
          variant="secondary"
          busy={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          Show more
        </Button>
      )}
    </Page>
  );
}
