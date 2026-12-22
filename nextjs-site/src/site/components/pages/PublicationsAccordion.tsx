"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const PublicationsAccordionContext = createContext<{
  openId: string | null;
  hydrated: boolean;
  toggle: (id: string) => void;
} | null>(null);

export function PublicationsAccordionGroup({ children }: { children: ReactNode }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  return (
    <PublicationsAccordionContext.Provider value={{
      openId,
      hydrated,
      toggle: (id) => setOpenId((current) => current === id ? null : id)
    }}>
      {children}
    </PublicationsAccordionContext.Provider>
  );
}

export function PublicationsAccordion({
  id,
  label,
  children
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  const group = useContext(PublicationsAccordionContext);
  if (!group) throw new Error("PublicationsAccordion requires a PublicationsAccordionGroup");
  const expanded = group.openId === id;

  return (
    <>
      <button
        type="button"
        className={expanded ? "accordion active" : "accordion"}
        aria-controls={id}
        aria-expanded={group.hydrated ? expanded : undefined}
        onClick={() => group.toggle(id)}
      >
        {label}
      </button>
      <div className="panel" id={id} inert={group.hydrated && !expanded}>
        <div className="publications-panel-content">{children}</div>
      </div>
    </>
  );
}
