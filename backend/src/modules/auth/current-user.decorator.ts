import { createParamDecorator } from "@nestjs/common";
import { requireUser } from "../../common/context/request-context.ts";

/** The signed-in user, as a handler parameter. */
export const CurrentUser = createParamDecorator(() => requireUser());
