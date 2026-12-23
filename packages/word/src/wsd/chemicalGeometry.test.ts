import { describe, expect, it } from "vitest";
import { chemicalGeometry, type Atom } from "./chemicalGeometry";

const atom = (left = .35, right = .35): Atom => ({ x: 0, y: 0, left, right, above: .65, below: .05 });

describe("chemical formula placement", () => {
  it("aligns the selected attachment character across unequal labels and draws the correct bond order", () => {
    const top = atom(), center = atom(1.05, .35), right = atom(.35, 1.05);
    const plan = chemicalGeometry("molecule", 0x332, new Map([[0, top], [32, center], [34, right]]), [0x1001, 0x2102]);
    expect(top.x).toBe(center.x);
    expect(plan.left).toBeLessThan(center.x - center.left);
    expect(plan.baseline).toBe(center.y);
    expect(center.y).toBe(right.y);
    expect(right.x - right.left).toBeGreaterThan(center.x + center.right);
    expect(plan.strokes.map(s => s.path.match(/M/g)?.length)).toEqual([1, 2]);
  });

  it("puts a substituent above the ring and honors its choice of baseline", () => {
    const upper = atom(.35, 1.1);
    const diagram = chemicalGeometry("ring", 0x2041, new Map([[0, upper]]), [0x4072]);
    expect(diagram.baseline).toBe(upper.y);
    expect(upper.x).toBeCloseTo(0);
    expect(upper.y + upper.below).toBeLessThan(-1);
    expect(diagram.strokes).toHaveLength(5);
    expect(chemicalGeometry("ring", 0, new Map(), [0x79]).strokes).toHaveLength(2);
  });

  it("keeps independent electron-transfer labels out of the chain and dashes only the specified side", () => {
    const labels = [atom(), atom(.9), atom(), atom(), atom(2, 2), atom(2, 2)];
    const plan = chemicalGeometry("transfer", 0x3631, new Map(labels.map((v,i) => [i,v])), []);
    expect(labels[4].y + labels[4].below).toBeLessThan(-labels[0].above);
    expect(labels[5].y - labels[5].above).toBeGreaterThan(labels[1].below);
    expect(labels[4].x).toBeCloseTo((labels[0].x + labels[3].x)/2);
    expect(labels[5].x).toBeCloseTo((labels[1].x + labels[2].x)/2);
    expect(plan.strokes.filter(s => s.dashed)).toHaveLength(1);
    expect(plan.strokes).toHaveLength(4);
  });
});
