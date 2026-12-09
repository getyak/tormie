export function captureLocationSnapshot(value) {
  const { latitude, longitude, horizontal_accuracy_meters, captured_at, precision, source } = value ?? {};
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90
    || !Number.isFinite(longitude) || Math.abs(longitude) > 180
    || !Number.isFinite(horizontal_accuracy_meters) || horizontal_accuracy_meters < 0
    || typeof captured_at !== 'string' || !Number.isFinite(Date.parse(captured_at))
    || !['full', 'reduced'].includes(precision) || source !== 'device_one_shot') return null;
  return { latitude, longitude, horizontal_accuracy_meters, captured_at: new Date(captured_at).toISOString(), precision, source };
}

export const PLACE_TEXT_LIMIT = 180;

function placeName(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  return text.length <= limit && !/[\u0000-\u001f\u007f]/.test(text) ? text : '';
}

export function capturePlaceSelection(value) {
  const { id, latitude, longitude, precision } = value ?? {};
  const label = placeName(value?.label, PLACE_TEXT_LIMIT);
  if (typeof id !== 'string' || !/^(?:osm:[NWR]\d+|wikidata:Q\d+|capture:[a-f0-9]+)$/u.test(id) || id.length > 64
      || !label || !['place', 'area'].includes(precision)) return null;
  const hasPoint = Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
  if (!hasPoint && (latitude !== null || longitude !== null || precision !== 'area')) return null;
  const aliases = Array.isArray(value.aliases) ? value.aliases.slice(0, 64) : [];
  return {
    id, label, latitude, longitude, precision,
    detail: placeName(value.detail, PLACE_TEXT_LIMIT),
    category: placeName(value.category, 80),
    aliases: [...new Set(aliases.map(name => placeName(name, PLACE_TEXT_LIMIT)).filter(Boolean))],
  };
}

export function capturePlaceContext(value) {
  const place_text = placeName(value?.place_text, PLACE_TEXT_LIMIT);
  const selected_place = capturePlaceSelection(value?.selected_place);
  const city = placeName(value?.place?.city, 80);
  const district = placeName(value?.place?.district, 80);
  const location = captureLocationSnapshot(value?.location);
  if (!place_text && !selected_place && !city && !location) return null;
  return {
    ...(place_text ? { place_text } : {}),
    ...(selected_place ? { selected_place } : {}),
    ...(city ? { place: { city, ...(district && district !== city ? { district } : {}) } } : {}),
    ...(location ? { location } : {}),
  };
}

// A place edit owns only these fields. Keep writing metadata and other context.
export function replaceCapturePlace(context, place) {
  const rest = { ...context };
  delete rest.place_text;
  delete rest.selected_place;
  delete rest.place;
  delete rest.location;
  const updated = { ...rest, ...capturePlaceContext(place) };
  return Object.keys(updated).length ? updated : null;
}

export function placeSearchURL(text) {
  const query = placeName(text, PLACE_TEXT_LIMIT);
  return query ? 'https://maps.apple.com/?' + new URLSearchParams({ q: query }) : null;
}

export function noteLocation(context) {
  const selected = capturePlaceSelection(context?.selected_place);
  if (selected) {
    const { label, detail, latitude, longitude } = selected;
    const url = latitude === null ? placeSearchURL(detail ? (label + ', ' + detail).slice(0, PLACE_TEXT_LIMIT) : label) :
      'https://maps.apple.com/?' + new URLSearchParams({ ll: latitude + ',' + longitude, q: label });
    return { label, detail, url };
  }
  const place = context?.place;
  const names = [place?.city, place?.district].map(value => placeName(value, 80)).filter(Boolean);
  const typed = placeName(context?.place_text, PLACE_TEXT_LIMIT);
  const { latitude, longitude } = context?.location || {};
  const hasCoordinates = Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
  if (!typed && !names.length && !hasCoordinates) return null;
  const label = typed || [...new Set(names)].join(' · ') || 'Current location';
  const url = hasCoordinates ? `https://maps.apple.com/?ll=${latitude},${longitude}` : placeSearchURL(typed);
  return { label, url };
}
