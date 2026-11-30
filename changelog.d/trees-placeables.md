<!-- markdownlint-disable-file MD041 -->
- **Trees as placeables** in the Export settings dialog, off by default: on, the area's trees (objects over 4 m tall) are
  written as static placeables the game draws from its own model, instead of a copy in every tile they stand over, and keep
  their shadows and footprint. The vale showcase's hak went from 82 to 58 MB, the forest's from 301 to 222 MB. Needs an engine
  with the setting ([Trees as placeables](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#trees-as-placeables)).
