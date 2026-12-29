import { describe, expect, it } from "vitest";
import { amountInWords } from "@/lib/amount-in-words";

describe("amount in words", () => {
  it.each([
    ["0", "Zero"],
    ["0.05", "Zero and Five Paise"],
    ["1", "One"],
    ["19", "Nineteen"],
    ["20.00", "Twenty"],
    ["99.9", "Ninety-Nine and Ninety Paise"],
    ["100", "One Hundred"],
    ["1001", "One Thousand One"],
    ["6691", "Six Thousand Six Hundred Ninety-One"],
    ["99999.99", "Ninety-Nine Thousand Nine Hundred Ninety-Nine and Ninety-Nine Paise"],
    ["100000", "One Lakh"],
    ["2239400", "Twenty-Two Lakh Thirty-Nine Thousand Four Hundred"],
    ["10000000", "One Crore"],
    ["123456789.10", "Twelve Crore Thirty-Four Lakh Fifty-Six Thousand Seven Hundred Eighty-Nine and Ten Paise"],
    ["1000000000000", "One Lakh Crore"],
    // More digits than a JavaScript number keeps.
    [
      "9999999999999999.99",
      "Ninety-Nine Crore Ninety-Nine Lakh Ninety-Nine Thousand Nine Hundred Ninety-Nine Crore Ninety-Nine Lakh Ninety-Nine Thousand Nine Hundred Ninety-Nine and Ninety-Nine Paise",
    ],
  ])("reads %s", (amount, expected) => {
    expect(amountInWords(amount)).toBe(`Rupees ${expected} Only`);
  });

  it.each(["", "-1", "1.234", "1,000", "x"])("refuses %j instead of guessing", (amount) => {
    expect(() => amountInWords(amount)).toThrow("Not an amount");
  });
});
