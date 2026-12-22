"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

const PublicationsAccordionContext = createContext<{
  openId: string | null;
  toggle: (id: string) => void;
} | null>(null);

export function PublicationsAccordionGroup({ children }: { children: ReactNode }) {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <PublicationsAccordionContext.Provider value={{
      openId,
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
        aria-expanded={expanded}
        onClick={() => group.toggle(id)}
      >
        {label}
      </button>
      <div className="panel" id={id} inert={!expanded}>
        <div className="publications-panel-content">{children}</div>
      </div>
    </>
  );
}
