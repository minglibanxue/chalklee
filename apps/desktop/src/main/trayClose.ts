export interface TrayCloseHost {
  /** A tray icon is showing, so the window can be brought back after it is hidden. */
  tray(): boolean;
  /** The teacher's choice: hide in the notification area, or end the session as closing used to. */
  closeToTray(): boolean;
  /** The teacher asked to quit; the window must close for real now. */
  quitting(): boolean;
  hide(): void;
}

/**
 * With the teacher's setting on, closing the main window hides it in the notification area instead of ending the
 * session: documents stay open with their unsaved edits, conversions keep going, and only the tray's own quit asks
 * about anything. Every other close is a real close, which ends the app as before.
 */
export function createTrayCloseGuard(host: TrayCloseHost) {
  return {
    /** True when the close was turned into hiding the window. */
    close(): boolean {
      if (host.quitting() || !host.tray() || !host.closeToTray()) return false;
      host.hide();
      return true;
    }
  };
}
