"use client";

import { useEffect, useRef, type ReactNode } from "react";

export function revealCurrentChapter(panel: HTMLElement) {
  const current = panel.querySelector('[aria-current="page"]');
  if (!current) return;

  // Scroll the sidebar alone, keeping the chapter hero and any deep link
  // at the page's existing scroll position.
  const revealCurrent = () => {
    if (!panel.clientHeight) return false;
    const bounds = panel.getBoundingClientRect();
    const link = current.getBoundingClientRect();
    const edgePadding = 8;
    if (link.bottom > bounds.bottom - edgePadding) {
      panel.scrollTop += Math.ceil(link.bottom - bounds.bottom + edgePadding);
    } else if (link.top < bounds.top + edgePadding) {
      panel.scrollTop += Math.floor(link.top - bounds.top - edgePadding);
    }
    return true;
  };

  if (revealCurrent()) return;

  // A compact viewport hides the sidebar. Reveal the chapter when the
  // sidebar first appears, then leave later scrolling to the reader.
  const observer = new ResizeObserver(() => {
    if (revealCurrent()) observer.disconnect();
  });
  observer.observe(panel);
  return () => observer.disconnect();
}

export function FindingsReaderPanel({ children }: { children: ReactNode }) {
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (panelRef.current) return revealCurrentChapter(panelRef.current);
  }, []);

  return (
    <aside ref={panelRef} className="findings-reader-panel" aria-label="Findings guide navigation">
      {children}
    </aside>
  );
}
