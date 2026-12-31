import { useQuery } from "@tanstack/react-query";
import * as z from "zod";

const schema = z.object({ email: z.string().trim(), whatsapp: z.string().trim() });

/**
 * Whom to ask for help. The web server of an installation answers this, so that no name or number is part of the
 * application. Without an answer the page shows no contact.
 */
export function useSupportContact() {
  return useQuery({
    queryKey: ["support-contact"],
    queryFn: async () => schema.parse(await (await fetch("/support.json")).json()),
    retry: false,
    staleTime: Infinity,
  }).data;
}
