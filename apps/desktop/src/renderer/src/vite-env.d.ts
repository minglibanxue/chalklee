/// <reference types="vite/client" />

import type React from "react";
import type { ChalkLeeDesktopApi, WindowControlsApi, WorkspaceDownloadNotice } from "../../shared/contracts";

declare global {
  interface Window {
    chalkLee: ChalkLeeDesktopApi;
    /** In ChalkLee's window showing another computer: pastes into the focused field as ⌘V does, right after its menu was used. */
    chalkLeeRemoteWindow?: {
      ai?: import("../../shared/remoteAi").RemoteAiWindow;
      windowControls?: WindowControlsApi;
      onDownload(listener: (notice: WorkspaceDownloadNotice) => void): () => void;
      paste(): Promise<boolean>;
    };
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
