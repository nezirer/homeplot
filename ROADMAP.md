# Roadmap

Open work, roughly in order. When you finish an item, remove it in the same commit.

## AI
- [ ] Jobs API in `serve.py` (`/api/jobs`), runners (Claude Code headless, model API), providers (Anthropic,
      OpenAI-compatible), keys in `~/.homeplot/config.json`, "Yapay zekâ" settings tab. Design: `ARCHITECTURE.md`.
- [ ] Job `plan-from-image`: floor-plan photo → new project; wire the start screen's "Kat planı fotoğrafından".
- [ ] Job `model-from-request` from the catalog request list; `fix-notes` button for Claude Code.
- [ ] CAD import (DXF first) and a scale step (pick a known length on the image).

## App
- [ ] English interface (i18n), switched by Ayarlar → Arayüz dili (`ev-lang`).
- [ ] New project "Duvarları kendin çiz": rooms/floors from drawn walls.
- [ ] Texture library: own floor/wall textures (name, real size, maps) and textures from photos.
- [ ] Server-side storage option (SQLite) for designs, photos and user models, so a design is not tied to one browser.
- [ ] Yapı: a room split off by a drawn wall does not take `trim`/`coffer`/`drop`; a dragged door can overlap another
      opening; no screen for rejected close-time saves.
- [ ] Lamps as GLB models and a per-item light switch; window views in the raster view.
- [ ] UI polish: dialogs instead of `prompt`/`confirm`, keyboard access to file pickers, phone layout of Liste.
- [ ] Packaged builds (no Python needed): optional, after the AI jobs land.
