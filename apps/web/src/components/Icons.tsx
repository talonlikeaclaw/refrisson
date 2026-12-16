// biome-ignore-all lint/a11y/noSvgWithoutTitle: Decorative icons are hidden from assistive technology.
import type { SVGProps } from "react";

type IconProps = Pick<SVGProps<SVGSVGElement>, "className">;

function iconProps(className?: string) {
  return {
    className,
    width: 20,
    height: 20,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    focusable: false,
  };
}

export function ChatIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M5 6.5h14a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-7.5L7 20v-3.5H5A1.5 1.5 0 0 1 3.5 15V8A1.5 1.5 0 0 1 5 6.5Z" />
    </svg>
  );
}

export function MemoryIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M12 4.5 14.2 9l5 .8-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L4.8 9.8l5-.8L12 4.5Z" />
    </svg>
  );
}

export function NotesIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M6 4.5h8l4 4v11H6z" />
      <path d="M14 4.5v4h4M9 12.5h6M9 16h4" />
    </svg>
  );
}

export function SettingsIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10M4 12h16" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="8" cy="17" r="2" />
    </svg>
  );
}

export function SearchIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <circle cx="11" cy="11" r="6" />
      <path d="m15.5 15.5 4 4" />
    </svg>
  );
}

export function SendIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M12 19V5M6.5 10.5 12 5l5.5 5.5" />
    </svg>
  );
}

export function StopIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ShareIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M12 15V4.5M8 8l4-4 4 4M5.5 12.5v6A1.5 1.5 0 0 0 7 20h10a1.5 1.5 0 0 0 1.5-1.5v-6" />
    </svg>
  );
}

export function RefreshIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M19 12a7 7 0 1 1-2.2-5.1" />
      <path d="M19 5v5h-5" />
    </svg>
  );
}

export function BackIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M19 12H5M10.5 6.5 5 12l5.5 5.5" />
    </svg>
  );
}

export function CloseIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );
}

export function LockIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </svg>
  );
}

export function IncognitoIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M4 13.5h16M7 13.5v2.2a2.8 2.8 0 0 0 5.6 0v-2.2M11.4 13.5v2.2a2.8 2.8 0 0 0 5.6 0v-2.2M9 10l1.5-4.5h3L15 10" />
    </svg>
  );
}

export function CheckIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="m5 12.5 4.2 4L19 7" />
    </svg>
  );
}

export function EditIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M4.5 19.5h4L19 9l-4-4L4.5 15.5v4Z" />
      <path d="m13.5 6.5 4 4" />
    </svg>
  );
}

export function ChevronIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="m7 10 5 5 5-5" />
    </svg>
  );
}

export function ExternalLinkIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M13.5 5.5H19v5.5M19 5.5l-8 8M9 7H6.5A1.5 1.5 0 0 0 5 8.5v9A1.5 1.5 0 0 0 6.5 19h9a1.5 1.5 0 0 0 1.5-1.5V15" />
    </svg>
  );
}
