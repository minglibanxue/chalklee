import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { chalkLeeCategoryNumberText, chalkLeeCategoryNumbering, chalkLeeGroupContinuesNumbers, chalkLeeQuestionCounter, chalkLeeQuestionNumberName, type ChalkLeeStyleTable } from "@chalklee/format";

/**
 * How a teacher names each question and group, by id, from the numbers the paper prints (chalkLeeQuestionCounter):
 * 第 3 题; a group's subquestion 第 4 题第 2 小题; or, in a group that continues the paper's numbers, 第 34 题, the
 * group itself being 第 33–36 题. A question shown without a number is 题目, such a group 题组; the one a box numbered
 * by its title holds alone is named as the box is, as 例1, and so is a question of a category numbering itself (例1,
 * 练习2), since that is what the paper shows.
 */
export function chalkLeeQuestionNames(doc: ProseMirrorNode): Map<string, string> {
  const names = new Map<string, string>(), counter = chalkLeeQuestionCounter();
  const counted = (node: ProseMirrorNode) => ({ type: node.type.name, attrs: node.attrs });
  const styles = (doc.attrs?.runtimeLayout as { styles?: ChalkLeeStyleTable } | null)?.styles;
  // 一类题自带编号：例题数例1，练习数练习1，名字就用纸上写的那一个。
  const categoryNameOf = (node: ProseMirrorNode, count: number | null) => {
    const number = node.attrs.number as { mode?: string } | null;
    if (count === null || number?.mode === "none") return null;
    const look = chalkLeeCategoryNumbering(styles, typeof node.attrs.category === "string" ? node.attrs.category : null);
    return look ? chalkLeeCategoryNumberText(look, count) : null;
  };
  // The number a question shows: its own label, its place, or none.
  const shown = (node: ProseMirrorNode, place: number | null) => {
    const number = node.attrs.number as { mode?: string; label?: string } | null;
    // A number typed as it prints, (1) or 3., reads 第 1 小题, 第 3 题.
    if (number?.mode === "fixed" && number.label?.trim()) return number.label.trim().replace(/^[（(]\s*(.+?)\s*[)）]$/, "$1").replace(/(.)[.．、]$/, "$1");
    return number?.mode === "none" || place === null ? null : String(place);
  };
  const visit = (parent: ProseMirrorNode) => parent.forEach(child => {
    if (child.type.name === "box") {
      const content: Array<ReturnType<typeof counted>> = [];
      child.forEach(inner => { content.push(counted(inner)); });
      counter.box(counted(child), content);
      visit(child);
    }
    else if (child.type.name === "question") {
      const place = counter.next(counted(child)), category = categoryNameOf(child, counter.category(counted(child)));
      const label = shown(child, place), framed = counter.frame(counted(child));
      names.set(String(child.attrs.id), framed ? framed.name : category ?? (label ? chalkLeeQuestionNumberName(label) : "题目"));
    } else if (child.type.name === "questionGroup") {
      const continues = chalkLeeGroupContinuesNumbers(counted(child));
      const place = counter.next(counted(child)), category = categoryNameOf(child, counter.category(counted(child)));
      const groupLabel = shown(child, place), framed = counter.frame(counted(child));
      const groupName = framed ? framed.name : category ?? (groupLabel ? chalkLeeQuestionNumberName(groupLabel) : "题组");
      const sub = counter.group(counted(child)), labels: string[] = [];
      child.forEach(part => {
        if (part.type.name === "subQuestionList") part.forEach(question => {
          const subPlace = sub(), subCategory = categoryNameOf(question, counter.category(counted(question)));
          const label = shown(question, subPlace);
          if (continues && label) labels.push(label);
          const own = subCategory ?? label;
          names.set(String(question.attrs.id), continues ? own ? chalkLeeQuestionNumberName(own) : "题目" : own ? `${groupName}第 ${own} 小题` : `${groupName}的小题`);
        });
      });
      names.set(String(child.attrs.id), !continues ? groupName : labels.length ? `第 ${labels[0]}${labels.length > 1 ? `–${labels[labels.length - 1]}` : ""} 题` : "题组");
    }
  });
  visit(doc);
  return names;
}
