import { expect, test } from "bun:test";
import * as plugin from "./plugin.js";

const { ingress, outbound } = plugin;

function run(content, limit, model = "auto") {
  return ingress(
    { model, format: "openai", config: { limit, mode: "reject" } },
    { body: { model, messages: [{ role: "user", content }] } },
  );
}

function runMark(content, limit, path = "/v1/chat/completions", config = {}, format = "openai") {
  return outbound(
    { model: "auto", format, path, config: { limit, mode: "mark", ...config } },
    { body: { model: "auto", messages: [{ role: "user", content }] } },
  );
}

// Given 一串连续字母，When 按相邻边界值进行拦截判定，Then 只有超出部分增加估算。
test("连续 16 个字母沿用原权重", () => {
  expect(run("a".repeat(16), 1.1).action).toBe("continue");
});

test("第 17 个字母开始计入超出部分", () => {
  expect(run("a".repeat(17), 1.18).action).toBe("reject");
  expect(run("a".repeat(17), 1.19).action).toBe("continue");
});

test("小数上限按原始值比较", () => {
  expect(run("a", 1.019).action).toBe("reject");
  expect(run("a", 1.02).action).toBe("continue");
});

test("标记模式只在超过上限时写入补丁", () => {
  const over = runMark("a", 1.019);
  expect(over.effects).toEqual([
    {
      type: "json.patch",
      ops: [
        { op: "add", path: "/context_limit_exceeded", value: true },
        { op: "add", path: "/context_limit_tokens", value: 2 },
        { op: "add", path: "/context_limit_protocol", value: "openai" },
      ],
    },
  ]);
  expect(runMark("a", 1.02).effects).toBeUndefined();
});

test("Claude 请求写入 claude 协议标记", () => {
  const result = runMark("a", 1.019, "/v1/messages", {}, "claude");
  expect(result.effects[0].ops).toContainEqual({
    op: "add",
    path: "/context_limit_protocol",
    value: "claude",
  });
});

test("未配置 mode 时按标记模式在 outbound 生效", () => {
  const result = outbound(
    { model: "auto", format: "openai", path: "/v1/chat/completions", config: { limit: 1.019 } },
    { body: { model: "auto", messages: [{ role: "user", content: "a" }] } },
  );
  expect(result.effects).toHaveLength(1);
});

test("标记模式截断过长的 notice", () => {
  const result = runMark("a", 1.019, "/v1/chat/completions", { message: "字".repeat(201) });
  expect([...result.notice]).toHaveLength(200);
});

test("200 字符 notice 不被截断", () => {
  const result = runMark("a", 1.019, "/v1/chat/completions", { message: "字".repeat(200) });
  expect([...result.notice]).toHaveLength(200);
});

test("标记模式清理 notice 的控制字符和首尾空白", () => {
  const result = runMark("a", 1.019, "/v1/chat/completions", { message: " 第一行\n第二行\t " });
  expect(result.notice).toBe("第一行第二行");
});

test("纯空白 notice 不写入", () => {
  const result = runMark("a", 1.019, "/v1/chat/completions", { message: " \n\t " });
  expect(result.notice).toBeUndefined();
});

test("Claude 形态 body 的 system 计入估算", () => {
  const result = outbound(
    { model: "auto", format: "claude", path: "/v1/messages", config: { limit: 1.5, mode: "mark" } },
    {
      body: {
        model: "auto",
        system: [{ type: "text", text: "system" }],
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "a" },
              { type: "tool_use", id: "t", name: "lookup", input: { q: "b" } },
            ],
          },
          {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: "t", content: [{ type: "text", text: "c" }] }],
          },
        ],
      },
    },
  );
  expect(result.effects[0].ops).toContainEqual({
    op: "add",
    path: "/context_limit_tokens",
    value: 10,
  });
});

test("带路径前缀的 Claude 路径按 claude 标记", () => {
  const result = runMark("a", 1.019, "/api/v1/messages", {}, "claude");
  expect(result.effects[0].ops).toContainEqual({
    op: "add",
    path: "/context_limit_protocol",
    value: "claude",
  });
});

test("OpenAI Responses 路径按 openai 标记", () => {
  const result = runMark("a", 1.019, "/v1/responses");
  expect(result.effects[0].ops).toContainEqual({
    op: "add",
    path: "/context_limit_protocol",
    value: "openai",
  });
});

test("标记模式不在 ingress 阶段写入", () => {
  const result = ingress(
    { model: "auto", format: "openai", config: { limit: 1.019, mode: "mark" } },
    { body: { model: "auto", messages: [{ role: "user", content: "a" }] } },
  );
  expect(result).toEqual({ action: "continue" });
});

test("拒绝模式不在 outbound 阶段重复执行", () => {
  const result = outbound(
    { model: "auto", format: "openai", config: { limit: 1.019, mode: "reject" } },
    { body: { model: "auto", messages: [{ role: "user", content: "a" }] } },
  );
  expect(result).toEqual({ action: "continue" });
});

test("多段文本合计等于上限时放行", () => {
  const messages = Array.from({ length: 3 }, () => ({ role: "user", content: "a".repeat(17) }));
  const result = ingress(
    { model: "auto", format: "openai", config: { limit: 3.56, mode: "reject" } },
    { body: { model: "auto", messages } },
  );
  expect(result.action).toBe("continue");
});

test("多段文本合计刚超过上限时拒绝", () => {
  const messages = Array.from({ length: 3 }, () => ({ role: "user", content: "a".repeat(17) }));
  const result = ingress(
    { model: "auto", format: "openai", config: { limit: 3.55, mode: "reject" } },
    { body: { model: "auto", messages } },
  );
  expect(result.action).toBe("reject");
});

test("CJK 合计等于上限时不受浮点误差影响", () => {
  expect(run("测".repeat(40), 34).action).toBe("continue");
  expect(run("测".repeat(41), 34).action).toBe("reject");
});

test("默认阈值下多段合计等于 310000 时放行", () => {
  const messages = [{ role: "user", content: "a".repeat(1859563) }];
  for (let index = 0; index < 49; index++) messages.push({ role: "user", content: "a".repeat(19) });
  const result = ingress(
    { model: "auto", format: "openai", config: { limit: 310000, mode: "reject" } },
    { body: { model: "auto", messages } },
  );
  expect(result.action).toBe("continue");
});

test("多出的 6 个字母恰好增加 1 token", () => {
  const content = "a".repeat(22);
  expect(run(content, 2.01).action).toBe("reject");
  expect(run(content, 2.03).action).toBe("continue");
});

test("超出部分按 Unicode 字母计数而非 UTF-16 代码单元", () => {
  expect(run("𐐀".repeat(16), 1.1).action).toBe("continue");
  expect(run("𐐀".repeat(17), 1.1).action).toBe("reject");
});

test("同一文本里多段长串分别扣掉不折算的前缀", () => {
  const content = "a".repeat(22) + "-" + "B".repeat(22);
  expect(run(content, 4.43).action).toBe("reject");
  expect(run(content, 4.45).action).toBe("continue");
});

// Given 非字母字符分隔两个短串，When 判定，Then 仍只统计各类别的原权重。
test.each([
  ["空格", " ", 2.47],
  ["数字串", "1".repeat(32), 3.6],
  ["标点", "-", 2.45],
  ["汉字", "测", 2.9],
  ["表情字符", "😀", 4.17],
])("%s 会分隔字母串且自身权重不变", (_kind, separator, limit) => {
  const content = "a".repeat(16) + separator + "b".repeat(16);
  expect(run(content, limit - 0.02).action).toBe("reject");
  expect(run(content, limit).action).toBe("continue");
});

// Given 非法上限或未知模式，When 校验配置，Then 直接报错而不是静默失效
test("配置校验拒绝非正上限与未知模式", () => {
  expect(() => plugin.validateConfig({ limit: 0 })).toThrow("limit must be positive");
  expect(() => plugin.validateConfig({ limit: -1 })).toThrow("limit must be positive");
  expect(() => plugin.validateConfig({ limit: "abc" })).toThrow("limit must be a number");
  expect(() => plugin.validateConfig({ mode: "banana" })).toThrow("mode must be mark or reject");
  expect(() => plugin.validateConfig({ limit: 1000, mode: "reject" })).not.toThrow();
  expect(() => plugin.validateConfig({})).not.toThrow();
});

// Given 原样本形态的长标识符，When 以 310K 阈值判定，Then 两个入口模型都被拒绝。
test.each(["auto", "auto-high"])("%s 拒绝超出 310000 的长字母串", (model) => {
  const result = run("ContextKeyPromptTokens".repeat(90000), 310000, model);
  expect(result.action).toBe("reject");
  expect(result.code).toBe("context_length_exceeded");
  expect(result.findings).toEqual([{ rule: "context-limit", count: 329999 }]);
});
