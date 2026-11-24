// 必须与宿主 maxTransformNoticeRunes 一致
const MAX_NOTICE_RUNES = 200;

export const meta = {
  apiVersion: 1,
  key: "context-limit-guard",
  name: { en: "Context length guard", zh: "上下文长度限制" },
  description: {
    en: "Estimates input context and enforces the configured token limit, marking or rejecting oversized requests",
    zh: "估算输入上下文并执行配置的 token 上限，对超限请求标记或拒绝",
  },
  version: "1.0.3",
  author: { name: "mzzsfy" },
  configSchema: {
    type: "object",
    properties: {
      limit: {
        type: "number",
        title: { en: "Max context tokens", zh: "最大上下文 Token 数" },
        description: {
          en: "A request whose estimated input exceeds this many tokens is stopped",
          zh: "估算输入超过该数值的请求会被拦截",
        },
        default: 310000,
        minimum: 1,
      },
      mode: {
        type: "string",
        title: { en: "Action", zh: "处理方式" },
        description: {
          en: "Mark writes a flag at outbound for a channel parameter override to answer; reject answers at ingress with request_rejected",
          zh: "标记：在发往上游前写入标记，由渠道参数覆盖返回标准错误；拒绝：在读取请求前直接返回 request_rejected",
        },
        enum: ["mark", "reject"],
        enumTitles: [
          { en: "Mark for parameter override", zh: "标记，交给参数覆盖" },
          { en: "Reject in the plugin", zh: "插件直接拒绝" },
        ],
        default: "mark",
      },
      message: {
        type: "string",
        title: { en: "Rejection message", zh: "拒绝提示" },
        description: {
          en: "Used by reject mode, and carried as the notice in mark mode",
          zh: "拒绝模式下返回给客户端；标记模式下作为日志说明",
        },
        default: "",
        maxLength: MAX_NOTICE_RUNES,
      },
    },
  },
  samples: [
    {
      name: { en: "Long conversation", zh: "长对话" },
      lang: "zh",
      format: "openai",
      body: {
        model: "auto",
        messages: [
          { role: "user", content: "总结下面这段记录：" + "这是一段用于测试上下文长度限制的文本。".repeat(200) },
        ],
      },
    },
  ],
};

// 权重以 1/300 token 为整数单位，1/6 token 的增量也能精确表示
const WEIGHT = {
  word: 306,
  number: 465,
  cjk: 255,
  symbol: 120,
  mathSymbol: 804,
  urlDelim: 300,
  atSign: 600,
  emoji: 636,
  newline: 150,
  space: 126,
};

const FREE_LETTER_RUN_LENGTH = 16;
const EXTRA_LETTERS_PER_TOKEN = 6;
const UNITS_PER_TOKEN = 300;
const EXTRA_LETTER_UNITS = UNITS_PER_TOKEN / EXTRA_LETTERS_PER_TOKEN;

const MATH_SYMBOLS =
  "∑∫∂√∞≤≥≠≈±×÷∈∉∋∌⊂⊃⊆⊇∪∩∧∨¬∀∃∄∅∆∇∝∟∠∡∢°′″‴⁺⁻⁼⁽⁾ⁿ₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎²³¹⁴⁵⁶⁷⁸⁹⁰";
const URL_DELIMS = "/:?&=;#%";

const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;
const NON_ASCII_LETTER = /[^A-Za-z]/;
const NUMBER = /\p{N}/u;
const SPACE = /\s/u;

const MARK_TOKENS = "context_limit_tokens";
const MARK_FLAG = "context_limit_exceeded";
const MARK_PROTOCOL = "context_limit_protocol";
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F]/g;

function isCJK(cp) {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x20000 && cp <= 0x2fa1f) ||
    (cp >= 0x3040 && cp <= 0x30ff) ||
    (cp >= 0xac00 && cp <= 0xd7a3)
  );
}

function isEmoji(cp) {
  return (
    (cp >= 0x1f300 && cp <= 0x1f9ff) ||
    (cp >= 0x2600 && cp <= 0x26ff) ||
    (cp >= 0x2700 && cp <= 0x27bf) ||
    (cp >= 0x1fa00 && cp <= 0x1faff)
  );
}

function isMathSymbol(cp, ch) {
  if (MATH_SYMBOLS.includes(ch)) return true;
  return (
    (cp >= 0x2200 && cp <= 0x22ff) ||
    (cp >= 0x2a00 && cp <= 0x2aff) ||
    (cp >= 0x1d400 && cp <= 0x1d7ff)
  );
}

// 保留原有权重，单独累计连续字母串超出的部分。
function estimateText(text) {
  // 纯英文字母长串直接折算，避免在插件沙箱中逐字符执行。
  if (text.length > FREE_LETTER_RUN_LENGTH && !NON_ASCII_LETTER.test(text)) {
    return WEIGHT.word + (text.length - FREE_LETTER_RUN_LENGTH) * EXTRA_LETTER_UNITS;
  }
  let count = 0;
  let run = 0; // 0 无，1 字母，2 数字
  let letterRunLength = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (SPACE.test(ch)) {
      run = 0;
      count += ch === "\n" || ch === "\t" ? WEIGHT.newline : WEIGHT.space;
      continue;
    }
    if (isCJK(cp)) {
      run = 0;
      count += WEIGHT.cjk;
      continue;
    }
    if (isEmoji(cp)) {
      run = 0;
      count += WEIGHT.emoji;
      continue;
    }
    if (LETTER_OR_NUMBER.test(ch)) {
      const next = NUMBER.test(ch) ? 2 : 1;
      if (run !== next) {
        count += next === 2 ? WEIGHT.number : WEIGHT.word;
        run = next;
        letterRunLength = 0;
      }
      if (next === 1 && ++letterRunLength > FREE_LETTER_RUN_LENGTH) count += EXTRA_LETTER_UNITS;
      continue;
    }
    run = 0;
    if (isMathSymbol(cp, ch)) count += WEIGHT.mathSymbol;
    else if (ch === "@") count += WEIGHT.atSign;
    else if (URL_DELIMS.includes(ch)) count += WEIGHT.urlDelim;
    else count += WEIGHT.symbol;
  }
  return count;
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const MEDIA_PLACEHOLDER = /^\[media:\d+\]$/;
const TEXT_PART_TYPES = ["text", "input_text", "output_text"];

function pushText(texts, value) {
  if (typeof value === "string" && value !== "" && !MEDIA_PLACEHOLDER.test(value)) texts.push(value);
}

function pushJSON(texts, value) {
  if (typeof value === "string") pushText(texts, value);
  else if (value !== undefined && value !== null) pushText(texts, JSON.stringify(value));
}

function collectContent(texts, content, inToolResult) {
  if (typeof content === "string") {
    pushText(texts, content);
    return;
  }
  if (!Array.isArray(content)) return;
  for (const part of content) {
    if (typeof part === "string") {
      pushText(texts, part);
      continue;
    }
    if (!isObject(part) || part.thought === true) continue;
    const call = part.functionCall || part.function_call;
    const response = part.functionResponse || part.function_response;
    if (typeof part.text === "string" && (part.type === undefined || TEXT_PART_TYPES.includes(part.type))) {
      pushText(texts, part.text);
    } else if (part.type === "tool_use") {
      pushText(texts, part.name);
      pushJSON(texts, part.input);
    } else if (part.type === "tool_result") {
      collectContent(texts, part.content, true);
    } else if (part.type === "document" && isObject(part.source)) {
      if (part.source.type === "text") pushText(texts, part.source.data);
      else if (part.source.type === "content") collectContent(texts, part.source.content);
    } else if (isObject(call)) {
      pushText(texts, call.name);
      pushJSON(texts, call.args);
    } else if (isObject(response)) {
      pushText(texts, response.name);
      if (isObject(response.response)) {
        for (const value of Object.values(response.response)) pushJSON(texts, value);
      }
    } else if (inToolResult && part.type !== "image") {
      pushJSON(texts, part);
    }
  }
}

const OUTPUT_ITEM_TYPES = ["function_call_output", "custom_tool_call_output", "local_shell_call_output"];

function collectInputItems(texts, items) {
  for (const item of items) {
    if (typeof item === "string") {
      pushText(texts, item);
      continue;
    }
    if (!isObject(item)) continue;
    pushText(texts, item.name);
    if (item.content !== undefined) collectContent(texts, item.content);
    else if (item.type === "function_call") pushJSON(texts, item.arguments);
    else if (item.type === "custom_tool_call") pushJSON(texts, item.input);
    else if (OUTPUT_ITEM_TYPES.includes(item.type)) collectContent(texts, item.output);
    else if (TEXT_PART_TYPES.includes(item.type)) pushText(texts, item.text);
  }
}

// 收集请求里模型实际会读到的文本：聊天消息、system、tool 调用与结果、
// Responses 的 instructions 与 input、Gemini 的 contents、工具声明与 prompt
function collectTexts(body, format) {
  const texts = [];
  if (!isObject(body)) return texts;
  if (Array.isArray(body.messages)) {
    for (const message of body.messages) {
      if (!isObject(message)) continue;
      collectContent(texts, message.content);
      pushText(texts, message.name);
      pushJSON(texts, message.tools);
      if (!Array.isArray(message.tool_calls)) continue;
      for (const call of message.tool_calls) {
        if (!isObject(call)) continue;
        if (call.custom !== undefined) pushJSON(texts, call.custom);
        else if (isObject(call.function)) {
          pushText(texts, call.function.name);
          pushJSON(texts, call.function.arguments);
        }
      }
    }
  }
  collectContent(texts, body.system);
  if (Array.isArray(body.instructions)) collectInputItems(texts, body.instructions);
  else pushText(texts, body.instructions);
  if (isObject(body.prompt)) pushJSON(texts, body.prompt);
  else collectContent(texts, body.prompt);
  if (typeof body.input === "string") pushText(texts, body.input);
  else if (Array.isArray(body.input)) collectInputItems(texts, body.input);
  if (Array.isArray(body.contents)) {
    for (const content of body.contents) {
      if (isObject(content)) collectContent(texts, content.parts);
    }
  }
  for (const instruction of [body.systemInstruction, body.system_instruction]) {
    if (isObject(instruction)) collectContent(texts, instruction.parts);
  }
  pushJSON(texts, body.tools);
  for (const key of ["metadata", "text", "tool_choice"]) pushJSON(texts, body[key]);
  pushText(texts, body.query);
  if (Array.isArray(body.documents)) {
    for (const document of body.documents) pushJSON(texts, document);
  }
  return texts;
}

// 与渠道参数覆盖配套的标记写入：不触碰 model 和 stream
function markEffects(tokens, protocol) {
  return [
    {
      type: "json.patch",
      ops: [
        { op: "add", path: "/" + MARK_FLAG, value: true },
        { op: "add", path: "/" + MARK_TOKENS, value: tokens },
        { op: "add", path: "/" + MARK_PROTOCOL, value: protocol },
      ],
    },
  ];
}

function isRejectMode(ctx) {
  return (ctx.config || {}).mode === "reject";
}

function markProtocol(ctx) {
  return String(ctx.path || "").includes("/v1/messages") ? "claude" : "openai";
}

function noticeText(value) {
  return [...String(value).replace(CONTROL_CHARACTERS, "").trim()]
    .slice(0, MAX_NOTICE_RUNES)
    .join("");
}

function decide(ctx, req) {
  const config = ctx.config || {};
  const limit = Number(config.limit);
  if (!Number.isFinite(limit) || limit <= 0) return { action: "continue" };

  let total = 0;
  for (const text of collectTexts(req.body, ctx.format)) total += estimateText(text);
  const estimate = total / UNITS_PER_TOKEN;
  if (estimate <= limit) return { action: "continue" };

  const rounded = Math.ceil(estimate);
  if (isRejectMode(ctx)) {
    const result = {
      action: "reject",
      code: "context_length_exceeded",
      findings: [{ rule: "context-limit", count: rounded }],
    };
    result.message =
      config.message ||
      "This model's maximum context length is " +
        limit +
        " tokens, but the request is about " +
        rounded +
        " tokens.";
    return result;
  }

  const result = { action: "continue", effects: markEffects(rounded, markProtocol(ctx)) };
  const notice = noticeText(config.message || "");
  if (notice) result.notice = notice;
  return result;
}

export function validateConfig(config) {
  if (!config) return;
  if (config.limit !== undefined) {
    const limit = Number(config.limit);
    if (!Number.isFinite(limit)) throw new Error("limit must be a number");
    if (limit <= 0) throw new Error("limit must be positive");
  }
  if (config.mode !== undefined && config.mode !== "mark" && config.mode !== "reject") {
    throw new Error("mode must be mark or reject");
  }
}

// 全局/分组的拒绝在请求读取前执行；渠道绑定实例的 ingress 是 late ingress。
export function ingress(ctx, req) {
  if (!isRejectMode(ctx)) return { action: "continue" };
  return decide(ctx, req);
}

// 标记模式在发往上游前执行，此时请求体已完成协议转换，标记不会被转换丢弃。
export function outbound(ctx, req) {
  if (isRejectMode(ctx)) return { action: "continue" };
  return decide(ctx, req);
}
