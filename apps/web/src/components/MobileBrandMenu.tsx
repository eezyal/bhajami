'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';

export interface MobileBrandMenuProps {
  onOpenFeedback?: () => void;
}

export function MobileBrandMenu({ onOpenFeedback }: MobileBrandMenuProps = {}) {
  const rawId = useId().replace(/:/g, '');
  const popoverId = `brand-menu-${rawId}`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLElement>(null);

  const [supportsNativePopover, setSupportsNativePopover] = useState(true);
  const [isOpen, setIsOpen] = useState(false);
  const [fallbackOpen, setFallbackOpen] = useState(false);

  useEffect(() => {
    setSupportsNativePopover(
      typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover'),
    );
  }, []);

  // Sync aria-expanded with native Popover API toggle events (including light-dismiss)
  useEffect(() => {
    if (!supportsNativePopover) return;
    const popoverEl = popoverRef.current;
    if (!popoverEl) return;

    const onToggle = (event: Event) => {
      const toggleEvent = event as Event & { newState?: string };
      if (toggleEvent.newState === 'open' || toggleEvent.newState === 'closed') {
        setIsOpen(toggleEvent.newState === 'open');
      } else {
        setIsOpen(popoverEl.matches(':popover-open'));
      }
    };

    popoverEl.addEventListener('toggle', onToggle);
    return () => {
      popoverEl.removeEventListener('toggle', onToggle);
    };
  }, [supportsNativePopover]);

  // Fallback outside-click and Escape handling for browsers without native Popover API
  useEffect(() => {
    if (supportsNativePopover || !fallbackOpen) return;

    const onDocClick = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !popoverRef.current?.contains(target) &&
        !triggerRef.current?.contains(target)
      ) {
        setFallbackOpen(false);
        setIsOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFallbackOpen(false);
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [fallbackOpen, supportsNativePopover]);

  const closeMenu = useCallback(() => {
    if (supportsNativePopover && popoverRef.current) {
      try {
        const el = popoverRef.current as HTMLElement & { hidePopover?: () => void };
        el.hidePopover?.();
        setIsOpen(false);
        return;
      } catch {
        // Fall back to React state
      }
    }
    setFallbackOpen(false);
    setIsOpen(false);
  }, [supportsNativePopover]);

  const handleToggle = useCallback(() => {
    if (supportsNativePopover && popoverRef.current) {
      try {
        const el = popoverRef.current as HTMLElement & { togglePopover?: () => void };
        if (typeof el.togglePopover === 'function') {
          el.togglePopover();
          return;
        }
      } catch {
        // Fall back to React state
      }
    }
    setFallbackOpen((prev) => {
      const next = !prev;
      setIsOpen(next);
      return next;
    });
  }, [supportsNativePopover]);

  const anchorStyle = { '--brand-anchor': `--brand-trigger-${rawId}` } as React.CSSProperties;

  return (
    <div className="brand-menu-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="brand-lockup brand-menu-trigger"
        style={anchorStyle}
        aria-expanded={isOpen}
        aria-controls={popoverId}
        aria-label="bhaJamISai menu — About Us, Contact Us, App Feedback, Privacy Policy"
        onClick={handleToggle}
      >
        <span className="brand-mark" aria-hidden="true" />
        <span className="brand-title">bhaJamISai</span>
        <span className="brand-menu-caret" aria-hidden="true">▾</span>
      </button>

      <nav
        ref={popoverRef}
        id={popoverId}
        {...(supportsNativePopover ? ({ popover: 'auto' } as Record<string, string>) : {})}
        data-fallback-open={!supportsNativePopover && fallbackOpen ? 'true' : 'false'}
        className="brand-menu-popover"
        style={anchorStyle}
        aria-label="About and legal links"
      >
        <Link href="/about" className="brand-menu-item" onClick={closeMenu}>
          About Us
        </Link>
        <a href="mailto:admin@bhajamisai.app" className="brand-menu-item" onClick={closeMenu}>
          Contact Us
        </a>
        {onOpenFeedback && (
          <button
            type="button"
            className="brand-menu-item"
            onClick={() => {
              closeMenu();
              onOpenFeedback();
            }}
          >
            App Feedback
          </button>
        )}
        <Link href="/privacy" className="brand-menu-item" onClick={closeMenu}>
          Privacy Policy
        </Link>
      </nav>
    </div>
  );
}
