import fs from "fs";
import path from "path";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import type { NextFunction, Request, Response } from "express";
import { ROOT } from "../config.js";

function loadFirebaseProjectId(): string {
  const cfgPath = path.join(ROOT, "firebase-applet-config.json");
  if (!fs.existsSync(cfgPath)) {
    throw new Error("firebase-applet-config.json is missing.");
  }
  const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf-8")) as { projectId?: string };
  if (!parsed.projectId || parsed.projectId === "remixed-project-id") {
    throw new Error("Firebase is not provisioned yet (missing projectId).");
  }
  return parsed.projectId;
}

function getAdminAuth() {
  const projectId = loadFirebaseProjectId();
  const app = getApps().length > 0 ? getApp() : initializeApp({ projectId });
  return getAuth(app);
}

export interface AuthedRequest extends Request {
  uid?: string;
  userEmail?: string;
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization || "";
    const match = /^Bearer\s+(.+)$/i.exec(authHeader);
    if (!match) {
      return res.status(401).json({ error: "Authentication required. Please sign in." });
    }
    const token = match[1].trim();
    const decoded = await getAdminAuth().verifyIdToken(token);
    if (!decoded.uid) {
      return res.status(401).json({ error: "Invalid authentication token." });
    }
    req.uid = decoded.uid;
    req.userEmail = decoded.email;
    next();
  } catch (err) {
    return res.status(401).json({
      error: err instanceof Error ? `Authentication failed: ${err.message}` : "Unauthorized",
    });
  }
}
