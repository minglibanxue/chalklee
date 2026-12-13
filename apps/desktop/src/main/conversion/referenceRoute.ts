/** Long originals are read in batches by the agent and have no first pass. */
export const PAGED_SOURCE = 160000;

/**
 * Whether an original is organized in one way: the rules' reading, the model's whole structure in one pass, the
 * program's fixes and one repair. A book is organized by its outline, and a long original, read in batches, by the agent.
 */
export const organizedInOneWay = (book: boolean, sourceLength: number) => !book && sourceLength <= PAGED_SOURCE;
