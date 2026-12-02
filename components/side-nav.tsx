"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

/**
 * Icons are authored SVG on a single 20x20 grid, 1.5 stroke, round caps.
 * One system, drawn once, never an emoji or a unicode glyph standing in.
 */
const icons = {
  pulse: (
    <path d="M2 10h3l2.5-6 3.5 12 2.5-6h5" />
  ),
  news: (
    <>
      <path d="M4 4h9v12H4z" />
      <path d="M13 7h3v9H4" />
      <path d="M6.5 7.5h4M6.5 10.5h4M6.5 13.5h2.5" />
    </>
  ),
  studio: (
    <>
      <path d="M10 3.5l1.9 4.2 4.6.6-3.4 3.2.9 4.5-4-2.2-4 2.2.9-4.5L3.5 8.3l4.6-.6z" />
    </>
  ),
  review: (
    <>
      <path d="M4 3.5h8l4 4v9H4z" />
      <path d="M7 11l2 2 4-4" />
    </>
  ),
  library: (
    <>
      <path d="M3.5 4.5h5v11h-5zM10.5 4.5h6v11h-6z" />
      <path d="M5.5 7.5h1M5.5 10h1M12.5 7.5h2" />
    </>
  ),
  settings: (
    <>
      <circle cx="10" cy="10" r="2.6" />
      <path d="M10 3v2M10 15v2M3 10h2M15 10h2M5.2 5.2l1.4 1.4M13.4 13.4l1.4 1.4M14.8 5.2l-1.4 1.4M6.6 13.4l-1.4 1.4" />
    </>
  ),
} as const;

const NAV = [
  { href: "/", label: "Dashboard", icon: "pulse" },
  { href: "/news", label: "News intelligence", icon: "news" },
  { href: "/studio", label: "Content studio", icon: "studio" },
  { href: "/review", label: "Content review", icon: "review" },
  { href: "/library", label: "Library", icon: "library" },
  { href: "/settings", label: "Settings", icon: "settings" },
] as const;

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {icons[name]}
    </svg>
  );
}

export function SideNav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <>
      {/* Mobile bar */}
      <div className="flex items-center justify-between border-b border-line bg-surface px-5 py-3 lg:hidden">
        <Link href="/" className="flex items-baseline gap-2">
          <span className="font-serif text-lg font-semibold tracking-tight text-ink">
            MarketPulse
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls="mobile-nav"
          className="rounded-control border border-line px-3 py-1.5 text-sm text-ink-soft transition-colors hover:bg-surface-sunken"
        >
          {open ? "Close" : "Menu"}
        </button>
      </div>

      {open && (
        <nav
          id="mobile-nav"
          aria-label="Main"
          className="border-b border-line bg-surface px-3 py-3 lg:hidden"
        >
          <ul className="space-y-0.5">
            {NAV.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={() => setOpen(false)}
                  aria-current={isActive(item.href) ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-control px-3 py-2 text-sm transition-colors ${
                    isActive(item.href)
                      ? "bg-accent-soft font-medium text-accent-ink"
                      : "text-ink-soft hover:bg-surface-sunken"
                  }`}
                >
                  <Icon name={item.icon} />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {/* Desktop rail */}
      <nav
        aria-label="Main"
        className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line bg-surface px-4 py-6 lg:flex"
      >
        <Link href="/" className="mb-8 block px-2">
          <span className="font-serif text-xl font-semibold tracking-tight text-ink">
            MarketPulse
          </span>
          <span className="mt-1 block text-[11px] leading-snug text-ink-muted">
            Property news intelligence
          </span>
        </Link>

        <ul className="space-y-0.5">
          {NAV.map((item) => {
            const active = isActive(item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-control px-3 py-2 text-sm transition-colors ${
                    active
                      ? "bg-accent-soft font-medium text-accent-ink"
                      : "text-ink-soft hover:bg-surface-sunken hover:text-ink"
                  }`}
                >
                  <Icon name={item.icon} />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="mt-auto px-2 pt-6">
          <p className="text-[11px] leading-relaxed text-ink-faint">
            Portfolio project. Not affiliated with Rumah123.
          </p>
        </div>
      </nav>
    </>
  );
}
