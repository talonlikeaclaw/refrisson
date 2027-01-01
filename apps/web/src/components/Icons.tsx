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

export function ProposalsIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M8 5.5h11M8 12h11M8 18.5h7" />
      <path d="m3.5 5.5 1.2 1.2 2-2.2M3.5 12l1.2 1.2 2-2.2M3.5 18.5l1.2 1.2 2-2.2" />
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

export function SidebarIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M9.5 4.5v15M16 9.5 13.5 12l2.5 2.5" />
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

export function BellIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M6 10a6 6 0 0 1 12 0c0 3.2.8 5.1 1.8 6.2.5.5.1 1.3-.6 1.3H4.8c-.7 0-1.1-.8-.6-1.3C5.2 15.1 6 13.2 6 10Z" />
      <path d="M10 20a2.2 2.2 0 0 0 4 0" />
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

export function StarIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="m12 4.5 2.2 4.5 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L4.8 9.7l5-.7L12 4.5Z" />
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

export function HistoryIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M5 7.5h14M5 12h14M5 16.5h9" />
    </svg>
  );
}

export function PlusIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function CopyIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <rect x="8.5" y="8.5" width="10" height="10" rx="2" />
      <path d="M15.5 8.5V7A1.5 1.5 0 0 0 14 5.5H7A1.5 1.5 0 0 0 5.5 7v7A1.5 1.5 0 0 0 7 15.5h1.5" />
    </svg>
  );
}

export function ThumbUpIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M7.5 10.5 11 5.5a1.5 1.5 0 0 1 2.7.9l-.4 3.1h4.2a1.5 1.5 0 0 1 1.45 1.9l-1.3 4.8a2 2 0 0 1-1.9 1.5H7.5" />
      <path d="M4.5 10.5h3v8h-3z" />
    </svg>
  );
}

export function ThumbDownIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M16.5 13.5 13 18.5a1.5 1.5 0 0 1-2.7-.9l.4-3.1H6.5a1.5 1.5 0 0 1-1.45-1.9l1.3-4.8a2 2 0 0 1 1.9-1.5h8.25" />
      <path d="M16.5 5.5h3v8h-3z" />
    </svg>
  );
}

export function MoreIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <circle cx="6" cy="12" r="1" fill="currentColor" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
      <circle cx="18" cy="12" r="1" fill="currentColor" />
    </svg>
  );
}

export function ZenIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" />
    </svg>
  );
}

export function AutoApproveIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M13 3 5 13.5h5.5L10 21l8-10.5h-5.5L13 3Z" />
    </svg>
  );
}

export function PinIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M9 4.5h6l-1 5 3 2.5v1.5H7V12l3-2.5-1-5ZM12 13.5V20" />
    </svg>
  );
}

export function ArchiveIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <rect x="4.5" y="5.5" width="15" height="4" rx="1" />
      <path d="M6 9.5v8a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 18 17.5v-8M10 13h4" />
    </svg>
  );
}

export function TrashIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M5.5 8h13M9 8V5.5h6V8M7 8l.7 10.5h8.6L17 8M10 11.5v4M14 11.5v4" />
    </svg>
  );
}

export function ArrowRightIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export function KeyIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <circle cx="8" cy="12" r="3.5" />
      <path d="M11.5 12h8M16.5 12v3M19.5 12v2" />
    </svg>
  );
}

export function AccountIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5.5 19.5c.8-3.2 3.3-5 6.5-5s5.7 1.8 6.5 5" />
    </svg>
  );
}

export function ContrastIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <circle cx="12" cy="12" r="7.5" />
      <path d="M12 4.5a7.5 7.5 0 0 1 0 15V4.5Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function InstallIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <path d="M12 4.5v10M8 10.5l4 4 4-4M6 18.5h12" />
    </svg>
  );
}

export function InfoIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

export function AlertIcon({ className }: IconProps) {
  return (
    <svg {...iconProps(className)}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v5M12 16h.01" />
    </svg>
  );
}
