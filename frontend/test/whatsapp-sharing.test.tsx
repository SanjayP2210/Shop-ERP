import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fail, ok, page, permissionsOf } from "./support/api";
import { confirmedBill, draftBill, withoutAmounts } from "./support/documents";
import { customer, supplier } from "./support/records";
import { openAs } from "./support/render-app";
import { catchDownloads, documentRoutes } from "./support/reports";
import { confirmedSale, draftSale } from "./support/sales";
import { catchLinks, catchShares, pdfTexts, readBytes } from "./support/sharing";

const salesRoutes = {
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata", salesPricesIncludeTax: true }),
  "GET /business/members": () => page([]),
  "GET /customers": () => page([customer]),
  "GET /customers/:id": () => ok(customer),
  "GET /sales": () => page([confirmedSale]),
  "GET /sales/:id": () => ok({ ...confirmedSale, notes: "Pays late" }),
};
const purchaseRoutes = {
  "GET /suppliers": () => page([supplier]),
  "GET /suppliers/:id": () => ok(supplier),
  "GET /purchase-bills": () => page([confirmedBill]),
  "GET /purchase-bills/:id": () => ok(confirmedBill),
};
const SHARE_SALE = "Share INV/26-27/00001 on WhatsApp";
const SHARE_BILL = "Share PUR/26-27/00001 on WhatsApp";
const SHARE = "Share file and message";
const DOWNLOAD = "Download and open WhatsApp";

async function openSale(routes: Parameters<typeof openAs>[2] = {}, permissions?: readonly string[]) {
  const opened = await openAs(permissions, "/sales-bills?status=CONFIRMED", { ...salesRoutes, ...routes });
  await opened.user.click(await screen.findByRole("button", { name: SHARE_SALE }));
  return { ...opened, dialog: within(await screen.findByRole("dialog", { name: SHARE_SALE })) };
}
async function openPurchase(routes: Parameters<typeof openAs>[2] = {}) {
  const opened = await openAs(undefined, "/purchase-bills", { ...purchaseRoutes, ...routes });
  await opened.user.click(await screen.findByRole("button", { name: SHARE_BILL }));
  return { ...opened, dialog: within(await screen.findByRole("dialog", { name: SHARE_BILL })) };
}
const saysNothingIsSent = () => expect(screen.queryByText(/message (was )?sent\b(?!\.)|successfully/i)).toBeNull();

describe("sharing a sales bill", () => {
  it("shows the recipient, the file and the message before anything leaves", async () => {
    const links = catchLinks();
    const files = catchDownloads();
    const { dialog, user, api, location } = await openSale();
    expect(await dialog.findByText("Sales-bill-INV-26-27-00001.pdf")).toBeVisible();
    expect(dialog.getByText("Example Hospital")).toBeVisible();
    expect(dialog.getByText("+91 98000 00001")).toBeVisible();
    expect(dialog.getByText("Sales bill (PDF)")).toBeVisible();
    const message =
      "Dear Example Hospital,\n\nPlease find your sales invoice INV/26-27/00001 from First Shop.\n\nThank you for your business.";
    expect(dialog.getByText(/^Dear/).textContent).toBe(message);
    expect(api.to("GET /customers/customer-1")).toHaveLength(1);
    expect(api.to("GET /sales/sale-1")).toHaveLength(1);
    expect([links, files]).toEqual([[], []]);

    await user.click(dialog.getByRole("button", { name: DOWNLOAD }));
    expect(files.map(({ name }) => name)).toEqual(["Sales-bill-INV-26-27-00001.pdf"]);
    expect(links).toHaveLength(1);
    expect(links[0]?.pathname).toBe("/919800000001");
    expect(links[0]?.searchParams.get("text")).toBe(message);
    expect(dialog.getByRole("status")).toHaveTextContent(/WhatsApp opened.*cannot see whether the message was sent/);
    saysNothingIsSent();
    // Nothing is changed by sharing, and the list stays as it was.
    expect(api.calls.filter(({ method }) => method !== "GET").map(({ path }) => path)).toEqual(["/auth/refresh"]);
    expect(location()).toBe("/sales-bills?status=CONFIRMED");
  });

  it("shares the PDF of that bill with the amounts of the API, and without its notes", async () => {
    const shares = catchShares();
    const { dialog, user } = await openSale();
    await user.click(await dialog.findByRole("button", { name: SHARE }));
    expect(await dialog.findByText(/handed to the app.*cannot see whether/)).toBeVisible();
    expect(shares).toHaveLength(1);
    const texts = await pdfTexts(shares[0]!.files![0]!);
    expect(texts).toEqual(expect.arrayContaining(["INV/26-27/00001", "Example Hospital", "2,580.36", "2,890.00"]));
    expect(texts.join(" ")).not.toContain("Pays late");
    saysNothingIsSent();
  });

  it("hands over the message with the PDF, and copies it in case WhatsApp drops it", async () => {
    const shares = catchShares();
    const { dialog, user } = await openSale();
    await user.click(await dialog.findByRole("button", { name: SHARE }));
    expect(await dialog.findByText(/^Message copied\..*paste the message after choosing the contact/)).toBeVisible();
    const message = dialog.getByText(/^Dear/).textContent;
    expect(shares[0]?.files).toHaveLength(1);
    expect(shares[0]?.text).toBe(message);
    expect(await navigator.clipboard.readText()).toBe(message);
  });

  it("says so if the browser refuses to copy the message, and still shares", async () => {
    const shares = catchShares();
    const { dialog, user } = await openSale();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new DOMException("", "NotAllowedError"));
    await user.click(await dialog.findByRole("button", { name: SHARE }));
    expect(await dialog.findByText(/The message could not be copied/)).toBeVisible();
    expect(await dialog.findByText(/handed to the app/)).toBeVisible();
    expect(dialog.queryByText(/^Message copied/)).toBeNull();
    expect(shares).toHaveLength(1);
  });

  it("is offered for confirmed bills only", async () => {
    await openAs(undefined, "/sales-bills", {
      ...salesRoutes,
      "GET /sales": () => page([draftSale, { ...confirmedSale, id: "sale-2", status: "CANCELLED" }]),
    });
    expect(await screen.findAllByRole("button", { name: /^Actions for/ })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /on WhatsApp/ })).toBeNull();
  });

  it("refuses a bill that was cancelled after the list was loaded", async () => {
    const { dialog } = await openSale({ "GET /sales/:id": () => ok({ ...confirmedSale, status: "CANCELLED" }) });
    expect(await dialog.findByText(/no longer confirmed/)).toBeVisible();
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeDisabled();
  });

  it("leads to the customer if there is no number", async () => {
    const { dialog, user, location } = await openSale({
      "GET /customers/:id": () => ok({ ...customer, phone: null }),
    });
    expect(await dialog.findByText(/has no mobile number/)).toBeVisible();
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeDisabled();
    await user.click(dialog.getByRole("link", { name: "Update the customer" }));
    await waitFor(() => expect(location()).toBe("/customers/customer-1/edit"));
  });

  it("shares without a number, because the contact is chosen in WhatsApp", async () => {
    const shares = catchShares();
    const { dialog, user } = await openSale({ "GET /customers/:id": () => ok({ ...customer, phone: null }) });
    await user.click(await dialog.findByRole("button", { name: SHARE }));
    expect(await dialog.findByText(/handed to the app/)).toBeVisible();
    expect(shares).toHaveLength(1);
    expect(dialog.getByText(/has no mobile number/)).toBeVisible();
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeDisabled();
  });

  it("explains a number that WhatsApp cannot use, without a link for users who may not correct it", async () => {
    catchShares();
    const { dialog } = await openSale({ "GET /customers/:id": () => ok({ ...customer, phone: "07926580000" }) }, [
      "sales:view",
      "customers:view",
    ]);
    expect(await dialog.findByText(/not one that WhatsApp can use/)).toBeVisible();
    expect(dialog.queryByRole("link")).toBeNull();
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeDisabled();
    expect(dialog.getByRole("button", { name: SHARE })).toBeEnabled();
  });

  it("uses the second number if the first is a landline", async () => {
    const { dialog } = await openSale({
      "GET /customers/:id": () => ok({ ...customer, phone: "07926580000", alternatePhone: "+919800000009" }),
    });
    expect(await dialog.findByText("+91 98000 00009")).toBeVisible();
  });

  it("is not offered to users who may not see customers", async () => {
    await openAs(["sales:view"], "/sales-bills", salesRoutes);
    expect(await screen.findByRole("button", { name: /^Actions for/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: SHARE_SALE })).toBeNull();
  });

  it("shares nothing that the API refuses, such as a bill of another business", async () => {
    const { dialog } = await openSale({ "GET /sales/:id": () => fail(404, "SALE_NOT_FOUND", "Sale not found") });
    expect(await dialog.findByText("Sale not found")).toBeVisible();
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeDisabled();
  });

  it("says why no PDF could be made", async () => {
    const { dialog } = await openSale({
      "GET /sales/:id": () => ok({ ...confirmedSale, billingAddress: "અમદાવાદ" }),
    });
    expect(await dialog.findByText(/can only show Latin letters/)).toBeVisible();
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeDisabled();
  });

  it("can be cancelled in the share menu and in the dialog", async () => {
    catchShares(() => Promise.reject(new DOMException("", "AbortError")));
    const { dialog, user } = await openSale();
    await user.click(await dialog.findByRole("button", { name: SHARE }));
    expect(await dialog.findByText(/Sharing was cancelled/)).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("points to the download if the device refuses the file", async () => {
    catchShares(() => Promise.reject(new DOMException("", "NotAllowedError")));
    const { dialog, user } = await openSale();
    await user.click(await dialog.findByRole("button", { name: SHARE }));
    expect(await dialog.findByText(/could not share the file/)).toBeVisible();
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeEnabled();
  });

  it("shares once, however often the button is pressed", async () => {
    let finish = () => {};
    const shares = catchShares(() => new Promise((resolve) => (finish = resolve)));
    const { dialog, user } = await openSale();
    const button = await dialog.findByRole("button", { name: SHARE });
    await user.dblClick(button);
    expect(shares).toHaveLength(1);
    expect(button).toBeDisabled();
    finish();
    await waitFor(() => expect(button).toBeEnabled());
  });

  it("gives a link if the browser blocks WhatsApp", async () => {
    catchLinks({ isBlocked: true });
    catchDownloads();
    const { dialog, user } = await openSale();
    await dialog.findByText("Sales-bill-INV-26-27-00001.pdf");
    await user.click(dialog.getByRole("button", { name: DOWNLOAD }));
    expect(dialog.getByRole("status")).toHaveTextContent(/did not open WhatsApp/);
    expect(dialog.queryByText(/WhatsApp opened/)).toBeNull();
    expect(dialog.getByRole("link", { name: "Open the chat" })).toHaveAttribute(
      "href",
      expect.stringContaining("https://wa.me/919800000001?text="),
    );
  });
});

describe("sharing a purchase bill", () => {
  it("shares the bill with its supplier", async () => {
    const shares = catchShares();
    const { dialog, user, api } = await openPurchase();
    expect(await dialog.findByText("Purchase-bill-PUR-26-27-00001.pdf")).toBeVisible();
    expect(dialog.getByText("Sample Distributors")).toBeVisible();
    expect(dialog.getByText("+91 98000 00001")).toBeVisible();
    expect(api.to("GET /suppliers/supplier-1")).toHaveLength(1);
    expect(dialog.getByText(/^Dear/).textContent).toBe(
      "Dear Sample Distributors,\n\nPlease find the purchase bill PUR/26-27/00001 (your invoice AB/1207) from First Shop.\n\nThank you.",
    );
    await user.click(dialog.getByRole("button", { name: SHARE }));
    await waitFor(() => expect(shares).toHaveLength(1));
    const texts = await pdfTexts(shares[0]!.files![0]!);
    expect(texts).toEqual(expect.arrayContaining(["AB/1207", "First Shop", "760.00", "91.20", "851.00"]));
  });

  it.each([
    [null, /has no mobile number/],
    ["07926580000", /not one that WhatsApp can use/],
  ])("leads to the supplier if the number is %s", async (phone, message) => {
    const { dialog } = await openPurchase({ "GET /suppliers/:id": () => ok({ ...supplier, phone }) });
    expect(await dialog.findByText(message)).toBeVisible();
    expect(dialog.getByRole("link", { name: "Update the supplier" })).toHaveAttribute(
      "href",
      "/suppliers/supplier-1/edit",
    );
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeDisabled();
  });

  it("is not offered to staff, who may not see the amounts", async () => {
    await openAs(permissionsOf("STAFF"), "/purchase-bills", {
      ...purchaseRoutes,
      "GET /purchase-bills": () => page([withoutAmounts(confirmedBill)]),
    });
    expect(await screen.findByRole("button", { name: /^Actions for/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: SHARE_BILL })).toBeNull();
  });

  it("is not offered for a draft", async () => {
    await openAs(undefined, "/purchase-bills", { ...purchaseRoutes, "GET /purchase-bills": () => page([draftBill]) });
    expect(await screen.findByRole("button", { name: /^Actions for/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /on WhatsApp/ })).toBeNull();
  });

  it("shares nothing that the API refuses", async () => {
    const { dialog } = await openPurchase({
      "GET /purchase-bills/:id": () => fail(404, "PURCHASE_NOT_FOUND", "Purchase bill not found"),
    });
    expect(await dialog.findByText("Purchase bill not found")).toBeVisible();
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeDisabled();
  });
});

describe("sharing the GST summary", () => {
  const PATH = "/gst-summary?dateFrom=2026-12-01&dateTo=2026-12-31";
  const routes = { ...documentRoutes, "GET /expenses": () => page([]) };
  const open = async (permissions?: readonly string[]) => {
    const opened = await openAs(permissions, PATH, routes);
    await opened.user.click(await screen.findByRole("button", { name: "WhatsApp" }));
    return { ...opened, dialog: within(await screen.findByRole("dialog")) };
  };

  it("needs a number only to open the chat, and shares exactly the file that is downloaded", async () => {
    const files = catchDownloads();
    const shares = catchShares();
    const { dialog, user } = await open();
    expect(dialog.getByText("gst-summary-2026-12-01-to-2026-12-31.csv")).toBeVisible();
    expect(dialog.getByRole("button", { name: SHARE })).toBeEnabled();
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeDisabled();
    const phone = dialog.getByRole("textbox", { name: "Mobile number" });
    await user.type(phone, "12345");
    expect(dialog.getByText(/Enter an Indian mobile number/)).toBeVisible();
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeDisabled();
    await user.clear(phone);
    await user.type(phone, "98000 00005");
    expect(dialog.getByRole("button", { name: DOWNLOAD })).toBeEnabled();
    await user.clear(phone);
    await user.type(dialog.getByRole("textbox", { name: "Recipient name" }), "Example CA");
    await user.click(dialog.getByRole("button", { name: SHARE }));
    await waitFor(() => expect(shares).toHaveLength(1));
    const from = "1 Dec 2026 to 31 Dec 2026";
    expect(shares[0]?.text).toBe(
      `Dear Example CA,\n\nPlease find the GST summary of First Shop for ${from}.\n\nThank you.`,
    );
    await user.click(dialog.getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "Download CSV" }));
    const bytes = await readBytes(shares[0]!.files![0]!);
    // With the mark for Excel, which the download has too.
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toBe(await files[0]?.text);
  });

  it("opens the chat with the number that was entered", async () => {
    const files = catchDownloads();
    const links = catchLinks();
    const { dialog, user } = await open();
    await user.type(dialog.getByRole("textbox", { name: "Mobile number" }), "+971501234567");
    await user.click(dialog.getByRole("button", { name: DOWNLOAD }));
    expect(links[0]?.pathname).toBe("/971501234567");
    expect(links[0]?.searchParams.get("text")).toMatch(/^Dear Sir\/Madam,/);
    expect(files).toHaveLength(1);
  });

  it("tells the recipient what the role of the user leaves out", async () => {
    const { dialog } = await open(["reports:view-financial", "sales:view", "purchases:view", "inventory:view-cost"]);
    expect(dialog.getByText(/^Dear/)).toHaveTextContent(
      "It does not include credit notes, purchase returns and expenses.",
    );
  });
});
