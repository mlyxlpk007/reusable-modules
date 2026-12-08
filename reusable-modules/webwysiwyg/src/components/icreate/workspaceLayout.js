// Browser workspace preferences are separate from editable project data.
export const DEFAULT_WORKSPACE_SETTINGS = Object.freeze({
  version: 2,
  resourceWidth: 240,
  inspectorWidth: 340,
  resourcesOpen: true,
  inspectorOpen: true,
  grid: false,
  led: false
});

function preferenceSource(value) {
  try {
    const source = typeof value === 'string' ? JSON.parse(value) : value;
    return source && typeof source === 'object' && !Array.isArray(source) ? source : {};
  } catch { return {}; }
}

function ownValue(source, key) {
  try { return Object.hasOwn(source, key) ? source[key] : undefined; }
  catch { return undefined; }
}

const widthValue = (value, fallback, minimum, maximum) => typeof value === 'number' && Number.isFinite(value)
  ? Math.max(minimum, Math.min(maximum, Math.round(value))) : fallback;
const booleanValue = (value, fallback) => typeof value === 'boolean' ? value : fallback;

export function normalizeWorkspaceSettings(value) {
  const source = preferenceSource(value), defaults = DEFAULT_WORKSPACE_SETTINGS;
  const resourceWidth = ownValue(source, 'resourceWidth');
  return {
    version: defaults.version,
    resourceWidth: widthValue(resourceWidth === undefined ? ownValue(source, 'leftWidth') : resourceWidth, defaults.resourceWidth, 200, 360),
    inspectorWidth: widthValue(ownValue(source, 'inspectorWidth'), defaults.inspectorWidth, 280, 440),
    resourcesOpen: booleanValue(ownValue(source, 'resourcesOpen'), defaults.resourcesOpen),
    inspectorOpen: booleanValue(ownValue(source, 'inspectorOpen'), defaults.inspectorOpen),
    grid: booleanValue(ownValue(source, 'grid'), defaults.grid),
    led: booleanValue(ownValue(source, 'led'), defaults.led)
  };
}

// Focus and narrow-screen drawers are transient. Deriving visibility never
// changes the saved open/closed preferences or pane widths.
export function workspaceVisibility(settings, options = {}) {
  const preferences = normalizeWorkspaceSettings(settings);
  const { width, focusMode = false, drawer = null } = options || {};
  const viewportWidth = typeof width === 'number' && Number.isFinite(width) && width > 0 ? width : 1440;
  const compact = viewportWidth < 1180, mobile = viewportWidth < 820;
  return {
    compact,
    mobile,
    resources: !focusMode && preferences.resourcesOpen && (!mobile || drawer === 'resources'),
    inspector: !focusMode && preferences.inspectorOpen && (!compact || drawer === 'inspector'),
    resourcesOverlay: mobile,
    inspectorOverlay: compact
  };
}
