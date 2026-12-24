import { createHash } from "node:crypto";
import { expect, test } from "bun:test";
import * as plugin from "./plugin.js";

const SESSION_HEADER = "X-Opencode-Session";

globalThis.utils = {
  sha256(data, encoding = "hex") {
    return createHash("sha256").update(data).digest(encoding);
  },
};

function run(body, ctx = {}, req = {}) {
  return plugin.outbound(
    {
      model: "auto",
      format: "openai",
      path: "/v1/chat/completions",
      config: {},
      ...ctx,
    },
    { body, ...req },
  );
}

function sessionOf(result) {
  expect(result.action).toBe("continue");
  expect(result.effects).toHaveLength(1);
  expect(result.effects[0].type).toBe("header.patch");
  return result.effects[0].set[SESSION_HEADER];
}

function chat(user, extra = {}) {
  return {
    model: "auto",
    messages: [
      { role: "system", content: "system" },
      { role: "user", content: user },
    ],
    ...extra,
  };
}

// Given 请求体带 prompt_cache_key，When 插件生成会话头，Then 直接使用该会话键。
test("复用请求体中的 prompt_cache_key", () => {
  expect(sessionOf(run(chat("hello", { prompt_cache_key: "cache-1" })))).toBe("cache-1");
});

// Given Claude 的 metadata.user_id 是普通字符串或非对象 JSON，When 生成会话头，Then 不转发该值而回退哈希。
test("Claude 非会话形式的 metadata.user_id 回退哈希", () => {
  const plain = sessionOf(run(chat("hello")));
  const values = [
    "account-123",
    JSON.stringify(["session-1"]),
    "123",
  ];
  for (const userId of values) {
    const body = chat("hello", { metadata: { user_id: userId } });
    expect(sessionOf(run(body, { path: "/v1/messages", format: "openai" }))).toBe(plain);
  }
});

// Given 非 Claude 路径带 metadata.user_id，When 生成会话头，Then 不把用户标识当会话键。
test("非 Claude 路径忽略 metadata.user_id", () => {
  const withMetadata = run(chat("hello", { metadata: { user_id: "account-only" } }));
  const plain = run(chat("hello"));
  expect(sessionOf(withMetadata)).toBe(sessionOf(plain));
});

// Given Claude 的 metadata.user_id 是带 session_id 的 JSON 字符串，When 生成会话头，Then 只取 session_id。
test("Claude JSON 会话键提取 session_id", () => {
  const userId = JSON.stringify({
    device_id: "device-1",
    account_uuid: "account-1",
    session_id: "session-1",
  });
  const body = chat("hello", { metadata: { user_id: userId } });
  expect(sessionOf(run(body, { path: "/v1/messages", format: "openai" }))).toBe("session-1");
});

// Given Claude 的 metadata.user_id 包含超长或非 ASCII 的包装字段，When 生成会话头，Then 只校验提取出的 session_id。
test("Claude 长 metadata.user_id 仍提取 session_id", () => {
  const userId = JSON.stringify({
    device_id: "d".repeat(600),
    label: "设备",
    session_id: "session-1",
  });
  const body = chat("hello", { metadata: { user_id: userId } });
  expect(sessionOf(run(body, { path: "/v1/messages", format: "openai" }))).toBe("session-1");
});

// Given Claude 的 metadata.user_id 包装超过安全上限，When 生成会话头，Then 不解析并回退哈希。
test("Claude 超长 metadata.user_id 包装回退哈希", () => {
  const userId = JSON.stringify({
    device_id: "d".repeat(100000),
    session_id: "session-1",
  });
  const body = chat("hello", { metadata: { user_id: userId } });
  expect(sessionOf(run(body, { path: "/v1/messages", format: "openai" }))).toBe(
    sessionOf(run(chat("hello")))
  );
});

// Given Claude 的 metadata.user_id 是旧式带 session 的字符串，When 生成会话头，Then 只取末尾的 session_id。
test("Claude 旧式会话键提取 session_id", () => {
  const body = chat("hello", {
    metadata: { user_id: "user_abc_account_def_session_11111111-2222-3333-4444-555555555555" },
  });
  expect(sessionOf(run(body, { path: "/v1/messages", format: "openai" }))).toBe(
    "11111111-2222-3333-4444-555555555555",
  );
});

// Given Claude 的 metadata.user_id 没有可提取的 session_id，When 生成会话头，Then 不转发该字段而回退哈希。
test("Claude 会话键缺少 session_id 时回退哈希", () => {
  const userId = JSON.stringify({ device_id: "device-1", account_uuid: "account-1" });
  const body = chat("hello", { metadata: { user_id: userId } });
  const result = run(body, { path: "/v1/messages", format: "openai" });
  expect(sessionOf(result)).toBe(sessionOf(run(chat("hello"))));
});

// Given 管理员配置了会话路径，When 请求体命中的第一个路径有有效值，Then 使用该值。
test("配置的会话路径优先于默认来源", () => {
  const body = chat("hello", {
    prompt_cache_key: "cache-1",
    metadata: { session_id: "custom-1" },
  });
  expect(sessionOf(run(body, { config: { sessionPaths: ["metadata.session_id"] } }))).toBe("custom-1");
});

// Given 会话路径带数字段，When 读取数组元素中的会话键，Then 使用该值。
test("会话路径数字段读取数组元素", () => {
  const body = chat("hello", {
    metadata: { sessions: [{ session_id: "array-1" }] },
  });
  const result = run(body, { config: { sessionPaths: ["metadata.sessions.0.session_id"] } });
  expect(sessionOf(result)).toBe("array-1");
});

// Given 第一个会话路径只有非法值、第二个有效，When 生成会话头，Then 继续读取第二个路径。
test("非法会话值跳到下一个路径", () => {
  const body = chat("hello", {
    prompt_cache_key: "cache-1",
    metadata: { session_id: "bad\nvalue" },
  });
  const result = run(body, { config: { sessionPaths: ["metadata.session_id", "prompt_cache_key"] } });
  expect(sessionOf(result)).toBe("cache-1");
});

// Given 会话字段含控制字符，When 生成会话头，Then 回退到首条用户消息哈希。
test("非法会话值回退到哈希", () => {
  const plain = run(chat("hello"));
  const invalid = run(chat("hello", { prompt_cache_key: "bad\nvalue" }));
  expect(sessionOf(invalid)).toBe(sessionOf(plain));
});

// Given 会话字段超长，When 生成会话头，Then 回退到首条用户消息哈希。
test("超长会话值回退到哈希", () => {
  const plain = run(chat("hello"));
  const tooLong = run(chat("hello", { prompt_cache_key: "x".repeat(4096) }));
  expect(sessionOf(tooLong)).toBe(sessionOf(plain));
});

// Given 同一对话分别用四种协议发送，When 生成会话头，Then 哈希结果一致。
test("跨协议格式生成相同的会话头", () => {
  const expected = sessionOf(run(chat("同一段用户输入")));
  const variants = [
    run(
      {
        model: "auto",
        instructions: "system",
        input: [{ role: "user", content: [{ type: "input_text", text: "同一段用户输入" }] }],
      },
      { format: "openai_responses", path: "/v1/responses" },
    ),
    run(
      {
        model: "auto",
        system: [{ type: "text", text: "system" }],
        messages: [{ role: "user", content: [{ type: "text", text: "同一段用户输入" }] }],
      },
      { format: "claude", path: "/v1/messages" },
    ),
    run(
      {
        model: "auto",
        systemInstruction: { parts: [{ text: "system" }] },
        contents: [{ role: "user", parts: [{ text: "同一段用户输入" }] }],
      },
      { format: "gemini", path: "/v1beta/models/auto:generateContent" },
    ),
  ];
  for (const result of variants) expect(sessionOf(result)).toBe(expected);
});

// Given Responses 的 input 是字符串，When 生成会话头，Then 与 Chat 的同一用户输入一致。
test("Responses 字符串 input 参与哈希", () => {
  const responses = run(
    { model: "auto", input: "hello" },
    { format: "openai_responses", path: "/v1/responses" },
  );
  expect(sessionOf(responses)).toBe(sessionOf(run(chat("hello"))));
});

// Given 用户内容拆成多个文本片段，When 与单个拼接后的文本比较，Then 会话头一致。
test("文本片段按换行拼接后哈希", () => {
  const joined = run(
    chat([{ type: "text", text: "part-1" }, { type: "text", text: "part-2" }]),
  );
  const single = run(chat("part-1\npart-2"));
  expect(sessionOf(joined)).toBe(sessionOf(single));
});

// Given 首条用户消息相同、system 或后续轮次不同，When 生成会话头，Then 哈希稳定。
test("system 与后续轮次不改变哈希", () => {
  const first = run(chat("hello"));
  const changedSystem = run({
    model: "auto",
    messages: [
      { role: "system", content: "another system" },
      { role: "user", content: "hello" },
    ],
  });
  const laterTurn = run({
    model: "auto",
    messages: [
      { role: "system", content: "system" },
      { role: "user", content: "hello" },
      { role: "assistant", content: "answer" },
      { role: "user", content: "next turn" },
    ],
  });
  expect(sessionOf(changedSystem)).toBe(sessionOf(first));
  expect(sessionOf(laterTurn)).toBe(sessionOf(first));
});

// Given 首条用户消息超过配置前缀长度，When 两份消息仅前缀之后不同，Then 会话头一致。
test("只哈希首条用户消息的前缀", () => {
  const first = run(chat("abcdef"), { config: { prefixLength: 3 } });
  const second = run(chat("abcxyz"), { config: { prefixLength: 3 } });
  expect(sessionOf(first)).toBe(sessionOf(second));
  expect(sessionOf(run(chat("abcdef")))).not.toBe(sessionOf(run(chat("abcxyz"))));
});

// Given 前缀截断点落在四字节字符上，When 比较同一字符开头的消息，Then 不拆开码点。
test("前缀长度按 Unicode 码点计算", () => {
  const oneEmoji = run(chat("😀"), { config: { prefixLength: 1 } });
  const first = run(chat("😀a"), { config: { prefixLength: 1 } });
  const second = run(chat("😀b"), { config: { prefixLength: 1 } });
  const different = run(chat("a😀"), { config: { prefixLength: 1 } });
  expect(sessionOf(first)).toBe(sessionOf(oneEmoji));
  expect(sessionOf(second)).toBe(sessionOf(oneEmoji));
  expect(sessionOf(first)).toBe(sessionOf(second));
  expect(sessionOf(first)).not.toBe(sessionOf(different));
});

// Given 首条用户消息只有图片和文本两种片段，When 与仅文本比较，Then 忽略图片只哈希文本。
test("用户内容只哈希文本片段", () => {
  const withImage = run(
    chat([
      { type: "text", text: "look" },
      { type: "image_url", image_url: { url: "https://example.com/a.png" } },
    ]),
  );
  expect(sessionOf(withImage)).toBe(sessionOf(run(chat("look"))));
});

// Given 前面的插件已设置会话头，When 本插件运行，Then 不覆盖已有会话头。
test("保留前面插件已设置的会话头", () => {
  const result = run(chat("hello"), {}, { headers: { "x-opencode-session": "existing" } });
  expect(result.action).toBe("continue");
  expect(result.effects).toBeUndefined();
});

// Given 前面插件写入的会话头只有空白，When 本插件运行，Then 视为未设置并生成会话头。
test("空白会话头不阻止生成", () => {
  const result = run(chat("hello"), {}, { headers: { "X-Opencode-Session": "   " } });
  expect(sessionOf(result)).toBe(sessionOf(run(chat("hello"))));
});

// Given 前面插件的会话头大小写不同，When 本插件运行，Then 不覆盖已有会话头。
test("已有会话头按大小写不敏感识别", () => {
  const result = run(chat("hello"), {}, { headers: { "X-OPENCODE-SESSION": "existing" } });
  expect(result.action).toBe("continue");
  expect(result.effects).toBeUndefined();
});

// Given 请求格式不在支持列表内，When outbound 运行，Then 不设置会话头。
test("跳过不支持的请求格式", () => {
  const result = run({ model: "auto", input: ["hello"] }, { format: "embedding", path: "/v1/embeddings" });
  expect(result.action).toBe("continue");
  expect(result.effects).toBeUndefined();
});

// Given 请求体没有可识别的聊天输入，When outbound 运行，Then 不设置会话头。
test("跳过没有聊天输入的请求", () => {
  const result = run({ model: "auto" });
  expect(result.action).toBe("continue");
  expect(result.effects).toBeUndefined();
});

// Given 请求只有旧式补全的 prompt 字段，When outbound 运行，Then 不设置会话头。
test("跳过旧式补全请求", () => {
  const result = run({ model: "auto", prompt: "hello" });
  expect(result.action).toBe("continue");
  expect(result.effects).toBeUndefined();
});

// Given 请求只有 system 消息，When outbound 运行，Then 仍生成 OpenCode 格式的会话头。
test("无用户消息时哈希空前缀", () => {
  const result = run({ model: "auto", messages: [{ role: "system", content: "system" }] });
  expect(sessionOf(result)).toMatch(/^ses_[0-9a-f]{26}$/);
});

// Given 固定首条用户输入，When 哈希回退，Then 摘要保持固定的域和输出格式。
test("哈希回退保持固定摘要", () => {
  expect(sessionOf(run(chat("hello")))).toBe("ses_8e0e1dab1e95fc99cbe9254c75");
});

// Given 会话键恰好在长度上限，When 生成会话头，Then 仍复用该值。
test("长度上限内的会话键被复用", () => {
  const value = "x".repeat(512);
  expect(sessionOf(run(chat("hello", { prompt_cache_key: value })))).toBe(value);
});

// Given 会话键含非 ASCII 字符，When 生成会话头，Then 回退到哈希。
test("非 ASCII 会话键回退到哈希", () => {
  const result = run(chat("hello", { prompt_cache_key: "会话" }));
  expect(sessionOf(result)).toBe(sessionOf(run(chat("hello"))));
});

// Given 有效配置，When 校验配置，Then 通过。
test("合法配置通过校验", () => {
  expect(() => plugin.validateConfig({ prefixLength: 1, sessionPaths: ["metadata.user_id"] })).not.toThrow();
  expect(() => plugin.validateConfig({})).not.toThrow();
});

// Given 前缀长度非法，When 校验配置，Then 报错。
test("非法前缀长度被拒绝", () => {
  expect(() => plugin.validateConfig({ prefixLength: 0 })).toThrow("prefixLength");
  expect(() => plugin.validateConfig({ prefixLength: -1 })).toThrow("prefixLength");
  expect(() => plugin.validateConfig({ prefixLength: 1.5 })).toThrow("prefixLength");
  expect(() => plugin.validateConfig({ prefixLength: 1_000_000 })).toThrow("prefixLength");
});

// Given 会话路径配置非法，When 校验配置，Then 报错。
test("非法会话路径被拒绝", () => {
  expect(() => plugin.validateConfig({ sessionPaths: "metadata.user_id" })).toThrow("sessionPaths");
  expect(() => plugin.validateConfig({ sessionPaths: [""] })).toThrow("sessionPaths");
  expect(() => plugin.validateConfig({ sessionPaths: ["metadata..user_id"] })).toThrow("sessionPaths");
  expect(() => plugin.validateConfig({ sessionPaths: ["a".repeat(1000)] })).toThrow("sessionPaths");
  expect(() => plugin.validateConfig({ sessionPaths: Array.from({ length: 1000 }, () => "a") })).toThrow("sessionPaths");
});
