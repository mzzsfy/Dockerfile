# context-limit-guard

NewAPI 请求处理插件：给指定模型加输入上下文上限，超过阈值时返回 Claude 或 OpenAI
客户端结构对应的上下文超长错误，让客户端按上下文超长处理（触发压缩、截断），而不是收到一条普通 400。

实例：`https://newapi.example.com`（v1.0.0-rc.51，Docker，linux/amd64）
插件版本：`1.0.3`

背景：NewAPI 本身没有上下文长度校验（源码只有计费用的 `EstimateRequestToken`，
`model/channel.go` 里的 `MaxInputTokens` 是注释掉的死字段）；参数覆盖 DSL 只有
`full/prefix/suffix/contains/regex/gt/gte/lt/lte` 这些字段比较，没有长度或计数函数，
写不出"token 数超过 310K"。所以用插件在请求处理阶段自己估算：拒绝模式在 `ingress` 判定，
标记模式在 `outbound` 写入标记，再交给参数覆盖返回标准错误。

## 三步配置

1. 装插件：插件页 → 上传插件 → 选 `newapi_plugins/context-limit-guard/plugin.js`，上传后自动激活。
2. 加实例：请求处理 → 添加 → 上下文长度限制，填写：
   - 模型：`auto`、`auto-high`（只对这两个生效）
   - 最大上下文 Token 数：`310000`
   - 处理方式：`标记，交给参数覆盖`
3. 渠道参数覆盖（对 `auto`、`auto-high` 可能命中的每个渠道配置，Anthropic 渠道在“请求与响应 → 参数覆盖”）：

如果该渠道已有旧版单条 `context_limit_exceeded` 规则，先删除旧规则；只把下面 `operations` 数组中的两个对象追加到现有数组末尾，不要整段覆盖，也不要保留旧规则在前。其他既有规则保持不变。

```json
{
  "operations": [
    {
      "path": "",
      "mode": "return_error",
      "logic": "AND",
      "value": {
        "code": "invalid_request_error",
        "type": "invalid_request_error",
        "status_code": 400,
        "message": "prompt is too long: input exceeds the 310000-token context limit"
      },
      "conditions": [
        { "path": "context_limit_exceeded", "mode": "full", "value": true },
        { "path": "context_limit_protocol", "mode": "full", "value": "claude" }
      ]
    },
    {
      "path": "",
      "mode": "return_error",
      "logic": "AND",
      "value": {
        "code": "context_length_exceeded",
        "type": "invalid_request_error",
        "status_code": 400,
        "message": "This model's maximum context length is 310000 tokens."
      },
      "conditions": [
        { "path": "context_limit_exceeded", "mode": "full", "value": true },
        { "path": "context_limit_protocol", "mode": "full", "value": "openai" }
      ]
    }
  ]
}
```

标记模式下，插件超限时给请求体写入 `context_limit_exceeded: true`、`context_limit_tokens: <估算值>` 和
`context_limit_protocol: "claude" | "openai"`。标记由 `outbound` 阶段写入，此时请求体已完成
协议转换，不会被 Anthropic 等请求结构丢弃。`context_limit_protocol` 按客户端路径
`/v1/messages` 与其他路径区分，参数覆盖据此选择错误结构；自定义路由若不含 `/v1/messages`
片段，会按 OpenAI 结构处理。Claude 响应的 `error.type` 由 `value.code` 映射得到，
`value.type` 只在 OpenAI 结构中生效。

## 为什么不用插件直接 reject

插件 `{action:"reject"}` 的响应码固定是 `request_rejected`、HTTP 400，message 里只能附带
插件自己的 code，改不成 `context_length_exceeded`，客户端不会按超长处理。要让客户端按标准
上下文超长处理，使用“标记，交给参数覆盖”模式并配置上面的参数覆盖。

## 估算规则

插件以 New API `tokenkit` 的 `FamilyUnknown` 权重为基础：CJK 0.85、字母串 1.02、数字串 1.55、空格 0.42、换行 0.5、普通符号 0.4、数学符号 2.68、URL 分隔符 1.0、@ 2.0、Emoji 2.12。插件独立估算，不读取 New API 的原生计数结果。

插件 v1.0.1 起，每段连续字母的估值为 `1.02 + max(0, 字母数 - 16) / 6`；插件 v1.0.2 起标记在 `outbound` 阶段写入；插件 v1.0.3 起标记包含 `context_limit_protocol` 并清理 notice。按 Unicode 码点数计字母，各文本片段分别计算，超出部分不足 6 个也按比例累计。例如，16 个字母计 1.02，17 个约计 1.19，22 个计 2.02。数字、CJK 和其他类别仍按原规则估算，不并入字母串。总估值等于上限时放行；只有超限后写入标记或拒绝结果的数值向上取整。

收集的文本包括 system、messages（含 tool_use / tool_result）、Responses 的 instructions 与 input、Gemini 的 contents、工具声明和 documents。插件不解码二进制附件，也跳过独立的媒体占位符；如果 Base64 等数据直接放在会被序列化的 JSON 字段中，仍会作为文本计入。

在仓库根目录运行 `bun test newapi_plugins/context-limit-guard/plugin.test.js`，可复测字母串边界、标记与拒绝结果；`.github/workflows/plugins.yml` 在 `newapi_plugins/**` 变更时跑同一份测试。测试直接调用插件，不验证线上渠道绑定或响应的 HTTP 错误码。

## 验证

超限后应从客户端收到：

- `/v1/messages`：HTTP 400，`error.type` 为 `invalid_request_error`，message 以 `prompt is too long` 开头。
- `/v1/chat/completions`：HTTP 400，`error.code` 为 `context_length_exceeded`，`error.type` 为 `invalid_request_error`。

宿主会在 message 末尾追加 request id。以客户端收到的错误体作为参数覆盖命中依据；后台日志只能确认插件在 `outbound` 阶段执行，`path` 为空的 `return_error` 不写覆盖审计。如果没有命中，先检查实例处理方式是否为“标记，交给参数覆盖”和渠道覆盖是否保存。

## 注意

- 阈值是估算值，不是上游分词结果，中文场景偏差未量化。
- 标记模式必须配套参数覆盖；没配时请求不会被拦截，标记字段会真实写进请求体并发往上游，可能被上游拒绝或按原请求计费。无法配置参数覆盖的渠道使用“插件直接拒绝”；拒绝模式只返回 `request_rejected`，客户端不会按标准超长处理。
- 开启“透传请求体”的渠道（包括全局请求透传）不执行 `outbound`，标记模式不生效；音频请求只运行 `ingress`，同样不适合标记模式。这些场景应单独建实例并绑定对应渠道使用“插件直接拒绝”，不要改主实例。
- 插件只对请求处理实例匹配到的模型生效，实例的模型列表为空时覆盖所有模型。
