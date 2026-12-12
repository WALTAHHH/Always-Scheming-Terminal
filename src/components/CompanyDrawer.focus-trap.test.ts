import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import {
  FOCUSABLE_SELECTOR,
  getFocusableElements,
  getTrapTarget,
  restoreFocusTo,
  trapTabKey,
} from "./CompanyDrawer";

// Repo convention: no jsdom / no @testing-library (vitest runs in the `node`
// environment — see CompanyDrawer.test.tsx). The trap itself is therefore
// written as exported pure-ish helpers operating on a container + the active
// element, which lets these tests drive the *real* wrap logic with lightweight
// focusable stubs instead of rewriting it in an assertion.

const source = readFileSync("src/components/CompanyDrawer.tsx", "utf-8");

type Stub = {
  id: string;
  focusCount: number;
  isConnected: boolean;
  attrs: Record<string, string>;
  focus(): void;
  hasAttribute(name: string): boolean;
  getAttribute(name: string): string | null;
};

function makeEl(id: string, attrs: Record<string, string> = {}): Stub {
  const el: Stub = {
    id,
    focusCount: 0,
    isConnected: true,
    attrs,
    focus() {
      el.focusCount += 1;
    },
    hasAttribute(name: string) {
      return name in attrs;
    },
    getAttribute(name: string) {
      return name in attrs ? attrs[name] : null;
    },
  };
  return el;
}

function makeContainer(items: Stub[]) {
  return {
    querySelectorAll: () => items,
  } as unknown as HTMLElement;
}

function tabEvent(shift = false) {
  const ev = {
    key: "Tab",
    shiftKey: shift,
    defaultPrevented: false,
    preventDefault() {
      ev.defaultPrevented = true;
    },
  };
  return ev;
}

const asEl = (el: Stub) => el as unknown as HTMLElement;

describe("CompanyDrawer focus trap (#96)", () => {
  it("Tab on the last focusable wraps to the first", () => {
    const first = makeEl("close");
    const middle = makeEl("watch");
    const last = makeEl("link-sec");
    const container = makeContainer([first, middle, last]);

    const ev = tabEvent(false);
    const consumed = trapTabKey(ev, container, asEl(last));

    expect(consumed).toBe(true);
    expect(ev.defaultPrevented).toBe(true);
    expect(first.focusCount).toBe(1);
    expect(middle.focusCount).toBe(0);
    expect(last.focusCount).toBe(0);
  });

  it("Shift+Tab on the first focusable wraps to the last", () => {
    const first = makeEl("close");
    const middle = makeEl("watch");
    const last = makeEl("link-sec");
    const container = makeContainer([first, middle, last]);

    const ev = tabEvent(true);
    const consumed = trapTabKey(ev, container, asEl(first));

    expect(consumed).toBe(true);
    expect(ev.defaultPrevented).toBe(true);
    expect(last.focusCount).toBe(1);
    expect(first.focusCount).toBe(0);
  });

  it("leaves the browser's default tab order alone in the middle of the drawer", () => {
    const first = makeEl("close");
    const middle = makeEl("watch");
    const last = makeEl("link-sec");
    const container = makeContainer([first, middle, last]);

    const ev = tabEvent(false);
    const consumed = trapTabKey(ev, container, asEl(middle));

    expect(consumed).toBe(false);
    expect(ev.defaultPrevented).toBe(false);
    expect(first.focusCount + middle.focusCount + last.focusCount).toBe(0);
  });

  it("pulls focus back in when it has escaped the drawer", () => {
    const first = makeEl("close");
    const last = makeEl("link-sec");
    const container = makeContainer([first, last]);
    const escaped = makeEl("page-below");

    // Tab from outside → first element inside the dialog.
    expect(trapTabKey(tabEvent(false), container, asEl(escaped))).toBe(true);
    expect(first.focusCount).toBe(1);

    // Shift+Tab from outside → last element inside the dialog.
    expect(trapTabKey(tabEvent(true), container, asEl(escaped))).toBe(true);
    expect(last.focusCount).toBe(1);
  });

  it("skips elements that cannot take focus (disabled / tabindex=-1 / aria-hidden)", () => {
    const close = makeEl("close");
    const disabledStar = makeEl("watch", { disabled: "" });
    const hidden = makeEl("hidden", { "aria-hidden": "true" });
    const notTabbable = makeEl("programmatic", { tabindex: "-1" });
    const lastLink = makeEl("link-ir");
    const container = makeContainer([close, disabledStar, hidden, notTabbable, lastLink]);

    const items = getFocusableElements(container);
    expect(items.map((el) => (el as unknown as Stub).id)).toEqual(["close", "link-ir"]);

    // The last *focusable* element is the IR link, not the skipped ones.
    trapTabKey(tabEvent(false), container, asEl(lastLink));
    expect(close.focusCount).toBe(1);
    expect(disabledStar.focusCount).toBe(0);
    expect(hidden.focusCount).toBe(0);
  });

  it("keeps focus put when the dialog has nothing focusable", () => {
    const ev = tabEvent(false);
    const consumed = trapTabKey(ev, makeContainer([]), null);

    expect(consumed).toBe(true);
    expect(ev.defaultPrevented).toBe(true);
    expect(getTrapTarget(makeContainer([]), null, false)).toBeNull();
  });

  it("ignores keys other than Tab", () => {
    const close = makeEl("close");
    const container = makeContainer([close]);
    const ev = { key: "Enter", shiftKey: false, preventDefault: () => undefined };

    expect(trapTabKey(ev, container, asEl(close))).toBe(false);
    expect(close.focusCount).toBe(0);
  });

  it("restores focus to the element that opened the drawer", () => {
    const opener = makeEl("company-row");
    restoreFocusTo(asEl(opener));
    expect(opener.focusCount).toBe(1);
  });

  it("does not restore focus to <body>, a detached node, or nothing", () => {
    const body = makeEl("body");
    (body as unknown as { ownerDocument: unknown }).ownerDocument = { body, documentElement: makeEl("html") };
    restoreFocusTo(asEl(body));
    expect(body.focusCount).toBe(0);

    const detached = makeEl("company-row");
    detached.isConnected = false;
    restoreFocusTo(asEl(detached));
    expect(detached.focusCount).toBe(0);

    restoreFocusTo(null);
    expect(body.focusCount).toBe(0);
  });
});

describe("CompanyDrawer focus trap wiring (#96)", () => {
  it("exposes the focusable-candidate selector and uses it on the dialog subtree", () => {
    expect(FOCUSABLE_SELECTOR).toContain("a[href]");
    expect(FOCUSABLE_SELECTOR).toContain("button");
    expect(source).toContain('container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)');
  });

  it("attaches the trap to the dialog element via a ref", () => {
    expect(source).toContain("const dialogRef = useRef<HTMLDivElement>(null);");
    expect(source).toContain("<div ref={dialogRef} role=\"dialog\" aria-modal=\"true\"");
  });

  it("listens for Tab in the capture phase so nothing else consumes it first", () => {
    expect(source).toContain("window.addEventListener(\"keydown\", handleTrapKeyDown, true)");
    expect(source).toContain("window.removeEventListener(\"keydown\", handleTrapKeyDown, true)");
    expect(source).toContain("trapTabKey(");
  });

  it("captures the opener on first render (before autoFocus moves focus) and restores it on close", () => {
    // Capturing in an effect would already see the autoFocused close button.
    expect(source).toContain("document.activeElement as HTMLElement | null");
    expect(source).toContain("const openerRef = useRef<HTMLElement | null>(");
    expect(source).toContain("restoreFocusTo(openerRef.current)");
  });

  it("still opens with focus on the close button and keeps role/aria/Esc", () => {
    expect(source).toContain('autoFocus aria-label="Close drawer"');
    expect(source).toContain('if (e.key === "Escape")');
    expect(source).toContain('aria-modal="true"');
  });
});
