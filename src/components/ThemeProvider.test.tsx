/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import { ThemeProvider, useTheme } from "./ThemeProvider";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

it("mounts the page once, so nothing is requested twice", () => {
  const load = vi.fn();
  function Page() {
    useEffect(() => load(), []);
    return null;
  }
  render(<ThemeProvider><Page /></ThemeProvider>);
  expect(load).toHaveBeenCalledTimes(1);
});

it("applies the saved theme and switches it", () => {
  localStorage.setItem("ast-theme", "light");
  function Toggle() {
    const { theme, toggleTheme } = useTheme();
    return <button onClick={toggleTheme}>{theme}</button>;
  }
  render(<ThemeProvider><Toggle /></ThemeProvider>);
  expect(screen.getByRole("button")).toHaveTextContent("light");
  expect(document.documentElement).toHaveClass("light");
  fireEvent.click(screen.getByRole("button"));
  expect(document.documentElement).toHaveClass("dark");
  expect(localStorage.getItem("ast-theme")).toBe("dark");
});
