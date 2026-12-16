import type { LogLevel } from "./config.js";

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface SafeLogFields {
  event: string;
  request_id?: string;
  story_id?: string;
  run_id?: string;
  action_id?: string;
  decision?: string;
  status?: number | string;
  retry_count?: number;
  error_category?: string;
  message?: string;
}

export class StructuredLogger {
  private readonly minRank: number;

  constructor(level: LogLevel = "info") {
    this.minRank = LEVEL_RANK[level] ?? LEVEL_RANK.info;
  }

  private emit(level: LogLevel, fields: SafeLogFields): void {
    if (LEVEL_RANK[level] < this.minRank) {
      return;
    }
    // Emit strictly allow-listed operational fields; never log raw bodies, tokens, or secrets.
    const record: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level,
      event: fields.event,
    };
    if (fields.request_id !== undefined) record.request_id = fields.request_id;
    if (fields.story_id !== undefined) record.story_id = fields.story_id;
    if (fields.run_id !== undefined) record.run_id = fields.run_id;
    if (fields.action_id !== undefined) record.action_id = fields.action_id;
    if (fields.decision !== undefined) record.decision = fields.decision;
    if (fields.status !== undefined) record.status = fields.status;
    if (fields.retry_count !== undefined) record.retry_count = fields.retry_count;
    if (fields.error_category !== undefined) record.error_category = fields.error_category;
    if (fields.message !== undefined) record.message = fields.message;

    const line = JSON.stringify(record);
    if (level === "error") {
      process.stderr.write(line + "\n");
    } else {
      process.stdout.write(line + "\n");
    }
  }

  debug(fields: SafeLogFields): void {
    this.emit("debug", fields);
  }

  info(fields: SafeLogFields): void {
    this.emit("info", fields);
  }

  warn(fields: SafeLogFields): void {
    this.emit("warn", fields);
  }

  error(fields: SafeLogFields): void {
    this.emit("error", fields);
  }
}
