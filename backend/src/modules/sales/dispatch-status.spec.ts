import { describe, expect, it } from "@jest/globals";
import { exact } from "../../common/decimal.ts";
import {
  type LineEvent,
  dispatchableQuantity,
  isContradictory,
  mayBeReturned,
  pendingQuantity,
} from "./dispatch-status.ts";

/** A dispatch or a confirmed return of one line. The numbers follow the order in which they took effect. */
interface Document {
  number: number;
  /** When the draft of a return was entered, if that was earlier. */
  entered?: number;
  type: LineEvent["type"];
  day: number;
  quantity: number | string;
}

const at = (number: number) => new Date(Date.UTC(2026, 11, 24, 12, 0, number * 60));
const asEvent = ({ number, entered = number, type, day, quantity }: Document): LineEvent => ({
  type,
  documentId: String(number),
  date: new Date(Date.UTC(2026, 11, day)),
  enteredAt: at(entered),
  confirmedAt: at(number),
  quantity: exact(quantity),
});

describe("goods returned from a dispatched line", () => {
  const sent = (quantity: string, day = 1) => ({ type: "DISPATCH" as const, quantity, day });
  const back = (quantity: string, day = 1) => ({ type: "RETURN" as const, quantity, day });
  /** A return whose draft was entered before all other documents. */
  const awaited = (quantity: string, day = 1) => ({ ...back(quantity, day), entered: -1 });
  const inTurn = (documents: Omit<Document, "number">[]) =>
    documents.map((document, number) => asEvent({ ...document, number }));
  /** What can be dispatched in all of 10 invoiced pieces. */
  const dispatchable = (documents: Omit<Document, "number">[], previously = "10") =>
    dispatchableQuantity(
      { quantity: exact("10"), dispatchableQuantity: exact(previously) },
      inTurn(documents),
    ).toFixed();

  it("are no longer dispatchable if they had not been dispatched", () => {
    expect(dispatchable([back("2")])).toBe("8");
    expect(dispatchable([back("2"), back("3")])).toBe("5");
    expect(dispatchable([back("0.001")])).toBe("9.999");
    expect(dispatchable([back("10")])).toBe("0");
    expect(dispatchable([back("2"), sent("5"), back("5")])).toBe("8");
  });

  it("change nothing if they had been dispatched", () => {
    expect(dispatchable([sent("5"), back("2")])).toBe("10");
    expect(dispatchable([sent("10"), back("10")])).toBe("10");
  });

  it("were dispatched only as far as the customer had any", () => {
    expect(dispatchable([sent("4"), back("6")])).toBe("8");
    expect(dispatchable([sent("4"), back("3"), sent("1"), back("4")])).toBe("8");
  });

  it("are placed by the dates of the documents", () => {
    expect(dispatchable([sent("5", 2), back("2", 1)])).toBe("8");
    expect(dispatchable([sent("4", 1), sent("4", 3), back("6", 2)])).toBe("8");
    expect(dispatchable([sent("5", 1), awaited("2", 2)])).toBe("10");
  });

  it("are placed on one day by when their draft was entered, as far as that is possible", () => {
    expect(dispatchable([sent("5"), awaited("2")])).toBe("8");
    // Only one piece was left, so the other one had been dispatched.
    expect(dispatchable([sent("9"), awaited("2")])).toBe("9");
    const together = [back("2"), sent("5")].map((document) => asEvent({ ...document, number: 1 }));
    const line = { quantity: exact("10"), dispatchableQuantity: exact("10") };
    expect(dispatchableQuantity(line, together).toFixed()).toBe("10");
  });

  it("never become dispatchable again when a dispatch is recorded late", () => {
    expect(dispatchable([back("2", 2), sent("5", 1)], "8")).toBe("8");
  });

  it("contradict a later dispatch of more than they had left", () => {
    const contradictory = (...documents: Omit<Document, "number">[]) => isContradictory(exact("10"), inTurn(documents));
    expect(contradictory(sent("9", 2), back("2", 1))).toBe(true);
    expect(contradictory(sent("8", 2), back("2", 1))).toBe(false);
    expect(contradictory(sent("1", 1), sent("9", 2), back("2", 1))).toBe(true);
    expect(contradictory(sent("2", 1), sent("8", 2), back("2", 1))).toBe(false);
    expect(contradictory(sent("9"), awaited("2"))).toBe(false);
  });

  const PIECES = 3;

  /**
   * Every way in which the documents can be true. Each returned piece came back at some time between the entry and the
   * confirmation of its return, out of what the customer had then. Those of the suspected dispatch came back first.
   */
  function histories(documents: Document[], suspect = -1) {
    const found: { waiting: number; cameBack: boolean }[] = [];
    const dispatches = documents.filter(({ type }) => type === "DISPATCH");
    const pieces = documents.flatMap((one) =>
      one.type === "RETURN" ? Array<Document>(Number(one.quantity)).fill(one) : [],
    );
    const place = (index: number, placed: { day: number; time: number; dispatch?: Document }[]): void => {
      if (index < pieces.length) {
        const { day, number, entered = number } = pieces[index] as Document;
        const between = dispatches.filter((one) => one.day === day && one.number > entered && one.number < number);
        for (const time of [entered, ...between.map((one) => one.number + 0.1)]) {
          place(index + 1, [...placed, { day, time }]);
        }
        return;
      }
      let waiting = PIECES;
      let [suspected, others] = [0, 0]; // With the customer.
      let cameBack = false;
      for (const { dispatch } of placed.toSorted((a, b) => a.day - b.day || a.time - b.time)) {
        if (dispatch) {
          waiting -= Number(dispatch.quantity);
          if (dispatch.number === suspect) suspected += Number(dispatch.quantity);
          else others += Number(dispatch.quantity);
        } else if (suspected > 0) {
          suspected--;
          cameBack = true;
        } else if (others > 0) others--;
        else waiting--;
        if (waiting < 0) return;
      }
      found.push({ waiting, cameBack });
    };
    place(
      0,
      dispatches.map((dispatch) => ({ day: dispatch.day, time: dispatch.number, dispatch })),
    );
    return found;
  }

  it("are followed right through all documents, however these are dated, entered, confirmed and cancelled", () => {
    const seen = new Set<string>();
    const outcomes = new Set<string>();
    // Late: a dispatch was recorded after a return of a later date.
    const open = [{ documents: [] as Document[], total: PIECES, late: false }];
    for (let state = open.pop(); state; state = open.pop()) {
      const { total, late } = state;
      const documents = state.documents.toSorted((a, b) => a.day - b.day || a.number - b.number);
      const dispatches = documents.filter(({ type }) => type === "DISPATCH");
      const key = documents.map(({ type, day, quantity, number, entered = number }) => {
        return [type, day, quantity, dispatches.filter((one) => one.day === day && one.number < entered).length];
      });
      if (seen.has(JSON.stringify([key, total, late]))) continue;
      seen.add(JSON.stringify([key, total, late]));

      const quantityOf = (type: LineEvent["type"]) =>
        documents.reduce((sum, one) => sum + (one.type === type ? Number(one.quantity) : 0), 0);
      const [dispatched, returned] = [quantityOf("DISPATCH"), quantityOf("RETURN")];
      const quantities = { dispatchableQuantity: exact(total), dispatchedQuantity: exact(dispatched) };
      const pending = pendingQuantity(quantities).toNumber();
      // Never more than what waits in the shop for certain. After a late dispatch it can be less.
      const certain = Math.min(...histories(documents).map(({ waiting }) => waiting));
      expect({ documents, pending }).toEqual({ documents, pending: late ? Math.min(pending, certain) : certain });
      // The database checks these of every line.
      expect(dispatched).toBeLessThanOrEqual(total);
      expect(PIECES - total).toBeGreaterThanOrEqual(Math.max(returned - dispatched, 0));
      expect(PIECES - total).toBeLessThanOrEqual(returned);

      const proceed = (next: Document[], isLate = late) => {
        const line = { quantity: exact(PIECES), dispatchableQuantity: exact(total) };
        const left = dispatchableQuantity(line, next.map(asEvent)).toNumber();
        expect(left).toBeLessThanOrEqual(total);
        open.push({ documents: next, total: left, late: isLate });
      };
      const number = Math.max(0, ...documents.map((one) => one.number)) + 1;
      for (const day of [1, 2]) {
        for (let quantity = 1; quantity <= pending; quantity++) {
          const isLate = documents.some((one) => one.type === "RETURN" && one.day > day);
          proceed([...documents, { number, type: "DISPATCH", day, quantity }], late || isLate);
        }
        const before = dispatches.filter((one) => one.day === day).map((one) => one.number - 0.5);
        for (let quantity = 1; quantity <= PIECES - returned; quantity++) {
          for (const entered of [number, ...before]) {
            const next: Document[] = [{ number, entered, type: "RETURN", day, quantity }, ...documents];
            // Refused only if it cannot be true.
            const refused = isContradictory(exact(PIECES), next.map(asEvent));
            expect({ next, refused }).toEqual({ next, refused: histories(next).length === 0 });
            outcomes.add(refused ? "return refused" : "return accepted");
            if (!refused) proceed(next);
          }
        }
      }
      for (const dispatch of dispatches) {
        const kept = mayBeReturned(String(dispatch.number), documents.map(asEvent));
        // Never cancelled if its goods can have come back, nor kept without need.
        const cameBack = histories(documents, dispatch.number).some((history) => history.cameBack);
        expect({ documents, dispatch, kept }).toEqual({ documents, dispatch, kept: cameBack });
        outcomes.add(kept ? "dispatch kept" : "dispatch cancelled");
        if (!kept) proceed(documents.filter((one) => one !== dispatch));
      }
    }
    expect(seen.size).toBeGreaterThan(500);
    expect(outcomes.size).toBe(4);
  });
});
