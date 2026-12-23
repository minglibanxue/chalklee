/** The browser treats an equation as a replacement character. Attach
 * trailing punctuation without adding any characters to copied text or
 * preventing the following prose from wrapping. */
export function keepMathPunctuation(flow: HTMLElement) {
  for (const math of flow.querySelectorAll("span[lang=zxx] > math")) {
    const left = math.parentElement!, right = left.nextElementSibling;
    if (!right || right.localName !== "span" || right.hasAttribute("lang")) continue;
    const first = right.firstChild;
    if (!first) continue;
    const marks = /^[，、；：。？！．’”）］｝〉》」』】〕〗〞,;:!?)}\]]+/.exec(first.textContent ?? "");
    if (!marks || (first.nodeType !== 3 && first.textContent !== marks[0])) continue;
    const group = flow.ownerDocument.createElement("span");
    group.style.whiteSpace = "nowrap";
    group.dataset.eeClosing = "";
    left.before(group);
    group.append(left);
    if (marks[0] === right.textContent) group.append(right);
    else {
      const copy = right.cloneNode(false);
      if (first.textContent === marks[0]) copy.appendChild(first);
      else {
        copy.textContent = marks[0];
        first.textContent = first.textContent!.slice(marks[0].length);
      }
      group.append(copy);
    }
  }
}

/** A formula may consist of ordinary styled letters, a numeric
 * coefficient and several MathML objects. Preserve a wrapping opportunity
 * at the operator, never between the coefficient and a radical, the
 * function name and its argument, or successive points of a segment.
 * Group only the relevant part of a text run, keeping its style. */
export function keepOperands(flow: HTMLElement) {
  const paragraphs = flow.querySelectorAll<HTMLParagraphElement>("p");
  for (const p of paragraphs) {
    let group: HTMLSpanElement | undefined;
    const join = (node: HTMLElement) => {
      if (!group) {
        group = p.ownerDocument.createElement("span");
        group.dataset.eeProduct = "";
        group.style.whiteSpace = "nowrap";
        node.before(group);
      }
      group.append(node);
    };
    for (const span of Array.from(p.children) as HTMLElement[]) {
      if (span.lang === "zxx") {
        join(span);
        continue;
      }
      if (span.hasAttribute("data-ee-closing")) {
        join(span);
        group?.after(p.ownerDocument.createElement("wbr"));
        group = undefined;
        continue;
      }
      const first = span.firstElementChild as HTMLElement | null;
      // A mathematical comma between terms is an operator. A prose
      // comma or a mark attached to an equation stays with its text.
      if (group && first?.textContent === "," && first.dataset.eeAdvance) group.after(p.ownerDocument.createElement("wbr"));
      // A gap after the equation counts toward the width of that row.
      // When the ideograph wraps it starts flush on the next one.
      if (group?.lastElementChild?.getAttribute("lang") === "zxx" && first?.style.marginLeft &&
          /^\p{Script=Han}/u.test(first.textContent ?? "")) {
        group.style.marginRight = first.style.marginLeft;
        first.style.marginLeft = "";
      }
      if (span.localName !== "span" || span.style.display || !span.querySelector(":scope > [data-ee-operand]")) {
        group = undefined;
        continue;
      }
      let part: HTMLElement | undefined;
      let inOperand = false;
      for (const child of Array.from(span.childNodes)) {
        const operand = child.nodeType === 1 && (child as Element).hasAttribute("data-ee-operand");
        if (!part || operand !== inOperand) {
          part = span.cloneNode(false) as HTMLElement;
          span.before(part);
          if (operand) join(part);
          else group = undefined;
          inOperand = operand;
        }
        part.append(child);
      }
      span.remove();
    }
  }
}

/** A product longer than an entire column still needs to wrap. */
export function releaseWideOperands(flow: HTMLElement) {
  const wide: HTMLElement[] = [];
  for (const group of flow.querySelectorAll<HTMLElement>("[data-ee-product]")) {
    const p = group.parentElement!;
    if (group.getBoundingClientRect().width > p.clientWidth) wide.push(group);
  }
  for (const group of wide) group.style.whiteSpace = "";
}
