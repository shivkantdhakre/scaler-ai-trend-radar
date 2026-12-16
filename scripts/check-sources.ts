import { readFileSync } from "node:fs";
import path from "node:path";
import type { SourceConfig } from "../lib/types.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const sources = JSON.parse(readFileSync(path.join(REPO_ROOT, "config/sources.json"), "utf8")) as SourceConfig[];

async function checkSource(src: SourceConfig) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const resp = await fetch(src.url, {
      method: "GET",
      headers: {
        "User-Agent": "ScalerAITrendRadar-HealthCheck/1.0",
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
      },
      signal: controller.signal,
    });
    const text = await resp.text();
    const isXml = /<(?:rss|feed|rdf:RDF)\b/i.test(text.slice(0, 600));
    const ms = Date.now() - started;
    console.log(
      `${src.id.padEnd(18)} | HTTP ${resp.status} | xml=${String(isXml).padEnd(5)} | bytes=${String(text.length).padStart(7)} | ${ms}ms | ${src.url}`
    );
    return resp.ok && isXml;
  } catch (err) {
    const ms = Date.now() - started;
    console.log(
      `${src.id.padEnd(18)} | ERROR    | xml=false | bytes=      0 | ${ms}ms | ${err instanceof Error ? err.message : String(err)}`
    );
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  console.log("Checking configured RSS/Atom sources...");
  let okCount = 0;
  for (const src of sources) {
    if (!src.enabled) {
      console.log(`${src.id.padEnd(18)} | DISABLED`);
      continue;
    }
    const ok = await checkSource(src);
    if (ok) okCount += 1;
  }
  console.log(`Health check summary: ${okCount}/${sources.filter((s) => s.enabled).length} enabled feeds returned valid RSS/Atom XML.`);
}

main();
