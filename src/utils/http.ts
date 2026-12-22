import type { NextFunction, Request, RequestHandler, Response } from "express";

/** Forwards rejected promises to the error middleware. */
export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

/** Standard success envelope: { success, message?, data } */
export function ok(res: Response, data: unknown = null, message?: string, status = 200) {
  res.status(status).json({ success: true, ...(message ? { message } : {}), data });
}

export const param = (req: Request, name: string) => String(req.params[name] ?? "");
