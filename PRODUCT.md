# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Homeplot is for people arranging their own homes without CAD experience. They may have a floor plan, a photo of a sofa and a few measurements. They want to try that sofa in their room and see whether people can still walk past it.

## Product Purpose

The first priority is to turn familiar material into an editable model quickly with AI. Success means someone can recognize their home, check its dimensions and try a furniture arrangement without learning how to draw a floor plan or build a 3D object.

## Positioning

Homeplot connects two AI workflows in one local project. A floor plan image becomes editable rooms, walls and openings. Furniture photos and supplied dimensions become reusable 3D models. The user can place those pieces in the same home, measure clearances and compare alternatives at eye level.

## Operating Context

The open-source app runs in a browser through a local Python server. The first release supports macOS and the interface is in Turkish. One project represents one home. Plan, 3D Dekor and Gez show the same home from different perspectives.

## Capabilities and Constraints

- Users can also draw walls, start with a rectangular room or import DXF. Keep manual editing available without an AI provider.
- Users can compare design variants, save renders and prepare a shopping list. Notes and furniture requests belong to the home across variants.
- Plans, designs and assets are stored locally. AI jobs use the chosen provider. Remote providers receive the relevant inputs, which can include private photos, plans and notes. Local models are an option.

## Evidence on Hand

`projects/ev/plan.json` is the fictional Örnek daire. Use it for demonstrations. The guides in `assets/help/` illustrate project creation, furniture placement, measurement and rendering.

## Product Principles

1. Help people get from a plan or photo to their first editable result quickly. Ask for dimensions in terms they can measure at home.
2. Let people check and correct AI output before relying on it for a purchase or layout decision.
3. Explain where personal material goes before the user sends it to an AI provider.
4. Make experimentation reversible. Preserve the original layout when trying alternatives and surface unsaved changes.

## Accessibility & Inclusion

Use everyday Turkish for tasks and explain technical terms where they arise. Preserve keyboard navigation, dialog focus handling, file selection feedback and tap alternatives to dragging furniture.
