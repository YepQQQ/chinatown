import express from "express";
import http from "http";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { Server } from "socket.io";
import { RoomStore } from "./roomStore.js";
import { registerSocketHandlers } from "./socketHandlers.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const SHARED_DIR = path.join(ROOT_DIR, "shared");

export function getLanUrls(port, interfaces = os.networkInterfaces()) {
  const candidates = [];
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (/^(utun|awdl|llw|bridge|lo|tun|tap|docker|veth)/i.test(name)) continue;
    for (const item of addresses || []) {
      if (item.family !== "IPv4" || item.internal || /^(198\.(18|19)|169\.254)\./.test(item.address)) continue;
      let priority = 3;
      if (name === "en0") priority = 0;
      else if (item.address.startsWith("192.168.")) priority = 1;
      else if (/^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(item.address)) priority = 2;
      candidates.push({ url: `http://${item.address}:${port}/`, priority });
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  return [...new Set(candidates.map(({ url }) => url))];
}

export function createAppServer({ port = Number(process.env.PORT) || 4288, host = "0.0.0.0", offlineGraceMs } = {}) {
  const app = express();
  app.set("trust proxy", 1);
  const server = http.createServer(app);
  const io = new Server(server);
  const store = new RoomStore();

  // Only expose client assets and shared pure-JS rules — never expose server/ or package.json.
  // Use ETag revalidation (maxAge: 0) so mobile Safari & desktop browsers pick up asset updates immediately.
  app.use(express.static(PUBLIC_DIR, { maxAge: 0, etag: true }));
  app.use("/shared", express.static(SHARED_DIR, { maxAge: 0, etag: true }));

  app.get("/api/network-info", (req, res) => {
    const actualPort = server.address()?.port ?? port;
    const lan = getLanUrls(actualPort);
    res.json({
      local: `http://127.0.0.1:${actualPort}/`,
      lan,
      preferredLan: lan[0] || null,
    });
  });

  app.get("/api/health", (req, res) => {
    res.json({
      ok: true,
      rooms: store.size,
      version: "1.0.0",
    });
  });

  registerSocketHandlers(io, store, { offlineGraceMs });

  const pruneTimer = setInterval(() => {
    store.pruneExpired();
  }, 10 * 60 * 1000);
  pruneTimer.unref?.();

  return {
    app,
    server,
    io,
    store,
    port,
    host,
    start() {
      return new Promise((resolve) => {
        server.listen(port, host, () => {
          const actualPort = server.address().port;
          console.log(`Chinatown server running at http://127.0.0.1:${actualPort}`);
          getLanUrls(actualPort).forEach((url) => console.log(`Phone on same Wi-Fi: ${url}`));
          resolve();
        });
      });
    },
    stop() {
      clearInterval(pruneTimer);
      io.close();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

const isPm2Main = Boolean(process.env.pm_exec_path) && path.resolve(process.env.pm_exec_path) === __filename;
const isDirectRun = (process.argv[1] && path.resolve(process.argv[1]) === __filename) || isPm2Main;
if (isDirectRun) {
  const instance = createAppServer();
  instance.start();
}
