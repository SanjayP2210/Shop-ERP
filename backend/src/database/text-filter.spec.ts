import { describe, expect, it } from "@jest/globals";
import { containsText } from "./text-filter.ts";

describe("containsText", () => {
  it.each([
    ["plain text", "Item 1.5 (a*b?)", "Item 1.5 (a*b?)"],
    ["a percent sign", "5%", "5\\%"],
    ["an underscore", "a_b", "a\\_b"],
    ["a backslash", "a\\b", "a\\\\b"],
    ["every wildcard at once", "%%_\\%", "\\%\\%\\_\\\\\\%"],
  ])("finds %s literally, ignoring case", (_what, part, contains) => {
    expect(containsText(part)).toEqual({ contains, mode: "insensitive" });
  });
});
