import express from "express";
import path from "node:path";
import { dashboardSession } from "./routes/dashboardSession";
import { socialRoute } from "./routes/social";
import { initializeLocalApiSecurity } from "./skills/localApiSecurity";
import { createUiOriginPolicy } from "./utils/security/uiOriginPolicy";

// Deliberately mount only the dashboard session and the public checker.
// No project lifecycle, runtime locator, file access or WebSocket endpoints.
const app = express();
const port = Number(process.env.PORT || 3333);
const security = initializeLocalApiSecurity({ port, writeRuntimeFile: false });
const policy = createUiOriginPolicy({ port });
const root = path.resolve(__dirname, "../../client/dist");
app.get("/api/editor/session", dashboardSession(policy, security));
app.post("/api/social", express.json(), socialRoute(policy, security));
app.get("/", (_req, res) => res.redirect("/social-preview/standalone"));
app.get(["/social-preview", "/social-preview/standalone"], (_req, res) =>
  res.sendFile("index.html", { root }),
);
app.use("/assets", express.static(path.join(root, "assets")));
const server = app.listen(port, "127.0.0.1", () =>
  console.log(`ready on http://localhost:${port}/social-preview/standalone`),
);

if (process.send) {
  const stop = () => server.close(() => process.exit(0));
  process.on("disconnect", stop);
  process.on("message", message => { if (message === "shutdown") stop(); });
}
