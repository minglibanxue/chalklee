import type { WorkspaceDirectoryNode, WorkspaceNode } from "../../../shared/contracts";
import { QUESTION_COLLECTION_FOLDER, LEGACY_COLLECTION_FOLDER } from "../../../shared/questionBank/search";
import { SKILLS_FOLDER } from "../../../shared/skills";
import { workspacePathContains } from "../../../shared/workspace/paths";
import { DRAWER_SECTION_KEY } from "../app/session";

export const drawerLabels = { favorites: "收藏", archive: "归档题目", skills: "技能" } as const;
export type DrawerSection = keyof typeof drawerLabels;

export function loadDrawerSection(): DrawerSection {
  try {
    const saved = localStorage.getItem(DRAWER_SECTION_KEY);
    if (saved === "skills" || saved === "archive") return saved;
  } catch {
    // Preview and restricted environments may not have storage.
  }
  return "favorites";
}

export function saveDrawerSection(section: DrawerSection) {
  try { localStorage.setItem(DRAWER_SECTION_KEY, section); } catch { /* Session only. */ }
}

/** Only these actual folders directly under the workspace move out of the main tree. */
export function drawerFolders(root: WorkspaceDirectoryNode) {
  const directory = (name: string) => root.children.find((node): node is WorkspaceDirectoryNode =>
    node.kind === "directory" && node.name === name);
  const archives = [directory(QUESTION_COLLECTION_FOLDER), directory(LEGACY_COLLECTION_FOLDER)]
    .filter((node): node is WorkspaceDirectoryNode => Boolean(node));
  const archive = archives[0];
  const skills = directory(SKILLS_FOLDER);
  return {
    archive, archives, skills,
    includes: (node: WorkspaceNode) => archives.some(folder => folder === node) || node === skills,
    sectionOf(path: string) {
      if (archives.some(folder => workspacePathContains(folder.path, path))) return "archive";
      if (skills && workspacePathContains(skills.path, path)) return "skills";
    }
  } as const;
}
