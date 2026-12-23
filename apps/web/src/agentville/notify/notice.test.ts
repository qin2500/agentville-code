import { describe, expect, it } from "vite-plus/test";
import { noticeLine } from "./notice";

describe("noticeLine", () => {
  it("is the title, else the first non-empty line of the message", () => {
    const notice = { at: 1, count: 1, title: "", message: "\n  Deploy finished\nDetails" };
    expect(noticeLine(notice)).toBe("Deploy finished");
    expect(noticeLine({ ...notice, title: "Done" })).toBe("Done");
  });
});
