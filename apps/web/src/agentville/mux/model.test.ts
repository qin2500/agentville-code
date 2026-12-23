import { describe, expect, it } from "vite-plus/test";

import * as M from "./model";

const near = (actual: number | undefined, expected: number) =>
  expect(Math.abs((actual ?? Number.NaN) - expected)).toBeLessThan(1e-9);

const split = (node: M.MuxTree): M.MuxSplit => {
  if (!node || M.isLeaf(node)) throw new Error("not a split");
  return node;
};

// A on the left; B over C on the right.
const abc = () => M.insert(M.insert(M.leaf("A"), "A", "B", "right"), "B", "C", "bottom");

const pair = (dir: "row" | "column", a: string, b: string) => ({
  dir,
  ratio: 0.5,
  a: { id: a },
  b: { id: b },
});

describe("insert", () => {
  it("splits the target pane in half on each side", () => {
    expect(M.insert(M.leaf("A"), "A", "B", "right")).toEqual(pair("row", "A", "B"));
    expect(M.insert(M.leaf("A"), "A", "B", "left")).toEqual(pair("row", "B", "A"));
    expect(M.insert(M.leaf("A"), "A", "B", "top")).toEqual(pair("column", "B", "A"));
    expect(M.insert(M.leaf("A"), "A", "B", "bottom")).toEqual(pair("column", "A", "B"));
    expect(M.insert(null, "X", "A", "left")).toEqual({ id: "A" });
    expect(() => M.insert(M.leaf("A"), "A", "B", "middle" as M.DropSide)).toThrow("Unknown side");
  });

  it("nests without limit, only inside the target pane, and never mutates its input", () => {
    const t = abc();
    expect(t).toEqual({ dir: "row", ratio: 0.5, a: { id: "A" }, b: pair("column", "B", "C") });
    let deep: M.MuxTree = M.leaf("p0");
    for (let i = 1; i < 30; i++) {
      deep = M.insert(deep, `p${i - 1}`, `p${i}`, i % 2 ? "right" : "bottom");
    }
    expect(M.count(deep)).toBe(30);
    expect(M.leaves(deep)).toEqual(Array.from({ length: 30 }, (_, i) => `p${i}`));
    const before = JSON.stringify(t);
    M.insert(t, "C", "D", "left");
    M.remove(t, "B");
    M.resize(t, "b", 0.7);
    M.equalize(t);
    expect(JSON.stringify(t)).toBe(before);
  });

  it("moves an agent already shown and ignores a drop on itself", () => {
    const t = abc();
    expect(M.insert(t, "A", "A", "left")).toBe(t);
    const moved = M.insert(t, "A", "C", "top");
    expect(M.leaves(moved).toSorted()).toEqual(["A", "B", "C"]);
    expect(moved).toEqual({
      dir: "row",
      ratio: 0.5,
      a: pair("column", "C", "A"),
      b: { id: "B" },
    });
    const two = M.insert(M.leaf("A"), "A", "B", "right");
    expect(M.insert(two, "A", "B", "top")).toEqual(pair("column", "B", "A"));
  });
});

describe("remove and replace", () => {
  it("gives the sibling the whole area and leaves null after the last pane", () => {
    const t = M.resize(abc(), "", 0.3);
    expect(M.remove(t, "A")).toEqual(pair("column", "B", "C"));
    expect(M.remove(t, "B")).toEqual({ ...pair("row", "A", "C"), ratio: 0.3 });
    expect(M.remove(t, "nope")).toBe(t);
    expect(M.remove(M.leaf("A"), "A")).toBeNull();
    expect(M.remove(M.remove(M.remove(t, "A"), "B"), "C")).toBeNull();
  });

  it("shows another agent in the same pane, swapping one already shown", () => {
    const t = abc();
    expect(M.leaves(M.replace(t, "B", "Z"))).toEqual(["A", "Z", "C"]);
    expect(M.leaves(M.replace(t, "A", "C"))).toEqual(["C", "B", "A"]);
    expect(M.replace(t, "nope", "Z")).toBe(t);
  });
});

describe("resize, nudge and equalize", () => {
  it("clamps ratios and nudges the nearest divider along the axis", () => {
    const t = abc();
    expect(split(M.resize(t, "", 0.25)).ratio).toBe(0.25);
    expect(split(M.resize(t, "", 0)).ratio).toBe(M.MIN_RATIO);
    expect(split(M.resize(t, "", 5)).ratio).toBe(M.MAX_RATIO);
    expect(split(split(M.resize(t, "b", 0.8)).b).ratio).toBe(0.8);
    expect(M.resize(t, "a", 0.8)).toBe(t);
    expect(M.resize(t, "zz", 0.8)).toBe(t);
    expect(split(M.nudge(t, "C", "right", 0.1)).ratio).toBe(0.6);
    near(split(split(M.nudge(t, "C", "up", 0.1)).b).ratio, 0.4);
    expect(M.nudge(t, "A", "down")).toBe(t);
    expect(M.pathTo(t, "C")).toBe("bb");
  });

  it("gives every pane along an axis the same size", () => {
    const three = M.insert(M.insert(M.leaf("A"), "A", "B", "right"), "B", "C", "right");
    const eq = M.equalize(M.resize(M.resize(three, "", 0.9), "b", 0.2));
    near(split(eq).ratio, 1 / 3);
    near(split(split(eq).b).ratio, 0.5);
    const r = M.rects(eq);
    for (const id of ["A", "B", "C"]) near(r.get(id)?.w, 1 / 3);
    near(split(M.equalize(M.resize(abc(), "", 0.2))).ratio, 0.5);
    expect(M.equalize(null)).toBeNull();
  });
});

describe("geometry", () => {
  it("tiles the unit square and moves focus with neighbor and cycle", () => {
    const t = M.resize(abc(), "", 0.4);
    const r = M.rects(t);
    expect(r.get("A")).toEqual({ x: 0, y: 0, w: 0.4, h: 1 });
    near(r.get("B")?.x, 0.4);
    near(r.get("B")?.w, 0.6);
    near(r.get("B")?.h, 0.5);
    near(r.get("C")?.y, 0.5);
    near(
      [...r.values()].reduce((sum, box) => sum + box.w * box.h, 0),
      1,
    );
    expect(M.neighbor(t, "A", "right")).toBe("B");
    expect(M.neighbor(t, "B", "down")).toBe("C");
    expect(M.neighbor(t, "C", "up")).toBe("B");
    expect(M.neighbor(t, "C", "left")).toBe("A");
    expect(M.neighbor(t, "A", "left")).toBeNull();
    expect(M.neighbor(t, "A", "up")).toBeNull();
    expect(M.cycle(t, "C", 1)).toBe("A");
    expect(M.cycle(t, "A", -1)).toBe("C");
    expect(M.cycle(M.leaf("A"), "A", 1)).toBeNull();
  });

  it("picks the nearest edge of a pane as the drop zone", () => {
    expect(M.dropSide(0.1, 0.5)).toBe("left");
    expect(M.dropSide(0.9, 0.5)).toBe("right");
    expect(M.dropSide(0.5, 0.05)).toBe("top");
    expect(M.dropSide(0.5, 0.95)).toBe("bottom");
    expect(M.dropSide(0.3, 0.2)).toBe("top");
    expect(M.sideRect("right")).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
  });
});

describe("parse", () => {
  it("round-trips through JSON and rejects what is not a layout", () => {
    const t = M.resize(abc(), "b", 0.7);
    expect(M.parse(JSON.parse(JSON.stringify(t)))).toEqual(t);
    expect(M.parse(null)).toBeNull();
    expect(M.parse({ ...pair("row", "A", "B"), dir: "diagonal" })).toBeNull();
    expect(M.parse(pair("row", "A", "A"))).toBeNull();
    expect(M.parse({ dir: "row", ratio: 0.5, a: { id: "A" } })).toBeNull();
    expect(split(M.parse({ ...pair("row", "A", "B"), ratio: "x" })).ratio).toBe(0.5);
    expect(split(M.parse({ ...pair("row", "A", "B"), ratio: -3 })).ratio).toBe(M.MIN_RATIO);
    let deep: unknown = { id: "x" };
    for (let i = 0; i < 40; i++) deep = { dir: "row", ratio: 0.5, a: deep, b: { id: `y${i}` } };
    expect(M.parse(deep)).toBeNull();
  });
});

describe("swap", () => {
  it("trades two panes and keeps shape and ratios", () => {
    const s = split(M.swap(M.resize(abc(), "", 0.3), "A", "C"));
    expect(M.leaves(s)).toEqual(["C", "B", "A"]);
    expect(s.ratio).toBe(0.3);
    expect(s.dir).toBe("row");
    expect(split(s.b).dir).toBe("column");
  });

  it("is symmetric and an involution", () => {
    const t = abc();
    expect(M.swap(t, "A", "B")).toEqual(M.swap(t, "B", "A"));
    expect(M.swap(M.swap(t, "A", "B"), "A", "B")).toEqual(t);
  });

  it("changes nothing for the same id, an unknown id or an empty tree", () => {
    const t = abc();
    expect(M.swap(t, "A", "A")).toBe(t);
    expect(M.swap(t, "A", "Z")).toBe(t);
    expect(M.swap(t, "Z", "A")).toBe(t);
    expect(M.swap(null, "A", "B")).toBeNull();
  });

  it("leaves its input alone, keeps every agent once and still parses", () => {
    const t = abc();
    const before = JSON.stringify(t);
    const s = M.swap(t, "B", "C");
    expect(JSON.stringify(t)).toBe(before);
    expect(M.leaves(s).toSorted()).toEqual(["A", "B", "C"]);
    expect(M.parse(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});

describe("sibling", () => {
  it("names the first leaf across the split directly above a pane", () => {
    const t = abc();
    expect(M.sibling(t, "A")).toBe("B");
    expect(M.sibling(t, "B")).toBe("C");
    expect(M.sibling(t, "C")).toBe("B");
    expect(M.sibling(t, "Z")).toBeNull();
    expect(M.sibling(M.leaf("A"), "A")).toBeNull();
    expect(M.sibling(null, "A")).toBeNull();
  });
});
