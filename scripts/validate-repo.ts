import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

interface WorkflowNode {
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  onError?: string;
  parameters: Record<string, unknown>;
  credentials?: Record<string, { id: string; name: string }>;
}

interface WorkflowExport {
  name: string;
  nodes: WorkflowNode[];
  connections: Record<string, { main?: Array<Array<{ node: string; type: string; index: number }>> }>;
  settings: Record<string, unknown>;
}

function collectJsonFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectJsonFiles(full));
    } else if (entry.name.endsWith(".json")) {
      files.push(full);
    }
  }
  return files;
}

function validateWorkflow(relPath: string): string[] {
  const errors: string[] = [];
  const fullPath = path.join(REPO_ROOT, relPath);
  const wf = JSON.parse(readFileSync(fullPath, "utf8")) as WorkflowExport;

  if (!wf.name || !Array.isArray(wf.nodes) || !wf.connections || typeof wf.connections !== "object") {
    return [`${relPath}: missing top-level name, nodes, or connections`];
  }

  const nodeNames = new Set<string>();
  const nodeIds = new Set<string>();
  const nodeByName = new Map<string, WorkflowNode>();

  for (const node of wf.nodes) {
    if (!node.id || !node.name || !node.type) {
      errors.push(`${relPath}: node missing id/name/type`);
      continue;
    }
    if (nodeIds.has(node.id)) errors.push(`${relPath}: duplicate node id '${node.id}'`);
    if (nodeNames.has(node.name)) errors.push(`${relPath}: duplicate node name '${node.name}'`);
    nodeIds.add(node.id);
    nodeNames.add(node.name);
    nodeByName.set(node.name, node);

    // Check credentials contain placeholders only, not real secrets
    if (node.credentials) {
      for (const [credType, credObj] of Object.entries(node.credentials)) {
        if (!credObj.id || !credObj.id.startsWith("CONFIGURE_")) {
          errors.push(`${relPath}: node '${node.name}' credential '${credType}' id should be a CONFIGURE_* placeholder`);
        }
      }
    }

    // Disallow $env usage inside expressions/code
    const serializedParams = JSON.stringify(node.parameters ?? {});
    if (/\$env\b/.test(serializedParams)) {
      errors.push(`${relPath}: node '${node.name}' uses $env which throws in standard n8n sandbox`);
    }
  }

  // Track incoming connections per node + index for Merge validation
  const incomingCounts = new Map<string, Set<number>>();
  const hasIncoming = new Set<string>();

  for (const [srcName, outputs] of Object.entries(wf.connections)) {
    if (!nodeNames.has(srcName)) {
      errors.push(`${relPath}: connection source '${srcName}' does not match any node name`);
      continue;
    }
    const srcNode = nodeByName.get(srcName)!;
    const mainOutputs = outputs.main ?? [];

    if (srcNode.onError === "continueErrorOutput" && (!mainOutputs[1] || mainOutputs[1].length === 0)) {
      errors.push(`${relPath}: node '${srcName}' sets continueErrorOutput but main[1] is unwired`);
    }
    if (mainOutputs[1] && mainOutputs[1].length > 0 && srcNode.type !== "n8n-nodes-base.if" && srcNode.type !== "n8n-nodes-base.switch" && srcNode.onError !== "continueErrorOutput") {
      errors.push(`${relPath}: node '${srcName}' wires main[1] without onError='continueErrorOutput'`);
    }

    for (const branch of mainOutputs) {
      for (const target of branch ?? []) {
        if (!nodeNames.has(target.node)) {
          errors.push(`${relPath}: connection target '${target.node}' from '${srcName}' does not exist`);
          continue;
        }
        hasIncoming.add(target.node);
        if (!incomingCounts.has(target.node)) {
          incomingCounts.set(target.node, new Set<number>());
        }
        incomingCounts.get(target.node)!.add(target.index ?? 0);
      }
    }
  }

  for (const node of wf.nodes) {
    if (node.type === "n8n-nodes-base.merge") {
      const configured = Number(node.parameters.numberInputs ?? 2);
      const wiredSlots = incomingCounts.get(node.name)?.size ?? 0;
      if (configured !== wiredSlots) {
        errors.push(`${relPath}: Merge node '${node.name}' numberInputs=${configured} != wired input slots=${wiredSlots}`);
      }
    }
    const isTrigger =
      node.type.includes("Trigger") ||
      node.type === "n8n-nodes-base.webhook" ||
      node.type === "n8n-nodes-base.stickyNote";
    if (!isTrigger && !hasIncoming.has(node.name)) {
      errors.push(`${relPath}: non-trigger node '${node.name}' has no incoming connections`);
    }
  }

  return errors;
}

function scanForSecrets(dir: string): string[] {
  const hits: string[] = [];
  const patterns = [
    /xoxb-[0-9A-Za-z-]{15,}/,
    /AIza[0-9A-Za-z_-]{30,}/,
    /ya29\.[0-9A-Za-z_-]{20,}/,
    /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/,
  ];

  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(ts|js|mjs|json|md|yml|yaml|example|csv)$/i.test(entry.name)) {
        // Ignore regex definitions inside code/scripts themselves
        if (entry.name === "generate-workflows.ts" || entry.name === "validate-repo.ts") continue;
        const content = readFileSync(full, "utf8");
        for (const pat of patterns) {
          if (pat.test(content)) {
            hits.push(`${path.relative(REPO_ROOT, full)} matched ${pat.source}`);
          }
        }
      }
    }
  };

  walk(dir);
  return hits;
}

function main(): void {
  const jsonFiles = collectJsonFiles(REPO_ROOT);
  const allErrors: string[] = [];

  for (const file of jsonFiles) {
    try {
      JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      allErrors.push(`Invalid JSON in ${path.relative(REPO_ROOT, file)}: ${String(err)}`);
    }
  }

  // Verify Gemini responseSchema embedded in daily-trend-radar.json has no disallowed JSON Schema keys
  const dailyWfText = readFileSync(path.join(REPO_ROOT, "workflows/daily-trend-radar.json"), "utf8");
  const dailyWf = JSON.parse(dailyWfText) as WorkflowExport;
  const initNode = dailyWf.nodes.find((n) => n.name === "Initialize Run Context");
  if (!initNode) {
    allErrors.push("Missing Initialize Run Context node in daily-trend-radar.json");
  } else {
    const js = String(initNode.parameters.jsCode ?? "");
    if (js.includes('"$schema"') || js.includes('"additionalProperties"')) {
      allErrors.push("Gemini responseSchema in Initialize Run Context must not contain $schema or additionalProperties");
    }
  }

  allErrors.push(...validateWorkflow("workflows/daily-trend-radar.json"));
  allErrors.push(...validateWorkflow("workflows/slack-approval-handler.json"));

  // Verify .gitignore ignores .env so local .env files cannot be committed
  const gitignore = readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8");
  if (!gitignore.split(/\r?\n/).some((line) => line.trim() === ".env")) {
    allErrors.push(".gitignore does not explicitly ignore .env");
  }
  if (existsSync(path.join(REPO_ROOT, ".env")) && existsSync(path.join(REPO_ROOT, ".git"))) {
    // Only check git ignore rule presence; scanForSecrets never reads .env
  }

  const secretHits = scanForSecrets(REPO_ROOT);
  if (secretHits.length > 0) {
    allErrors.push(...secretHits.map((h) => `Potential secret pattern found: ${h}`));
  }

  if (allErrors.length > 0) {
    console.error("Repository validation FAILED:");
    for (const e of allErrors) console.error(" - " + e);
    process.exit(1);
  }

  console.log(`Validated ${jsonFiles.length} JSON files, both n8n workflow graphs, .gitignore, and secret scan with 0 errors.`);
}

main();
