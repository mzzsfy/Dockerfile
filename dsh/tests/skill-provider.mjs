// 在运行期安装的 DSH 内验证内置 skill 能被默认用户根发现。
// 通过真实 Cordis 上下文装载官方插件，避免手写 ctx 与上游插件接口约定漂移。
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire('/usr/local/lib/node_modules/@deepseek-ai/dsh/package.json');
const load = async (name) => import(pathToFileURL(require.resolve(name)).href);
const { Context } = await load('@deepseek-ai/cordis');
const { SkillRegistry } = await load('@deepseek-ai/dsh-skill');
const skillFilesystem = await load('@deepseek-ai/dsh-skill-filesystem');

const ctx = new Context();
await ctx.plugin(SkillRegistry);
await ctx.plugin(skillFilesystem, { includeDefaultRoots: true, watch: false });
const listed = await ctx.skills.list({ cwd: '/tmp/project' });
const candidates = Array.isArray(listed) ? listed : listed.candidates;
console.log(JSON.stringify(candidates.map(({ name, source, rank }) => ({ name, source, rank }))));
const found = candidates.filter((candidate) => candidate.name === 'mzzsfy-dsh-help');
if (found.length !== 1 || found[0].source !== 'user-agents') process.exit(1);
