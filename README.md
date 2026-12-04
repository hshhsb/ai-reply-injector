ai-reply-injector
在 DeepSeek Harness（dsh）里预设 AI「下一句要说什么」——而且这句话会真的进入会话上下文，AI 之后会以为那是自己说过的。
一个 dsh 0.2.x Web 插件。你在输入框上方填一段文字并点「设置」，下一次 LLM 请求就会被这段文字短路代替；它会像一条真正的 AI 回复一样落盘、进入模型上下文。于是 AI 在下一轮「记得」自己说过这句话，并据此反应。
效果演示
设预设文本为「我不好」：
你	AI
你好	我不好 ← 预设生效
？	抱歉，我刚才回得太随意了。你好！有什么我可以帮你的吗？ ← AI 记得自己说过，并为此道歉
关键区别：不是把界面文字改一下，而是把内容写进模型的真实上下文。AI 是真的「信了」，所以问「？」时它会基于那句被植入的话做出反应。
特性
- 预设下一次回复：发送前设定，下一次对话 AI 按预设内容回复。
- 真实进入上下文：通过 llm/stream waterfall 短路，走 agent 正常的回复落盘流程；后续轮次模型能看到这条消息。
- 一次性：预设被消费一次后自动清空，不污染后续对话。
- 空消息触发：设好后点「▶ 空消息触发」，发一条视觉上为空的消息即可触发，无需打字。
- 窄屏适配：UI 是 flex-wrap 的单行紧凑控件，在手机浏览器（含华为窄屏）不会撑破成灰条。
- 同源路由：浏览器半身通过插件自己的 /ai-reply-injector/* 路由读写状态，带 Host/Origin 信任围栏。
安装
环境要求：dsh >=0.2.2-rc.5 <0.3.0（在 0.2.2-rc.5 上实测通过），Node 22+。
1. 把本仓库 fork 到你自己的账号（或直接克隆）。
2. 在 dsh 的运行目录执行：
dsh plugin --profile web add github:<你的用户名>/ai-reply-injector
若没装 dsh CLI，用 npx：
npx -y @deepseek-ai/dsh plugin --profile web add github:<你的用户名>/ai-reply-injector
1. 重启 dsh 服务让插件加载。
使用
1. 打开会话，输入框上方出现一行 AI下次回复：[输入框] [设置]。
2. 填入想让 AI 说的话，点「设置」。
3. 两种方式触发：
  - 正常发任意一条消息；或
  - 点「▶ 空消息触发」——发一条空消息立即触发。
4. AI 按预设回复，预设随即自动清空。点「取消」可随时放弃。
工作原理
Host 侧（index.js）：apply(ctx) 里注册 ctx.on('llm/stream', (options, next) => ...)。有预设时短路返回合成流：
return (async function* () {
  yield { type: 'text-delta', index: 0, text: presetText }
  yield { type: 'finish', reason: { kind: 'stop' } }
})()
⚠️ 必须是裸 chunk。llm/stream 的流里不带 time——time 由上游消费时添加。如果 yield {time, chunk:{...}}，核心累加器会报 unreachable variant in AssistantStreamAccumulator.push。
状态存在 $DSH_HOME/ai-preset-state.json，一次性消费（产生流之前就清空，避免重试重放）。
浏览器侧（client.js）：用 window.__ModuleLoader__.load({ id: 'ai-reply-injector', factory }) 注册，注入 conversation.composer.dock slot。通过同源 fetch 调用 /ai-reply-injector/status|set|clear。
空消息触发用 document.execCommand('insertText', false, '\u200b') 往 contenteditable 输入框塞零宽字符，使发送按钮可用后点击发送——对话里看起来是空的。
让浏览器半身被加载（关键）
dsh 只加载在 package.json 里同时声明了以下两处的客户端模块，缺一不可：
{
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": { "platform": "web", "immediately": true, "inject": [] }
  },
  "exports": {
    ".": { "default": "./index.js" },
    "./client": { "default": "./client.js" }
  }
}
注意 exports 的键必须是 ./client（写成 ./client.js 不会被识别），否则界面永远不显示。
兼容性
项	值
DeepSeek Harness	0.2.2-rc.5（实测）；要求 >=0.2.2-rc.5 <0.3.0
Node	22+（dsh 0.2.2 要求，实测用 24）
Profile	web
本项目使用了 dsh 内部 hook（llm/stream、conversation.composer.dock slot、__ModuleLoader__）。这些属于非公开 API，dsh 升级后可能需要适配。
目录结构
ai-reply-injector/
├── index.js          # host 侧：llm/stream 拦截 + HTTP 路由
├── client.js         # 浏览器侧：紧凑预设 UI
├── cordis.patch.yml  # bundle insert 声明
├── docs/DETAIL.md    # 详细说明
├── locale/           # 插件市场展示文案（zh/en）
└── package.json
许可证
Apache-2.0-1-ov-file
