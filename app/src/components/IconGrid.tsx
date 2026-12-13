import React from "react";
import type { IconRecord } from "../types";

interface IconGridProps {
  icons: IconRecord[];
  loading: boolean;
  onSelectIcon: (icon: IconRecord) => void;
  columnsClassName?: string;
  emptyMessage?: string;
}

/** Shared clean icon card grid used across Search, Pack Detail, Collections, and Keyword pages. */
export const IconGrid: React.FC<IconGridProps> = ({
  icons,
  loading,
  onSelectIcon,
  columnsClassName = "grid-cols-3 sm:grid-cols-4 md:grid-cols-6",
  emptyMessage = "No matching icons found.",
}) => {
  if (loading) {
    return (
      <div className="flex h-52 items-center justify-center gap-2">
        <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
        <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
        <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
      </div>
    );
  }

  if (icons.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-200 py-14 text-center text-xs text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className={`grid gap-2.5 ${columnsClassName}`}>
      {icons.map((icon) => (
        <button
          key={icon.id}
          type="button"
          onClick={() => onSelectIcon(icon)}
          title={`${icon.title}${icon.collection_name ? ` · ${icon.collection_name}` : ""}`}
          className="group flex flex-col items-center justify-between rounded-xl border border-neutral-200/80 bg-white p-3 text-center transition hover:-translate-y-0.5 hover:border-neutral-300 hover:shadow-sm dark:border-neutral-800 dark:bg-neutral-900/90 dark:hover:border-neutral-700"
        >
          <div className="flex h-12 w-full items-center justify-center text-neutral-900 dark:text-neutral-100">
            {icon.svg ? (
              <div
                className="svg-fit flex size-7 items-center justify-center transition-transform group-hover:scale-110"
                dangerouslySetInnerHTML={{ __html: icon.svg }}
              />
            ) : (
              <img
                src={`/api/icons/${icon.id}/svg`}
                alt={icon.title}
                loading="lazy"
                className="size-7 object-contain transition-transform group-hover:scale-110"
              />
            )}
          </div>
          <span className="mt-2 w-full truncate text-[11px] font-medium text-neutral-500 group-hover:text-neutral-900 dark:text-neutral-400 dark:group-hover:text-neutral-100">
            {icon.title}
          </span>
        </button>
      ))}
    </div>
  );
};
