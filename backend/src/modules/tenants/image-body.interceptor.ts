import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from "@nestjs/common";
import { type Request, type Response, raw } from "express";
import { promisify } from "node:util";
import { QR_IMAGE_MAX_BYTES, QR_IMAGE_TYPES } from "./qr-image.ts";

const read = promisify<Request, Response>(raw({ type: [...QR_IMAGE_TYPES], limit: QR_IMAGE_MAX_BYTES }));

/**
 * Reads an uploaded image into the body, for the one route that takes one. As an interceptor it runs after the guards,
 * so that nothing is read from users who may not upload.
 */
@Injectable()
export class ImageBodyInterceptor implements NestInterceptor {
  async intercept(context: ExecutionContext, next: CallHandler) {
    const http = context.switchToHttp();
    await read(http.getRequest<Request>(), http.getResponse<Response>());
    return next.handle();
  }
}
