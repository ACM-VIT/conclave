"use client";

export default function PanelTabs<Id extends string>({
  tabs,
  active,
  onChange,
  idPrefix,
  label,
  className = "px-4",
}: {
  tabs: readonly { id: Id; label: string }[];
  active: Id;
  onChange: (id: Id) => void;
  idPrefix: string;
  label?: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={`flex shrink-0 gap-5 border-b border-white/10 ${className}`}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          aria-controls={`${idPrefix}-tabpanel-${tab.id}`}
          id={`${idPrefix}-tab-${tab.id}`}
          data-testid={`${idPrefix}-tab-${tab.id}`}
          onClick={() => onChange(tab.id)}
          className="-mb-px border-b-2 border-transparent pb-3 pt-1 text-[13.5px] font-medium text-[#fafafa]/[0.74] transition-colors duration-150 hover:text-[#fafafa] aria-selected:border-[#F95F4A] aria-selected:text-[#fafafa]"
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
