import fs from 'node:fs';
import path from 'node:path';

/**
 * Loads variables from a local .env file using Node 22's native loader
 * without overwriting already-exported shell environment variables.
 */
export function loadEnvFileIfPresent(
  envPath: string = path.resolve(process.cwd(), '.env')
): void {
  if (!fs.existsSync(envPath)) return;
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
  }
}

loadEnvFileIfPresent();
