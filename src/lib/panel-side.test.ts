import { describe, it, expect } from "vitest";
import {
  DEFAULT_PANEL_SIDE,
  PANEL_SIDE_KEY,
  otherSide,
  parsePanelSide,
  readPanelSide,
  writePanelSide,
} from "./panel-side";

function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe("panel side", () => {
  it("defaults to feed on the left", () => {
    expect(DEFAULT_PANEL_SIDE).toBe("feed-left");
    expect(parsePanelSide(null)).toBe("feed-left");
    expect(parsePanelSide("nonsense")).toBe("feed-left");
    expect(parsePanelSide("signals-left")).toBe("signals-left");
  });

  it("swaps to the other side", () => {
    expect(otherSide("feed-left")).toBe("signals-left");
    expect(otherSide("signals-left")).toBe("feed-left");
  });

  it("round-trips through storage under ast.layout.side", () => {
    const store = memoryStore();
    expect(readPanelSide(store)).toBe("feed-left");
    writePanelSide("signals-left", store);
    expect(store.data[PANEL_SIDE_KEY]).toBe("signals-left");
    expect(readPanelSide(store)).toBe("signals-left");
  });

  it("falls back to the default when storage throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readPanelSide(broken)).toBe("feed-left");
    expect(() => writePanelSide("signals-left", broken)).not.toThrow();
  });
});
