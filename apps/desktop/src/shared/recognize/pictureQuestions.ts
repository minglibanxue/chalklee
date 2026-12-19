/** Turning the questions in a picture on the paper, such as a pasted screenshot, into editable ones in its place. */
export interface PictureQuestionsRequest { path: string; imageId: string }

/** A picture that was replaced by what was read from it, kept a while to check that against. */
export interface PictureOriginal { id: string; /** The questions and other blocks that came out of it. */ blocks: string[] }

export type PictureQuestionsResult =
  /** The picture was replaced: how many questions came out of it, and what could not be read for certain. */
  | { status: "done"; questions: number; unsure: string[]; /** Absent when the picture could not be kept. */ original?: PictureOriginal }
  /** Nothing in it to read; the paper is as it was. */
  | { status: "empty" }
  /** The teacher changed or deleted the picture meanwhile; the paper is as they have it. */
  | { status: "changed" }
  | { status: "cancelled" }
  /** Not possible here, as without a model service or balance: ChalkLee AI's panel takes the request and says what to do. */
  | { status: "ask-assistant" };
