import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle, X } from 'lucide-react';

export interface HelpTooltipProps {
  title: string;
  description: string;
  tone?: 'light' | 'dark';
  ariaLabel?: string;
  className?: string;
}

interface PopoverCoords {
  top: number;
  left: number;
  placement: 'bottom' | 'top';
}

const POPOVER_MAX_WIDTH = 288;
const VIEWPORT_MARGIN = 12;
const TRIGGER_GAP = 8;

/**
 * Botón discreto de ayuda contextual con popover flotante accesible (claro/oscuro).
 * Renderiza el cuadro mediante portal para evitar recortes en tarjetas con `overflow-hidden`.
 */
export function HelpTooltip({
  title,
  description,
  tone = 'light',
  ariaLabel,
  className = '',
}: HelpTooltipProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const popoverId = useId();

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || typeof window === 'undefined') return;

    const rect = trigger.getBoundingClientRect();
    const popoverHeight = popoverRef.current?.offsetHeight ?? 116;
    const popoverWidth = Math.min(
      POPOVER_MAX_WIDTH,
      Math.max(200, window.innerWidth - VIEWPORT_MARGIN * 2),
    );

    const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN;
    const spaceAbove = rect.top - VIEWPORT_MARGIN;
    const placement: 'bottom' | 'top' =
      spaceBelow >= popoverHeight + TRIGGER_GAP || spaceBelow >= spaceAbove ? 'bottom' : 'top';

    const rawTop =
      placement === 'bottom'
        ? rect.bottom + TRIGGER_GAP
        : rect.top - popoverHeight - TRIGGER_GAP;
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - popoverHeight - VIEWPORT_MARGIN);
    const top = Math.min(Math.max(VIEWPORT_MARGIN, rawTop), maxTop);

    const centeredLeft = rect.left + rect.width / 2 - popoverWidth / 2;
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - popoverWidth - VIEWPORT_MARGIN);
    const left = Math.min(Math.max(VIEWPORT_MARGIN, centeredLeft), maxLeft);

    setCoords({ top, left, placement });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleViewportChange = () => {
      updatePosition();
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [open, updatePosition]);

  const triggerToneClass =
    tone === 'dark'
      ? 'text-white/55 hover:text-white focus-visible:ring-white/60'
      : 'text-slate-400 hover:text-slate-700 focus-visible:ring-slate-400';

  const handleToggle = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setOpen((prev) => !prev);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={ariaLabel ?? `Ayuda sobre ${title}`}
        className={`inline-flex items-center justify-center rounded-full p-0.5 align-middle transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 ${triggerToneClass} ${className}`.trim()}
      >
        <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            id={popoverId}
            role="dialog"
            aria-label={title}
            style={{
              position: 'fixed',
              top: coords ? `${coords.top}px` : '-9999px',
              left: coords ? `${coords.left}px` : '-9999px',
              width: `min(${POPOVER_MAX_WIDTH}px, calc(100vw - ${VIEWPORT_MARGIN * 2}px))`,
              zIndex: 70,
            }}
            data-placement={coords?.placement ?? 'bottom'}
            className="rounded-md border border-slate-200 bg-white p-3 shadow-md text-xs text-slate-700 space-y-1.5"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold text-slate-900 leading-snug">{title}</p>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                aria-label={`Cerrar ayuda sobre ${title}`}
                className="rounded p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <p className="leading-relaxed text-slate-600">{description}</p>
          </div>,
          document.body,
        )}
    </>
  );
}
