# magpie-keyhole

Magpie 的 [Keyhole](https://github.com/Niko1221/Keyhole) 推理引擎监控页面插件。

## 推荐中转站

[Starss API](https://api.starss.cc) —— 统一 API 网关，一个接口接入海量 AI 模型（OpenAI / Claude / Gemini / DeepSeek / Qwen 等），兼容 OpenAI / Anthropic 协议，支持流式输出与多款常用客户端。

## 功能

- 查看 Keyhole 引擎状态、模型版本、GPU 显存/温度/功耗
- 当前请求上下文窗口：与 Magpie 路由页同源解析，支持色块地图 / 方块网格切换和悬浮提示
- 请求速度、预填充/生成吞吐、提示词缓存命中、最近请求台账（含每条请求电费估算）
- 显存与系统内存卡片、Keyhole 进程状态
- 按 GPU 功耗与电价估算每小时电费、今日电费、累计电费（持久化）
- 日志窗口（默认折叠，最近 N 行，告警/错误高亮）
- 在无审查模型与官方模型之间切换（模型文件路径可配置）

## 安装

```bash
magpie plugin add /path/to/magpie-keyhole --yes
```

重启 Magpie 后，在侧栏打开「Keyhole 引擎」即可。

## 配置

所有字段都是可选的：未设置时使用 `package.json` 里 `magpie.options` 的默认值。可以在 Magpie 的插件设置
（Plugin options）里填写，或用命令行覆盖：

```bash
# 查看当前生效的选项（没有单独设置时会列出自带的默认值）
magpie plugin options magpie-keyhole

# 按自己的机器覆盖部分字段，未写的字段仍用默认值
magpie plugin options magpie-keyhole '{"ramGb": 32, "ctx": 131072, "parkGb": 24}'

# 清除覆盖，回到默认值
magpie plugin options magpie-keyhole off
```

路径类字段均支持跨平台写法：

- `~` 展开为用户主目录（Windows 同样适用）
- `$VAR` / `${VAR}` / `%VAR%` 展开为环境变量
- 相对路径（包含路径分隔符时）相对用户主目录解析
- 仅写命令名（如 `keyhole-cli`）时从 `PATH` 查找

### 路径与基础

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `port` | `3491` | 插件本地服务端口 |
| `keyholeDir` | `~/llm/engines/keyhole/0.1.30` | Keyhole 程序目录（工作目录） |
| `binaryPath` | `~/llm/engines/keyhole/0.1.30/keyhole-cli` | keyhole-cli 可执行文件路径；Windows 可填 `keyhole-cli.cmd` |
| `modelPath` | `~/llm/models/qwen4-35b-a3b/abliterated/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf` | 无审查模型文件路径（GGUF 第一分片） |
| `officialModelPath` | `~/llm/models/qwen4-35b-a3b/official/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf` | 官方模型文件路径（GGUF 第一分片） |
| `abliteratedModelName` | `qwen4-35b-abliterated` | 无审查模型在 Keyhole `settings.json` 与 API 中的名称 |
| `officialModelName` | `qwen4-35b-official` | 官方模型在 Keyhole `settings.json` 与 API 中的名称 |
| `logFile` | `~/llm/data/keyhole/serve.log` | Keyhole 输出日志（启动时会轮转为 `.prev`） |
| `energyFile` | 日志同目录下 `electricity.json` | 电费累计持久化文件 |
| `settingsFile` | Keyhole 数据目录下 `settings.json`（Linux 为 `~/.local/share/Keyhole/settings.json`） | 切换模型时同步写入的 Keyhole 配置文件 |
| `enginePort` | `8080` | Keyhole OpenAI/Anthropic API 端口 |
| `gpuName` | 自动探测 | 手动指定界面显示的 GPU 名称 |
| `electricityPrice` | `0.88` | 电价（元/度，kWh） |
| `recentLimit` | `50` | 最近请求列表最大条数（1–500） |

### 引擎启动与内存调优

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `ctx` | `262144` | 上下文长度（`--ctx`）；支持整数或 `64k` 写法，范围 4096–1048576（Qwen4-35B-A3B 实际上限 262144） |
| `ramGb` | `"auto"` | 锁定给 experts 的系统内存（`--ram-gb`）。正整数（GB，至少 8，最大为物理内存 − 4）；`"auto"` 为物理内存的一半（32 GB 机器约 16，64 GB 机器约 31） |
| `parkConversations` | `2` | 同时留在内存里的会话上下文数（`KEYHOLE_PARK`，0–16，0 为关闭） |
| `parkGb` | `"auto"` | 所有被停放上下文最多占用的内存（`KEYHOLE_PARK_GB`）。正整数或 `"auto"`（约物理内存的三分之一，8–64 GB） |
| `env` | `{}` | 额外传给 Keyhole 进程的环境变量（字符串键值），例如 `{"KEYHOLE_KVRAM":"1"}`；同名变量会覆盖上面的 `KEYHOLE_PARK` / `KEYHOLE_PARK_GB` |
| `extraArgs` | `[]` | 追加到 `keyhole-cli serve` 的额外参数；数组（`["--no-mtp"]`）或字符串（`"--flag value"`） |

`ramGb` 与 `parkGb` 的 `"auto"` 只按物理内存计算：内存升级后无需改配置，多出来的内存会自动分给 experts 和会话停放。
如果机器上还跑着别的占内存服务，直接填具体数字即可（例如 `"ramGb": 24, "parkGb": 24`）。
这些参数在下一次“切换模型”/重启 Keyhole 时生效；`/api/status` 的 `config` 会返回解析后的实际值，以及
`ramGbSetting` / `parkGbSetting` 里的原始设置（`"auto"` 或数字）。

> 切换模型时，插件会把配置的模型路径同步到 Keyhole 的 `settings.json` 对应自有模型条目（自动寻找同目录的第二分片与 `mmproj*.gguf`）。

## 说明

- 电费按 GPU 功耗估算，不包含 CPU、主板等整机其他部件功耗；累计值保存在 `energyFile` 中，跨重启保留，跨天自动清零今日用量。
- 在 Linux 上切换模型使用 `systemd-run` 启停 `keyhole.service`；其他平台会回退到独立进程启动。
- 数据仅在本机读取与展示，不上传任何信息。
- 日志与 Keyhole 设置均只读/本地修改；页面只读展示引擎数据。

## 作者

JiXieShi — <https://github.com/jixishi>

仓库：<https://github.com/jixishi/magpie-keyhole>

## 许可

MIT
