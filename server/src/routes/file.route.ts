import { Router } from "express";
import fs from "node:fs";
import path from "node:path";

const router = Router();

// ─── Helpers ─────────────────────────────────────────────────────────────────

const resolveAndGuard = (
  targetDir: string,
  filePath: string,
): { absolute: string } | { error: string; status: number } => {
  if (typeof filePath !== "string" || !filePath || filePath.includes("\0")) {
    return { error: "path query param is required", status: 400 };
  }
  const root = path.resolve(targetDir);
  const absolute = path.resolve(root, filePath);
  const outside = (base: string, target: string) => {
    const rel = path.relative(base, target);
    return path.isAbsolute(rel) || rel === ".." || rel.startsWith(".." + path.sep);
  };
  const denied = { error: "Access denied", status: 403 };
  if (outside(root, absolute)) return denied;
  if (process.platform === "win32" && path.relative(root, absolute).includes(":")) return denied;
  try {
    // Resolve both paths so a symlinked checkout works, but an external
    // symlink, junction or different Windows drive cannot escape the root.
    const canonical = fs.realpathSync.native(absolute);
    if (outside(fs.realpathSync.native(root), canonical)) return denied;
    return { absolute: canonical };
  } catch {
    return { error: "File not found", status: 404 };
  }
};

// ─── GET /api/file — JSON {path, content} ────────────────────────────────────

router.get("/", (req, res) => {
  const targetDir = process.env.WORKING_DIR || process.cwd();
  const filePath = req.query.path as string;

  const result = resolveAndGuard(targetDir, filePath);
  if ("error" in result) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  try {
    const content = fs.readFileSync(result.absolute, "utf-8");
    res.json({ path: filePath, content });
  } catch {
    res.status(500).json({ error: "Failed to read file" });
  }
});

// ─── GET /api/file/raw — raw bytes with correct Content-Type ─────────────────

router.get("/raw", (req, res) => {
  const targetDir = process.env.WORKING_DIR || process.cwd();
  const filePath = req.query.path as string;

  const result = resolveAndGuard(targetDir, filePath);
  if ("error" in result) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  // sendFile requires an absolute path and handles Content-Type automatically
  res.sendFile(result.absolute, (err) => {
    if (err) {
      res.status(500).json({ error: "Failed to send file" });
    }
  });
});

export default router;
