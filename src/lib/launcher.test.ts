import { describe, expect, it } from "vitest";
import { arrange, moveTo } from "./launcher";

describe("arrange", () => {
  it("keeps the saved order and puts new apps after it", () => {
    const id = (value: string) => value;
    expect(arrange(["a", "b", "c", "d"], ["c", "gone", "a"], id)).toEqual(["c", "a", "b", "d"]);
    expect(arrange(["a", "b"], [], id)).toEqual(["a", "b"]);
  });
});

describe("moveTo", () => {
  it("moves an app to where another one is", () => {
    expect(moveTo(["a", "b", "c", "d"], "a", "c")).toEqual(["b", "c", "a", "d"]);
    expect(moveTo(["a", "b", "c", "d"], "d", "b")).toEqual(["a", "d", "b", "c"]);
    expect(moveTo(["a", "b"], "a", "a")).toEqual(["a", "b"]);
    expect(moveTo(["a", "b"], "x", "a")).toEqual(["a", "b"]);
  });
});
