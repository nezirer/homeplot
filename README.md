# Homeplot

**English** · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [Français](README.fr.md)

[homeplot.nezirer.com](https://homeplot.nezirer.com) (coming soon) · [Watch the 40-second tour](#homeplot-tour)

**Will a 160 cm bed fit and still leave room to open the door? Try it in Homeplot before you buy.**

[![Watch a 3D bedroom turn into an AI render](docs/img/homeplot-tour.webp)](#homeplot-tour)

Homeplot is an open-source home design app that runs in your browser on macOS. Draw your rooms to scale, arrange furniture and walk through the result. Your projects stay on your Mac. You can design without an account or AI.

## One bedroom, five camera angles

**Consistent AI renders start with the same 3D room.** Frame a view in Render Studio and choose *AI ile fotoğraf*. Homeplot gives an image model a reference for that angle. Move from the doorway to the window and see how the light falls across the same headboard, throw and bedside tables.

The tour shows five pairs of 3D views and AI renders. Small details can change. Use the measured plan to check dimensions before ordering.

## Plan a room from start to finish

1. **Build the floor plan.** Draw walls, import a DXF file or let AI trace a floor-plan photo. Verify the scale and place doors and windows.
2. **Try your furniture.** Choose catalog items, import a GLB model or ask AI to model a piece from photos and measurements.
3. **Check the fit.** Measure the space beside the bed, check the door swing and walk through the room at eye level.
4. **Compare options.** Duplicate a design, change the flooring or move the bed, then slide between versions from the same viewpoint.
5. **Share your choices.** Save renders, export a dimensioned SVG plan or print a shopping list with prices and product links.

## Try the sample flat

1. [Download Homeplot for macOS](https://github.com/nezirer/homeplot/archive/refs/heads/main.zip) and unzip it.
2. Double-click `Homeplot.command`. If macOS blocks it, Control-click the file and choose *Open*. The launcher checks for Python 3.9 or newer.
3. Open *Örnek daire* in your browser. Press **1** for the plan, **2** for 3D and **3** to walk around.

The interface is currently in Turkish. The tour uses English labels.

## Data and optional AI

A local Python server stores projects in `~/.homeplot/` using SQLite and files. Manage backups under *Ayarlar → Veri ve Yedekleme*. Restoring a backup replaces all projects.

AI rendering requires an image-capable CLI or API. If you use a cloud provider, it receives the references needed for the task. The browser loads 3D libraries from jsDelivr.

<a id="homeplot-tour"></a>

## Video

https://github.com/user-attachments/assets/1405913c-5f67-469d-acc3-445669e2fd41

[Watch in Full HD with sound](https://cdn.jsdelivr.net/gh/nezirer/homeplot@be29423/docs/img/homeplot-tour.mp4)

---

[Full guide](docs/GUIDE.md) · [Architecture](ARCHITECTURE.md) · [Local API](docs/API.md) · [Roadmap](ROADMAP.md) · [MIT license](LICENSE)
