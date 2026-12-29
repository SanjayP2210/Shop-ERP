import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { fail, ok } from "./support/api";
import { bankDetails, businessRoutes, profile, readImagesAs } from "./support/business";
import { openAs } from "./support/render-app";

const EDIT = "/business-profile/bank-details";
const image = (type: string, size = 10) => new File([new Uint8Array(size)], "qr", { type });
const input = () => screen.findByLabelText("Image of the payment QR code");

beforeEach(() => void readImagesAs(() => Promise.resolve({ width: 300, height: 300 })));

describe("bank details of the business", () => {
  it("are shown in the profile with the owner, and only the end of the account number to viewers", async () => {
    const masked = bankDetails({ accountNumber: undefined });
    await openAs(["business:view"], "/business-profile", {
      ...businessRoutes,
      "GET /business": () =>
        ok(profile({ ownerName: "Asha Rao", pan: "ABCDE1234F", drugLicenceNumbers: "20B-1,21B-1" })),
      "GET /business/bank-details": () => ok(masked),
    });
    expect(await screen.findByText("•••• 9012")).toBeInTheDocument();
    for (const text of ["Asha Rao", "ABCDE1234F", "20B-1, 21B-1", "EXAM0123456"]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.queryByRole("link", { name: "Edit bank details" })).not.toBeInTheDocument();
  });

  it("are saved after a review, and only as far as they changed", async () => {
    const { user, api, location } = await openAs(undefined, EDIT, {
      ...businessRoutes,
      "PATCH /business/bank-details": () => ok(bankDetails(), { message: "Bank details updated" }),
    });
    const number = await screen.findByLabelText("Account number");
    await user.clear(number);
    await user.type(number, "12 34");
    await user.clear(screen.getByLabelText("IFSC code"));
    await user.type(screen.getByLabelText("IFSC code"), "exam0999999");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    expect(await screen.findByText("Enter 6 to 18 digits, without spaces")).toBeInTheDocument();
    await user.clear(number);
    await user.type(number, "999988887777");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Save these changes?" });
    expect(dialog).toHaveTextContent("Was: 123456789012New: 999988887777");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(location()).toBe("/business-profile"));
    expect(api.to("PATCH /business/bank-details")[0]?.body).toEqual({
      accountNumber: "999988887777",
      ifsc: "EXAM0999999",
    });
  });

  /** An API that remembers the image. */
  const withImage = (hasQrImage: boolean) => ({
    ...businessRoutes,
    "GET /business/bank-details": () => ok(bankDetails({ hasQrImage })),
    "GET /business/bank-details/qr-image": () => ok({ type: "image/png", content: "iVBORw0KGgo=" }),
    "PUT /business/bank-details/qr-image": () => {
      hasQrImage = true;
      return ok(bankDetails({ hasQrImage }), { message: "Payment QR code saved" });
    },
    "DELETE /business/bank-details/qr-image": () => {
      hasQrImage = false;
      return ok(bankDetails({ hasQrImage }), { message: "Payment QR code removed" });
    },
  });
  const PUT = "PUT /business/bank-details/qr-image";
  const NEW = { name: "New payment QR code" };
  const SAVED = { name: "Payment QR code of the business" };

  it("show a chosen QR code first, and save it when asked", async () => {
    const { user, api } = await openAs(undefined, EDIT, withImage(false));
    await user.upload(await input(), image("image/png"));
    expect(await screen.findByRole("img", NEW)).toHaveAttribute(
      "src",
      expect.stringMatching(/^data:image\/png;base64,/),
    );
    expect(screen.getByText(/Not saved yet/)).toBeInTheDocument();
    expect(api.to(PUT)).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Save image" }));
    expect(await screen.findByRole("img", SAVED)).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgo=");
    expect(screen.queryByRole("img", NEW)).not.toBeInTheDocument();
    expect(api.to(PUT)[0]?.headers.get("Content-Type")).toBe("image/png");
  });

  it("replace, discard and remove a QR code", async () => {
    const { user, api } = await openAs(undefined, EDIT, withImage(true));
    await screen.findByRole("img", SAVED);
    await user.upload(await input(), image("image/jpeg"));
    await screen.findByRole("img", NEW);
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByRole("img", SAVED)).toBeInTheDocument();
    expect(api.to(PUT)).toEqual([]);

    await user.upload(await input(), image("image/jpeg"));
    await user.click(await screen.findByRole("button", { name: "Save image" }));
    await screen.findByRole("img", SAVED);
    expect(api.to(PUT)[0]?.headers.get("Content-Type")).toBe("image/jpeg");

    await user.click(screen.getByRole("button", { name: "Remove image" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove image" }));
    await waitFor(() => expect(screen.queryByRole("img")).not.toBeInTheDocument());
    expect(api.to("DELETE /business/bank-details/qr-image")).toHaveLength(1);
  });

  it("refuse a file that is too large, empty or no image", async () => {
    const refused = "Choose a PNG or JPEG image of at most 512 KB.";
    const { user } = await openAs(undefined, EDIT, withImage(false));
    for (const size of [512 * 1024 + 1, 0]) {
      await user.upload(await input(), image("image/png", size));
      expect(await screen.findByText(refused)).toBeInTheDocument();
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
    }
    await user.upload(await input(), image("image/png"));
    await screen.findByRole("img", NEW);
    expect(screen.queryByText(refused)).not.toBeInTheDocument();
  });

  it("refuse an image that is damaged or has too many pixels, before it can be saved", async () => {
    const { user } = await openAs(undefined, EDIT, withImage(false));
    readImagesAs(() => Promise.reject(new DOMException("The source image could not be decoded.")));
    await user.upload(await input(), image("image/png"));
    expect(await screen.findByText(/damaged or incomplete/)).toBeInTheDocument();
    for (const [width, height] of [
      [4001, 10],
      [2500, 2001],
    ] as const) {
      readImagesAs(() => Promise.resolve({ width, height }));
      await user.upload(await input(), image("image/png"));
      expect(await screen.findByText(/too many pixels/)).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Save image" })).not.toBeInTheDocument();
  });

  it("show the image that was chosen last, whichever is read first", async () => {
    const { user } = await openAs(undefined, EDIT, withImage(false));
    let finish: (size: { width: number; height: number }) => void = () => undefined;
    readImagesAs(() => new Promise((resolve) => (finish = resolve)));
    await user.upload(await input(), image("image/png"));
    readImagesAs(() => Promise.resolve({ width: 300, height: 300 }));
    await user.upload(await input(), image("image/jpeg"));
    await screen.findByRole("img", NEW);
    finish({ width: 5000, height: 5000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(/too many pixels/)).not.toBeInTheDocument();
    expect(screen.getByRole("img", NEW)).toHaveAttribute("src", expect.stringMatching(/^data:image\/jpeg/));
  });

  it("ask before a chosen QR code is lost", async () => {
    const { user, location } = await openAs(undefined, EDIT, withImage(false));
    await user.upload(await input(), image("image/png"));
    await screen.findByRole("img", NEW);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const question = { name: "Discard unsaved changes?" };
    await user.click(
      within(await screen.findByRole("alertdialog", question)).getByRole("button", { name: "Keep editing" }),
    );
    expect(location()).toBe(EDIT);
    expect(screen.getByRole("img", NEW)).toBeInTheDocument();
    // Without an unsaved image there is nothing to ask.
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(location()).toBe("/business-profile"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("keep the page open while a QR code is not saved", async () => {
    const { user, location } = await openAs(undefined, EDIT, withImage(false));
    await user.upload(await input(), image("image/png"));
    await screen.findByRole("img", NEW);
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    expect(await screen.findByText("Save or discard the new QR code first.")).toBeInTheDocument();
    expect(location()).toBe(EDIT);
  });

  it("show why the API refused a QR code", async () => {
    const { user } = await openAs(undefined, EDIT, {
      ...withImage(false),
      [PUT]: () => fail(400, "IMAGE_NOT_VALID", "Upload the QR code as a PNG or JPEG image of at most 512 KB"),
    });
    await user.upload(await input(), image("image/png"));
    await user.click(await screen.findByRole("button", { name: "Save image" }));
    expect(await screen.findByText(/^Upload the QR code as a PNG or JPEG/)).toBeInTheDocument();
    expect(screen.getByRole("img", NEW)).toBeInTheDocument();
  });

  it("are closed without the permission to change the business", async () => {
    await openAs(["business:view"], EDIT, businessRoutes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
  });
});
