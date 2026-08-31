import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const implementation = await import('../environment.mjs').catch(() => ({}));

test('DSH 默认通配绑定，显式地址原样作为单一参数并走命令入口', () => {
  assert.equal(typeof implementation.dshServiceCommand, 'function');
  const command = implementation.dshServiceCommand({});
  assert.deepEqual(command, ['/usr/local/bin/dsh', 'web', '--no-open', '--host', '0.0.0.0']);
  assert.equal(implementation.dshServiceCommand({ DSH_HOST: '::' }).at(-1), '::');
  assert.equal(implementation.dshServiceCommand({ DSH_HOST: '' }).at(-1), '0.0.0.0');
});

test('映射创建后写入目标保存到源，重复执行不覆盖目标内容', () => {
  assert.equal(typeof implementation.applyMapping, 'function');
  const root = mkdtempSync(join(tmpdir(), 'dsh-map-'));
  try {
    const source = join(root, 'saved');
    const target = join(root, 'data', 'tool');
    implementation.applyMapping({ source, target });
    writeFileSync(join(target, 'file'), 'persistent');
    implementation.applyMapping({ source, target });
    assert.equal(readFileSync(join(source, 'file'), 'utf8'), 'persistent');
    const conflict = join(root, 'existing');
    mkdirSync(conflict);
    writeFileSync(join(conflict, 'keep'), 'original');
    assert.throws(() => implementation.applyMapping({ source, target: conflict }));
    assert.equal(readFileSync(join(conflict, 'keep'), 'utf8'), 'original');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('apt 事务保留未恢复目标，记录新增软件并取消已卸载目标', () => {
  assert.equal(typeof implementation.mergeTargets, 'function');
  const before = { installed: ['base', 'old'], manual: ['base', 'old'] };
  const after = { installed: ['base', 'new', 'dependency'], manual: ['base', 'new'] };
  assert.deepEqual(implementation.mergeTargets(['pending', 'old'], ['base'], before, after, []), ['new', 'pending']);
  assert.deepEqual(implementation.mergeTargets(['pending'], ['base'], before, before, ['pending']), []);
  assert.deepEqual(implementation.mergeTargets(['old'], [], before, { installed: ['base'], manual: ['base'], incomplete: ['old'] }, []), ['old']);
});

test('精确卸载请求取消待恢复目标，模拟和只下载不改变目标', () => {
  assert.equal(typeof implementation.removalIntent, 'function');
  assert.deepEqual(implementation.removalIntent(['remove', '-y', 'ripgrep:amd64']), ['ripgrep:amd64']);
  assert.deepEqual(implementation.removalIntent(['install', 'ripgrep-', 'curl']), ['ripgrep']);
  assert.deepEqual(implementation.removalIntent(['--simulate', 'remove', 'ripgrep']), []);
  assert.deepEqual(implementation.removalIntent(['remove', '--download-only', 'ripgrep']), []);
  assert.deepEqual(implementation.removalIntent(['-ys', 'remove', 'ripgrep']), []);
  assert.deepEqual(implementation.removalIntent(['-yd', 'remove', 'ripgrep']), []);
  assert.deepEqual(implementation.removalIntent(['-o', 'APT::Get::Simulate=true', 'remove', 'ripgrep']), []);
  assert.deepEqual(implementation.removalIntent(['remove', 'ripgrep', '-oAPT::Get::Download-Only=1']), []);
});

test('修复半安装包后记录恢复目标，跨容器核对不误判旧包卸载', () => {
  assert.deepEqual(implementation.mergeTargets([], [], { installed: [], manual: ['foo'], incomplete: ['foo'] }, { installed: ['foo'], manual: ['foo'] }, []), ['foo']);
  assert.equal(typeof implementation.reconcileTargets, 'function');
  const pending = { container: 'old', before: { installed: ['curl', 'rg'], manual: ['curl', 'rg'] }, cancelled: [] };
  assert.deepEqual(implementation.reconcileTargets(['curl', 'rg'], [], pending, { installed: [], manual: [] }, 'new'), ['curl', 'rg']);
});

test('固定前置脚本失败会传播退出结果，缺省脚本允许启动', async () => {
  assert.equal(typeof implementation.runHook, 'function');
  const root = mkdtempSync(join(tmpdir(), 'dsh-hook-'));
  try {
    assert.equal(await implementation.runHook(join(root, 'missing.sh')), 0);
    const hook = join(root, 'before-start.sh');
    writeFileSync(hook, 'exit 7\n');
    assert.equal(await implementation.runHook(hook, process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/sh'), 7);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('源恢复按缺失、镜像原始内容、用户改动三态处理，钩子不由快照覆盖', () => {
  assert.equal(typeof implementation.applySourceEntries, 'function', '缺少源恢复功能');
  const root = mkdtempSync(join(tmpdir(), 'dsh-src-'));
  const key = 'etc/apt/sources.list.d/debian.sources';
  const hook = 'etc/apt/apt.conf.d/99-dsh-source-snapshot';
  const file = relative => join(root, 'target', relative);
  const baseline = { [key]: createHash('sha256').update('image-original').digest('hex') };
  try {
    mkdirSync(join(root, 'extracted/etc/apt/sources.list.d'), { recursive: true });
    mkdirSync(join(root, 'extracted/etc/apt/apt.conf.d'), { recursive: true });
    mkdirSync(join(root, 'target/etc/apt/sources.list.d'), { recursive: true });
    mkdirSync(join(root, 'target/etc/apt/apt.conf.d'), { recursive: true });
    writeFileSync(join(root, 'extracted', key), 'snapshot');
    writeFileSync(join(root, 'extracted', hook), 'hook');
    writeFileSync(file(hook), 'stale');
    // 缺失时恢复
    implementation.applySourceEntries(join(root, 'extracted'), join(root, 'target'), baseline);
    assert.equal(readFileSync(file(key), 'utf8'), 'snapshot');
    // 钩子由内置内容自愈，快照里的旧副本不参与恢复
    assert.equal(readFileSync(file(hook), 'utf8'), 'stale');
    // 仍是镜像原始内容时用快照覆盖
    writeFileSync(file(key), 'image-original');
    implementation.applySourceEntries(join(root, 'extracted'), join(root, 'target'), baseline);
    assert.equal(readFileSync(file(key), 'utf8'), 'snapshot');
    // 本容器内的改动保留
    writeFileSync(file(key), 'user-edit');
    implementation.applySourceEntries(join(root, 'extracted'), join(root, 'target'), baseline);
    assert.equal(readFileSync(file(key), 'utf8'), 'user-edit');
    // 快照外的新增文件不受影响
    writeFileSync(file('etc/apt/sources.list.d/custom.list'), 'custom');
    implementation.applySourceEntries(join(root, 'extracted'), join(root, 'target'), baseline);
    assert.equal(readFileSync(file('etc/apt/sources.list.d/custom.list'), 'utf8'), 'custom');
    // 符号链接不作为文件复制（Windows 创建文件链接需要特权）
    if (process.platform !== 'win32') {
      symlinkSync('debian.sources', join(root, 'extracted/etc/apt/sources.list.d/link.list'), 'file');
      implementation.applySourceEntries(join(root, 'extracted'), join(root, 'target'), baseline);
      assert.equal(statSync(file('etc/apt/sources.list.d/link.list'), { throwIfNoEntry: false }), undefined, '符号链接不应被复制为普通文件');
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('源清单按路径与内容判定变化，不只看文件集合', () => {
  assert.equal(typeof implementation.sourcesUnchanged, 'function', '缺少源清单比对');
  assert.equal(implementation.sourcesUnchanged({ 'etc/apt/sources.list': 'a' }, { 'etc/apt/sources.list': 'a' }), true);
  assert.equal(implementation.sourcesUnchanged({ 'etc/apt/sources.list': 'a' }, { 'etc/apt/sources.list': 'b' }), false);
  assert.equal(implementation.sourcesUnchanged({ 'etc/apt/sources.list': 'a' }, {}), false);
  assert.equal(implementation.sourcesUnchanged(null, { 'etc/apt/sources.list': 'a' }), false);
  assert.equal(implementation.sourcesUnchanged({ 'etc/apt/sources.list': 'a', 'etc/apt/keyrings/kr.gpg': 'k' }, { 'etc/apt/keyrings/kr.gpg': 'k', 'etc/apt/sources.list': 'a' }), true);
});

test('用户删除的镜像内置源文件重建后不再装回，镜像新增的默认源不受影响', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-prune-'));
  const removed = 'etc/apt/sources.list.d/old.sources';
  const kept = 'etc/apt/sources.list.d/kept.sources';
  const added = 'etc/apt/sources.list.d/new.sources';
  const file = relative => join(root, 'target', relative);
  const hash = text => createHash('sha256').update(text).digest('hex');
  const baseline = { [removed]: hash('image-original'), [kept]: hash('image-original'), [added]: hash('image-new') };
  try {
    mkdirSync(join(root, 'extracted/etc/apt/sources.list.d'), { recursive: true });
    mkdirSync(join(root, 'target/etc/apt/sources.list.d'), { recursive: true });
    // 快照里只剩未被删除的文件
    writeFileSync(join(root, 'extracted', kept), 'snapshot');
    writeFileSync(file(kept), 'image-original');
    writeFileSync(file(removed), 'image-original');
    writeFileSync(file(added), 'image-new');
    implementation.applySourceEntries(join(root, 'extracted'), join(root, 'target'), baseline, [removed]);
    assert.equal(readFileSync(file(kept), 'utf8'), 'snapshot');
    assert.equal(statSync(file(removed), { throwIfNoEntry: false }), undefined, '删除意图应随重建生效');
    assert.equal(readFileSync(file(added), 'utf8'), 'image-new', '新版镜像新增的默认源不能被当成删除');
    // 用户在新容器里重新加回的内容不受影响
    writeFileSync(file(removed), 'user-add');
    implementation.applySourceEntries(join(root, 'extracted'), join(root, 'target'), baseline, [removed]);
    assert.equal(readFileSync(file(removed), 'utf8'), 'user-add');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('快照里未改动的旧默认源不会盖掉新版镜像的默认源', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-upgrade-'));
  const untouched = 'etc/apt/sources.list.d/debian.sources';
  const custom = 'etc/apt/sources.list.d/custom.list';
  const file = relative => join(root, 'target', relative);
  const hash = text => createHash('sha256').update(text).digest('hex');
  try {
    mkdirSync(join(root, 'extracted/etc/apt/sources.list.d'), { recursive: true });
    mkdirSync(join(root, 'target/etc/apt/sources.list.d'), { recursive: true });
    // 快照来自旧镜像：未改动文件是旧默认 A，另有用户自建文件
    writeFileSync(join(root, 'extracted', untouched), 'old-default-A');
    writeFileSync(join(root, 'extracted', custom), 'user-line');
    // 新镜像把默认源升级成 B
    writeFileSync(file(untouched), 'new-default-B');
    const baseline = { [untouched]: hash('new-default-B') };
    implementation.applySourceEntries(join(root, 'extracted'), join(root, 'target'), baseline, [], [custom]);
    assert.equal(readFileSync(file(untouched), 'utf8'), 'new-default-B', '未改动条目应让位给新镜像默认');
    assert.equal(readFileSync(file(custom), 'utf8'), 'user-line', '用户改动条目仍需恢复');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('删除意图由快照时的镜像基线与现有文件推导', () => {
  assert.equal(typeof implementation.prunedEntries, 'function', '缺少删除推导');
  const manifest = { files: { 'etc/a': 'x' }, baseline: { 'etc/a': 'x', 'etc/b': 'y' }, changed: [] };
  assert.deepEqual(implementation.prunedEntries(manifest), ['etc/b'], '基线有、快照没有即为用户删除');
  assert.deepEqual(implementation.prunedEntries(null), []);
  assert.deepEqual(
    implementation.prunedEntries({ files: { 'etc/a': 'x', 'etc/b': 'y' }, baseline: { 'etc/a': 'x', 'etc/b': 'y' } }),
    [],
    '重新出现的文件撤销删除',
  );
  // 新版镜像新增的默认源不在快照基线里，不会被当成删除
  assert.deepEqual(
    implementation.prunedEntries({ files: { 'etc/a': 'x' }, baseline: { 'etc/a': 'x' } }),
    [],
    '镜像新增文件不进入删除列表',
  );
});

test('哈希基线只覆盖存在的源路径且跳过钩子自身', () => {
  assert.equal(typeof implementation.collectHashes, 'function', '缺少源基线采集');
  const root = mkdtempSync(join(tmpdir(), 'dsh-hash-'));
  try {
    assert.deepEqual(implementation.collectHashes(root), {});
    mkdirSync(join(root, 'etc/apt/sources.list.d'), { recursive: true });
    mkdirSync(join(root, 'etc/apt/apt.conf.d'), { recursive: true });
    writeFileSync(join(root, 'etc/apt/sources.list.d/debian.sources'), 'a');
    writeFileSync(join(root, 'etc/apt/apt.conf.d/99-dsh-source-snapshot'), 'hook');
    const hashes = implementation.collectHashes(root);
    assert.deepEqual(Object.keys(hashes), ['etc/apt/sources.list.d/debian.sources']);
    assert.equal(hashes['etc/apt/sources.list.d/debian.sources'], createHash('sha256').update('a').digest('hex'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('路径文本将持久源目录映射到目标并拒绝覆盖系统目录', () => {
  assert.equal(typeof implementation.parseMappings, 'function', '缺少路径配置功能');
  assert.deepEqual(implementation.parseMappings('# comment\n/root/test1:/data/test1\n'), [
    { source: '/root/test1', target: '/data/test1' },
  ]);
  for (const input of ['/root/x:/usr', '/root/x:/usr/local/bin', '/root/x:/etc/x', '/tmp/x:/data/x', '/root/x:/root/x/y', '/root/x:/data/../usr']) {
    assert.throws(() => implementation.parseMappings(input), undefined, input);
  }
  assert.throws(() => implementation.parseMappings('/root/a:/data/a\n/root/b:/data/a/b'));
});

test('启动准备把内置 skill 释放到用户目录，已有目录不覆盖', (t) => {
  const error = t.mock.method(console, 'error', () => {});
  assert.equal(typeof implementation.releaseBundledSkills, 'function', '缺少内置 skill 释放功能');
  const root = mkdtempSync(join(tmpdir(), 'dsh-skill-release-'));
  try {
    const source = join(root, 'source');
    const target = join(root, 'agents/skills');
    mkdirSync(join(source, 'demo'), { recursive: true });
    writeFileSync(join(source, 'demo', 'SKILL.md'), 'bundled');
    implementation.releaseBundledSkills(source, target);
    assert.equal(readFileSync(join(target, 'demo', 'SKILL.md'), 'utf8'), 'bundled');
    writeFileSync(join(target, 'demo', 'SKILL.md'), 'user');
    writeFileSync(join(target, 'demo', 'references.md'), 'keep');
    implementation.releaseBundledSkills(source, target);
    assert.equal(readFileSync(join(target, 'demo', 'SKILL.md'), 'utf8'), 'user');
    assert.equal(readFileSync(join(target, 'demo', 'references.md'), 'utf8'), 'keep');
    rmSync(join(target, 'demo', 'SKILL.md'));
    implementation.releaseBundledSkills(source, target);
    assert.equal(statSync(join(target, 'demo', 'SKILL.md'), { throwIfNoEntry: false }), undefined);
    assert.equal(readFileSync(join(target, 'demo', 'references.md'), 'utf8'), 'keep');
    assert.equal(error.mock.callCount(), 1);
    rmSync(join(target, 'demo'), { recursive: true });
    implementation.releaseBundledSkills(source, target);
    assert.equal(readFileSync(join(target, 'demo', 'SKILL.md'), 'utf8'), 'bundled');
    implementation.releaseBundledSkills(join(root, 'missing'), target);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('目标条目不是目录时跳过且不影响其他条目', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-skill-partial-'));
  try {
    const source = join(root, 'source');
    const target = join(root, 'agents/skills');
    for (const name of ['a', 'b']) {
      mkdirSync(join(source, name), { recursive: true });
      writeFileSync(join(source, name, 'SKILL.md'), name);
    }
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'a'), 'block');
    implementation.releaseBundledSkills(source, target);
    assert.equal(readFileSync(join(target, 'a'), 'utf8'), 'block');
    assert.equal(readFileSync(join(target, 'b', 'SKILL.md'), 'utf8'), 'b');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('释放目标根是软链时不写到固定路径之外', { skip: process.platform === 'win32' }, () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-skill-symlink-'));
  try {
    const source = join(root, 'source');
    const real = join(root, 'real');
    const target = join(root, 'agents/skills');
    mkdirSync(join(source, 'demo'), { recursive: true });
    mkdirSync(real, { recursive: true });
    mkdirSync(join(root, 'agents'), { recursive: true });
    writeFileSync(join(source, 'demo', 'SKILL.md'), 'bundled');
    symlinkSync(real, target);
    implementation.releaseBundledSkills(source, target);
    let leaked = true;
    try { statSync(join(real, 'demo')); } catch { leaked = false; }
    assert.equal(leaked, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('释放目标父目录是软链时不写到固定路径之外', { skip: process.platform === 'win32' }, (t) => {
  const error = t.mock.method(console, 'error', () => {});
  const root = mkdtempSync(join(tmpdir(), 'dsh-skill-parent-'));
  try {
    const source = join(root, 'source');
    const real = join(root, 'real');
    mkdirSync(join(source, 'demo'), { recursive: true });
    mkdirSync(real, { recursive: true });
    writeFileSync(join(source, 'demo', 'SKILL.md'), 'bundled');
    symlinkSync(real, join(root, 'agents'));
    implementation.releaseBundledSkills(source, join(root, 'agents/skills'));
    let leaked = true;
    try { statSync(join(real, 'skills', 'demo')); } catch { leaked = false; }
    assert.equal(leaked, false);
    assert.equal(error.mock.callCount(), 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
