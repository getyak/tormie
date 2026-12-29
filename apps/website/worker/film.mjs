// The MP4 is larger than one Workers static asset. Keep a single, seekable URL.
export const sha256 = 'a2ab903221ba680a2adf097c9158edb6c9e06b7244643cda946b14afcf623945';
export const filmSize = 61_197_780;
export const filmPath = '/watch/tormie-1080p-a2ab903221ba.mp4';
export const partSize = 8 * 1024 * 1024;
export const partPath = index => filmPath + '.' + index + '.bin';

function interval(range) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, filmSize - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(filmSize - 1, Number(match[2])) : filmSize - 1;
  return start <= end ? [start, end] : null;
}

export function serveFilm(request, assets) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const range = request.method === 'GET' && request.headers.get('Range');
  const bounds = range ? interval(range) : [0, filmSize - 1];
  if (!bounds) {
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + filmSize } });
  }
  const [start, end] = bounds;
  const length = end - start + 1;
  const headers = {
    'Content-Type': 'video/mp4',
    'Content-Length': String(length),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable, no-transform',
    'ETag': '"' + sha256 + '"',
  };
  if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + filmSize;
  if (request.method === 'HEAD') return new Response(null, { headers });

  let offset = start;
  const stream = new ReadableStream({
    async pull(controller) {
      const index = Math.floor(offset / partSize);
      const first = offset % partSize;
      const count = Math.min(partSize - first, end - offset + 1);
      const response = await assets.fetch(new Request(new URL(partPath(index), request.url), {
        headers: { Range: 'bytes=' + first + '-' + (first + count - 1) },
      }));
      // The local assets service may ignore the range. Buffer at most one part.
      if (![200, 206].includes(response.status)) throw new Error('Video segment unavailable');
      const data = new Uint8Array(await response.arrayBuffer());
      const bytes = response.status === 206 ? data : data.subarray(first, first + count);
      if (bytes.length !== count) throw new Error('Unexpected video segment length');
      controller.enqueue(bytes);
      offset += count;
      if (offset > end) controller.close();
    },
  });
  // workerd computes Content-Length from the stream type.
  const fixed = typeof FixedLengthStream === 'function' ? new FixedLengthStream(length) : null;
  if (fixed) stream.pipeTo(fixed.writable).catch(() => {}); // seeking cancels the prior request
  return new Response(fixed ? fixed.readable : stream, { status: range ? 206 : 200, headers });
}
