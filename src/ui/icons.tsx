import type { ReactElement, SVGProps } from 'react';

type P = SVGProps<SVGSVGElement>;

function Svg({ children, ...rest }: P): ReactElement {
  return (
    <svg
      width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}
    >
      {children}
    </svg>
  );
}

export const IconRack = (p: P): ReactElement => (
  <Svg {...p}><rect x="5" y="2.5" width="14" height="19" rx="1.5" /><path d="M8 7h8M8 11h8M8 15h8M8 19h8" /></Svg>
);
export const IconServer = (p: P): ReactElement => (
  <Svg {...p}><rect x="3" y="8" width="18" height="8" rx="1.5" /><path d="M7 12h.01M10.5 12h.01M15 12h3" /></Svg>
);
export const IconFan = (p: P): ReactElement => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="1.6" />
    <path d="M12 10.4c-.6-3 .6-5.2 3-5.6M13.6 12c3-.6 5.2.6 5.6 3M12 13.6c.6 3-.6 5.2-3 5.6M10.4 12c-3 .6-5.2-.6-5.6-3" />
  </Svg>
);
export const IconBolt = (p: P): ReactElement => (
  <Svg {...p}><path d="M13 2.5 5 13.5h6l-1 8 8-11h-6l1-8Z" /></Svg>
);
export const IconCable = (p: P): ReactElement => (
  <Svg {...p}><path d="M3 8h18M3 16h18M6 8v8M12 8v8M18 8v8" /></Svg>
);
export const IconGrid = (p: P): ReactElement => (
  <Svg {...p}><rect x="3.5" y="3.5" width="17" height="17" rx="1.5" /><path d="M3.5 9.5h17M3.5 14.5h17M9.5 3.5v17M14.5 3.5v17" /></Svg>
);
export const IconHeat = (p: P): ReactElement => (
  <Svg {...p}><path d="M10 13.5V5a2 2 0 1 1 4 0v8.5a4 4 0 1 1-4 0Z" /><path d="M12 9v7" /></Svg>
);
export const IconCoin = (p: P): ReactElement => (
  <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M10 7v8.2a2.8 2.8 0 0 0 5 1.6M8 10.5l6-2M8 13.5l6-2" /></Svg>
);
export const IconTrend = (p: P): ReactElement => (
  <Svg {...p}><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></Svg>
);
export const IconGauge = (p: P): ReactElement => (
  <Svg {...p}><path d="M4 16a8 8 0 1 1 16 0" /><path d="M12 16l4-5" /><path d="M4 19h16" /></Svg>
);
export const IconSmile = (p: P): ReactElement => (
  <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.500-.6 3.500-1.8M9 9.800h.01M15 9.800h.01" /></Svg>
);
export const IconContract = (p: P): ReactElement => (
  <Svg {...p}><path d="M7 3h7l4 4v14H7Z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></Svg>
);
export const IconChart = (p: P): ReactElement => (
  <Svg {...p}><path d="M4 20V4M4 20h16" /><path d="M8 16v-4M12 16V8M16 16v-6" /></Svg>
);
export const IconMenu = (p: P): ReactElement => (
  <Svg {...p}><path d="M4 7h16M4 12h16M4 17h16" /></Svg>
);
export const IconPause = (p: P): ReactElement => (
  <Svg {...p}><path d="M8 5v14M16 5v14" /></Svg>
);
export const IconPlay = (p: P): ReactElement => (
  <Svg {...p}><path d="M7 4.500v15l12-7.500Z" /></Svg>
);
export const IconWarn = (p: P): ReactElement => (
  <Svg {...p}><path d="M12 3.500 22 20.500H2Z" /><path d="M12 10v5M12 17.800h.01" /></Svg>
);
export const IconInfo = (p: P): ReactElement => (
  <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.500h.01" /></Svg>
);
export const IconCheck = (p: P): ReactElement => (
  <Svg {...p}><path d="M4.500 12.500l5 5 10-11" /></Svg>
);
export const IconClose = (p: P): ReactElement => (
  <Svg {...p}><path d="M6 6l12 12M18 6 6 18" /></Svg>
);
export const IconRotate = (p: P): ReactElement => (
  <Svg {...p}><path d="M20 12a8 8 0 1 1-2.800-6.100" /><path d="M20 4v5h-5" /></Svg>
);
export const IconTrash = (p: P): ReactElement => (
  <Svg {...p}><path d="M4 7h16M9 7V4h6v3M6.500 7l1 13h9l1-13M10 11v6M14 11v6" /></Svg>
);
export const IconWrench = (p: P): ReactElement => (
  <Svg {...p}><path d="M14.500 6a4 4 0 0 0 5 5L11 19.500a2.500 2.500 0 0 1-3.500-3.500Z" /><path d="M14.500 6 17 3.500" /></Svg>
);
export const IconPower = (p: P): ReactElement => (
  <Svg {...p}><path d="M12 3v8" /><path d="M6.500 6.500a8 8 0 1 0 11 0" /></Svg>
);
export const IconCamera = (p: P): ReactElement => (
  <Svg {...p}><path d="M3 8h4l2-3h6l2 3h4v11H3Z" /><circle cx="12" cy="13" r="3.500" /></Svg>
);
export const IconSave = (p: P): ReactElement => (
  <Svg {...p}><path d="M5 3h11l3 3v15H5Z" /><path d="M8 3v6h7V3M8 21v-7h8v7" /></Svg>
);
export const IconLoad = (p: P): ReactElement => (
  <Svg {...p}><path d="M3 7h6l2 2.500h10V19H3Z" /><path d="M12 12v5M9.500 14.500 12 17l2.500-2.500" /></Svg>
);
export const IconPlus = (p: P): ReactElement => (
  <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>
);
export const IconBell = (p: P): ReactElement => (
  <Svg {...p}><path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4Z" /><path d="M10 20a2 2 0 0 0 4 0" /></Svg>
);
export const IconHelp = (p: P): ReactElement => (
  <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.700.400-1 1-1 1.700M12 17h.01" /></Svg>
);
export const IconSnow = (p: P): ReactElement => (
  <Svg {...p}><path d="M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9" /><path d="M9.500 4.500 12 7l2.500-2.500M9.500 19.500 12 17l2.500 2.500" /></Svg>
);
