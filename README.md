# Homeplot

**English** · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [Français](README.fr.md)

[homeplot.nezirer.com](https://homeplot.nezirer.com) (coming soon) · [Watch the 35-second intro](#homeplot-tour)

**Will a 160 cm bed fit and still leave room to open the door? Try it in Homeplot before you buy.**

![Dragging a 160 cm bed in the plan: it turns red in front of the balcony door and clears when it fits](docs/img/readme-fit.webp)

Drag the bed in front of the balcony door and it turns red. Pull it back and the warning clears. Distances to the walls update as you move.

Homeplot is an open-source home design app that runs in your browser on macOS. Draw your rooms to scale, arrange furniture and walk through the result. Your projects stay on your Mac. You can design without an account or AI.

![A whole flat in the 3D view, with room names and areas](docs/img/readme-home.webp)

## Plan a room from start to finish

1. **Build the floor plan.** Draw walls, import a DXF file or let AI trace a floor-plan photo. Verify the scale and place doors and windows.

   ![Drawing a wall that splits the living room, then adding a door](docs/img/readme-wall.webp)

2. **Try your furniture.** Choose catalog items, import a GLB model or ask AI to model a piece from photos and measurements.
3. **Check the fit.** Measure the space beside the bed, check the door swing and walk through the room at eye level.

   ![Walking through the furnished bedroom at eye level](docs/img/readme-walk.webp)

4. **Compare options.** Duplicate a design, change the flooring or move the bed, then slide between versions from the same viewpoint.
5. **Share your choices.** Save renders, export a dimensioned SVG plan or print a shopping list with prices and product links.

   ![Shopping list grouped by room, with exact sizes](docs/img/readme-list.webp)

## One bedroom, five camera angles

[![Watch a 3D bedroom turn into an AI render](docs/img/homeplot-tour.webp)](#homeplot-tour)

**Consistent AI renders start with the same 3D room.** Frame a view in Render Studio and choose *AI ile fotoğraf*. Homeplot gives an image model a reference for that angle. Move from the doorway to the window and see how the light falls across the same headboard, throw and bedside tables.

The tour shows five pairs of 3D views and AI renders. Small details can change. Use the measured plan to check dimensions before ordering.

## Also included

- **Notes an AI can apply.** Pin a note with photos to the plan. Claude Code, Codex or Gemini can edit the plan from it, and you can undo the result.
- **Surfaces.** Paint each wall separately, choose a floor per room, or use one of five marble and travertine finishes with adjustable slabs and veins.
- **Sockets and switches.** Place them at their real height. The shopping list counts them per room.
- **Light and view.** Set the sun, lamps and window view, then render with the built-in path tracer. No AI needed.

**Bring your own AI.** Use Claude Code, Codex or Gemini through their command-line tools, an Anthropic or OpenAI-compatible API, or a local model through Ollama or LM Studio. Available features depend on the provider.

## Try the sample flat

1. [Download Homeplot for macOS](https://github.com/nezirer/homeplot/archive/refs/heads/main.zip) and unzip it.
2. Double-click `Homeplot.command`. If macOS blocks it, Control-click the file and choose *Open*. The launcher checks for Python 3.9 or newer.
3. Open *Örnek daire* in your browser. Press **1** for the plan, **2** for 3D and **3** to walk around.

The interface is currently in Turkish. The AI render tour uses English labels.

The furnished home in the pictures is a personal project and its custom furniture is not in the download. The sample flat is simpler, and the built-in catalog does not include a bed yet. Add a GLB model or have AI model one.

## Data and optional AI

A local Python server stores projects in `~/.homeplot/` using SQLite and files. Manage backups under *Ayarlar → Veri ve Yedekleme*. Restoring a backup replaces all projects.

AI rendering requires an image-capable CLI or API. If you use a cloud provider, it receives the references needed for the task. The browser loads 3D libraries from jsDelivr.

<a id="homeplot-tour"></a>

## Video

**Watch the narrated 35-second intro**

https://github.com/user-attachments/assets/ba391dd0-9689-454b-b788-7748400c2890

The player below is the 40-second AI render tour.

https://github.com/user-attachments/assets/1405913c-5f67-469d-acc3-445669e2fd41

[Watch in Full HD with sound](https://cdn.jsdelivr.net/gh/nezirer/homeplot@be29423/docs/img/homeplot-tour.mp4)

---

[Full guide](docs/GUIDE.md) · [Architecture](ARCHITECTURE.md) · [Local API](docs/API.md) · [Roadmap](ROADMAP.md) · [MIT license](LICENSE)
