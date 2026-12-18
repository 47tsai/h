import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// 可見文案守門：禁止 AI 味署名／說明字眼出現在使用者看得到的原始碼裡。
const BANNED = ['AI 生成', '由 AI', 'AI 助手製作', '人工智慧'];
const SRC = join(process.cwd(), 'src');
const VISIBLE_EXT = /\.(svelte|astro|ts)$/;

function visibleFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return visibleFiles(path);
    if (!VISIBLE_EXT.test(entry.name) || entry.name.includes('.test.')) return [];
    return [path];
  });
}

describe('visible copy guard', () => {
  it('contains no AI-attribution wording in visible source', () => {
    const hits: string[] = [];
    for (const file of visibleFiles(SRC)) {
      const text = readFileSync(file, 'utf8');
      for (const phrase of BANNED) {
        if (text.includes(phrase)) hits.push(`${file}: ${phrase}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
