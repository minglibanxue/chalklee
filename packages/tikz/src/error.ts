/** Something the engine cannot draw. A figure is drawn completely or not at all, so nothing is ever skipped. */
export class TikzError extends Error {
  constructor(message: string, /** 1-based line in the source. */ public line?: number, /** The statement it is in. */ public statement?: string) {
    super(message);
    this.name = "TikzError";
  }
}
