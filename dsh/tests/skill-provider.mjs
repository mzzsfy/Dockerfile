// 在运行期安装的 DSH 内验证内置 skill 能被默认用户根发现
import { createRequire } from 'node:module';

const require = createRequire('/usr/local/lib/node_modules/@deepseek-ai/dsh/package.json');
const { apply } = await import(require.resolve('@deepseek-ai/dsh-skill-filesystem'));

let factory;
const ctx = { skills: { registerProvider: (fn) => { factory = fn } }, effect: () => {}, on: () => {}, get: () => undefined, logger: { warn: () => {} } };
apply(ctx, { includeDefaultRoots: true, watch: false });
const provider = factory({ invalidate: () => {}, signal: new AbortController().signal });
const listed = await provider.list({ cwd: '/tmp/project' });
const candidates = Array.isArray(listed) ? listed : listed.candidates;
console.log(JSON.stringify(candidates.map(({ name, source, rank }) => ({ name, source, rank }))));
const found = candidates.filter((candidate) => candidate.name === 'mzzsfy-dsh-help');
if (found.length !== 1 || found[0].source !== 'user-agents') process.exit(1);
