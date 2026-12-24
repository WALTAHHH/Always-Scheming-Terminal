"use client";

import { useEffect } from "react";

/**
 * Opens the drop-down that a link such as /developers#errors points into. The
 * browser does this by itself, but on a fresh load the section is closed again
 * once React takes over the page.
 */
export default function OpenLinkedSection() {
  useEffect(() => {
    const target = document.getElementById(window.location.hash.slice(1));
    const section = target?.closest("details");
    if (!target || !section) return;
    section.open = true;
    target.scrollIntoView();
  }, []);
  return null;
}
