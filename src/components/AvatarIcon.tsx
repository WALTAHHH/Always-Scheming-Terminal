import type { ReactNode } from "react";

import type { AvatarIconId } from "@/lib/avatar-icons";

const DRAWINGS: Record<AvatarIconId, ReactNode> = {
  gamepad: (
    <>
      <rect x="2" y="7" width="20" height="11" rx="5.5" />
      <path d="M8 10.5v4M6 12.5h4M15 14h.01M17.5 11h.01" />
    </>
  ),
  joystick: (
    <>
      <circle cx="12" cy="6" r="3" />
      <path d="M12 9v7M4 20v-2a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2z" />
    </>
  ),
  dice: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01" />
    </>
  ),
  trophy: (
    <>
      <path d="M7 4h10v6a5 5 0 0 1-10 0zM12 15v5M8 20h8" />
      <path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3" />
    </>
  ),
  rocket: (
    <>
      <path d="M12 2.5c3 2.2 4.5 5 4.5 8.5v5h-9v-5c0-3.5 1.5-6.3 4.5-8.5z" />
      <path d="M7.5 11.5 4.5 15v3l3-2M16.5 11.5l3 3.5v3l-3-2M12 19v2.5" />
      <circle cx="12" cy="10" r="1.5" />
    </>
  ),
  star: <path d="m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2-5.6-3.1L6.4 20l1.2-6.2L3 9.5l6.3-.8z" />,
  bolt: <path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z" />,
  chart: <path d="M4 4v16h16M8 14l3.5-4 3 2.5L19 7" />,
};

/** One avatar icon, in the text colour. Decorative: the control around it has the name. */
export function AvatarIcon({ id, className }: { id: AvatarIconId; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-avatar-icon={id}
      className={className}
    >
      {DRAWINGS[id]}
    </svg>
  );
}
