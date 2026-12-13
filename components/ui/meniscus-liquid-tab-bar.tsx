'use client';

import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { motion, useReducedMotion } from 'framer-motion';

export interface MeniscusTabItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  accent?: string;
}

export interface MeniscusTabBarProps {
  items?: MeniscusTabItem[];
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  theme?: 'light' | 'dark';
  stiffness?: number;
  liquid?: boolean;
  height?: number;
  ariaLabel?: string;
  className?: string;
}

export const DEFAULT_ITEMS: MeniscusTabItem[] = [
  { id: 'home', label: 'Home', accent: '#c9f24a' },
  { id: 'explore', label: 'Explore', accent: '#ffd23f' },
  { id: 'library', label: 'Library', accent: '#ffa02e' },
  { id: 'profile', label: 'Profile', accent: '#ff4d7d' },
];

export function MeniscusTabBar({
  items = DEFAULT_ITEMS,
  value,
  defaultValue,
  onChange,
  theme = 'light',
  stiffness = 380,
  liquid = true,
  height = 60,
  ariaLabel = 'Navigation tabs',
  className = '',
}: MeniscusTabBarProps) {
  const reducedMotion = useReducedMotion();
  const groupId = useId();

  const [internalValue, setInternalValue] = useState<string>(
    defaultValue ?? items[0]?.id ?? ''
  );
  const activeId = value !== undefined ? value : internalValue;

  const activeIndex = useMemo(() => {
    const idx = items.findIndex((item) => item.id === activeId);
    return idx >= 0 ? idx : 0;
  }, [items, activeId]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const accentsRef = useRef<string[]>(
    items.map((item, i) => item.accent ?? DEFAULT_ITEMS[i % DEFAULT_ITEMS.length].accent ?? '#c9f24a')
  );
  const optsRef = useRef({ stiffness, liquid, onChange });
  const currentRef = useRef({ activeId, activeIndex, items });

  useEffect(() => {
    accentsRef.current = items.map(
      (item, i) =>
        item.accent ??
        DEFAULT_ITEMS[i % DEFAULT_ITEMS.length].accent ??
        '#c9f24a'
    );
  }, [items]);

  useEffect(() => {
    optsRef.current = { stiffness, liquid, onChange };
  }, [stiffness, liquid, onChange]);

  useEffect(() => {
    currentRef.current = { activeId, activeIndex, items };
  }, [activeId, activeIndex, items]);

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOffsetPx, setDragOffsetPx] = useState<number>(0);
  const [stretchRatio, setStretchRatio] = useState<number>(1);
  const draggingRef = useRef(false);
  const startXRef = useRef(0);
  const lastXRef = useRef(0);

  const selectIndex = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(items.length - 1, idx));
      const target = items[clamped];
      if (!target) return;
      if (value === undefined) {
        setInternalValue(target.id);
      }
      optsRef.current.onChange?.(target.id);
    },
    [items, value]
  );

  const indexFromClientX = useCallback((clientX: number): number => {
    const el = containerRef.current;
    if (!el || currentRef.current.items.length === 0) return 0;
    const rect = el.getBoundingClientRect();
    const rel = Math.max(0, Math.min(rect.width - 1, clientX - rect.left));
    const slotW = rect.width / currentRef.current.items.length;
    return Math.max(
      0,
      Math.min(currentRef.current.items.length - 1, Math.floor(rel / slotW))
    );
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const el = containerRef.current;
    if (!el) return;
    el.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    startXRef.current = e.clientX;
    lastXRef.current = e.clientX;
    const idx = indexFromClientX(e.clientX);
    setDragIndex(idx);
    setDragOffsetPx(0);
    setStretchRatio(1);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const el = containerRef.current;
    if (!el) return;
    const dx = e.clientX - lastXRef.current;
    lastXRef.current = e.clientX;
    const idx = indexFromClientX(e.clientX);
    setDragIndex(idx);

    const rect = el.getBoundingClientRect();
    const slotW = rect.width / Math.max(1, items.length);
    const slotCenter = rect.left + (idx + 0.5) * slotW;
    const microShift = Math.max(-10, Math.min(10, (e.clientX - slotCenter) * 0.25));
    setDragOffsetPx(microShift);

    if (optsRef.current.liquid && !reducedMotion) {
      const velocityStretch = Math.min(1.28, 1 + Math.abs(dx) * 0.014);
      setStretchRatio(velocityStretch);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const el = containerRef.current;
    if (el && el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    const idx = indexFromClientX(e.clientX);
    setDragIndex(null);
    setDragOffsetPx(0);
    setStretchRatio(1);
    selectIndex(idx);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      selectIndex((activeIndex + 1) % items.length);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      selectIndex((activeIndex - 1 + items.length) % items.length);
    }
  };

  const displayIndex = dragIndex !== null ? dragIndex : activeIndex;
  const activeAccent =
    items[displayIndex]?.accent ??
    DEFAULT_ITEMS[displayIndex % DEFAULT_ITEMS.length]?.accent ??
    '#c9f24a';

  const count = Math.max(1, items.length);
  const isDark = theme === 'dark';

  const shellClass = isDark
    ? 'border-white/15 bg-[#1b1529]/85 text-zinc-200 shadow-[0_14px_40px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.14)]'
    : 'border-white/80 bg-white/75 text-zinc-800 shadow-[0_14px_38px_rgba(40,20,75,0.14),inset_0_1px_0_rgba(255,255,255,0.95)]';

  const beadBg = isDark
    ? 'rgba(255, 255, 255, 0.12)'
    : 'rgba(255, 255, 255, 0.92)';

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{ height }}
      className={`relative grid select-none touch-none items-center rounded-full border p-1.5 backdrop-blur-xl transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${shellClass} ${className}`}
    >
      {/* Liquid Meniscus Bead */}
      <div
        className="pointer-events-none absolute inset-y-1.5 left-1.5 right-1.5"
        aria-hidden="true"
      >
        <motion.div
          animate={{
            x: `calc(${displayIndex * 100}% + ${dragOffsetPx}px)`,
            scaleX: reducedMotion ? 1 : stretchRatio,
            scaleY: reducedMotion ? 1 : stretchRatio > 1 ? 0.93 : 1,
          }}
          transition={
            reducedMotion
              ? { duration: 0.05 }
              : {
                  type: 'spring',
                  stiffness: dragIndex !== null ? stiffness * 1.4 : stiffness,
                  damping: liquid ? 24 : 32,
                  mass: 0.85,
                }
          }
          style={{
            width: `${100 / count}%`,
            background: beadBg,
            boxShadow: isDark
              ? `0 0 22px ${activeAccent}55, inset 0 1px 0 rgba(255,255,255,0.28)`
              : `0 6px 18px rgba(35,20,65,0.10), 0 0 18px ${activeAccent}66, inset 0 1px 0 rgba(255,255,255,1)`,
          }}
          className="relative h-full rounded-full"
        >
          {/* Meniscus rim highlight */}
          <span
            className="absolute inset-x-3 bottom-1 h-0.5 rounded-full opacity-90 transition-colors duration-200"
            style={{ backgroundColor: activeAccent }}
          />
        </motion.div>
      </div>

      {/* Tab Buttons */}
      <div
        className="relative z-10 grid h-full w-full"
        style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
      >
        {items.map((item, idx) => {
          const isSelected = idx === displayIndex;
          return (
            <button
              key={`${groupId}-${item.id}`}
              type="button"
              role="tab"
              aria-selected={item.id === activeId}
              onClick={() => selectIndex(idx)}
              className={`flex h-full items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors sm:text-sm ${
                isSelected
                  ? isDark
                    ? 'text-white'
                    : 'text-zinc-950'
                  : isDark
                  ? 'text-zinc-400 hover:text-zinc-200'
                  : 'text-zinc-500 hover:text-zinc-800'
              }`}
            >
              {item.icon && <span className="shrink-0">{item.icon}</span>}
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
