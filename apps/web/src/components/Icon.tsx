import type { CSSProperties } from 'react';

const paths: Record<string, string> = {
  overview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  orders: 'M8 3h8l1 3h3v15H4V6h3zM8 3v5h8V3M8 12h8M8 16h5',
  inventory: 'M3 8l9-5 9 5v12H3zM3 8l9 5 9-5M12 13v8M8 6l9 5',
  fleet:
    'M3 6h11v11H3zM14 10h4l3 4v3h-7M7 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  graph: 'M5 5h3v3H5zM16 3h3v3h-3zM16 16h3v3h-3zM3 17h3v3H3zM8 6l8-2M7 8l9 8M6 18l10-1',
  planning: 'M6 3v4M18 3v4M3 10h18M3 5h18v16H3zM7 14h3M14 14h3M7 18h3',
  dispatch: 'M3 12h12M11 7l5 5-5 5M17 4h4v16h-4',
  benchmarks: 'M4 20V12M10 20V4M16 20V8M22 20H2',
  audit: 'M5 3h14v18H5zM8 7h8M8 11h8M8 15h5',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  arrow: 'M5 12h14M14 7l5 5-5 5',
  back: 'M19 12H5M10 7l-5 5 5 5',
  check: 'M5 12l4 4L19 6',
  help: 'M9 8a3 3 0 1 1 5 2c-2 1-2 2-2 3M12 17h.01M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20',
  close: 'M6 6l12 12M18 6L6 18',
  logout: 'M10 17l5-5-5-5M15 12H3M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6',
  search: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14M15 15l6 6',
  route:
    'M5 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4M19 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4M5 8v5a3 3 0 0 0 3 3h5a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h6',
};

export function Icon({
  name,
  size = 20,
  style,
}: {
  name: string;
  size?: number;
  style?: CSSProperties;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      <path d={paths[name] ?? paths.route} />
    </svg>
  );
}
