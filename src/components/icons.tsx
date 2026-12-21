// Small line icons (16 px, currentColor) used in the sidebar and toolbar.
import type { ReactNode } from "react";

const Svg = ({ children, size = 16 }: { children: ReactNode; size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const Icon = {
  dashboard: () => (
    <Svg>
      <rect x="2" y="2" width="5" height="6" rx="1" />
      <rect x="9" y="2" width="5" height="3.5" rx="1" />
      <rect x="9" y="7.5" width="5" height="6.5" rx="1" />
      <rect x="2" y="10" width="5" height="4" rx="1" />
    </Svg>
  ),
  study: () => (
    <Svg>
      <path d="M4 2h5.5L12 4.5V14H4z" />
      <path d="M6 7h4M6 9.5h4M6 12h2.5" />
    </Svg>
  ),
  pid: () => (
    <Svg>
      <rect x="2" y="2.5" width="12" height="11" rx="1" />
      <circle cx="5.5" cy="8" r="1.6" />
      <path d="M7.1 8H10M10 6v4h2.5" />
    </Svg>
  ),
  landscape: () => (
    <Svg>
      <rect x="2" y="2" width="5" height="5" rx="1" />
      <rect x="9" y="2" width="5" height="5" rx="1" />
      <rect x="2" y="9" width="5" height="5" rx="1" />
      <rect x="9" y="9" width="5" height="5" rx="1" />
    </Svg>
  ),
  actions: () => (
    <Svg>
      <path d="M3 4.5l1.3 1.3L6.8 3.3M3 10.5l1.3 1.3 2.5-2.5M9 5h4.5M9 11h4.5" />
    </Svg>
  ),
  map: () => (
    <Svg>
      <path d="M2.5 2.5v11h11" />
      <rect x="5" y="8.5" width="2.5" height="2.5" rx="0.5" />
      <rect x="9" y="4.5" width="2.5" height="2.5" rx="0.5" />
    </Svg>
  ),
  history: () => (
    <Svg>
      <path d="M2.8 8a5.2 5.2 0 1 0 1.5-3.7" />
      <path d="M2.5 2.5v2.2h2.2M8 5v3l2 1.5" />
    </Svg>
  ),
  trace: () => (
    <Svg>
      <circle cx="3.5" cy="4" r="1.6" />
      <circle cx="3.5" cy="12" r="1.6" />
      <circle cx="12.5" cy="8" r="1.6" />
      <path d="M5.1 4.3l5.8 3.2M5.1 11.7l5.8-3.2" />
    </Svg>
  ),
  database: () => (
    <Svg>
      <ellipse cx="8" cy="3.8" rx="5" ry="1.8" />
      <path d="M3 3.8v8.4c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V3.8M3 8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8" />
    </Svg>
  ),
  matrix: () => (
    <Svg>
      <rect x="2" y="2" width="12" height="12" rx="1" />
      <path d="M2 6h12M2 10h12M6 2v12M10 2v12" />
    </Svg>
  ),
  node: () => (
    <Svg>
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 2v3.8M8 10.2V14M2 8h3.8M10.2 8H14" />
    </Svg>
  ),
  sidebar: () => (
    <Svg>
      <rect x="2" y="2.5" width="12" height="11" rx="1.2" />
      <path d="M6 2.5v11" />
    </Svg>
  ),
  undo: () => (
    <Svg>
      <path d="M5.5 3.5L2.5 6.5l3 3" />
      <path d="M2.5 6.5H10a3.5 3.5 0 0 1 0 7H7" />
    </Svg>
  ),
  redo: () => (
    <Svg>
      <path d="M10.5 3.5l3 3-3 3" />
      <path d="M13.5 6.5H6a3.5 3.5 0 0 0 0 7h3" />
    </Svg>
  ),
  keyboard: () => (
    <Svg>
      <rect x="1.5" y="4" width="13" height="8" rx="1.2" />
      <path d="M4 6.5h.01M6.5 6.5h.01M9 6.5h.01M11.5 6.5h.01M5 9.5h6" />
    </Svg>
  ),
  sun: () => (
    <Svg>
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 1.5v1.3M8 13.2v1.3M1.5 8h1.3M13.2 8h1.3M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9" />
    </Svg>
  ),
  moon: () => (
    <Svg>
      <path d="M13 9.6A5.5 5.5 0 0 1 6.4 3a5.5 5.5 0 1 0 6.6 6.6z" />
    </Svg>
  ),
  plus: () => (
    <Svg>
      <path d="M8 3v10M3 8h10" />
    </Svg>
  ),
  chevronLeft: () => (
    <Svg>
      <path d="M10 3.5L5.5 8l4.5 4.5" />
    </Svg>
  ),
  chevronRight: () => (
    <Svg>
      <path d="M6 3.5L10.5 8 6 12.5" />
    </Svg>
  ),
};
