"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";

import type { AvatarIconId } from "@/lib/avatar-icons";
import { replaceUrl } from "@/lib/replace-url";

import { AvatarIcon } from "./AvatarIcon";
import { useTheme } from "./ThemeProvider";

/**
 * The avatar button in the header and the menu it opens. Everything that is
 * not part of daily reading (settings, theme, API explorer, RSS, admin, sign
 * out) lives here, so the top bar keeps only Markets, Alerts and the avatar.
 *
 * Disclosure pattern: a button with aria-expanded that shows a list of plain
 * links and buttons. Escape closes it and returns focus to the avatar; a click
 * or tap anywhere outside closes it.
 */
export interface AccountMenuProps {
  initials: string;
  /** The icon the person picked, shown instead of their initials. */
  avatarIcon?: AvatarIconId | null;
  displayName: string | null;
  email: string | null;
  isAdmin: boolean;
  onSignOut: () => void;
  /** Called when the menu opens, so the header can close the alerts list. */
  onOpen?: () => void;
  /** Set to true by the header to close the menu from outside. */
  forceClosed?: boolean;
}

const ITEM =
  "w-full flex items-center gap-2 px-3 py-2 text-left text-xs font-mono text-ast-text hover:bg-ast-accent/10 hover:text-ast-accent focus-visible:outline-none focus-visible:bg-ast-accent/10 focus-visible:text-ast-accent transition-colors";

export function AccountMenu({
  initials,
  avatarIcon = null,
  displayName,
  email,
  isAdmin,
  onSignOut,
  onOpen,
  forceClosed,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (forceClosed) setOpen(false);
  }, [forceClosed]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    // The header is a containing block for fixed children (backdrop blur), so
    // a full-screen overlay would only cover the header. Listen on the
    // document instead.
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const toggle = () => {
    if (!open) onOpen?.();
    setOpen(!open);
  };

  const close = () => setOpen(false);
  const isDark = theme === "dark";

  return (
    <div className="relative" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        className="w-7 h-7 rounded-full bg-ast-accent/20 border border-ast-accent/40 flex items-center justify-center text-ast-accent text-xs font-semibold hover:bg-ast-accent/30 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent/50"
        aria-label="Account menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={displayName || email || "Account"}
        data-testid="account-menu-button"
      >
        {avatarIcon ? <AvatarIcon id={avatarIcon} className="w-4 h-4" /> : initials}
      </button>
      {open && (
        <div
          id={menuId}
          className="absolute right-0 top-full mt-2 w-60 max-w-[90vw] rounded border border-ast-border bg-ast-surface shadow-lg z-50 overflow-hidden"
          data-testid="account-menu"
        >
          <div className="px-3 py-2.5 border-b border-ast-border">
            {displayName && (
              <p className="text-xs font-semibold text-ast-text truncate">{displayName}</p>
            )}
            {email && <p className="text-[11px] font-mono text-ast-muted truncate">{email}</p>}
          </div>
          <ul className="py-1">
            <li>
              <Link href="/profile" className={ITEM} onClick={close}>
                Settings
              </Link>
            </li>
            <li>
              <Link href="/?watch=1" className={ITEM} onClick={close}>
                My watchlist
              </Link>
            </li>
            <li>
              {/* A switch, not an action: the row says what is on, and the
                  menu stays open so the reader sees the theme change. */}
              <button
                type="button"
                role="switch"
                aria-checked={isDark}
                className={`${ITEM} justify-between`}
                onClick={toggleTheme}
                data-testid="theme-switch"
              >
                <span>Dark mode</span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors ${
                    isDark ? "bg-ast-accent/80 border-ast-accent" : "bg-ast-border border-ast-border"
                  }`}
                >
                  <span
                    className={`absolute h-3 w-3 rounded-full bg-white shadow transition-transform ${
                      isDark ? "translate-x-[13px]" : "translate-x-[1px]"
                    }`}
                  />
                </span>
              </button>
            </li>
            <li>
              <Link
                href="/?tour=1"
                className={ITEM}
                onClick={(e) => {
                  close();
                  // Already on the home page: start it without loading the page again.
                  if (window.location.pathname !== "/" || e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  const params = new URLSearchParams(window.location.search);
                  params.set("tour", "1");
                  replaceUrl("/", params);
                }}
              >
                Take the tour
              </Link>
            </li>
            <li>
              <Link href="/developers" className={ITEM} onClick={close}>
                Developers
              </Link>
            </li>
            <li>
              <Link href="/api-explorer" className={ITEM} onClick={close}>
                API explorer
              </Link>
            </li>
            <li>
              <a
                href="/api/feed.xml"
                target="_blank"
                rel="noopener noreferrer"
                className={ITEM}
                onClick={close}
              >
                RSS feed ↗
              </a>
            </li>
            <li>
              <Link href="/privacy" className={ITEM} onClick={close}>
                Privacy and terms
              </Link>
            </li>
            {isAdmin && (
              <li>
                <Link href="/admin" className={ITEM} onClick={close}>
                  Admin
                </Link>
              </li>
            )}
          </ul>
          <div className="border-t border-ast-border py-1">
            <button
              type="button"
              className={`${ITEM} hover:!text-red-400`}
              onClick={() => {
                close();
                onSignOut();
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
