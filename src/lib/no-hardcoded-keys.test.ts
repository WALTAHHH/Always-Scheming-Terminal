import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

// Personal API keys are `ast_` + 48 hex characters. None may be committed to
// source: this repo is public. (The explorer's public demo key has another form.)
const KEY = /ast_[0-9a-f]{48}/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

describe('source code', () => {
  it('contains no personal API key', () => {
    const roots = ['src', 'mcp-server', 'public', 'scripts'];
    const hits = roots
      .flatMap((root) => files(join(process.cwd(), root)))
      .filter((f) => /\.(ts|tsx|js|mjs|json|md|txt)$/.test(f))
      .filter((f) => KEY.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
