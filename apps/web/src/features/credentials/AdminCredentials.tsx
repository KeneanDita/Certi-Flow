import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useSession } from '../../app/session.js';
import { Alert, Button, Dialog, Field, Page, Skeleton, Table } from '../../components/index.js';
import {
  download,
  formatDate,
  pollWhilePreparing,
  STATUS_LABEL,
  type Credential,
  type Paged,
  type Status,
  type Waiting,
} from './credentials.js';

type Open = { kind: 'revoke' | 'reissue'; credential: Credential } | null;

export function AdminCredentials() {
  const { api } = useSession();
  const queries = useQueryClient();
  const [filter, setFilter] = useState<{ q: string; status: Status | '' }>({ q: '', status: '' });
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState('');

  const pages = {
    initialPageParam: '',
    getNextPageParam: (page: Paged<unknown>) => page.nextCursor ?? undefined,
  };
  const waiting = useInfiniteQuery({
    ...pages,
    queryKey: ['waiting'],
    queryFn: ({ pageParam }) =>
      api.get<Paged<Waiting>>(`/attempts${pageParam ? `?cursor=${pageParam}` : ''}`),
  });
  const list = useInfiniteQuery({
    ...pages,
    queryKey: ['credentials', filter],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (filter.q) params.set('q', filter.q);
      if (filter.status) params.set('status', filter.status);
      if (pageParam) params.set('cursor', pageParam);
      return api.get<Paged<Credential>>(`/credentials?${params}`);
    },
    refetchInterval: (q) => pollWhilePreparing(q.state.data?.pages.flatMap((p) => p.items)),
  });

  const action = useMutation({
    mutationFn: (run: () => Promise<string>) => run(),
    onMutate: () => setNotice(''),
    onSuccess: (message) => {
      setNotice(message);
      setOpen(null);
    },
    // Also after a failure: it usually means the list is out of date.
    onSettled: () =>
      Promise.all([
        queries.invalidateQueries({ queryKey: ['waiting'] }),
        queries.invalidateQueries({ queryKey: ['credentials'] }),
      ]),
  });
  const issue = (w: Waiting) =>
    action.mutate(async () => {
      const { outcome } = await api.post<{ outcome: string }>(`/attempts/${w.id}/issue`);
      return outcome === 'issued'
        ? `Issued to ${w.holderName}.`
        : 'The credential limit is reached. It will be issued when there is room.';
    });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!open || action.isPending) return;
    const form = new FormData(event.currentTarget);
    const reason = String(form.get('reason') ?? '').trim();
    const holderName = String(form.get('holderName') ?? '').trim();
    const { kind, credential: c } = open;
    action.mutate(async () => {
      if (kind === 'revoke') {
        await api.post(`/credentials/${c.id}/revoke`, { reason });
        return `${c.publicId} is revoked.`;
      }
      const corrected = holderName && holderName !== c.holderName ? { holderName } : {};
      await api.post(`/credentials/${c.id}/reissue`, { ...corrected, ...(reason && { reason }) });
      return `${c.publicId} is replaced.`;
    });
  };
  const show = (next: Open) => {
    action.reset();
    setOpen(next);
  };

  const waitingItems = waiting.data?.pages.flatMap((p) => p.items) ?? [];
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Page title="Credentials">
      <p role="status">{notice}</p>
      {action.isError && !open && <Alert>{action.error.message}</Alert>}

      {waiting.isError && <Alert>{waiting.error.message}</Alert>}
      {waitingItems.length > 0 && (
        <section className="mb-8">
          <Table
            caption="Ready to issue"
            rows={waitingItems}
            rowKey={(w) => w.id}
            columns={[
              { header: 'Learner', cell: (w) => w.holderName },
              { header: 'Program', cell: (w) => w.programTitle },
              { header: 'Score', cell: (w) => w.score ?? '' },
              {
                header: 'Status',
                cell: (w) =>
                  w.issuanceState === 'held_quota' ? 'Held: limit reached' : 'Awaiting you',
              },
              {
                header: 'Action',
                cell: (w) => (
                  <Button
                    busy={action.isPending}
                    aria-label={`Issue to ${w.holderName}, ${w.programTitle}`}
                    onClick={() => issue(w)}
                  >
                    Issue
                  </Button>
                ),
              },
            ]}
          />
          {waiting.hasNextPage && (
            <Button variant="secondary" onClick={() => void waiting.fetchNextPage()}>
              Show more results
            </Button>
          )}
        </section>
      )}

      <form
        role="search"
        className="mb-4 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          setFilter({
            q: String(form.get('q')).trim(),
            status: String(form.get('status')) as Status | '',
          });
        }}
      >
        <Field label="Name or credential ID" name="q" type="search" maxLength={100} />
        <label className="font-medium">
          Status
          <select
            name="status"
            className="mt-1 block rounded border border-gray-500 px-3 py-2 font-normal"
          >
            <option value="">Any</option>
            {Object.entries(STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit">Search</Button>
      </form>

      {list.isPending && <Skeleton label="Loading credentials" />}
      {list.isError && <Alert>{list.error.message}</Alert>}
      {list.isSuccess && (
        <Table
          caption="Issued credentials"
          rows={items}
          rowKey={(c) => c.id}
          empty="No credentials match."
          columns={[
            { header: 'Credential ID', cell: (c) => c.publicId },
            { header: 'Holder', cell: (c) => c.holderName ?? 'Erased' },
            { header: 'Program', cell: (c) => c.programTitle },
            {
              header: 'Status',
              cell: (c) => STATUS_LABEL[c.status] + (c.revokeReason ? `: ${c.revokeReason}` : ''),
            },
            { header: 'Issued', cell: (c) => formatDate(c.issuedAt) },
            { header: 'Expires', cell: (c) => formatDate(c.expiresAt) },
            {
              header: 'Actions',
              cell: (c) => (
                <div className="flex gap-2">
                  {c.fileReady && (
                    <Button
                      variant="secondary"
                      aria-label={`Download ${c.publicId}`}
                      onClick={() =>
                        action.mutate(async () => {
                          await download(api, c.id);
                          return 'Download started.';
                        })
                      }
                    >
                      Download
                    </Button>
                  )}
                  {c.status !== 'revoked' && (
                    <>
                      {c.holderName !== null && (
                        <Button
                          variant="secondary"
                          aria-label={`Reissue ${c.publicId}`}
                          onClick={() => show({ kind: 'reissue', credential: c })}
                        >
                          Reissue
                        </Button>
                      )}
                      <Button
                        variant="danger"
                        aria-label={`Revoke ${c.publicId}`}
                        onClick={() => show({ kind: 'revoke', credential: c })}
                      >
                        Revoke
                      </Button>
                    </>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}
      {list.hasNextPage && (
        <Button
          variant="secondary"
          busy={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          Show more
        </Button>
      )}

      <Dialog
        open={open !== null}
        title={open?.kind === 'reissue' ? 'Reissue credential' : 'Revoke credential'}
        onClose={() => setOpen(null)}
      >
        {open && (
          <form onSubmit={submit} className="space-y-4">
            {action.isError && <Alert>{action.error.message}</Alert>}
            <p>
              {open.kind === 'revoke'
                ? `${open.credential.publicId} will show "Revoked" at once, including on downloaded copies. This cannot be undone.`
                : `${open.credential.publicId} will be revoked and replaced by one with a new ID and the same dates.`}
            </p>
            {open.kind === 'reissue' && (
              <Field
                label="Holder name"
                name="holderName"
                defaultValue={open.credential.holderName ?? ''}
                maxLength={200}
                required
              />
            )}
            <Field
              label="Reason"
              hint="Only your organization can see this."
              name="reason"
              maxLength={1000}
              required={open.kind === 'revoke'}
            />
            <div className="flex gap-3">
              <Button
                type="submit"
                variant={open.kind === 'revoke' ? 'danger' : 'primary'}
                busy={action.isPending}
              >
                {open.kind === 'revoke' ? 'Revoke' : 'Reissue'}
              </Button>
              <Button variant="secondary" onClick={() => setOpen(null)}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </Page>
  );
}
