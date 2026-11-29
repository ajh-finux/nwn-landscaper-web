# Brush lifecycle and size

Brush size remains a radius in metres (default 6, maximum 50). Paint's effective core still depends on strength. Shared terrain and brush commands use the same radius; MCP terrain_stroke and edit_map accept up to 50. Scatter uses the same control. Ramp width remains capped at its existing shared 50 m full width; road/stream pull remains a distinct 25 m reshape operation. Their sliders explicitly stop at 25 rather than silently shrinking the brush. Inspection radius and path/sample limits are unchanged.

Held sculpt brushes submit at most one unacknowledged dab per browser. Release, cancellation, lost capture, blur, hidden document or tool change ends the held stroke. While the host is behind, new timer dabs are skipped rather than queued. One already submitted dab may still be applied; no submitted operation is retracted or undone. A fresh press is required to resume after cancellation.

Settings-menu integration: extend the existing `BrushSettings` / `initBrushSettings` state and its `brushStorageKey` persistence, not a second limit store. `maxSize(tool)` applies the hard radius ceiling even if a supplied preference limit is higher. A preference may lower the usable maximum but must not raise the shared/local/MCP validation ceiling.
