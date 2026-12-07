// Line icons from the design prototype (Lucide shapes), sized by `size`.
import type { ReactNode, SVGProps } from "react";

type Props = { size?: number } & SVGProps<SVGSVGElement>;

function Stroke({
  size = 16,
  children,
  ...rest
}: Props & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export function MoonIcon(props: Props) {
  return (
    <Stroke {...props}>
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </Stroke>
  );
}

export function SunIcon(props: Props) {
  return (
    <Stroke {...props}>
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </>
    </Stroke>
  );
}

export function PlusIcon(props: Props) {
  return (
    <Stroke {...props}>
      <>
        <path d="M5 12h14" />
        <path d="M12 5v14" />
      </>
    </Stroke>
  );
}

export function SearchIcon(props: Props) {
  return (
    <Stroke {...props}>
      <>
        <circle cx="11" cy="11" r="8" />
        <path d="m21 21-4.3-4.3" />
      </>
    </Stroke>
  );
}

export function FolderIcon(props: Props) {
  return (
    <Stroke {...props}>
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    </Stroke>
  );
}

export function DownloadIcon(props: Props) {
  return (
    <Stroke {...props}>
      <>
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="7 10 12 15 17 10" />
        <line x1="12" x2="12" y1="15" y2="3" />
      </>
    </Stroke>
  );
}

export function RetryIcon(props: Props) {
  return (
    <Stroke {...props}>
      <>
        <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
        <path d="M3 3v5h5" />
      </>
    </Stroke>
  );
}

export function WarningIcon(props: Props) {
  return (
    <Stroke {...props}>
      <>
        <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
      </>
    </Stroke>
  );
}

export function GripIcon({ size = 14, ...rest }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <circle cx="9" cy="5" r="1.5" />
      <circle cx="9" cy="12" r="1.5" />
      <circle cx="9" cy="19" r="1.5" />
      <circle cx="15" cy="5" r="1.5" />
      <circle cx="15" cy="12" r="1.5" />
      <circle cx="15" cy="19" r="1.5" />
    </svg>
  );
}
