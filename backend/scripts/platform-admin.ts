// Creates or recovers an administrator of the platform. Prints a link once, and stores only its hash.
// Run with one of these, on the server:
//   npm run platform:bootstrap-admin -- --site <address> --email <email> --name <name> --operator <who runs this>
//   npm run platform:recover-admin -- --site <address> --email <email> --operator <who> --reason <why>
//   npm run platform:recover-admin -- --new --name <name> --site ...   one more administrator
//   npm run platform:recover-admin -- --cancel-pending --email ...     close an account that nobody set up
import { parseArgs } from "node:util";
import { isEmail } from "class-validator";
import {
  type SetupLink,
  SetupRefused,
  cancelPendingAdministrator,
  createFirstAdministrator,
  replaceAdministrator,
  resetAdministrator,
} from "../src/modules/platform/platform-setup.ts";
import { assertPlatformRole, createPlatformClient } from "../src/modules/platform/platform-database.ts";

const text = { type: "string" } as const;
const flag = { type: "boolean", default: false } as const;
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { site: text, email: text, name: text, operator: text, reason: text, new: flag, "cancel-pending": flag },
});

/** One line, so that no value can pretend to be another part of the audit log. */
function required(name: "site" | "email" | "name" | "operator" | "reason", max = 200): string {
  const value = values[name]?.trim() ?? "";
  if (!value) throw new SetupRefused(`--${name} is required`);
  if (value.length > max || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) {
    throw new SetupRefused(`--${name} must be one line of at most ${max} characters`);
  }
  return value;
}

function email(): string {
  const value = required("email", 254).toLowerCase();
  if (!isEmail(value)) throw new SetupRefused("--email must be an email address");
  return value;
}

/** Where the application is opened, for the link. */
function site(): string {
  const value = required("site");
  const { protocol, hostname, origin } = URL.canParse(value)
    ? new URL(value)
    : { protocol: "", hostname: "", origin: "" };
  if (protocol !== "https:" && !(protocol === "http:" && hostname === "localhost")) {
    throw new SetupRefused("--site must be the https address of the application, such as https://shop.example.com");
  }
  return origin;
}

const connectionString = process.env.PLATFORM_DATABASE_URL;
let client: ReturnType<typeof createPlatformClient> | undefined;
try {
  if (!connectionString) throw new SetupRefused("PLATFORM_DATABASE_URL is not set, so there is no platform here");
  const operator = required("operator");
  const isBootstrap = positionals[0] === "bootstrap";
  const isCancel = values["cancel-pending"];
  if (isBootstrap && (isCancel || values.new)) {
    throw new SetupRefused("--new and --cancel-pending belong to platform:recover-admin");
  }
  // A link in a file or a log could be used by whoever reads it.
  if (!isCancel && !process.stdout.isTTY) throw new SetupRefused("Run this in a terminal. The link must not be saved");

  const run = async (platform: NonNullable<typeof client>): Promise<SetupLink | undefined> => {
    if (isBootstrap) {
      return createFirstAdministrator(platform, { email: email(), name: required("name"), operator });
    }
    const reason = required("reason", 500);
    if (isCancel) return void (await cancelPendingAdministrator(platform, { email: email(), operator, reason }));
    if (values.new) return replaceAdministrator(platform, { email: email(), name: required("name"), operator, reason });
    return resetAdministrator(platform, { email: email(), operator, reason });
  };

  const address = isCancel ? "" : site();
  client = createPlatformClient(connectionString);
  await assertPlatformRole(client);
  const link = await run(client);
  console.log(
    link
      ? `\nOnly ${link.name} (${link.email}) may open this link. It works once, for 30 minutes:\n\n  ${address}/platform/setup#${link.token}\n`
      : "The account is closed, and its link no longer works.",
  );
} catch (error) {
  // Not the stack of a refusal, which is an answer and no fault.
  console.error(error instanceof SetupRefused ? `Refused: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await client?.$disconnect();
}
