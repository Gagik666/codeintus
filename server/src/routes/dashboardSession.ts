import type { Request, Response } from "express";
import type { UiOriginPolicy } from "../utils/security/uiOriginPolicy";
import type { LocalApiSecurityConfig } from "../skills/localApiSecurity";

export function dashboardSession(originPolicy: UiOriginPolicy, securityConfig: LocalApiSecurityConfig) {
  // Strict explicit-origin UI session capability bootstrap using existing localApiSecurity token
  return (req: Request, res: Response) => {
    res.setHeader("Vary", "Origin");
    if (!originPolicy.validateLaunchOriginHeaders(req).allowed) {
      res.sendStatus(403);
      return;
    }
    const sessionCheck = originPolicy.validateSessionBootstrap(req);
    if (!sessionCheck.allowed) {
      res.status(403).json({
        error: {
          code: "ACCESS_DENIED",
          message: sessionCheck.reason ?? "Unauthorized origin for CodeIntus session bootstrap.",
        },
      });
      return;
    }

    if (Date.now() > securityConfig.expiresAtMs) {
      res.status(401).json({
        error: {
          code: "UNAUTHORIZED",
          message: "Local CodeIntus runtime credential has expired.",
        },
      });
      return;
    }

    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.json({
      token: securityConfig.token,
      expiresAtMs: securityConfig.expiresAtMs,
    });
  };
}
