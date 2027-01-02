<div align="center">

<img src="docs/img/logo.svg" width="72" alt="">

# Homeplot

**Will a 160 cm bed fit and still leave room to open the door? Try it in Homeplot before you buy.**

**English** · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [Français](README.fr.md)

![macOS](https://img.shields.io/badge/macOS-b4552d) ![MIT](https://img.shields.io/badge/MIT-b4552d) ![Python 3.9+](https://img.shields.io/badge/Python_3.9%2B-b4552d) ![no account needed](https://img.shields.io/badge/no_account_needed-b4552d)

**[Download](https://github.com/nezirer/homeplot/archive/refs/heads/main.zip) · [Watch the video](#homeplot-intro) · [Guide](docs/GUIDE.md)**

</div>

![The same bedroom from the same angle: the 3D view on the left, the AI render on the right](docs/img/readme-hero.webp)

![Dragging a 160 cm bed in the plan: it turns red in front of the balcony door and clears when it fits](docs/img/readme-fit.webp)

Homeplot is an open-source home design app that runs in your browser on macOS: draw your rooms to scale, arrange furniture and walk through the result. Your projects stay on your Mac, and you can design without an account or AI.

<a id="homeplot-intro"></a>

## 35-second intro

Narrated in English.

https://github.com/user-attachments/assets/ba391dd0-9689-454b-b788-7748400c2890

## Install

1. [Download Homeplot for macOS](https://github.com/nezirer/homeplot/archive/refs/heads/main.zip) and unzip it.
2. Double-click `Homeplot.command`. macOS blocks it the first time: open *System Settings → Privacy & Security*, scroll down and click *Open Anyway*. On macOS 14 or earlier you can Control-click the file and choose *Open* instead. The launcher checks for Python 3.9 or newer.
3. Open *Örnek daire* in your browser. Press **1** for the plan, **2** for 3D and **3** to walk around.

The interface is currently in Turkish. The AI render tour uses English labels.

The furnished home in the pictures is a personal project and its custom furniture is not in the download. The sample flat is simpler, and the built-in catalog does not include a bed yet. Add a GLB model or have AI model one.

## Plan a room from start to finish

1. **Build the floor plan.** Draw walls, import a DXF file or let AI trace a floor-plan photo. Verify the scale and place doors and windows.

   ![Drawing a wall that splits the living room, then adding a door](docs/img/readme-wall.webp)

2. **Try your furniture.** Choose catalog items, import a GLB model or ask AI to model a piece from photos and measurements.

   ![A whole flat in the 3D view, with room names and areas](docs/img/readme-home.webp)

3. **Check the fit.** Measure the space beside the bed, check the door swing and walk through the room at eye level. Drag the bed in front of the balcony door and it turns red. Pull it back and the warning clears.

   ![Walking through the furnished bedroom at eye level](docs/img/readme-walk.webp)

4. **Compare options.** Duplicate a design, change the flooring or move the bed, then slide between versions from the same viewpoint.
5. **Share your choices.** Save renders, export a dimensioned SVG plan or print a shopping list with prices and product links.

   ![Shopping list grouped by room, with exact sizes](docs/img/readme-list.webp)

## One bedroom, five camera angles

[![Watch a 3D bedroom turn into an AI render](docs/img/homeplot-tour.webp)](#homeplot-tour)

**Consistent AI renders start with the same 3D room.** Frame a view in Render Studio and choose *AI ile fotoğraf*. Homeplot gives an image model a reference for that angle. Move from the doorway to the window and see how the light falls across the same headboard, throw and bedside tables.

The tour shows five pairs of 3D views and AI renders. Small details can change. Use the measured plan to check dimensions before ordering.

<a id="homeplot-tour"></a>

40-second AI render tour:

https://github.com/user-attachments/assets/1405913c-5f67-469d-acc3-445669e2fd41

[Watch in Full HD with sound](https://cdn.jsdelivr.net/gh/nezirer/homeplot@be29423/docs/img/homeplot-tour.mp4)

## Also included

| Feature | What you can do |
|---|---|
| **Notes an AI can apply** | Pin a note with photos to the plan. Claude Code, Codex or Gemini can edit the plan from it, and you can undo the result. |
| **Surfaces** | Paint each wall separately, choose a floor per room, or use one of five marble and travertine finishes with adjustable slabs and veins. |
| **Sockets and switches** | Place them at their real height. The shopping list counts them per room. |
| **Light and view** | Set the sun, lamps and window view, then render with the built-in path tracer. No AI needed. |

## AI, data and privacy

**Bring your own AI.** Use Claude Code, Codex or Gemini through their command-line tools, an Anthropic or OpenAI-compatible API, or a local model through Ollama or LM Studio. Available features depend on the provider.

A local Python server stores projects in `~/.homeplot/` using SQLite and files. Manage backups under *Ayarlar → Veri ve Yedekleme*. Restoring a backup replaces all projects.

AI rendering requires an image-capable CLI or API. If you use a cloud provider, it receives the references needed for the task. The browser loads 3D libraries from jsDelivr.

## Development and contributing

```sh
npm install
npm test
```

The app has no build step. Node.js 22.15 or newer is only needed for the tests and for exporting furniture models, including AI modeling jobs.

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request, and the [roadmap](ROADMAP.md) for open work. More detail: [architecture](ARCHITECTURE.md) · [local API](docs/API.md).

## Credits

Built on [three.js](https://threejs.org) and [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer). Floor textures and window views come from [Poly Haven](https://polyhaven.com) (CC0), marble and travertine textures from [ambientCG](https://ambientcg.com) (CC0, [sources](assets/marble/README.md)).

## License

[MIT](LICENSE)
