export function noteLocation(context) {
  const place = context?.place;
  const names = [place?.city, place?.district]
    .filter(value => typeof value === 'string')
    .map(value => value.trim().replace(/\s+/g, ' ').slice(0, 80))
    .filter(Boolean);
  const { latitude, longitude } = context?.location || {};
  const hasCoordinates = Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
  if (!names.length && !hasCoordinates) return null;
  const label = [...new Set(names)].join(' · ') || `${latitude.toFixed(2)}, ${longitude.toFixed(2)}`;
  return { label, url: hasCoordinates ? `https://maps.apple.com/?ll=${latitude},${longitude}` : null };
}
