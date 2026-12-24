# opencode-session-id

NewAPI 请求处理插件：在 `outbound` 阶段为缺少会话头的推理请求补上稳定的
`X-Opencode-Session`，解决 OpenCode 上游 `MissingSessionID` 400。

## 行为

对同一请求依次尝试以下来源，命中即停止：

1. 前面的插件实例已经设置的 `X-Opencode-Session`（头名不区分大小写，值为空则忽略）。
   客户端请求头不在此处，见下面“渠道请求头覆盖”。
2. 请求体会话键。按 `sessionPaths` 顺序读取；配置了非空数组时只使用该数组，不再尝试默认
   来源。留空时使用插件默认来源：客户端路径含 `/v1/messages` 时依次读 `metadata.user_id`、
   `prompt_cache_key`，其余路径读 `prompt_cache_key`。这对应 NewAPI 默认亲和性规则的请求体
   来源，但插件不读取实际规则，也不按模型筛选；自定义规则需要用 `sessionPaths` 模拟。
   最终写入头的值会去除首尾空白，只接受长度受限的可打印 ASCII。`metadata.user_id` 仅识别含
   字符串 `session_id` 的 JSON 对象和旧式 `..._session_<id>` 字符串，并且只提取 `session_id`：
   JSON 包装、账户和设备字段不参与头值校验与转发；其他普通字符串、数组或标量不转发。某个
   路径为空、非法、超长或没有可提取的 `session_id` 时继续尝试下一个。`metadata.user_id` 的
   原始包装也有独立的长度上限，超限时不解析，直接继续下一个路径。
3. 首条用户消息前缀的哈希。取首条 `user` 消息中的文本片段（忽略图片、文件、音频等非文本
   片段），统一换行符，片段之间用换行连接，再取开头 n 个 Unicode 码点；在文本前加固定版本域
   前缀后做 SHA-256，输出 `ses_` 加与 OpenCode 原生 `SessionID` 后缀等长的小写十六进制串。
   system、developer、instructions、systemInstruction 不参与，后续 assistant/user 轮次也不参与。
   首条用户消息不足 n 个字符时只取到这条消息结束，不拼入后续轮次。

只处理 `openai`、`openai_responses`、`claude`、`gemini` 格式且含聊天输入的请求；格式不支持或
找不到聊天输入时不加头。哈希口径只取决于首条用户消息文本和 `prefixLength`，因此同一段首条
用户输入分别以 OpenAI Chat、OpenAI Responses、Claude Messages、Gemini contents 发送时，哈希
结果一致。会话键命中时使用原值（`metadata.user_id` 除外，只取提取出的 `session_id`），不套用
哈希输出格式。

会话键优先命中时不会读取首条用户消息；哈希回退只在所有配置的会话键都不可用时发生。请求体只
有 system 消息、或首条用户消息只有图片等非文本片段时，会以空前缀计算哈希，这类请求会落到同一个
会话；OpenCode 请求通常不会只有这类内容。

## 安装

1. 插件页 → 上传插件 → 选 `newapi_plugins/opencode-session-id/plugin.js`，上传后激活。
2. 请求处理 → 添加 → OpenCode 会话 ID。按实际需要选择模型。**“用在哪里”选择“只在渠道添加”**，
   不要选“所有请求”，新实例默认会覆盖所有渠道。保存实例。
3. 编辑需要这个头的渠道，在渠道的**请求处理插件**字段里添加刚才的实例并保存。OpenCode 渠道、
   或指向 OpenCode 的 OpenAI 兼容渠道都可以这样绑定。实例本身没有渠道清单，渠道是在渠道编辑页
   添加实例的；实例选择“所有请求”或“指定分组”时不受这个绑定限制。
4. 插件配置：
   - `sessionPaths`：底层是字符串数组，界面每行填一个请求体路径；留空使用上面的默认来源，
     配置后只使用配置的路径。如果 NewAPI 的渠道亲和性规则用了其他请求体路径，按相同顺序填
     进来，例如：

     ```text
     metadata.session_id
     prompt_cache_key
     ```

     路径用点分隔，数字段读取数组元素。条目数量、单条路径长度和空段由配置表单及保存校验限制，
     超限或格式非法时保存会报错。
   - `prefixLength`：参与哈希的首条用户消息字符数，默认值和取值范围由配置表单显示，只能填
     正整数。它按 Unicode 码点截断，不会把一个字符拆成两半。
5. OpenCode 官方客户端会自带 `x-opencode-session`。只要这类客户端会经过本插件，**必须**在实例
   覆盖的每个渠道上配置**请求头覆盖**，把客户端原值保留下来。
   在现有请求头覆盖中只新增这一项，不要整段替换，已有条目要保留：

   ```json
   {
     "X-Opencode-Session": "{client_header:x-opencode-session}"
   }
   ```

   插件在 `outbound` 阶段先写头，渠道请求头覆盖在插件之后执行，优先级更高。客户端带了
   `x-opencode-session` 时，这条覆盖会用原值替换插件值；客户端没带时，`{client_header:...}`
   取不到值，该条覆盖跳过，插件生成的值保留。只配置插件、不配置渠道覆盖时，OpenCode 渠道
   适配器复制到上游的客户端会话头会被插件的头覆盖。

   客户端只用其他原生会话头（如 `x-session-affinity`、`x-conversation-id`）时，可以在渠道
   参数覆盖里用 `copy_header` 把这些来源写到 `X-Opencode-Session`；参数覆盖同样在插件之后
   执行，可以作为客户端会话头的保底。在现有 `operations` 数组中追加下面的操作，不要整段替换，
   原有规则（例如其他插件的错误规则）要保留；如果已有操作也写同一个目标头，先确认顺序。
   `keep_origin` 默认为 false；示例显式设为 true，让数组中靠前且存在的来源优先：

   ```json
   {
     "operations": [
       {
         "mode": "copy_header",
         "from": "x-opencode-session",
         "to": "X-Opencode-Session",
         "keep_origin": true
       },
       {
         "mode": "copy_header",
         "from": "x-session-affinity",
         "to": "X-Opencode-Session",
         "keep_origin": true
       }
     ]
   }
   ```

   `copy_header` 在来源头不存在时跳过。不要把这类来源写进 `sessionPaths`：插件读不到客户端
   请求头，也读不到 NewAPI 的亲和性规则、绑定结果或缓存，只能读取已经出现在上游请求体中的
   字段。同一个渠道只选择一种方式处理客户端来源，不要同时用请求头覆盖和参数覆盖写
   `X-Opencode-Session`：参数覆盖初始化时会把渠道请求头覆盖中的目标项视为已经存在，
   `keep_origin` 可能提前跳过，导致来源无法补位。

## 限制

- 本插件只导出 `outbound`，只能看到协议转换后的上游请求体；拿不到原始客户端请求体、客户端
  请求头，也拿不到渠道亲和性的命中结果。复用亲和性 key 时只能按请求体字段模拟，渠道头优先
  完全依赖上面的请求头覆盖或参数覆盖。
- 协议转换可能丢弃会话字段。Claude Messages 转 OpenAI Chat 会丢弃 `metadata`；转 OpenAI
  Responses 会保留。`prompt_cache_key` 在 Chat 与 Responses 之间保留，但 Chat/Responses 转
  Claude Messages 会丢弃。字段在转换后不存在时，插件只能回退哈希；同一对话经过保留字段和
  不保留字段的渠道时，可能分别得到会话键和哈希两个不同结果。需要客户端会话头在所有渠道一致
  时，配置渠道请求头覆盖复制客户端原头。
- 开启请求体透传的渠道（包括全局请求体透传）不会把请求体交给本插件的 `outbound` 钩子，宿主
  会把该步骤标为未检查，本插件不会加头。本插件只导出 `outbound`，音频等只经过 `ingress` 的
  请求也不会生效。
- 旧式补全请求（顶层 `prompt` 字段）不在支持范围，不会加头。
- 插件声明为 `optional`：单个实例运行时抛错或超时，宿主跳过该实例并继续请求，不会因此直接
  返回 500；此时上游仍可能返回 `MissingSessionID`，渠道请求头覆盖可以继续兜底。请求处理实例
  不跟随插件页总开关。实例指向的插件激活后加载失败时，宿主会按不可用插件在请求入口拒绝并
  返回 500，`optional` 不能兜底。停用请关闭实例；选择“只在渠道添加”的实例还可以从渠道的
  “请求处理插件”字段中移除绑定，“所有请求”或“指定分组”的实例即使移除渠道绑定仍会匹配，
  需要关闭实例或改范围。
- 插件只读请求体和前面插件写的头，不修改请求体；不会解码或上传媒体，只提取文本。
- 如果 NewAPI 的会话保持规则按请求头分组，插件无法读取；这种情况必须在渠道上把该头复制到
  `X-Opencode-Session`，让渠道覆盖保留客户端值。
- 哈希只取首条用户消息的前缀。用户先发问候、再发真正的任务时，会话 ID 仍由首条问候决定；
  这是为保证多轮稳定而定的口径。

## 测试

在仓库根目录运行：

```bash
bun test newapi_plugins/opencode-session-id/
```

测试覆盖会话键优先级、Claude `metadata.user_id` 提取、非会话形式回退、非法值回退、四种协议
的哈希一致性、固定摘要、前缀截断与 Unicode 码点、system 和后续轮次稳定性、已有插件头的
保留、旧式补全跳过、超长 JSON 包装回退及配置校验。测试直接调用插件，不验证 NewAPI 渠道绑定
或上游 HTTP 响应。

上线后至少验证：

- 发一条不带客户端会话头的请求，在 NewAPI 请求日志里确认本插件的 `outbound` 步骤执行，且上游
  不再返回 `MissingSessionID`。
- 发一条带客户端 `x-opencode-session` 的请求，确认渠道请求头覆盖保留了客户端原值；如果使用自建
  的 OpenCode 兼容端点，直接检查收到的请求头。
- 用其他原生会话头验证参数覆盖的 `copy_header` 已生效；没有配置时，确认请求按预期回退到请求体
  会话键或哈希。

`.github/workflows/plugins.yml` 会同时运行本插件和 `context-limit-guard` 的测试。
