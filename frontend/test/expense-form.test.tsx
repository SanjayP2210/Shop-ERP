import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok } from "./support/api";
import { cashBankRoutes as routes, choose, expense, keyOf } from "./support/cash-bank";
import { type Opened, POST, fill, record, review, withPost } from "./support/expense-form";
import { openAs } from "./support/render-app";

describe("new expense", () => {
  async function fillBill({ user }: Opened, gst: string, amounts: Record<string, string>) {
    await user.type(screen.getByLabelText(/^Bill number/), "B-77");
    await user.type(screen.getByLabelText(/^Bill date/), "2026-12-01");
    await user.type(screen.getByLabelText(/^GSTIN/), "24abcde1234f1z5");
    await choose(user, "GST on the bill", gst);
    for (const [label, value] of Object.entries(amounts)) {
      await user.type(screen.getByLabelText(new RegExp(`^${label}`)), value);
    }
  }

  it("records what is paid, without GST, at once and once", async () => {
    const opened = await openAs(undefined, "/expenses/new", withPost());
    const { user, api } = opened;
    await user.click(await screen.findByRole("combobox", { name: "Category" }));
    expect(screen.queryByRole("option", { name: "Old costs" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("combobox", { name: "Payment method" }));
    expect(screen.queryByRole("option", { name: "Old wallet" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await fill(opened);
    expect(screen.getByRole("combobox", { name: "Cash or bank account" })).toHaveTextContent("Current account");
    await user.type(screen.getByLabelText("Paid to"), "Example Landlord");
    await user.type(screen.getByLabelText("Description"), "December");
    await user.type(screen.getByLabelText("Reference number"), "UTR9");
    await review(opened);
    const dialog = await screen.findByRole("alertdialog", { name: "Record this expense?" });
    expect(dialog).toHaveTextContent("₹1,180.00 for Rent, paid to Example Landlord");
    expect(dialog).toHaveTextContent("No GST");
    expect(api.to(POST)).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Record expense" }));
    expect(await screen.findByText("EXP/26-27/00001 is recorded")).toBeInTheDocument();
    expect(await screen.findByText("Balance of Current account now")).toBeInTheDocument();
    expect(api.to(POST).map(({ body }) => body)).toEqual([
      {
        categoryId: "rent",
        expenseDate: expect.any(String) as string,
        payeeName: "Example Landlord",
        description: "December",
        amount: "1180",
        paymentMethodId: "upi",
        financialAccountId: "bank",
        referenceNumber: "UTR9",
        chequeDate: null,
        billNumber: null,
        billDate: null,
        payeeGstin: null,
        taxableAmount: null,
        cgstAmount: null,
        sgstAmount: null,
        igstAmount: null,
        roundOff: null,
        notes: null,
      },
    ]);
    expect(keyOf(api.to(POST)[0])).toMatch(/^[0-9a-f]{32}$/);
  });

  it("needs a category, an amount, a method and an account that fits it", async () => {
    const opened = await openAs(undefined, "/expenses/new", withPost());
    const { user, api } = opened;
    await screen.findByRole("combobox", { name: "Category" });
    await review(opened);
    expect(await screen.findByText("Choose a category")).toBeInTheDocument();
    expect(screen.getByText("Choose a payment method")).toBeInTheDocument();
    expect(screen.getByText("This field is required")).toBeInTheDocument();
    await choose(user, "Payment method", "Cash");
    await user.click(screen.getByRole("combobox", { name: "Cash or bank account" }));
    expect((await screen.findAllByRole("option")).map(({ textContent }) => textContent)).toEqual(["Shop cash"]);
    await user.keyboard("{Escape}");
    await choose(user, "Payment method", "Cheque");
    await choose(user, "Category", "Rent");
    await user.type(screen.getByLabelText(/^Amount paid/), "100");
    await review(opened);
    expect(await screen.findByText("Enter the number of the cheque")).toBeInTheDocument();
    expect(screen.getByText("Enter the date of the cheque")).toBeInTheDocument();
    expect(api.to(POST)).toHaveLength(0);
  });

  it("records CGST with SGST as they are on the bill", async () => {
    const opened = await openAs(undefined, "/expenses/new", withPost());
    const { user, api } = opened;
    await fill(opened, "1180");
    await fillBill(opened, "CGST and SGST", {
      "Taxable amount": "1000.40",
      CGST: "90.05",
      SGST: "90.05",
      "Round-off": "-0.50",
    });
    expect(screen.queryByLabelText(/^IGST/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Sum of the bill")).toHaveTextContent("The bill adds up to₹1,180.00");
    expect(screen.getByText("Both are the same.")).toBeInTheDocument();
    await review(opened);
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Bill B-77 of 1 Dec 2026: ₹1,000.40 taxable, CGST ₹90.05, SGST ₹90.05, round-off -₹0.50",
    );
    await user.click(screen.getByRole("button", { name: "Record expense" }));
    await screen.findByText("EXP/26-27/00001 is recorded");
    expect(api.to(POST)[0]?.body).toMatchObject({
      amount: "1180",
      billNumber: "B-77",
      billDate: "2026-12-01",
      payeeGstin: "24ABCDE1234F1Z5",
      taxableAmount: "1000.40",
      cgstAmount: "90.05",
      sgstAmount: "90.05",
      igstAmount: "0",
      roundOff: "-0.50",
    });
  });

  it("records IGST alone", async () => {
    const opened = await openAs(undefined, "/expenses/new", withPost());
    await fill(opened, "1180");
    await fillBill(opened, "IGST", { "Taxable amount": "1000", IGST: "180" });
    expect(screen.queryByLabelText(/^[CS]GST/)).not.toBeInTheDocument();
    await record(opened);
    await screen.findByText("EXP/26-27/00001 is recorded");
    expect(opened.api.to(POST)[0]?.body).toMatchObject({
      taxableAmount: "1000",
      cgstAmount: "0",
      sgstAmount: "0",
      igstAmount: "180",
      roundOff: "0",
    });
  });

  it("needs the details of a bill with GST, and shows each problem at its field", async () => {
    const opened = await openAs(undefined, "/expenses/new", withPost());
    const { user, api } = opened;
    await fill(opened, "1180");
    await choose(user, "GST on the bill", "CGST and SGST");
    await user.type(screen.getByLabelText(/^Taxable amount/), "1000");
    await user.type(screen.getByLabelText(/^CGST/), "90");
    await user.type(screen.getByLabelText(/^SGST/), "91");
    await user.type(screen.getByLabelText("Round-off"), "1.50");
    await review(opened);
    expect(await screen.findByText("A bill with GST needs the GSTIN of the payee")).toBeInTheDocument();
    expect(screen.getByLabelText(/^GSTIN/)).toBeInvalid();
    expect(screen.getByText("A bill with GST needs its number")).toBeInTheDocument();
    expect(screen.getByText("A bill with GST needs its date")).toBeInTheDocument();
    expect(screen.getByText("CGST and SGST must be equal")).toBeInTheDocument();
    expect(screen.getByText("Enter an amount from -1.00 to 1.00")).toBeInTheDocument();
    expect(api.to(POST)).toHaveLength(0);
  });

  it("changes the amount only when the user asks, and never a tax", async () => {
    const opened = await openAs(undefined, "/expenses/new", withPost());
    const { user, api } = opened;
    await fill(opened, "1200");
    await fillBill(opened, "IGST", { "Taxable amount": "1000", IGST: "180" });
    expect(screen.getByLabelText("Sum of the bill")).toHaveTextContent("Difference₹20.00");
    await review(opened);
    expect(await screen.findByText("The bill adds up to 1180.00, and not to this amount")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Amount paid/)).toHaveValue("1200");
    expect(api.to(POST)).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Use ₹1,180.00 as the amount" }));
    expect(screen.getByLabelText(/^Amount paid/)).toHaveValue("1180.00");
    expect(screen.getByLabelText(/^IGST/)).toHaveValue("180");
    await waitFor(() => expect(screen.queryByText(/and not to this amount/)).not.toBeInTheDocument());
  });

  it("forgets the amounts of a tax that is not on the bill after all", async () => {
    const opened = await openAs(undefined, "/expenses/new", withPost());
    const { user, api } = opened;
    await fill(opened, "1180");
    await fillBill(opened, "CGST and SGST", { "Taxable amount": "1000", CGST: "90", SGST: "90" });
    await choose(user, "GST on the bill", "No GST");
    expect(screen.queryByLabelText(/^Taxable amount/)).not.toBeInTheDocument();
    await record(opened);
    await screen.findByText("EXP/26-27/00001 is recorded");
    expect(api.to(POST)[0]?.body).toMatchObject({ taxableAmount: null, cgstAmount: null, roundOff: null });
  });

  it("starts the other part of a bill that has items with and without GST", async () => {
    const first = expense({
      billNumber: "B-77",
      billDate: "2026-12-01",
      payeeGstin: "24ABCDE1234F1Z5",
      taxableAmount: "1000",
      cgstAmount: "0",
      sgstAmount: "0",
      igstAmount: "180",
      roundOff: "0",
    });
    const opened = await openAs(
      undefined,
      "/expenses/new",
      withPost(() => ok(first)),
    );
    const { user, api } = opened;
    await fill(opened, "1180");
    await fillBill(opened, "IGST", { "Taxable amount": "1000", IGST: "180" });
    await record(opened);
    await user.click(await screen.findByRole("button", { name: "Record the other part of the bill" }));
    expect(screen.getByRole("note")).toHaveTextContent("EXP/26-27/00001 has ₹1,180.00 of it, for the items with GST");
    expect(screen.getByLabelText(/^Bill number/)).toHaveValue("B-77");
    expect(screen.getByLabelText(/^Bill date/)).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("Reference number")).toHaveValue("UTR9");
    expect(screen.getByRole("combobox", { name: "GST on the bill" })).toHaveTextContent("No GST");
    expect(screen.getByLabelText(/^Amount paid/)).toHaveValue("");
    await choose(user, "Category", "Rent");
    await user.type(screen.getByLabelText(/^Amount paid/), "250");
    await record(opened);
    await waitFor(() => expect(api.to(POST)).toHaveLength(2));
    expect(api.to(POST)[1]?.body).toMatchObject({
      amount: "250",
      billNumber: "B-77",
      billDate: "2026-12-01",
      expenseDate: "2026-12-20",
      paymentMethodId: "upi",
      financialAccountId: "bank",
      taxableAmount: null,
    });
    expect(keyOf(api.to(POST)[1])).not.toBe(keyOf(api.to(POST)[0]));
  });

  it("puts a refusal of the API next to its field", async () => {
    const message = "The bill adds up to 1180.00, and not to the amount";
    const opened = await openAs(
      undefined,
      "/expenses/new",
      withPost(() => fail(400, "GST_TOTAL_MISMATCH", message, [{ field: "amount", message }])),
    );
    await fill(opened);
    await record(opened);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Amount paid/)).toBeInvalid();
  });

  it("has nothing for unpaid expenses or attachments, which the API does not have", async () => {
    await openAs(undefined, "/expenses/new", routes);
    await screen.findByRole("combobox", { name: "Category" });
    expect(document.querySelector("input[type=file]")).toBeNull();
    expect(screen.queryByText(/attach|upload|unpaid|due date/i)).not.toBeInTheDocument();
  });
});
