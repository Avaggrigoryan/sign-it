const Svg = ({ size = 15, width = 2.5, children }: { size?: number; width?: number; children: React.ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const ChevronLeftIcon = () => <Svg size={16}><polyline points="15 18 9 12 15 6" /></Svg>;
export const ChevronRightIcon = () => <Svg size={16}><polyline points="9 18 15 12 9 6" /></Svg>;
export const SignatureIcon = () => <Svg><path d="M3 17c3-3 4-9 7-9s2 6 5 6 3-4 5-4" /><line x1="3" y1="21" x2="21" y2="21" /></Svg>;
export const DownloadIcon = () => (
  <Svg><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></Svg>
);
export const FileIcon = () => <Svg size={13} width={2}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></Svg>;
export const ScanIcon = () => (
  <Svg size={14} width={2}>
    <polyline points="4 7 4 4 7 4" /><polyline points="17 4 20 4 20 7" /><line x1="4" y1="12" x2="20" y2="12" />
    <polyline points="4 17 4 20 7 20" /><polyline points="17 20 20 20 20 17" />
  </Svg>
);
export const TextIcon = () => <Svg><polyline points="4 7 4 4 20 4 20 7" /><line x1="9" y1="20" x2="15" y2="20" /><line x1="12" y1="4" x2="12" y2="20" /></Svg>;
export const CalendarIcon = () => (
  <Svg><rect x="3" y="4" width="18" height="18" rx="2" ry="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></Svg>
);
export const WhiteoutIcon = () => <Svg><rect x="3" y="6" width="18" height="12" rx="1.5" /><line x1="7" y1="12" x2="17" y2="12" strokeDasharray="2 3" /></Svg>;
export const CopyIcon = () => (
  <Svg size={14} width={2}><rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></Svg>
);
export const TrashIcon = () => <Svg size={14} width={2}><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></Svg>;
export const FormIcon = () => <Svg size={14} width={2}><rect x="3" y="4" width="18" height="16" rx="2" /><line x1="7" y1="9" x2="17" y2="9" /><line x1="7" y1="14" x2="13" y2="14" /></Svg>;
export const InitialsIcon = () => <Svg><path d="M4 18 8 6l4 12" /><line x1="5.5" y1="14" x2="10.5" y2="14" /><path d="M15 6v12M15 6h3a3 3 0 0 1 0 6h-3" /></Svg>;
export const ImageIcon = () => (
  <Svg><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></Svg>
);
export const HighlightIcon = () => <Svg><path d="m9 11-6 6v3h9l3-3" /><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" /></Svg>;
export const ShapeIcon = () => <Svg><rect x="3" y="3" width="9" height="9" rx="1" /><circle cx="16.5" cy="16.5" r="4.5" /></Svg>;
export const UndoIcon = () => <Svg size={16}><polyline points="9 14 4 9 9 4" /><path d="M20 20v-7a4 4 0 0 0-4-4H4" /></Svg>;
