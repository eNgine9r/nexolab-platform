import { useCallback, useEffect, useRef, type RefObject } from "react";

/**
 * Gives focus back to the control that opened a modal part of the page, once that part is closed.
 *
 * A native dialog returns focus by itself to the element that was focused when it opened. That is not enough
 * when the opener is no longer that element: on the Overview a module is moved to another place when the layout
 * changes, which takes focus off its controls, and a dialog opened in that moment remembers the page body. The
 * keyboard user then lands at the top of the page. The opener is therefore focused explicitly, through a ref
 * that always points at the control as it is now.
 *
 * `open` is the state of the modal part. `close` is passed to it as its close handler.
 */
export function useReturnFocusToOpener<T extends HTMLElement>(
  open: boolean,
  onClose: () => void,
): { openerRef: RefObject<T | null>; close: () => void } {
  const openerRef = useRef<T | null>(null);
  const returnFocus = useRef(false);

  const close = useCallback(() => {
    returnFocus.current = true;
    onClose();
  }, [onClose]);

  useEffect(() => {
    // runs after the modal part is gone from the page, so nothing holds the focus back
    if (open || !returnFocus.current) return;
    returnFocus.current = false;
    const opener = openerRef.current;
    if (opener && document.activeElement !== opener) opener.focus({ preventScroll: true });
  }, [open]);

  return { openerRef, close };
}
