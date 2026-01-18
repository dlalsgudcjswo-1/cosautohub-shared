import type { NextFunction, Request, Response } from "express";
import { config } from "../env";

export function requireAdminToken(req: Request, res: Response, next: NextFunction) {
  const token = String(req.headers["x-admin-token"] || "").trim();
  if (!token || token !== config.adminToken) {
    return res.status(403).json({ error: "Forbidden: missing or invalid x-admin-token" });
  }
  return next();
}
