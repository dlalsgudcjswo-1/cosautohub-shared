import express from "express";
import cors from "cors";
import morgan from "morgan";
import { config } from "./env";
import authRoutes from "./routes/auth";
import profileRoutes from "./routes/profile";
import feedRoutes from "./routes/feed";
import contentsRoutes from "./routes/contents";
import trendsRoutes from "./routes/trends";
import influencersRoutes from "./routes/influencers";
import globalRoutes from "./routes/global";
import adminRoutes from "./routes/admin";
import collectionsRoutes from "./routes/collections";
import collectRoutes from "./routes/collect";
import runsRoutes from "./routes/runs";
import insightsRoutes from "./routes/insights";
import searchRoutes from "./routes/search";
import itemsRoutes from "./routes/items";
import detailRoutes from "./routes/detail";
import promoRoutes from "./routes/promo";
import homeRoutes from "./routes/home";
import salesRoutes from "./routes/sales";
import { startScheduler } from "./services/scheduler";

const app = express();

// ---- CORS: allow multiple origins (supports www) ----
const WEB_ORIGINS_RAW = (process.env.WEB_ORIGINS || process.env.WEB_ORIGIN || "").toString();
const WEB_ORIGINS = WEB_ORIGINS_RAW.split(",").map(s => s.trim()).filter(Boolean);
const DEFAULT_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];
const ALLOWED_ORIGINS = new Set([...DEFAULT_ORIGINS, ...WEB_ORIGINS]);

const corsOptions = {
  origin: (origin: string | undefined, cb: (err: any, allow?: boolean) => void) => {
    // non-browser clients (curl, server-to-server) often have no Origin
    if (!origin) return cb(null, true);
    if (ALLOWED_ORIGINS.has(origin)) return cb(null, true);
    return cb(new Error(`CORS blocked for origin=${origin}`));
  },
  credentials: true,
};

app.use(cors(corsOptions));

// -----------------------------------------------------

// Item analysis can include base64-encoded images (in JSON). Keep a safe upper bound.
// NOTE: This is an MVP setting; production should use signed upload URLs or multipart.
app.use(express.json({ limit: "25mb" }));
app.use(morgan("dev"));

// Convenience root endpoints (avoid confusing 404s in local dev logs)
app.get("/", (req, res) => {
  return res.json({ ok: true, service: "beautydata-api" });
});

// Some browsers may probe for a service worker on the API origin; return no-content instead of 404 noise.
app.get("/sw.js", (req, res) => {
  return res.status(204).end();
});

app.get("/health", (req, res) => {
  return res.json({ ok: true });
});

app.use("/api/auth", authRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/feed", feedRoutes);
app.use("/api/contents", contentsRoutes);
app.use("/api/trends", trendsRoutes);
app.use("/api/influencers", influencersRoutes);
app.use("/api/global", globalRoutes);
app.use("/api/collect", collectRoutes);
app.use("/api/collections", collectionsRoutes);
app.use("/api/runs", runsRoutes);
app.use("/api/insights", insightsRoutes);
app.use("/api/search", searchRoutes);
app.use("/api/items", itemsRoutes);
app.use("/api/detail", detailRoutes);
app.use("/api/promo", promoRoutes);
app.use("/api/home", homeRoutes);
app.use("/api/sales", salesRoutes);
app.use("/api/admin", adminRoutes);

app.use((err: any, req: any, res: any, next: any) => {
  console.error("[api] unhandled error", err);
  return res.status(500).json({ error: "Internal Server Error" });
});

app.listen(config.port, () => {
  console.log(`[api] listening on http://localhost:${config.port}`);
  startScheduler();
});
