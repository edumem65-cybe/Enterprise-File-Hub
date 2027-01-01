import type { SVGProps } from 'react';

// One icon family for the whole dashboard: 24px grid, 1.7px rounded strokes, no fills.
// Used by name, so the sidebar, toolbars and item actions stay consistent. Decorative by default (aria-hidden).

export type IconName =
  | 'files' | 'publish' | 'favorites' | 'trash' | 'shared' | 'requests' | 'documents'
  | 'users' | 'categories' | 'reports' | 'quarantine' | 'scan' | 'audit' | 'profile'
  | 'sun' | 'moon' | 'logout' | 'key' | 'menu' | 'search' | 'upload' | 'folder' | 'plus'
  | 'download' | 'share' | 'copy' | 'edit' | 'grid' | 'list' | 'chevron-down'
  | 'eye' | 'history' | 'move' | 'restore' | 'x' | 'more';

const PATHS: Record<IconName, string[]> = {
  files: ['M3 7.5A2.5 2.5 0 0 1 5.5 5h3.7c.6 0 1.2.25 1.6.7l1.2 1.3c.2.2.5.3.8.3h4.7A2.5 2.5 0 0 1 20 9.8v7.7a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z'],
  publish: ['M12 3.5 4.5 7.6v8.8L12 20.5l7.5-4.1V7.6z', 'M4.5 7.6 12 11.7l7.5-4.1', 'M12 11.7v8.8'],
  favorites: ['M12 4.2l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.6l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z'],
  trash: ['M4.5 6.5h15', 'M9.5 6.5V4.8h5v1.7', 'M6.5 6.5l.9 12.2a1.5 1.5 0 0 0 1.5 1.3h6.2a1.5 1.5 0 0 0 1.5-1.3l.9-12.2', 'M10 10.5v6', 'M14 10.5v6'],
  shared: ['M8.5 12a3 3 0 1 0 0-.01', 'M17.5 7.5a2.5 2.5 0 1 0 0-.01', 'M17.5 16.5a2.5 2.5 0 1 0 0-.01', 'M10.9 10.6l4.3-2.1', 'M10.9 13.4l4.3 2.1'],
  requests: ['M5 12h10', 'M11 7.5 15.5 12 11 16.5', 'M19 5v14'],
  documents: ['M7 3.8h7.2L18.5 8v11.7a1.5 1.5 0 0 1-1.5 1.5H7a1.5 1.5 0 0 1-1.5-1.5V5.3A1.5 1.5 0 0 1 7 3.8z', 'M14 3.8V8h4.5', 'M8.5 13h7', 'M8.5 16.5h5'],
  users: ['M9 11.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M3.5 19.5c.7-3 2.9-4.6 5.5-4.6s4.8 1.6 5.5 4.6', 'M16 6.2a2.8 2.8 0 0 1 0 5.4', 'M18.2 14.9c1.3.7 2 2.2 2.3 4.6'],
  categories: ['M4 5.5h6.5v5H4z', 'M13.5 5.5H20v5h-6.5z', 'M4 13.5h6.5v5H4z', 'M13.5 13.5H20v5h-6.5z'],
  reports: ['M4 20h16', 'M7 16V11', 'M12 16V7', 'M17 16v-3'],
  quarantine: ['M12 3.5l7.5 3v5.2c0 4.3-3 7.7-7.5 8.8-4.5-1.1-7.5-4.5-7.5-8.8V6.5z', 'M9.5 12l1.8 1.8L15 10.2'],
  scan: ['M4 8V6a2 2 0 0 1 2-2h2', 'M16 4h2a2 2 0 0 1 2 2v2', 'M20 16v2a2 2 0 0 1-2 2h-2', 'M8 20H6a2 2 0 0 1-2-2v-2', 'M4 12h16'],
  audit: ['M6.5 4.5h11a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z', 'M8.5 9h7', 'M8.5 12.5h7', 'M8.5 16h4'],
  profile: ['M12 12.2a3.7 3.7 0 1 0 0-7.4 3.7 3.7 0 0 0 0 7.4z', 'M4.8 20a7.2 7.2 0 0 1 14.4 0'],
  sun: ['M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6z', 'M12 2.8v2', 'M12 19.2v2', 'M2.8 12h2', 'M19.2 12h2', 'M5.5 5.5l1.4 1.4', 'M17.1 17.1l1.4 1.4', 'M5.5 18.5l1.4-1.4', 'M17.1 6.9l1.4-1.4'],
  moon: ['M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1z'],
  logout: ['M14.5 4.5h3.5a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-3.5', 'M10 8l-4 4 4 4', 'M6 12h11'],
  key: ['M14.5 9.5a4 4 0 1 0-2.6 3.7L13 15h2v2h2v-2h1.5l1-1.5-1.6-1.6A4 4 0 0 0 14.5 9.5z', 'M10.5 8.2h.01'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h10'],
  search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-4-4'],
  upload: ['M12 15V4', 'M7.5 8.5 12 4l4.5 4.5', 'M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3'],
  folder: ['M3.5 7.5A2 2 0 0 1 5.5 5.5h3.6c.5 0 1 .2 1.4.6l1.1 1.1c.4.4.9.6 1.4.6h5.5a2 2 0 0 1 2 2v7.7a2 2 0 0 1-2 2h-12a2 2 0 0 1-2-2z'],
  plus: ['M12 5v14', 'M5 12h14'],
  download: ['M12 4v11', 'M7.5 10.5 12 15l4.5-4.5', 'M4.5 19.5h15'],
  share: ['M8.5 12a3 3 0 1 0 0-.01', 'M17.5 7.5a2.5 2.5 0 1 0 0-.01', 'M17.5 16.5a2.5 2.5 0 1 0 0-.01', 'M10.9 10.6l4.3-2.1', 'M10.9 13.4l4.3 2.1'],
  copy: ['M9 9h9.5a1.5 1.5 0 0 1 1.5 1.5V19a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 8 19v-8.5A1.5 1.5 0 0 1 9 9z', 'M5 15V5.5A1.5 1.5 0 0 1 6.5 4H15'],
  edit: ['M4.5 19.5l1-4.2L15.8 5a2.1 2.1 0 0 1 3 3L8.5 18.3z', 'M14 6.8l3 3'],
  grid: ['M4 4.5h6.5v6.5H4z', 'M13.5 4.5H20v6.5h-6.5z', 'M4 13.5h6.5V20H4z', 'M13.5 13.5H20V20h-6.5z'],
  list: ['M9 6.5h11', 'M9 12h11', 'M9 17.5h11', 'M4.5 6.5h.01', 'M4.5 12h.01', 'M4.5 17.5h.01'],
  'chevron-down': ['M6.5 9.5 12 15l5.5-5.5'],
  eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z'],
  history: ['M4 12a8 8 0 1 0 2.4-5.7', 'M4 4.5v4h4', 'M12 8v4.5l3 1.8'],
  move: ['M4 12h11', 'M11 7.5 15.5 12 11 16.5', 'M20 5v14'],
  restore: ['M4 12a8 8 0 1 0 2.4-5.7', 'M4 4.5v4h4'],
  x: ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'],
  more: ['M5.5 12h.01', 'M12 12h.01', 'M18.5 12h.01'],
};

export function Icon({ name, size = 20, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {PATHS[name].map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}
