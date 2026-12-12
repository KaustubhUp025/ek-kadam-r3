import { describe, expect, it } from "vitest";
import { pageFor } from "./App";

describe("pageFor", () => {
  it("maps every served path", () => {
    expect(pageFor("/")).toBe("home");
    expect(pageFor("/prep")).toBe("parent");
    expect(pageFor("/study")).toBe("study");
    expect(pageFor("/notebook")).toBe("notebook");
    expect(pageFor("/child")).toBe("child");
    expect(pageFor("/child/")).toBe("child");
    expect(pageFor("/sheet")).toBe("sheet");
    expect(pageFor("/educator")).toBe("educator");
    expect(pageFor("/judge")).toBe("judge");
  });
});
