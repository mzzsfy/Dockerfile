import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const implementation = await import('../environment.mjs').catch(() => ({}));

test('按 DSH 入口清单判断是否已安装', () => {
  assert.equal(typeof implementation.dshInstalled, 'function');
  const root = mkdtempSync(join(tmpdir(), 'dsh-installed-'));
  try {
    const manifest = join(root, 'package.json');
    assert.equal(implementation.dshInstalled(manifest), false);
    writeFileSync(manifest, JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.2.2-rc.5' }));
    assert.equal(implementation.dshInstalled(manifest), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('安装后不做剪枝：不再暴露文档删除与硬链接去重', () => {
  assert.equal(implementation.removeDocumentation, undefined);
  assert.equal(implementation.linkDuplicatePackages, undefined);
});
