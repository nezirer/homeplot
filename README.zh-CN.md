# Homeplot

[English](README.md) · [Türkçe](README.tr.md) · **简体中文** · [Français](README.fr.md)

[homeplot.nezirer.com](https://homeplot.nezirer.com) （即将上线） · [观看 40 秒演示](#homeplot-tour)

**放下一张 160 厘米宽的床后，房门还能完全打开吗？买之前，先用 Homeplot 试一试。**

[![观看三维卧室视图与 AI 渲染图的对比](docs/img/homeplot-tour.webp)](#homeplot-tour)

Homeplot 是一款在 macOS 浏览器中运行的开源家居设计工具。你可以按实际尺寸绘制户型、摆放家具，再从第一人称视角走进房间。项目保存在自己的 Mac 上。无需注册账号，也可以不用 AI 完成设计。

## 同一间卧室，五个视角

**让不同角度的 AI 渲染图保持一致，关键在于使用同一个三维场景。** 在渲染工作室中选好角度，点击 *AI ile fotoğraf*。Homeplot 会把这个角度的三维视图交给图像生成模型作为参考。从门口走到窗边，看看光线如何落在同一张床的床头板、床毯和两侧的床头柜上。

视频展示了五组视角相同的三维视图与 AI 渲染图。生成的图像在细节上可能有差异，购买家具前请以标注尺寸的平面图为准。

## 从户型图到购物清单

1. **绘制户型。** 手动画墙、导入 DXF 文件，或让 AI 根据户型图照片描绘平面图。核对比例后，添加门窗。
2. **摆放家具。** 从目录中挑选家具，导入 GLB 模型，或提供照片和尺寸，让 AI 为你的家具建模。
3. **检查通行空间。** 测量床边的空隙，检查开门时是否会碰到家具，再以人眼高度在房间里走一圈。
4. **比较方案。** 复制设计，更换地板或移动床的位置。拖动分隔线，从同一角度对比两种方案。
5. **分享成果。** 保存渲染图，导出带尺寸标注的 SVG 平面图，或打印包含价格和商品链接的购物清单。

## 体验示例公寓

1. [下载 macOS 版 Homeplot](https://github.com/nezirer/homeplot/archive/refs/heads/main.zip) 并解压。
2. 双击 `Homeplot.command`。如果 macOS 阻止打开，请按住 Control 键点按文件，然后选择“打开”。启动程序会检查是否已安装 Python 3.9 或更高版本。
3. 在浏览器中打开 *Örnek daire*（示例公寓）。按 **1** 查看平面图，按 **2** 进入三维视图，按 **3** 漫游。

应用界面目前为土耳其语，演示视频使用英文标签。

## 数据存储与可选的 AI 功能

本地 Python 服务器将项目保存在 `~/.homeplot/` 目录下的 SQLite 数据库和文件中。你可以在 *Ayarlar → Veri ve Yedekleme*（设置 → 数据与备份）中管理备份。恢复备份会替换所有项目。

AI 渲染需要支持图像生成的命令行工具或 API。使用云端服务时，所选服务商会收到任务所需的参考资料。浏览器从 jsDelivr 加载三维图形库。

<a id="homeplot-tour"></a>

## 演示视频

https://github.com/user-attachments/assets/1405913c-5f67-469d-acc3-445669e2fd41

[观看全高清有声版](https://cdn.jsdelivr.net/gh/nezirer/homeplot@be29423/docs/img/homeplot-tour.mp4)

---

[完整指南（英文）](docs/GUIDE.md) · [系统架构](ARCHITECTURE.md) · [本地 API](docs/API.md) · [开发路线图](ROADMAP.md) · [MIT 许可证](LICENSE)
