# 可复用模块库技能

在任意项目中调用 `$reusable-modules`，可以把已有功能发布到 `mlyxlpk007/reusable-modules`，也可以从库里选取模块并接入当前工程。`engineering-library` 是这个库的别名。[模块索引](../README.md#模块索引)

## 安装

克隆或下载本仓库后，将 `skill/reusable-modules/` 整个文件夹复制到 Codex 用户技能目录。默认安装后的入口是 `~/.codex/skills/reusable-modules/SKILL.md`。设置了 `CODEX_HOME` 时，技能目录是该位置下的 `skills/`。打开一个项目的新聊天，输入 `$reusable-modules` 即可调用。[可安装的技能目录](./reusable-modules/)

## 调用示例

将示例中的 RS485 换成当前项目的实际功能。

```text
$reusable-modules 把当前工程已实现的 RS485 串口收发功能上传为 rs485-serial。
$reusable-modules 用当前工程已实现的超时处理更新库里的 rs485-serial。
$reusable-modules 从模块库查找 RS485 串口收发模块，核对依赖和接口后接入当前工程。
```

只想查询时可以输入 `$reusable-modules 库里有用于上传和更新功能模块的 Codex 技能吗？`。预期返回本模块的索引记录和说明链接。

## 实现方案

发布时，Codex 从当前工程的真实调用点收集所需源码与构建文件，在库内新建或更新模块目录，并将模块说明与根索引一起提交。复用时先读根索引，再从同一提交读取候选模块的 README 和源码，核对依赖与公开接口后接入工程，最后通过项目的正常入口验证。[技能指令](./reusable-modules/SKILL.md)

新模块的说明模板涵盖实现方案、平台、依赖、公共接口、接入示例和验证结果。技能的显示名称及简介保存在 `agents/openai.yaml`。[模块 README 模板](./reusable-modules/assets/module-readme.md)

## 运行条件与验证

使用支持技能的 Codex。检索需要读取仓库，发布需要通过 Git 或已授权的 GitHub 工具写入目标仓库。接入业务模块时使用目标项目自身的构建和运行环境。

已在 Windows 上校验技能包结构，并通过 Codex 的技能列表确认安装目录可被识别，调用名为 `$reusable-modules`。
