import index from "./data/index.json";

/**
 * The preset courses (stage and subject) without their data, which only the tag preset
 * loader reads; the question bank's worker needs no more than these to tell a paper's subject.
 */
export const PRESET_STAGES = ["小学", "初中", "高中"] as const;
export type PresetStage = typeof PRESET_STAGES[number];

/** `file` is the course data file name under data/. */
export interface PresetCourse { id: string; file: string; stage: PresetStage; subject: string; knowledge: number; textbooks: number; versions: number }

export const PRESET_COURSES = index.courses as PresetCourse[];
