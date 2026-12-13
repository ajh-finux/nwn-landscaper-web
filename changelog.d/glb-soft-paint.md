<!-- markdownlint-disable-file MD041 -->
- **Imported boulders are placed as rocks.** New area from a 3D model places the boulders the engine finds as the library's
  loose rocks and boulders wider than tall, each the one nearest its shape and colour, scaled to its width and sunk a little;
  the dialog's Boulders box leaves them out. The MCP server's `import_model` does the same, with `rocks` to name the models.
- **The MCP server's paint fades at its edges by default.** `stroke` paint, `fill_shape`, roads, stream beds, lakes and coasts
  now blend into the ground round them over a metre or more instead of ending along a line, `list_textures` gives each
  texture's colour, and the instructions ask an AI to keep one surface in textures of nearly one colour.
