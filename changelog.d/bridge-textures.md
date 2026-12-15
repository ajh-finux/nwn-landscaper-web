<!-- markdownlint-disable-file MD041 -->
- **A bridge's parts take the textures you pick.** In Draw > Bridge, **Textures** shows each part of the style (a plank
  bridge's deck and wood, an arch's paving and stone, a rope bridge's slats, rope and posts) with its swatch: click one to pick
  another from thumbnails of the game's and the haks' textures, those the part is likely made of first, or search them by name.
  **×** puts the style's own back; each change is one Ctrl+Z. The AI picks them too: `draw_bridge` takes `textures`, and
  `find_game_textures` finds them by name with each one's colour. Needs the engine's 0.19.5.
- **A bridge can be as narrow as 2 m**, for a rope bridge that takes one creature at a time. A new one is still 4 m, room for
  two to pass.
