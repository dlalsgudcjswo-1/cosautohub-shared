import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../env";
import { prisma } from "../prisma";

export type AuthedUser = {
  id: string;
  email: string;
  name?: string;
  onboardingComplete: boolean;
};

export type AuthRequest = Request & { user?: AuthedUser };

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";

  if (!token) {
    return res.status(401).json({ error: "Missing Bearer token" });
  }

  try {
    const payload = jwt.verify(token, config.authSecret) as { userId?: string };
    if (!payload.userId) {
      return res.status(401).json({ error: "Invalid token payload" });
    }

    const user = await prisma.user.findUnique({ where: { id: payload.userId } });
    if (!user) {
      return res.status(401).json({ error: "User not found" });
    }

    req.user = {
      id: user.id,
      email: user.email,
      name: user.name ?? undefined,
      onboardingComplete: user.onboardingComplete,
    };

    return next();
  } catch {
    return res.status(401).json({ error: "Invalid token" });
  }
}
