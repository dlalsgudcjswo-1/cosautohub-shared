import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PlatformOption } from '../lib/platforms';

type Props = {
  label?: string;
  options: PlatformOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  /**
   * UI 요구사항: "플랫폼 선택 (n/12)"처럼 총 개수를 고정 표기해야 할 때 사용
   */
  totalCountOverride?: number;
  /** 특정 옵션을 완전히 숨김 (ex. 인플루언서 화면에서 NEWS 숨김) */
  hideValues?: string[];
};

function uniqUpper(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values || []) {
    const k = String(v || '').trim().toUpperCase();
    if (!k) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

export function PlatformMultiSelect({
  label = '플랫폼 선택',
  options,
  selected,
  onChange,
  totalCountOverride,
  hideValues,
}: Props) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const allRef = useRef<HTMLInputElement | null>(null);

  const hidden = useMemo(() => new Set(uniqUpper(hideValues || [])), [hideValues]);
  const visibleOptions = useMemo(() => options.filter((o) => !hidden.has(String(o.value).toUpperCase())), [options, hidden]);
  const selectedU = useMemo(() => uniqUpper(selected || []), [selected]);
  const selectedSet = useMemo(() => new Set(selectedU), [selectedU]);

  const totalCount = totalCountOverride ?? options.length;
  const selectedCount = selectedU.length;

  const allVisibleSelected = visibleOptions.length > 0 && visibleOptions.every((o) => selectedSet.has(String(o.value).toUpperCase()));
  const noneSelected = selectedCount === 0;
  const someSelected = !noneSelected && !allVisibleSelected;

  useEffect(() => {
    const el = allRef.current;
    if (!el) return;
    el.indeterminate = someSelected;
  }, [someSelected]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const t = e.target as any;
      if (!boxRef.current) return;
      if (boxRef.current.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const toggleValue = (v: string) => {
    const key = String(v || '').toUpperCase();
    const next = new Set(selectedSet);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onChange(Array.from(next));
  };

  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      // clear only visible selections
      const next = selectedU.filter((v) => !visibleOptions.some((o) => String(o.value).toUpperCase() === v));
      onChange(next);
      return;
    }
    const next = new Set(selectedU);
    for (const o of visibleOptions) next.add(String(o.value).toUpperCase());
    onChange(Array.from(next));
  };

  const chips = useMemo(() => {
    const map = new Map(options.map((o) => [String(o.value).toUpperCase(), o]));
    return selectedU
      .map((k) => map.get(k))
      .filter(Boolean)
      .map((o) => o!);
  }, [selectedU, options]);

  return (
    <div className="w-full" ref={boxRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full h-11 px-4 rounded-xl border border-slate-200 bg-white text-sm font-semibold flex items-center justify-between hover:shadow-sm"
      >
        <span className="text-slate-700">
          {label} <span className="text-slate-500 font-medium">({selectedCount}/{totalCount})</span>
        </span>
        <span className="text-slate-400">▾</span>
      </button>

      {open ? (
        <div className="mt-2 rounded-xl border border-slate-200 bg-white shadow-lg p-3">
          <label className="flex items-center gap-2 px-2 py-2 rounded-lg hover:bg-slate-50 cursor-pointer">
            <input ref={allRef} type="checkbox" checked={allVisibleSelected && !someSelected} onChange={toggleAllVisible} />
            <span className="text-sm font-semibold text-slate-700">전체 선택</span>
          </label>

          <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1">
            {visibleOptions.map((o) => {
              const key = String(o.value).toUpperCase();
              const checked = selectedSet.has(key);
              return (
                <label
                  key={o.value}
                  className="flex items-center gap-2 px-2 py-2 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <input type="checkbox" checked={checked} onChange={() => toggleValue(o.value)} />
                  <span className="text-sm text-slate-700">{o.label}</span>
                </label>
              );
            })}
          </div>
        </div>
      ) : null}

      {chips.length ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {chips.map((c) => (
            <button
              type="button"
              key={c.value}
              onClick={() => toggleValue(c.value)}
              className="text-xs font-semibold px-2 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-50"
              title="클릭하면 선택 해제"
            >
              {c.label} ✕
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-2 text-xs text-slate-500">플랫폼을 선택하세요.</div>
      )}
    </div>
  );
}
