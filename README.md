# magpie-keyhole

Magpie 的 [Keyhole](https://github.com/Niko1221/Keyhole) 推理引擎监控页面插件。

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

所有路径均支持跨平台写法：

- `~` 展开为用户主目录（Windows 同样适用）
- `$VAR` / `${VAR}` / `%VAR%` 展开为环境变量
- 相对路径（包含路径分隔符时）相对用户主目录解析
- 仅写命令名（如 `keyhole-cli`）时从 `PATH` 查找

可通过 Magpie 插件配置（package.json 的 `magpie.options` 默认值，或
`magpie plugin options magpie-keyhole '<json>'`）修改：

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `port` | `3491` | 插件本地服务端口 |
| `keyholeDir` | `~/llm/engines/keyhole/0.1.30` | Keyhole 程序目录（工作目录） |
| `binaryPath` | `~/llm/engines/keyhole/0.1.30/keyhole-cli` | keyhole-cli 可执行文件路径；Windows 可填 `keyhole-cli.cmd` |
| `modelPath` | `~/llm/models/qwen4-35b-a3b/abliterated/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf` | 无审查模型文件路径（GGUF 第一分片） |
| `officialModelPath` | `~/llm/models/qwen4-35b-a3b/official/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf` | 官方模型文件路径（GGUF 第一分片） |
| `logFile` | `~/llm/data/keyhole/serve.log` | Keyhole 输出日志（启动时会轮转为 `.prev`） |
| `energyFile` | 日志同目录下 `electricity.json` | 电费累计持久化文件 |
| `enginePort` | `8080` | Keyhole OpenAI/Anthropic API 端口 |
| `ramGb` | `16` | 传给 `keyhole-cli serve --ram-gb` 的值 |
| `electricityPrice` | `0.88` | 电价（元/度，kWh） |
| `recentLimit` | `50` | 最近请求列表最大条数（1–500） |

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
