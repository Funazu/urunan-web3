import "reflect-metadata";
import type { IncomingMessage, ServerResponse } from "http";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../src/app.module";

type ExpressApp = (req: IncomingMessage, res: ServerResponse) => void;

let appPromise: Promise<ExpressApp> | null = null;

async function createApp(): Promise<ExpressApp> {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn"] });
  app.enableCors();
  await app.init();
  return app.getHttpAdapter().getInstance() as ExpressApp;
}

/// Vercel rewrites every path to /api?__path=/original so the handler works
/// whether the platform forwards the original URL or the destination URL.
function restorePath(req: IncomingMessage) {
  const raw = req.url ?? "/";
  const qIndex = raw.indexOf("?");
  const search = qIndex === -1 ? "" : raw.slice(qIndex + 1);
  const params = new URLSearchParams(search);
  const original = params.get("__path");
  if (original === null) return;
  params.delete("__path");
  const qs = params.toString();
  req.url = `/${original.replace(/^\/+/, "")}${qs ? `?${qs}` : ""}`;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  restorePath(req);
  if (!appPromise) appPromise = createApp();
  try {
    const app = await appPromise;
    app(req, res);
  } catch (err) {
    appPromise = null;
    res.statusCode = 500;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  }
}
