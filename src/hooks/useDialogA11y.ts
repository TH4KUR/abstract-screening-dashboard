import { RefObject, useEffect } from 'react';

interface UseDialogA11yOptions {
  open: boolean;
  onClose: () => void;
  disabled?: boolean;
  dialogRef?: RefObject<HTMLElement | null>;
}

/**
 * Shared accessibility behavior for modal dialogs and drawers:
 * - Closes on Escape unless disabled
 * - Restores focus cleanly to the previously active element when closed
 * - Moves initial focus inside the dialog if focus isn't already inside
 */
export function useDialogA11y({ open, onClose, disabled = false, dialogRef }: UseDialogA11yOptions) {
  useEffect(() => {
    if (!open) return;

    const previouslyFocused =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;

    if (dialogRef?.current) {
      const container = dialogRef.current;
      if (!container.contains(document.activeElement)) {
        const focusable = container.querySelector<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusable) {
          focusable.focus({ preventScroll: true });
        } else {
          container.focus({ preventScroll: true });
        }
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disabled) {
        onClose();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open, onClose, disabled, dialogRef]);
}

