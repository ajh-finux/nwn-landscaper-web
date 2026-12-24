- An AI in a live session can export the area with `export_area`, once a person in the chat has asked for it or said yes. It reads
  the chat itself, asks there when nobody has, and never publishes. A yes covers every area it names, for half an hour.
- An AI's path check (`check_paths`) knows the area's drawn walls and bridges. They were left out, so it could call a way clear
  that a wall blocks. It also names each gate that can't be used, and the walkable ground no way leads to.
  It says why a route stops and at which tile, and that every gate can be used when it can.
