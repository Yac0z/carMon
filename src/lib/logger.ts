/**
 * Lightweight leveled application logger.
 *
 * Single place for console-based logging with timestamps and levels, used by
 * the MQTT client, command lifecycle and UI-facing events so diagnostics are
 * coherent during development and safe-mode debugging.
 *
 * Entries are mirrored to a rolling plain-text log file on device
 * (`<document>/carmon/carmon.log`) so the user / developer can review what
 * happened even after a session ends.
 */

import { Directory, File, Paths } from 'expo-file-system';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogEntry = {
  timestamp: string;
  level: LogLevel;
  message: string;
  meta?: unknown;
};

const PREFIX = '[carMon]';

function timestamp(): string {
  return new Date().toISOString();
}

async function persist(line: string): Promise<void> {
  try {
    const logDir = new Directory(Paths.document, 'carmon');
    logDir.create({ idempotent: true });
    const file = new File(logDir, 'carmon.log');
    const existing = file.exists ? await file.text() : '';
    await file.write(`${existing}${line}\n`);
  } catch {
    /* persistence is best-effort; never break logging */
  }
}

function emit(level: LogLevel, message: string, ...meta: unknown[]): void {
  const parts: string[] = [timestamp(), `[${level.toUpperCase()}]`, message];
  if (meta.length > 0) parts.push(JSON.stringify(meta.length === 1 ? meta[0] : meta));
  const line = parts.join(' ');
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  fn(`${PREFIX} ${line}`);
  void persist(line);
}

const LINE_PATTERN = /^(\S+)\s+\[(debug|info|warn|error)\]\s+(.*)$/;

/**
 * Parses a raw log line (as written to the log file / printed to console) into
 * a structured entry. Returns a fallback entry for unrecognised lines.
 */
export function parseLogLine(line: string): LogEntry {
  const match = LINE_PATTERN.exec(line);
  if (!match) return { timestamp: '', level: 'info', message: line };
  const entry: LogEntry = {
    timestamp: match[1],
    level: match[2] as LogLevel,
    message: match[3],
  };
  const rest = match[3].trim();
  if (rest.startsWith('{')) {
    try {
      entry.meta = JSON.parse(rest);
    } catch {
      /* meta was not valid JSON — keep message only */
    }
  }
  return entry;
}

export type ReadLogOptions = {
  /** Read from the end of the log instead of the start. */
  fromEnd?: boolean;
  /** Maximum number of entries to return when reading from the end. */
  limit?: number;
  /** Number of trailing entries to skip when reading from the end. */
  skip?: number;
  /** Start index when reading from the start. */
  offset?: number;
};

/**
 * Reads the persisted log file and returns its entries (oldest first).
 * Returns an empty array when the file does not exist yet.
 */
export async function readLogLines(options?: ReadLogOptions): Promise<LogEntry[]> {
  try {
    const logDir = new Directory(Paths.document, 'carmon');
    const file = new File(logDir, 'carmon.log');
    if (!file.exists) return [];
    const content = await file.text();
    const lines = content.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
    let selected = lines;
    if (options?.fromEnd) {
      const limit = options.limit ?? lines.length;
      const skip = options.skip ?? 0;
      const end = Math.max(0, lines.length - skip);
      selected = lines.slice(Math.max(0, end - limit), end);
    } else {
      if (options?.offset != null) selected = lines.slice(options.offset);
      if (options?.limit != null) selected = selected.slice(0, options.limit);
    }
    return selected.map((l) => parseLogLine(l));
  } catch {
    return [];
  }
}

export const logger = {
  debug: (message: string, ...meta: unknown[]): void => emit('debug', message, ...meta),
  info: (message: string, ...meta: unknown[]): void => emit('info', message, ...meta),
  warn: (message: string, ...meta: unknown[]): void => emit('warn', message, ...meta),
  error: (message: string, ...meta: unknown[]): void => emit('error', message, ...meta),
};
