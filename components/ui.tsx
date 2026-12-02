import type { ReactNode } from "react";

/* ---------------------------------------------------------------------------
   Shared primitives. One visual language, no variants invented per page.
--------------------------------------------------------------------------- */

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <header className="border-b border-line px-6 py-7 md:px-10 md:py-9">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="font-serif text-[28px] leading-tight tracking-tight text-ink md:text-[32px]">
            {title}
          </h1>
          {description && (
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">{description}</p>
          )}
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>
    </header>
  );
}

export function Section({
  title,
  hint,
  children,
  className = "",
}: {
  title: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[13px] font-semibold tracking-wide text-ink uppercase">
          {title}
        </h2>
        {hint && <span className="text-xs text-ink-faint">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

export function Panel({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-card border border-line bg-surface ${className}`}>
      {children}
    </div>
  );
}

type Tone = "ok" | "warn" | "danger" | "info" | "neutral" | "accent";

const TONE_CLASSES: Record<Tone, string> = {
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
  accent: "bg-accent-soft text-accent-ink",
  neutral: "bg-surface-sunken text-ink-soft",
};

export function Pill({
  tone = "neutral",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${TONE_CLASSES[tone]}`}
    >
      {children}
    </span>
  );
}

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-card border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
      <p className="text-sm font-medium text-ink">{title}</p>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-ink-muted">{body}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-card border border-line bg-danger-soft/40 px-5 py-4"
    >
      <p className="text-sm font-medium text-danger">{title}</p>
      <p className="mt-1 text-sm leading-relaxed text-ink-soft">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-control border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-sunken"
        >
          Try again
        </button>
      )}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

export function StatStrip({
  items,
}: {
  items: Array<{ label: string; value: number | string; note?: string }>;
}) {
  return (
    <dl className="grid grid-cols-2 divide-line border-y border-line md:grid-cols-3 lg:grid-cols-5 lg:divide-x">
      {items.map((item, index) => (
        <div
          key={item.label}
          className={`px-1 py-4 lg:px-5 lg:first:pl-0 ${
            index % 2 === 1 ? "border-l border-line pl-4 lg:border-l-0 lg:pl-5" : ""
          }`}
        >
          <dt className="text-[11px] font-medium tracking-wide text-ink-muted uppercase">
            {item.label}
          </dt>
          <dd className="tnum mt-1.5 text-2xl font-semibold tracking-tight text-ink">
            {item.value}
          </dd>
          {item.note && <dd className="mt-0.5 text-xs text-ink-faint">{item.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function ScoreBar({
  score,
  label,
  note,
}: {
  score: number;
  label: string;
  note?: string;
}) {
  const tone = score >= 80 ? "bg-ok" : score >= 60 ? "bg-warn" : "bg-danger";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-ink-soft">{label}</span>
        <span className="tnum text-sm font-semibold text-ink">{score}</span>
      </div>
      <div
        className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-sunken"
        role="img"
        aria-label={`${label}: ${score} out of 100`}
      >
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${score}%` }} />
      </div>
      {note && <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{note}</p>}
    </div>
  );
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "—";
  const diff = Date.now() - then;
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(iso);
}
