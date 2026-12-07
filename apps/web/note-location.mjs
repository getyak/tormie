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

export function capturePlaceContext(value) {
  const place_text = placeName(value?.place_text, PLACE_TEXT_LIMIT);
  const city = placeName(value?.place?.city, 80);
  const district = placeName(value?.place?.district, 80);
  const location = captureLocationSnapshot(value?.location);
  if (!place_text && !city && !location) return null;
  return {
    ...(place_text ? { place_text } : {}),
    ...(city ? { place: { city, ...(district && district !== city ? { district } : {}) } } : {}),
    ...(location ? { location } : {}),
  };
}

export function placeSearchURL(text) {
  const query = placeName(text, PLACE_TEXT_LIMIT);
  return query ? 'https://maps.apple.com/?' + new URLSearchParams({ q: query }) : null;
}

export function noteLocation(context) {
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
