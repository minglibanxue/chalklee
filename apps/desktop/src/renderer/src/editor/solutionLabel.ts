/** “答案” becomes “答案（AI）” while ChalkLee AI's answer waits for the teacher; an empty label stays empty. */
export const chalkLeeSolutionLabel = (label: string | null, origin: unknown) => label && origin === "ai" ? `${label}（AI）` : label;
