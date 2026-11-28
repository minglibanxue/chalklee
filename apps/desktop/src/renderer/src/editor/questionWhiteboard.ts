import { createContext, useContext } from "react";
import type { WhiteboardSession } from "../whiteboard/WhiteboardOverlay";

export type OpenWhiteboardSession = (session: WhiteboardSession, onAfterClose?: () => void) => void;

/** Provided by App so any ChalkLee paper or presentation can open the full-window teaching whiteboard. */
export const QuestionWhiteboardContext = createContext<OpenWhiteboardSession | null>(null);

/** Bound per ChalkLee editor instance so any question's menu can open that exact question in the whiteboard. */
export const ChalkLeeQuestionWhiteboardBindingContext = createContext<((questionId: string) => void) | null>(null);

export const useChalkLeeQuestionWhiteboard = () => useContext(ChalkLeeQuestionWhiteboardBindingContext);
