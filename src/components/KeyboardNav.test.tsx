// @vitest-environment jsdom

// Copying text (Ctrl+C or Cmd+C) used to open the Company filter, because the
// plain "c" shortcut also fired with a modifier held and cancelled the copy.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { KeyboardNav } from "./KeyboardNav";

let fired: string[] = [];
const record = (e: Event) => fired.push((e as CustomEvent<{ key: string }>).detail.key);

beforeEach(() => {
  fired = [];
  window.addEventListener("ast-shortcut", record);
  render(<KeyboardNav />);
});

afterEach(() => {
  window.removeEventListener("ast-shortcut", record);
  cleanup();
});

/** fireEvent returns false when the handler cancelled the browser's own action. */
const press = (init: KeyboardEventInit) => fireEvent.keyDown(document.body, init);

describe("KeyboardNav", () => {
  it.each(["ctrlKey", "metaKey", "altKey"] as const)("leaves keys pressed with %s to the browser", (modifier) => {
    for (const key of ["c", "s", "m", "k", "j", "o", "/", "ArrowDown"]) {
      expect(press({ key, [modifier]: true })).toBe(true);
    }
    expect(fired).toEqual([]);
  });

  it("does nothing on a plain c", () => {
    expect(press({ key: "c" })).toBe(true);
    expect(fired).toEqual([]);
  });

  it("opens the Company filter on m, Source on s and search on /", () => {
    for (const key of ["m", "s", "/"]) press({ key });
    expect(fired).toEqual(["company", "source", "search"]);
  });
});
