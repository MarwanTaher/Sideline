import Link from "next/link";
import type { ReactNode } from "react";

export function Panel({
  title,
  subtitle,
  action,
  children,
  className = "",
  flush = false,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Rows that bring their own padding (divided lists). */
  flush?: boolean;
}) {
  return (
    <section
      className={`mt-5 overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-sm dark:border-white/10 dark:bg-neutral-900 ${className}`.trim()}
    >
      {title ? (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-black/5 px-4 py-3 dark:border-white/10">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-xs text-neutral-500">{subtitle}</p> : null}
          </div>
          {action}
        </header>
      ) : null}
      <div className={flush ? "" : "px-4 py-3"}>{children}</div>
    </section>
  );
}

const valueTones = {
  neutral: "text-neutral-900 dark:text-neutral-100",
  good: "text-emerald-700 dark:text-emerald-300",
  warn: "text-amber-700 dark:text-amber-300",
  bad: "text-red-700 dark:text-red-400",
  info: "text-sky-700 dark:text-sky-300",
} as const;
export type StatTone = keyof typeof valueTones;

export function StatGrid({ children, cols = 4 }: { children: ReactNode; cols?: 3 | 4 | 5 }) {
  const grid = cols === 5 ? "sm:grid-cols-5" : cols === 3 ? "sm:grid-cols-3" : "sm:grid-cols-4";
  return <div className={`mt-4 grid grid-cols-2 gap-2 ${grid}`}>{children}</div>;
}

export function StatTile({
  label,
  value,
  hint,
  tone = "neutral",
  href,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: StatTone;
  href?: string;
}) {
  const body = (
    <>
      <p className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{label}</p>
      <p className={`mt-1 text-xl font-bold tabular-nums ${valueTones[tone]}`}>{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-neutral-500">{hint}</p> : null}
    </>
  );
  const cls =
    "block rounded-2xl border border-black/[0.06] bg-white p-3 shadow-sm dark:border-white/10 dark:bg-neutral-900";
  return href ? (
    <Link href={href} className={`${cls} transition hover:border-black/15 dark:hover:border-white/20`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function Pills({
  label,
  items,
}: {
  label: string;
  items: Array<{ href: string; label: ReactNode; active: boolean }>;
}) {
  return (
    <nav aria-label={label} className="mt-4 flex gap-1.5 overflow-x-auto pb-1">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${
            item.active
              ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
              : "border border-black/10 text-neutral-600 hover:bg-neutral-50 dark:border-white/15 dark:text-neutral-300 dark:hover:bg-neutral-800"
          }`}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

export function SeasonPicker({
  tab,
  seasons,
  current,
}: {
  tab: string;
  seasons: Array<{ id: number; name: string }>;
  current: number;
}) {
  if (seasons.length < 2) return null;
  return (
    <Pills
      label="Season"
      items={seasons.map((s) => ({
        href: `/admin/payments?tab=${tab}&season=${s.id}`,
        label: s.name,
        active: s.id === current,
      }))}
    />
  );
}

export function EmptyRow({ children }: { children: ReactNode }) {
  return <p className="px-4 py-6 text-center text-sm text-neutral-500">{children}</p>;
}
