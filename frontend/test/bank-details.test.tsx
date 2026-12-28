import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ok } from "./support/api";
import { bankDetails, businessRoutes, profile } from "./support/business";
import { openAs } from "./support/render-app";

const EDIT = "/business-profile/bank-details";
const image = (type: string, size = 10) => new File([new Uint8Array(size)], "qr", { type });
const input = () => screen.findByLabelText("Image of the payment QR code");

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
    await user.clear(screen.getByLabelText("IFSC"));
    await user.type(screen.getByLabelText("IFSC"), "exam0999999");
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

  it("take a QR code as an image, and nothing else", async () => {
    let hasQrImage = false;
    const { user, api } = await openAs(undefined, EDIT, {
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
    await user.upload(await input(), image("image/png", 512 * 1024 + 1));
    expect(await screen.findByText("Choose a PNG or JPEG image of at most 512 KB.")).toBeInTheDocument();
    expect(api.calls.filter(({ method }) => method === "PUT")).toEqual([]);

    await user.upload(await input(), image("image/png"));
    expect(await screen.findByRole("img", { name: "Payment QR code of the business" })).toHaveAttribute(
      "src",
      "data:image/png;base64,iVBORw0KGgo=",
    );
    const [request] = api.to("PUT /business/bank-details/qr-image");
    expect(request?.headers.get("Content-Type")).toBe("image/png");

    await user.click(screen.getByRole("button", { name: "Remove image" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove image" }));
    await waitFor(() => expect(screen.queryByRole("img")).not.toBeInTheDocument());
    expect(api.to("DELETE /business/bank-details/qr-image")).toHaveLength(1);
  });

  it("are closed without the permission to change the business", async () => {
    await openAs(["business:view"], EDIT, businessRoutes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
  });
});
