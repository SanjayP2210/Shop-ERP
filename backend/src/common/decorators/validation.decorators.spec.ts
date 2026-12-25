import { describe, expect, it } from "@jest/globals";
import { BadRequestException, type Type } from "@nestjs/common";
import { createValidationPipe } from "../pipes/validation.pipe.ts";
import {
  IsBusinessDate,
  IsDecimalString,
  IsId,
  IsLine,
  IsOmittable,
  IsPercentage,
  IsPositiveDecimalString,
  IsSearchText,
  IsSignedDecimalString,
  IsText,
  IsTimestamp,
} from "./validation.decorators.ts";

class Line {
  @IsLine(4)
  value!: string;
}

class Text {
  @IsText(20)
  value!: string;
}

class Price {
  @IsDecimalString(18, 4)
  value!: string;
}

class Quantity {
  @IsDecimalString(18, 3)
  value!: string;
}

class PositiveQuantity {
  @IsPositiveDecimalString(18, 3)
  value!: string;
}

class Change {
  @IsSignedDecimalString(18, 3)
  value!: string;
}

class CalendarDate {
  @IsBusinessDate()
  value!: string;
}

class Version {
  @IsTimestamp()
  value!: string;
}

class Search {
  @IsSearchText()
  value!: string;
}

class Percentage {
  @IsPercentage()
  value!: string;
}

class Reference {
  @IsId()
  value!: string;
}

class Omittable {
  @IsOmittable()
  @IsLine(4)
  value?: string;
}

const pipe = createValidationPipe();
const parse = (metatype: Type, body: object) =>
  pipe.transform(body, { type: "body", metatype }) as Promise<{ value?: unknown }>;

async function rejects(metatype: Type, body: object): Promise<void> {
  const error = await parse(metatype, body).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(BadRequestException);
  expect((error as BadRequestException).getResponse()).toMatchObject({
    errors: [{ field: "value", message: expect.stringMatching(/^value /) }],
  });
}

describe("IsLine", () => {
  it.each([
    ["the longest text", "abcd", "abcd"],
    ["text with spaces around it", "  abcd \n", "abcd"],
    ["an emoji as one character", "\u{1F600}".repeat(4), "\u{1F600}".repeat(4)],
    ["a variation selector as a character", "a\uFE0F".repeat(2), "a\uFE0F".repeat(2)],
    ["Devanagari with a joiner", "\u0936\u094d\u200d\u0930", "\u0936\u094d\u200d\u0930"],
    ["Gujarati with a non-joiner", "\u0a95\u0acd\u200c\u0ab7", "\u0a95\u0acd\u200c\u0ab7"],
  ])("accepts %s", async (_what, value, expected) => {
    expect((await parse(Line, { value })).value).toBe(expected);
  });

  it.each([
    ["one character too many", { value: "abcde" }],
    ["five emoji", { value: "\u{1F600}".repeat(5) }],
    ["variation selectors beyond the length", { value: "aaaa\uFE0F" }],
    ["blank text", { value: "   " }],
    ["a line break", { value: "a\nb" }],
    ["a tab", { value: "a\tb" }],
    ["NUL", { value: "a\u0000b" }],
    ["DEL", { value: "a\u007fb" }],
    ["a C1 control character", { value: "a\u0085b" }],
    ["a line separator", { value: "a\u2028b" }],
    ["a paragraph separator", { value: "a\u2029b" }],
    ["half a surrogate pair", { value: "a\ud800b" }],
    ["a number", { value: 12 }],
    ["null", { value: null }],
    ["a missing value", {}],
  ])("rejects %s", async (_what, body) => {
    await rejects(Line, body);
  });
});

describe("IsText", () => {
  it("accepts line breaks and tabs", async () => {
    expect((await parse(Text, { value: " a\r\n\tb " })).value).toBe("a\r\n\tb");
  });

  it("rejects NUL", async () => {
    await rejects(Text, { value: "a\u0000b" });
  });
});

describe("IsId", () => {
  const id = "0197f6a0-0000-7000-8000-00000000000a";

  it.each([id, id.toUpperCase()])("accepts %s in lower case", async (value) => {
    expect((await parse(Reference, { value })).value).toBe(id);
  });

  it.each([` ${id}`, id.slice(1), id.replaceAll("-", ""), "", 1, null, [id]])("rejects %j", async (value) => {
    await rejects(Reference, { value });
  });
});

describe("IsDecimalString", () => {
  it.each(["0", "0.0001", "12.50", "007", "99999999999999.9999"])("keeps %j as text", async (value) => {
    expect((await parse(Price, { value })).value).toBe(value);
  });

  it.each([
    ...["", "-1", "-0", "+1", "1.", ".5", "1.23456", "100000000000000", "1e3", "1,000", " 1", "1 "],
    ...["NaN", "Infinity", "0x10", "\u0661\u0662", 12.5, true, null, ["1"], {}],
  ])("rejects %j", async (value) => {
    await rejects(Price, { value });
  });

  it("allows only as many decimals as the scale", async () => {
    expect((await parse(Quantity, { value: "1.234" })).value).toBe("1.234");
    await rejects(Quantity, { value: "1.2345" });
  });
});

describe("IsPositiveDecimalString", () => {
  it.each(["0.001", "1", "10", "999999999999999.999"])("accepts %j", async (value) => {
    expect((await parse(PositiveQuantity, { value })).value).toBe(value);
  });

  it.each(["0", "0.000", "00", "-1", "0.0001", "1000000000000000", "", 1, null])("rejects %j", async (value) => {
    await rejects(PositiveQuantity, { value });
  });
});

describe("IsSignedDecimalString", () => {
  it.each(["-0.001", "0", "12.5", "-999999999999999.999"])("accepts %j", async (value) => {
    expect((await parse(Change, { value })).value).toBe(value);
  });

  it.each(["+1", "--1", "- 1", "-", "-.5", "-1.2345", "1e3", -1, null])("rejects %j", async (value) => {
    await rejects(Change, { value });
  });
});

describe("IsBusinessDate", () => {
  it.each(["2026-12-25", "2028-02-29", "1900-01-01", "2099-12-31"])("accepts %s", async (value) => {
    expect((await parse(CalendarDate, { value })).value).toBe(value);
  });

  it.each([
    ...["2027-02-29", "2026-02-30", "2026-13-01", "2026-00-10", "2026-04-31", "1899-12-31", "2100-01-01"],
    ...["2026-1-1", "25-12-2026", "2026-12-25T00:00:00Z", " 2026-12-25", "2026-12-25\n", "", 20261225, null],
  ])("rejects %j", async (value) => {
    await rejects(CalendarDate, { value });
  });
});

describe("IsTimestamp", () => {
  it("accepts a time as JSON has it", async () => {
    const value = JSON.parse(JSON.stringify(new Date())) as string;
    expect((await parse(Version, { value })).value).toBe(value);
  });

  it.each([
    ...["2026-12-25", "2026-12-25T10:00:00Z", "2026-12-25T10:00:00.1234Z", "2026-12-25T10:00:00.123+05:30"],
    ...[
      "2026-02-30T10:00:00.000Z",
      "2026-12-25T10:00:00.000Z\n",
      "",
      1798192800000,
      null,
      ["2026-12-25T10:00:00.000Z"],
    ],
  ])("rejects %j", async (value) => {
    await rejects(Version, { value });
  });
});

describe("IsSearchText", () => {
  it.each([
    ["  gloves ", "gloves"],
    ["   ", ""],
    ["50% off_\\", "50% off_\\"],
  ])("takes %j as %j", async (value, expected) => {
    expect((await parse(Search, { value })).value).toBe(expected);
  });

  it.each(["a\u0000b", "a\nb", "x".repeat(201), 5, ["a"]])("rejects %j", async (value) => {
    await rejects(Search, { value });
  });
});

describe("IsPercentage", () => {
  it.each(["0", "0.0000", "5", "12.3456", "99.9999", "100", "100.0000"])("accepts %j", async (value) => {
    expect((await parse(Percentage, { value })).value).toBe(value);
  });

  it.each(["100.0001", "101", "-1", "5.12345", "", "5%", 18, null])("rejects %j", async (value) => {
    await rejects(Percentage, { value });
  });
});

describe("IsOmittable", () => {
  it("lets a field be left out, but not be null", async () => {
    expect((await parse(Omittable, {})).value).toBeUndefined();
    await rejects(Omittable, { value: null });
  });
});
