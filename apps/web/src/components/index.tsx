import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger';
  busy?: boolean;
}
const variants = {
  primary: 'bg-brand text-on-brand hover:bg-brand-strong',
  secondary: 'border border-gray-500 bg-white text-gray-900 hover:bg-gray-100',
  danger: 'bg-red-700 text-white hover:bg-red-800',
};

/** Stays focusable while busy, so keyboard and screen-reader users keep their place. */
export function Button({
  variant = 'primary',
  busy,
  onClick,
  type,
  className,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type ?? 'button'}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={(e) => (busy ? e.preventDefault() : onClick?.(e))}
      className={`rounded px-4 py-2 font-medium disabled:opacity-60 aria-disabled:opacity-60 ${variants[variant]} ${className ?? ''}`}
    />
  );
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string;
}
export function Field({ label, hint, error, ...rest }: FieldProps) {
  const id = useId();
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div>
      <label htmlFor={id} className="block font-medium">
        {label}
        {rest.required && <span aria-hidden="true"> *</span>}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-gray-700">
          {hint}
        </p>
      )}
      <input
        {...rest}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={described || undefined}
        className="mt-1 block w-full rounded border border-gray-500 px-3 py-2"
      />
      {error && (
        <p id={`${id}-error`} className="mt-1 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded border border-red-700 bg-red-50 p-3 text-red-900">
      {children}
    </p>
  );
}

export interface Column<T> {
  header: string;
  cell: (row: T) => ReactNode;
}
interface TableProps<T> {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  empty?: string;
}
/** The first column names each row. The wrapper is focusable so keyboards can scroll it. */
export function Table<T>({
  caption,
  columns,
  rows,
  rowKey,
  empty = 'Nothing yet.',
}: TableProps<T>) {
  const id = useId();
  return (
    <div role="region" aria-labelledby={id} tabIndex={0} className="overflow-x-auto">
      <table className="w-full border-collapse text-left">
        <caption id={id} className="mb-2 text-left font-medium">
          {caption}
        </caption>
        <thead>
          <tr className="border-b border-gray-400">
            {columns.map((c) => (
              <th key={c.header} scope="col" className="px-3 py-2">
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-6 text-center text-gray-700">
                {empty}
              </td>
            </tr>
          )}
          {rows.map((row) => (
            <tr key={rowKey(row)} className="border-b border-gray-200">
              {columns.map((c, i) =>
                i === 0 ? (
                  <th key={c.header} scope="row" className="px-3 py-2 font-medium">
                    {c.cell(row)}
                  </th>
                ) : (
                  <td key={c.header} className="px-3 py-2">
                    {c.cell(row)}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}
/** Native modal: the browser traps focus, closes on Escape, and restores focus. */
export function Dialog({ open, title, onClose, children }: DialogProps) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog?.open) dialog?.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onClose={onClose}
      className="m-auto w-full max-w-lg rounded-lg p-6 backdrop:bg-black/50"
    >
      <h2 id={id} className="mb-4 text-xl font-semibold">
        {title}
      </h2>
      {open && children}
    </dialog>
  );
}

export function Skeleton({ label }: { label: string }) {
  return (
    <div role="status" className="space-y-3 p-6">
      <span className="sr-only">{label}</span>
      <div
        aria-hidden="true"
        className="h-6 w-1/3 animate-pulse rounded bg-gray-200 motion-reduce:animate-none"
      />
      <div
        aria-hidden="true"
        className="h-24 animate-pulse rounded bg-gray-200 motion-reduce:animate-none"
      />
    </div>
  );
}

interface JobProgressProps {
  label: string;
  completed: number;
  failed: number;
  total: number;
}
/** Progress is in text as well as the bar, and announced politely as it changes. */
export function JobProgress({ label, completed, failed, total }: JobProgressProps) {
  const id = useId();
  const pending = Math.max(total - completed - failed, 0);
  return (
    <div>
      <p id={id} className="font-medium">
        {label}
      </p>
      <progress
        aria-labelledby={id}
        max={Math.max(total, 1)}
        value={completed + failed}
        className="w-full accent-brand"
      />
      <p role="status" className="text-sm">
        {completed} completed, {failed} failed, {pending} pending
      </p>
    </div>
  );
}

export function Page({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="mx-auto max-w-5xl p-6">
      <title>{`${title} · CertiFlow`}</title>
      <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
      {children}
    </main>
  );
}
