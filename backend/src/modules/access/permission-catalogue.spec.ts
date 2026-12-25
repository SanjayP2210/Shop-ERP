import { describe, expect, it } from "@jest/globals";
import {
  DEFAULT_ROLES,
  OWNERSHIP_PERMISSIONS,
  PERMISSIONS,
  type PermissionCode,
  effectivePermissions,
} from "./permission-catalogue.ts";

const codes = Object.keys(PERMISSIONS) as PermissionCode[];
const { BUSINESS_OWNER, BUSINESS_ADMIN, STAFF } = DEFAULT_ROLES;

describe("permission catalogue", () => {
  it("has well-formed codes that fit the column, each with a description", () => {
    const wellFormed = /^[a-z]+(-[a-z]+)*:[a-z]+(-[a-z]+)*$/;
    expect(codes.filter((code) => !wellFormed.test(code) || code.length > 100 || !PERMISSIONS[code])).toEqual([]);
  });

  it("has no permission to delete anything but drafts", () => {
    expect(codes.filter((code) => /delete|remove|purge/.test(code) && !code.endsWith(":delete-draft"))).toEqual([]);
  });
});

describe("default roles", () => {
  it("give the owner everything", () => {
    expect(BUSINESS_OWNER.permissions).toEqual(codes);
  });

  it("give the admin everything except ownership", () => {
    expect(codes.filter((code) => !BUSINESS_ADMIN.permissions.includes(code))).toEqual([
      "ownership:transfer",
      "ownership:manage-owners",
      "ownership:manage-settings",
      "ownership:backdate",
      "business:deactivate",
    ]);
  });

  it("give staff each permission once, and none of ownership", () => {
    expect(new Set(STAFF.permissions).size).toBe(STAFF.permissions.length);
    expect(STAFF.permissions.filter((code) => OWNERSHIP_PERMISSIONS.includes(code))).toEqual([]);
  });

  it("let staff take a sale up to its confirmation, and leave the rest to owner and admin", () => {
    expect(codes.filter((code) => code.startsWith("sales:") && !STAFF.permissions.includes(code))).toEqual([
      "sales:delete-draft",
      "sales:cancel",
      "sales:authorize-discount",
    ]);
  });
});

describe("effectivePermissions", () => {
  const assigned = ["ownership:transfer", "sales:view", "custom:permission"];

  it("keeps what is assigned to the owner, and adds nothing", () => {
    expect(effectivePermissions("BUSINESS_OWNER", assigned)).toEqual(assigned);
    expect(effectivePermissions("BUSINESS_OWNER", [])).toEqual([]);
  });

  it.each(["BUSINESS_ADMIN", "STAFF", "ACCOUNTANT", "business_owner"])("ignores ownership for %s", (role) => {
    expect(effectivePermissions(role, assigned)).toEqual(["sales:view", "custom:permission"]);
    expect(effectivePermissions(role, OWNERSHIP_PERMISSIONS)).toEqual([]);
  });
});
