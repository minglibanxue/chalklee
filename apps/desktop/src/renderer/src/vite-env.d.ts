/// <reference types="vite/client" />

import type React from "react";
import type { ChalkLeeDesktopApi } from "../../shared/contracts";

declare global {
  interface Window {
    chalkLee: ChalkLeeDesktopApi;
    /** In ChalkLee's window showing another computer: pastes into the focused field as ⌘V does, right after its menu was used. */
    chalkLeeRemoteWindow?: { paste(): Promise<boolean> };
  }

  namespace JSX {
    interface IntrinsicElements {
      "math-field": React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement> & {
          value?: string;
        },
        HTMLElement
      >;
    }
  }
}

export {};
