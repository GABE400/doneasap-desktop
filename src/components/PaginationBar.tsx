import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export interface UsePaginationOptions {
  initialPageSize?: number;
  pageSizeOptions?: number[];
  resetKey?: string | number;
}

export function usePagination<T>(items: readonly T[], options?: UsePaginationOptions) {
  const initialPageSize = options?.initialPageSize ?? 15;
  const pageSizeOptions = options?.pageSizeOptions ?? [15, 25, 50, 100];
  const resetKey = options?.resetKey ?? "";

  const [pageState, setPageState] = useState<{ page: number; key: string | number }>({
    page: 1,
    key: resetKey,
  });
  const [pageSize, setPageSizeRaw] = useState<number>(initialPageSize);

  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const rawPage = pageState.key === resetKey ? pageState.page : 1;
  const currentPage = Math.min(Math.max(1, rawPage), totalPages);
  const startIndex = totalItems === 0 ? 0 : (currentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);

  const pageItems = useMemo(
    () => items.slice(startIndex, endIndex),
    [items, startIndex, endIndex]
  );

  const setPage = (nextPage: number) => {
    const clamped = Math.min(Math.max(1, nextPage), totalPages);
    setPageState({ page: clamped, key: resetKey });
  };

  const setPageSize = (nextSize: number) => {
    setPageSizeRaw(nextSize);
    setPageState({ page: 1, key: resetKey });
  };

  return {
    pageItems,
    currentPage,
    totalPages,
    totalItems,
    pageSize,
    pageSizeOptions,
    startIndex,
    endIndex,
    setPage,
    setPageSize,
  };
}

interface PaginationBarProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  pageSizeOptions?: number[];
  startIndex: number;
  endIndex: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  itemLabel?: string;
  className?: string;
}

function buildPageNumbers(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | "ellipsis"> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);
  if (left > 2) pages.push("ellipsis");
  for (let p = left; p <= right; p++) pages.push(p);
  if (right < total - 1) pages.push("ellipsis");
  pages.push(total);
  return pages;
}

export function PaginationBar({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  pageSizeOptions = [15, 25, 50, 100],
  startIndex,
  endIndex,
  onPageChange,
  onPageSizeChange,
  itemLabel = "items",
  className = "",
}: PaginationBarProps) {
  const minOption = Math.min(...pageSizeOptions, pageSize);
  if (totalItems <= minOption && totalPages <= 1) {
    return null;
  }

  const pageNumbers = buildPageNumbers(currentPage, totalPages);

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/10 text-xs ${className}`}
    >
      <div className="flex items-center gap-3 text-slate-400 font-mono">
        <span>
          Showing{" "}
          <strong className="text-white">
            {totalItems === 0 ? 0 : startIndex + 1}–{endIndex}
          </strong>{" "}
          of <strong className="text-white">{totalItems}</strong> {itemLabel}
        </span>

        {onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5">
            <span>Per page:</span>
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="px-2 py-1 rounded-lg bg-[#0e1320] border border-white/15 text-white text-[11px] font-mono outline-none focus:border-yellow-400 cursor-pointer"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onPageChange(currentPage - 1)}
            disabled={currentPage <= 1}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white font-mono text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Prev</span>
          </button>

          {pageNumbers.map((item, idx) =>
            item === "ellipsis" ? (
              <span key={`e-${idx}`} className="px-2 py-1 text-slate-500 font-mono select-none">
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                onClick={() => onPageChange(item)}
                className={`min-w-[30px] px-2 py-1.5 rounded-lg font-mono text-[11px] font-bold cursor-pointer border ${
                  item === currentPage
                    ? "bg-yellow-400 text-slate-950 border-yellow-400"
                    : "bg-white/5 hover:bg-white/10 text-white border-white/10"
                }`}
              >
                {item}
              </button>
            )
          )}

          <button
            type="button"
            onClick={() => onPageChange(currentPage + 1)}
            disabled={currentPage >= totalPages}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white font-mono text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
