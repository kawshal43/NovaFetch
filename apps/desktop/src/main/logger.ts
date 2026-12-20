import fs from 'node:fs';
import path from 'node:path';
import { redactUrlForLogs } from '@novafetch/shared';

export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

const LEVEL_ORDER: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

export class RotatingLogger {
  private readonly logFilePath: string;
  private readonly maxBytes = 5 * 1024 * 1024;
  private readonly maxFiles = 3;
  private level: LogLevel = 'info';

  constructor(private readonly logsDir: string, filename = 'novafetch.log') {
    fs.mkdirSync(logsDir, { recursive: true });
    this.logFilePath = path.join(logsDir, filename);
  }

  public setLevel(level: LogLevel): void {
    this.level = level;
  }

  public getLogPath(): string {
    return this.logFilePath;
  }

  public log(level: LogLevel, scope: string, message: string, meta?: Record<string, unknown>): void {
    if (LEVEL_ORDER[level] > LEVEL_ORDER[this.level]) return;
    const safeMsg = message.replace(/https?:\/\/[^\s"'<>]+/g, (u) => redactUrlForLogs(u));
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      scope,
      message: safeMsg,
      ...(meta ? { meta } : {}),
    });

    try {
      this.rotateIfNeeded();
      fs.appendFileSync(this.logFilePath, `${line}\n`, 'utf8');
    } catch {
      // Never crash app on log write failure
    }
  }

  public info(scope: string, message: string, meta?: Record<string, unknown>): void {
    this.log('info', scope, message, meta);
  }

  public warn(scope: string, message: string, meta?: Record<string, unknown>): void {
    this.log('warn', scope, message, meta);
  }

  public error(scope: string, message: string, meta?: Record<string, unknown>): void {
    this.log('error', scope, message, meta);
  }

  public exportSanitizedLogs(destPath: string, redact = true): string {
    // Concatenate rotated log archives chronologically (.log.3 -> .log.2 -> .log.1 -> .log)
    const parts: string[] = [];
    for (let i = this.maxFiles; i >= 1; i--) {
      const rotated = `${this.logFilePath}.${i}`;
      if (fs.existsSync(rotated)) {
        try {
          parts.push(fs.readFileSync(rotated, 'utf8'));
        } catch {}
      }
    }
    if (fs.existsSync(this.logFilePath)) {
      try {
        parts.push(fs.readFileSync(this.logFilePath, 'utf8'));
      } catch {}
    }
    const raw = parts.join('');
    const out = redact
      ? raw
          .replace(/https?:\/\/[^\s"'<>]+/g, (u) => redactUrlForLogs(u))
          .replace(/"authToken"\s*:\s*"[^"]+"/gi, '"authToken":"[REDACTED]"')
          .replace(/"token"\s*:\s*"[^"]+"/gi, '"token":"[REDACTED]"')
          .replace(/rpc-secret=[^\s"]+/gi, 'rpc-secret=[REDACTED]')
      : raw;
    fs.writeFileSync(destPath, out, 'utf8');
    return destPath;
  }

  private rotateIfNeeded(): void {
    if (!fs.existsSync(this.logFilePath)) return;
    const stat = fs.statSync(this.logFilePath);
    if (stat.size < this.maxBytes) return;

    for (let i = this.maxFiles - 1; i >= 1; i--) {
      const src = `${this.logFilePath}.${i}`;
      const dst = `${this.logFilePath}.${i + 1}`;
      if (fs.existsSync(src)) {
        fs.rmSync(dst, { force: true });
        fs.renameSync(src, dst);
      }
    }
    fs.renameSync(this.logFilePath, `${this.logFilePath}.1`);
  }
}
