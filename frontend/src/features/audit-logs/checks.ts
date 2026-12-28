import * as z from "zod";
import { formatTimestamp } from "@/lib/format";

const uuid = z.uuid();

/** The same IDs as the API accepts. */
export const isId = (value: string) => uuid.safeParse(value).success;

/** A time that cannot be read is shown as that. Formatting it would fail the whole page. */
export const formatWhen = (value: string) =>
  Number.isNaN(Date.parse(value)) ? "Unknown time" : formatTimestamp(value);
