const labelled = '.chalklee-question-object[data-node-id], [data-chalklee-region="answer"][data-node-id], [data-chalklee-region="analysis"][data-node-id]';

/** Moving a picture portal or preview does not change the set of labels.
 * Reading computed padding for every question here would force a paper layout. */
export function designLabelsChanged(records: MutationRecord[]) {
  for (const record of records) for (const nodes of [record.addedNodes, record.removedNodes]) {
    for (const node of nodes) {
      if (node.nodeType !== 1) continue;
      const element = node as Element;
      if (element.matches(labelled) || element.querySelector(labelled)) return true;
    }
  }
  return false;
}

/** Derived CSS keeps semantic labels aligned without mutating ProseMirror DOM. */
export function chalkLeeDesignLayoutCss(paper: HTMLElement, scopeId: string, measuring = false): string {
  const scope = `[data-chalklee-design=${cssString(scopeId)}]` + (measuring ? " :where([data-paper-measurement])" : "");
  const rules: string[] = [];
  const rule = (selector: string, declarations: string) => rules.push(measuring
    ? `${selector} { ${declarations} }` : `${selector}, #chalklee-print-root ${selector} { ${declarations} }`);
  for (const question of paper.querySelectorAll<HTMLElement>(".chalklee-question-object[data-node-id]")) {
    const style = getComputedStyle(question);
    rule(`${scope} .chalklee-question-object[data-node-id=${cssString(question.dataset.nodeId!)}] > .chalklee-question-object-head`,
      `top: ${style.paddingTop}; left: ${style.paddingLeft}; right: ${style.paddingRight};`);
  }
  for (const region of paper.querySelectorAll<HTMLElement>('[data-chalklee-region="answer"][data-node-id], [data-chalklee-region="analysis"][data-node-id]')) {
    // Group solution items already share one label above their numbered items.
    if (region.closest(".chalklee-group-solution")) continue;
    const style = getComputedStyle(region);
    // Words set right after their label keep the label's own room, however narrow.
    const least = region.closest('[data-solution-labels="close"]') ? 1 : 2.6;
    if (parseFloat(style.paddingLeft) >= parseFloat(style.fontSize) * least) continue;
    const selector = `${scope} [data-chalklee-region][data-node-id=${cssString(region.dataset.nodeId!)}]`;
    rule(`${selector}::before`, "position: static; display: inline; width: auto; margin-right: .5em;");
    rule(`${selector} > p:first-of-type`, "display: inline;");
  }
  return rules.join("\n");
}

function cssString(value: string): string {
  return `"${value.replace(/[\\"\n\r\f\0]/g, character => `\\${character.charCodeAt(0).toString(16)} `)}"`;
}
