const SESSION_HEADER = "X-Opencode-Session";
const SESSION_ID_PREFIX = "ses_";
// OpenCode 原生会话 ID 的后缀长度
const SESSION_ID_SUFFIX_LENGTH = 26;
const SUPPORTED_FORMATS = new Set(["openai", "openai_responses", "claude", "gemini"]);
const TEXT_PART_TYPES = new Set(["text", "input_text", "output_text"]);
const DEFAULT_SESSION_PATHS = ["prompt_cache_key"];
const CLAUDE_PATH_MARKER = "/v1/messages";
const CLAUDE_SESSION_PATHS = ["metadata.user_id", "prompt_cache_key"];
const CLAUDE_USER_ID_PATH = "metadata.user_id";
const CLAUDE_SESSION_SUFFIX = /_session_([A-Za-z0-9-]+)$/;
const MIN_PREFIX_LENGTH = 1;
const DEFAULT_PREFIX_LENGTH = 1024;
const MAX_PREFIX_LENGTH = 8192;
const MAX_SESSION_PATHS = 32;
const MAX_SESSION_PATH_LENGTH = 128;
const MAX_SESSION_VALUE_LENGTH = 512;
const MAX_CLAUDE_USER_ID_LENGTH = 8 * 1024;
const HASH_DOMAIN = "newapi-opencode-session-v1\n";
const HASH_ENCODING = "hex";
const VISIBLE_ASCII = /^[\x20-\x7E]+$/;
const ARRAY_INDEX = /^(0|[1-9]\d*)$/;

export const meta = {
  apiVersion: 1,
  key: "opencode-session-id",
  name: { en: "OpenCode session ID", zh: "OpenCode 会话 ID" },
  description: {
    en: "Adds X-Opencode-Session from body session keys or the first user message",
    zh: "为请求补充稳定的 X-Opencode-Session：复用会话键，否则哈希首条用户消息",
  },
  version: "1.0.0",
  author: { name: "mzzsfy" },
  // 只补充会话头，失败时让请求继续，上游或渠道覆盖仍可兜底
  optional: true,
  configSchema: {
    type: "object",
    properties: {
      sessionPaths: {
        type: "array",
        title: { en: "Session key paths", zh: "会话键路径" },
        description: {
          en: "Request body paths checked in order. Empty uses metadata.user_id then prompt_cache_key for Claude Messages paths, prompt_cache_key otherwise",
          zh: "按顺序读取的请求体路径；留空时 Claude Messages 路径依次用 metadata.user_id、prompt_cache_key，其余用 prompt_cache_key",
        },
        default: [],
        maxItems: MAX_SESSION_PATHS,
        items: {
          type: "string",
          title: { en: "Path", zh: "路径" },
          description: {
            en: "Dot separated JSON path, numeric segments read array items",
            zh: "按点分隔的 JSON 路径，数字段读取数组元素",
          },
          minLength: 1,
          maxLength: MAX_SESSION_PATH_LENGTH,
          examples: ["metadata.user_id", "prompt_cache_key"],
        },
      },
      prefixLength: {
        type: "integer",
        title: { en: "User prefix length", zh: "用户消息前缀长度" },
        description: {
          en: "Number of characters hashed from the start of the first user message; later turns and system parts do not take part",
          zh: "对首条用户消息开头参与哈希的字符数；后续轮次和 system 部分不参与",
        },
        default: DEFAULT_PREFIX_LENGTH,
        minimum: MIN_PREFIX_LENGTH,
        maximum: MAX_PREFIX_LENGTH,
      },
    },
  },
  samples: [
    {
      name: { en: "Conversation without a session header", zh: "缺少会话头的对话" },
      lang: "zh",
      format: "openai",
      body: {
        model: "auto",
        messages: [
          { role: "system", content: "你是一个编程助手。" },
          { role: "user", content: "检查日志里为什么没有会话头。" },
        ],
      },
    },
  ],
};

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasChatInput(body) {
  return (
    Array.isArray(body.messages) ||
    Array.isArray(body.contents) ||
    Array.isArray(body.input) ||
    typeof body.input === "string"
  );
}

function normalizeNewlines(text) {
  return text.replace(/\r\n?/g, "\n");
}

function collectTextParts(value, parts) {
  if (typeof value === "string") {
    if (value.length > 0) parts.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectTextParts(item, parts);
    return;
  }
  if (!isObject(value)) return;
  const type = typeof value.type === "string" ? value.type : "";
  if (typeof value.text === "string" && (type === "" || TEXT_PART_TYPES.has(type)) && value.text.length > 0) {
    parts.push(value.text);
  }
}

function textFromContent(content) {
  const parts = [];
  collectTextParts(content, parts);
  return normalizeNewlines(parts.join("\n"));
}

function firstUserMessageText(messages) {
  for (const message of messages) {
    if (!isObject(message)) continue;
    if (typeof message.role === "string" && message.role.toLowerCase() === "user") {
      return textFromContent(message.content);
    }
  }
  return "";
}

function firstUserContentText(contents) {
  for (const content of contents) {
    if (!isObject(content)) continue;
    const role = typeof content.role === "string" ? content.role.toLowerCase() : "";
    if (role === "" || role === "user") return textFromContent(content.parts);
  }
  return "";
}

function firstUserResponsesInputText(input) {
  for (const item of input) {
    if (!isObject(item)) continue;
    if (typeof item.role === "string" && item.role.toLowerCase() === "user") {
      return textFromContent(item.content);
    }
  }
  return "";
}

function firstUserText(body) {
  if (Array.isArray(body.messages)) return firstUserMessageText(body.messages);
  if (Array.isArray(body.contents)) return firstUserContentText(body.contents);
  if (typeof body.input === "string") return normalizeNewlines(body.input);
  if (Array.isArray(body.input)) return firstUserResponsesInputText(body.input);
  return "";
}

function readPath(body, path) {
  let current = body;
  for (const segment of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    if (Array.isArray(current)) {
      if (!ARRAY_INDEX.test(segment)) return undefined;
      current = current[Number(segment)];
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

function sessionValueText(value) {
  let text;
  if (typeof value === "string") {
    text = value;
  } else if (typeof value === "number" || typeof value === "boolean") {
    text = String(value);
  } else if (isObject(value) || Array.isArray(value)) {
    try {
      text = JSON.stringify(value);
    } catch {
      return "";
    }
  } else {
    return "";
  }
  return text;
}

function normalizeSessionValue(value) {
  let text = sessionValueText(value);
  if (text === "") return "";
  text = text.trim();
  if (text.length === 0 || text.length > MAX_SESSION_VALUE_LENGTH) return "";
  if (!VISIBLE_ASCII.test(text)) return "";
  return text;
}

function sessionPathsFor(ctx) {
  const config = ctx.config || {};
  if (Array.isArray(config.sessionPaths) && config.sessionPaths.length > 0) {
    return config.sessionPaths.map((path) => path.trim());
  }
  const path = typeof ctx.path === "string" ? ctx.path : "";
  return path.includes(CLAUDE_PATH_MARKER) ? CLAUDE_SESSION_PATHS : DEFAULT_SESSION_PATHS;
}

function extractClaudeSessionValue(value) {
  let text = sessionValueText(value);
  if (text.length > MAX_CLAUDE_USER_ID_LENGTH) return "";
  text = text.trim();
  if (text === "") return "";
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      if (isObject(parsed) && typeof parsed.session_id === "string") {
        return normalizeSessionValue(parsed.session_id);
      }
    } catch {
      // 不是合法 JSON 时按无法提取处理
    }
    return "";
  }
  const match = CLAUDE_SESSION_SUFFIX.exec(text);
  return match ? normalizeSessionValue(match[1]) : "";
}

function findSessionValue(body, paths) {
  for (const path of paths) {
    const raw = readPath(body, path);
    const value = path === CLAUDE_USER_ID_PATH ? extractClaudeSessionValue(raw) : normalizeSessionValue(raw);
    if (value.length > 0) return value;
  }
  return "";
}

function prefixLengthFor(config) {
  const length = config.prefixLength;
  return length === undefined ? DEFAULT_PREFIX_LENGTH : Number(length);
}

function takeCodePoints(text, length) {
  let result = "";
  let count = 0;
  for (const char of text) {
    if (count >= length) break;
    result += char;
    count += 1;
  }
  return result;
}

function deriveSessionId(body, prefixLength) {
  const prefix = takeCodePoints(firstUserText(body), prefixLength);
  const digest = utils.sha256(HASH_DOMAIN + prefix, HASH_ENCODING);
  return SESSION_ID_PREFIX + String(digest).slice(0, SESSION_ID_SUFFIX_LENGTH);
}

function hasSessionHeader(headers) {
  if (!isObject(headers)) return false;
  const target = SESSION_HEADER.toLowerCase();
  return Object.keys(headers).some(
    (name) =>
      name.toLowerCase() === target &&
      typeof headers[name] === "string" &&
      headers[name].trim().length > 0,
  );
}

export function validateConfig(config) {
  if (!config) return;
  if (config.prefixLength !== undefined) {
    const length = Number(config.prefixLength);
    if (!Number.isInteger(length) || length < MIN_PREFIX_LENGTH || length > MAX_PREFIX_LENGTH) {
      throw new Error("prefixLength must be a positive integer within the limit");
    }
  }
  if (config.sessionPaths !== undefined) {
    if (!Array.isArray(config.sessionPaths)) throw new Error("sessionPaths must be an array of strings");
    if (config.sessionPaths.length > MAX_SESSION_PATHS) {
      throw new Error("sessionPaths holds too many paths");
    }
    for (const path of config.sessionPaths) {
      if (typeof path !== "string") throw new Error("sessionPaths must be an array of strings");
      const trimmed = path.trim();
      if (trimmed.length === 0 || trimmed.length > MAX_SESSION_PATH_LENGTH) {
        throw new Error("sessionPaths must hold non-empty paths within the length limit");
      }
      if (trimmed.split(".").some((segment) => segment.length === 0)) {
        throw new Error("sessionPaths must not hold empty path segments");
      }
    }
  }
}

export function outbound(ctx, req) {
  if (!SUPPORTED_FORMATS.has(ctx.format)) return { action: "continue" };
  if (hasSessionHeader(req.headers)) return { action: "continue" };
  const body = req.body;
  if (!isObject(body) || !hasChatInput(body)) return { action: "continue" };
  const config = ctx.config || {};
  const sessionId =
    findSessionValue(body, sessionPathsFor(ctx)) || deriveSessionId(body, prefixLengthFor(config));
  return {
    action: "continue",
    effects: [{ type: "header.patch", set: { [SESSION_HEADER]: sessionId } }],
  };
}
