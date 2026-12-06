import type { Mark } from '../lib/format';

/**
 * Safety-sign pictograms, drawn once in one stroke weight: a triangle for caution and warning,
 * a barred circle for prohibition, a circle for notice, a square for a safe condition.
 */
export function Pictogram({ mark, size = 14, title }: { mark: Mark; size?: number; title?: string }) {
  const common = { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': title ? undefined : true, role: title ? 'img' : undefined } as const;
  switch (mark) {
    case 'held':
    case 'blocked':
      return (
        <svg {...common}>
          {title && <title>{title}</title>}
          <path d="M8 1.6 15 14H1z" fill="currentColor" />
          <path d="M8 6v3.6" stroke="var(--pict-cut, #fff)" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="8" cy="11.8" r="0.95" fill="var(--pict-cut, #fff)" />
        </svg>
      );
    case 'deny':
      return (
        <svg {...common}>
          {title && <title>{title}</title>}
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <path d="M3.9 12.1 12.1 3.9" stroke="currentColor" strokeWidth="2.2" />
        </svg>
      );
    case 'redact':
      return (
        <svg {...common}>
          {title && <title>{title}</title>}
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <rect x="4" y="7" width="8" height="2.2" rx="0.4" fill="var(--pict-cut, #fff)" />
        </svg>
      );
    case 'allow':
      return (
        <svg {...common}>
          {title && <title>{title}</title>}
          <rect x="1.5" y="1.5" width="13" height="13" rx="1.5" fill="currentColor" />
          <path d="m4.6 8.2 2.3 2.3 4.6-4.9" fill="none" stroke="var(--pict-cut, #fff)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'error':
      return (
        <svg {...common}>
          {title && <title>{title}</title>}
          <rect x="1.5" y="1.5" width="13" height="13" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M8 4.5v4.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="8" cy="11.2" r="1" fill="currentColor" />
        </svg>
      );
    case 'running':
      return (
        <svg {...common} className="pict-spin">
          {title && <title>{title}</title>}
          <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
          <path d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
  }
}
