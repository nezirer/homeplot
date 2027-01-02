<div align="center">

<img src="docs/img/logo.svg" width="72" alt="">

# Homeplot

**放下一张 160 厘米宽的床后，房门还能完全打开吗？买之前，先用 Homeplot 试一试。**

[English](README.md) · [Türkçe](README.tr.md) · **简体中文** · [Français](README.fr.md)

![macOS](https://img.shields.io/badge/macOS-b4552d) ![MIT](https://img.shields.io/badge/MIT-b4552d) ![Python 3.9+](https://img.shields.io/badge/Python_3.9%2B-b4552d) ![无需账号](https://img.shields.io/badge/%E6%97%A0%E9%9C%80%E8%B4%A6%E5%8F%B7-b4552d)

**[下载](https://github.com/nezirer/homeplot/archive/refs/heads/main.zip) · [观看视频](#homeplot-intro) · [使用指南（英文）](docs/GUIDE.md)**

</div>

![同一间卧室、同一视角：左侧为三维视图，右侧为 AI 渲染图](docs/img/readme-hero.webp)

![在平面图中拖动 160 厘米宽的床：挡住阳台门时变红，位置合适时警告消失](docs/img/readme-fit.webp)

Homeplot 是一款在 macOS 浏览器中运行的开源家居设计工具：按实际尺寸绘制户型、摆放家具，再从第一人称视角走进房间。项目保存在自己的 Mac 上，无需注册账号，也可以不用 AI 完成设计。

<a id="homeplot-intro"></a>

## 35 秒介绍

英文旁白。

https://github.com/user-attachments/assets/ba391dd0-9689-454b-b788-7748400c2890

## 安装

1. [下载 macOS 版 Homeplot](https://github.com/nezirer/homeplot/archive/refs/heads/main.zip) 并解压。
2. 双击 `Homeplot.command`。macOS 首次会阻止打开：请前往“系统设置 → 隐私与安全”，向下滚动并点按“仍要打开”。在 macOS 14 或更早版本上，也可以按住 Control 键点按文件，然后选择“打开”。启动程序会检查是否已安装 Python 3.9 或更高版本。
3. 在浏览器中打开 *Örnek daire*（示例公寓）。按 **1** 查看平面图，按 **2** 进入三维视图，按 **3** 漫游。

应用界面目前为土耳其语，AI 渲染演示视频使用英文标签。

图中布置好的住宅是个人项目，其中的定制家具不包含在下载内容中。示例公寓更为简单，内置目录目前也没有床。你可以导入 GLB 模型，或让 AI 建模。

## 从户型图到购物清单

1. **绘制户型。** 手动画墙、导入 DXF 文件，或让 AI 根据户型图照片描绘平面图。核对比例后，添加门窗。

   ![画一道墙把客厅一分为二，再添加一扇门](docs/img/readme-wall.webp)

2. **摆放家具。** 从目录中挑选家具，导入 GLB 模型，或提供照片和尺寸，让 AI 为你的家具建模。

   ![整套住宅的三维视图，标有房间名称和面积](docs/img/readme-home.webp)

3. **检查通行空间。** 测量床边的空隙，检查开门时是否会碰到家具，再以人眼高度在房间里走一圈。把床拖到阳台门前，它会变红；移开后警告随即消失。

   ![以人眼高度走过布置好的卧室](docs/img/readme-walk.webp)

4. **比较方案。** 复制设计，更换地板或移动床的位置。拖动分隔线，从同一角度对比两种方案。
5. **分享成果。** 保存渲染图，导出带尺寸标注的 SVG 平面图，或打印包含价格和商品链接的购物清单。

   ![按房间分组并标明尺寸的购物清单](docs/img/readme-list.webp)

## 同一间卧室，五个视角

[![观看三维卧室视图与 AI 渲染图的对比](docs/img/homeplot-tour.webp)](#homeplot-tour)

**让不同角度的 AI 渲染图保持一致，关键在于使用同一个三维场景。** 在渲染工作室中选好角度，点击 *AI ile fotoğraf*。Homeplot 会把这个角度的三维视图交给图像生成模型作为参考。从门口走到窗边，看看光线如何落在同一张床的床头板、床毯和两侧的床头柜上。

视频展示了五组视角相同的三维视图与 AI 渲染图。生成的图像在细节上可能有差异，购买家具前请以标注尺寸的平面图为准。

<a id="homeplot-tour"></a>

40 秒 AI 渲染演示：

https://github.com/user-attachments/assets/1405913c-5f67-469d-acc3-445669e2fd41

[观看全高清有声版](https://cdn.jsdelivr.net/gh/nezirer/homeplot@be29423/docs/img/homeplot-tour.mp4)

## 更多功能

| 功能 | 说明 |
|---|---|
| **可交给 AI 执行的备注** | 在平面图上添加带照片的备注，让 Claude Code、Codex 或 Gemini 据此修改户型，结果可以撤销。 |
| **墙面与地面** | 每面墙可单独上色，每个房间可选择不同地板。另有五种大理石和洞石饰面，可调整板材尺寸与纹理。 |
| **插座与开关** | 按实际高度放置，购物清单会按房间统计数量。 |
| **光线与窗景** | 设置阳光、灯具和窗外景色，再用内置路径追踪器渲染，无需 AI。 |

## AI、数据与隐私

**使用你自己的 AI。** 可通过命令行工具使用 Claude Code、Codex 或 Gemini，也可连接 Anthropic 或兼容 OpenAI 的 API，或通过 Ollama、LM Studio 使用本地模型。可用功能因服务商而异。

本地 Python 服务器将项目保存在 `~/.homeplot/` 目录下的 SQLite 数据库和文件中。你可以在 *Ayarlar → Veri ve Yedekleme*（设置 → 数据与备份）中管理备份。恢复备份会替换所有项目。

AI 渲染需要支持图像生成的命令行工具或 API。使用云端服务时，所选服务商会收到任务所需的参考资料。浏览器从 jsDelivr 加载三维图形库。

## 开发与贡献

```sh
npm install
npm test
```

应用无需构建。只有运行测试和导出家具模型（包括 AI 建模任务）时才需要 Node.js 22.15 或更高版本。

提交 pull request 前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)，待办事项见[开发路线图](ROADMAP.md)。更多资料：[系统架构](ARCHITECTURE.md) · [本地 API](docs/API.md)（英文）。

## 致谢

基于 [three.js](https://threejs.org) 和 [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) 构建。地板纹理和窗外景色来自 [Poly Haven](https://polyhaven.com)（CC0），大理石和洞石纹理来自 [ambientCG](https://ambientcg.com)（CC0，[来源](assets/marble/README.md)）。

## 许可证

[MIT](LICENSE)
