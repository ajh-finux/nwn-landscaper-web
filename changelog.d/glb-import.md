- **New area from a 3D model.** File > New area from a 3D model takes a diorama of land as a GLB file (an AI model maker's):
  pick its size in tiles, how tall its heights are and how much to smooth them, and the engine answers with the model from
  above, its heights and its colour groups. Give each group a texture (the library's, as the Paint panel lists them, its
  suggestion first) and say what it is, tick roads, water, tree patches and buildings, and Create makes the area with the
  model laid over it as a map. The roads, lakes, river beds with their pools and waterfalls are then drawn with Draw's own
  tools, the tree patches planted as closed forest edges with the trees you pick (Scatter's mix by default), and each
  building marked by a waypoint with a map note: every one is one undo step, and the status line says what was drawn and why
  anything was not. It needs an engine with the GLB import route, and shows only to those who may make areas there. The MCP
  server's `import_model` does the same for an AI in a shared session.
