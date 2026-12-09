import { setTimeout as pause } from 'node:timers/promises';
import { Converter } from 'opencc-js/t2cn';

const simplified = Converter({ from: 't', to: 'cn' });
const MAX_QUERY = 120;

export function placeText(value, limit = MAX_QUERY) {
  return typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().replace(/\s+/gu, ' ').slice(0, limit) : '';
}

export function foldPlace(value) {
  const folded = value.normalize('NFKC').toLowerCase().normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  return simplified(folded);
}

export function placeNames(place) {
  return [...new Set([place.label, ...place.aliases].map(foldPlace).filter(Boolean))];
}

export function searchPlaces(places, query) {
  const key = foldPlace(query);
  if (!key) return places;
  const terms = key.split(' ');
  return places.map(place => {
    const names = placeNames(place);
    const context = [...names, foldPlace(place.detail), foldPlace(place.category)].join(' ');
    const rank = names.includes(key) ? 4 : names.some(name => name.startsWith(key)) ? 3
      : names.some(name => name.includes(key)) ? 2 : terms.every(term => context.includes(term)) ? 1 : 0;
    return { place, rank };
  }).filter(entry => entry.rank).sort((a, b) => b.rank - a.rank).map(entry => entry.place);
}

export function placeMentions(places, text) {
  const document = ' ' + foldPlace(text.slice(0, 12000)) + ' ';
  const mentions = [];
  for (const place of places) {
    for (const name of placeNames(place)) {
      const eastAsian = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u.test(name);
      if ([...name].length < (eastAsian ? 2 : 4)) continue;
      const needle = eastAsian ? name : ' ' + name + ' ';
      for (let start = document.indexOf(needle); start !== -1; start = document.indexOf(needle, start + 1)) {
        mentions.push({ place, start: start + (eastAsian ? 0 : 1), end: start + name.length + (eastAsian ? 0 : 1) });
      }
    }
  }
  const selected = new Set();
  const longestAt = new Map();
  mentions.sort((a, b) => a.start - b.start || b.end - a.end);
  let farthestEnd = -1;
  for (const { place, start, end } of mentions) {
    const first = longestAt.get(end);
    if (first === start || end > farthestEnd) {
      selected.add(place);
      longestAt.set(end, start);
    }
    farthestEnd = Math.max(farthestEnd, end);
  }
  return [...selected];
}

function landmark(id, label, detail, category, latitude, longitude, aliases, osm, precision = 'place') {
  return { id, label, detail, category, latitude, longitude, aliases, precision, source: 'wikidata', source_ids: osm };
}

// Public landmark identities verified against Wikidata and OpenStreetMap.
// OSM IDs allow a provider result for the same feature to reuse this identity.
export const featuredPlaces = [
  landmark('wikidata:Q801046', 'Kyoto Station', 'Kyoto, Japan', 'Station', 34.985556, 135.760111,
    ['Kyōto Station', '京都駅', '京都站', '京都車站', '교토역', 'Gare de Kyoto'], []),
  landmark('wikidata:Q34600', 'Kyoto', 'Kyoto Prefecture, Japan', 'City', 35.0115754, 135.7681441,
    ['Kyōto', '京都市', '京都', '교토시'], ['osm:R357794'], 'area'),
  landmark('wikidata:Q19675', 'Louvre Museum', 'Paris, France', 'Museum', 48.8611473, 2.3380277,
    ['Louvre', 'Musée du Louvre', '卢浮宫', '羅浮宮', 'ルーヴル美術館', '루브르 박물관', 'Museo del Louvre', 'متحف اللوفر'], ['osm:R7515426']),
  landmark('wikidata:Q3176133', 'Louvre Abu Dhabi', 'Abu Dhabi, United Arab Emirates', 'Museum', 24.5336814, 54.3986061,
    ['Louvre', 'Louvre Museum', '卢浮宫', '阿布扎比卢浮宫', 'اللوفر أبوظبي'], ['osm:W498046180']),
  landmark('wikidata:Q502371', 'West Lake', 'Hangzhou, China', 'Lake', 30.2459837, 120.1431317,
    ['西湖', '杭州西湖', 'Hangzhou West Lake', '西子湖'], ['osm:R2308774'], 'area'),
  landmark('wikidata:Q4970', 'Hangzhou', 'Zhejiang, China', 'City', 30.25, 120.167,
    ['杭州', '杭州市', 'Hángzhōu', '항저우'], [], 'area'),
  landmark('wikidata:Q90', 'Paris', 'Île-de-France, France', 'City', 48.8566, 2.3522,
    ['巴黎', 'パリ', '파리', 'باريس'], [], 'area'),
  landmark('wikidata:Q334', 'Singapore', 'Singapore', 'City', 1.29, 103.85,
    ['新加坡', 'シンガポール', '싱가포르', 'Singapura', 'சிங்கப்பூர்', 'سنغافورة'], [], 'area'),
];

export function placeCoordinates(latitude, longitude) {
  return Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && Number.isFinite(longitude) && Math.abs(longitude) <= 180
    ? { latitude, longitude } : { latitude: null, longitude: null };
}

const areaCategories = new Set(['city', 'town', 'village', 'district', 'borough', 'suburb',
  'municipality', 'county', 'state', 'region', 'country', 'administrative', 'neighbourhood', 'locality',
  'lake', 'water', 'bay', 'park', 'island']);
const featuredOSM = new Map(featuredPlaces.flatMap(place => place.source_ids.map(id => [id, place])));

export function photonPlaces(response) {
  if (!Array.isArray(response?.features)) return [];
  return response.features.slice(0, 20).flatMap(feature => {
    const properties = feature?.properties ?? {};
    const { osm_type, osm_id } = properties;
    const street = placeText(properties.street);
    const number = placeText(properties.housenumber);
    const address = street && number ? number + ' ' + street : '';
    const label = placeText(properties.name || address);
    const { latitude, longitude } = placeCoordinates(feature?.geometry?.coordinates?.[1], feature?.geometry?.coordinates?.[0]);
    if (!label || latitude === null || !['N', 'W', 'R'].includes(osm_type) || !Number.isSafeInteger(osm_id) || osm_id < 1) return [];
    const id = 'osm:' + osm_type + osm_id;
    const featured = featuredOSM.get(id);
    if (featured) return [featured];
    const category = placeText(properties.osm_value || properties.type, 50).replace(/_/g, ' ') || 'Place';
    const detail = placeText([...new Set([address, properties.district, properties.city || properties.county, properties.state, properties.country]
      .map(value => placeText(value)).filter(value => value && value !== label))].join(', '), 180);
    const municipalName = ['city', 'state'].includes(category) && /^\p{Script=Han}{2,}市$/u.test(label) ? label.slice(0, -1) : '';
    const aliases = [label, municipalName, ...Object.entries(properties).filter(([key]) => /^name:[a-z-]+$/i.test(key)).map(([, value]) => value)];
    return [{ id, label, detail, category, latitude, longitude, aliases: [...new Set(aliases.map(value => placeText(value)).filter(Boolean))].slice(0, 20),
      precision: areaCategories.has(properties.osm_value) || areaCategories.has(properties.type) ? 'area' : 'place',
      source: 'openstreetmap' }];
  });
}

const wikidataAPI = 'https://www.wikidata.org/w/api.php';
const wikidataAreaTypes = new Set(['Q515', 'Q3957', 'Q532', 'Q486972', 'Q6256', 'Q35657', 'Q82794', 'Q23397']);
const nonPlaceTypes = new Set(['Q4167410', 'Q13406463', 'Q4167836']);
const coordinateGlobe = /^https?:\/\/www\.wikidata\.org\/entity\/Q2$/u;
const wikiEntity = /^Q[1-9][0-9]{0,14}$/u;
const wikiLanguage = language => language === 'zh' ? 'zh-hans' : language || 'en';
const sourceProperties = [['P402', 'R'], ['P10689', 'W'], ['P11693', 'N']];

function claims(entity, property) {
  return (entity?.claims?.[property] || []).filter(statement => statement.rank !== 'deprecated')
    .sort((a, b) => (b.rank === 'preferred') - (a.rank === 'preferred'))
    .map(statement => statement.mainsnak?.datavalue?.value).filter(Boolean);
}

function geographicEntities(response, matches, language) {
  return matches.flatMap(match => {
    const entity = response?.entities?.[match.id];
    const types = claims(entity, 'P31').map(type => type.id);
    if (types.some(type => nonPlaceTypes.has(type))) return [];
    const location = claims(entity, 'P625').find(value => coordinateGlobe.test(value.globe));
    const { latitude, longitude } = placeCoordinates(location?.latitude, location?.longitude);
    const label = placeText(entity?.labels?.[language]?.value || entity?.labels?.en?.value || match.label);
    if (!label || latitude === null) return [];
    const aliases = [...Object.values(entity.labels || {}), ...Object.values(entity.aliases || {}).flat()]
      .map(entry => placeText(entry?.value)).filter(Boolean);
    const area = types.some(type => wikidataAreaTypes.has(type)) || location.precision >= 0.01;
    const detail = placeText(entity?.descriptions?.en?.value || entity?.descriptions?.[language]?.value || match.description, 180);
    const source_ids = sourceProperties.flatMap(([property, element]) =>
      claims(entity, property).filter(id => /^[1-9][0-9]{0,14}$/u.test(id)).map(id => 'osm:' + element + id));
    return [{ id: 'wikidata:' + match.id, label, detail, aliases: [...new Set(aliases)].slice(0, 32),
      latitude, longitude, precision: area ? 'area' : 'place', category: area ? 'Geographic area' : 'Place',
      source: 'wikidata', source_ids }];
  });
}

export class PublicPlaceSearch {
  #queries = new Map();
  #pending;
  #notBefore = 0;
  #lastOwner;
  constructor(endpoint, fetchImpl) {
    this.endpoint = endpoint;
    this.fetch = fetchImpl;
  }

  clear(user) {
    for (const key of this.#queries.keys()) if (key.startsWith(user + ':')) this.#queries.delete(key);
    if (this.#pending?.user === user) this.#pending.controller.abort();
  }

  async #wikidata(query, language, options) {
    language = wikiLanguage(language);
    const search = new URL(wikidataAPI);
    search.search = new URLSearchParams({ action: 'wbsearchentities', format: 'json', search: query, language, limit: '6', maxlag: '5' });
    const hits = await this.fetch(search, options);
    if (!hits.ok) return [];
    const result = await hits.json();
    const matches = Array.isArray(result.search) ? result.search.filter(hit => wikiEntity.test(hit?.id)).slice(0, 6) : [];
    if (!matches.length) return [];
    const entities = new URL(wikidataAPI);
    const languages = [...new Set([language, 'en', 'zh-hans', 'zh-hant', 'ja', 'ko', 'fr', 'es', 'de', 'ar', 'ru'])].join('|');
    entities.search = new URLSearchParams({ action: 'wbgetentities', format: 'json', props: 'labels|aliases|descriptions|claims',
      ids: matches.map(hit => hit.id).join('|'), languages, maxlag: '5' });
    const data = await this.fetch(entities, options);
    return data.ok ? geographicEntities(await data.json(), matches, language) : [];
  }

  async lookup(user, query, language, knownMatch, signal) {
    const key = user + ':' + query + ':' + language;
    const now = Date.now();
    for (const [savedKey, entry] of this.#queries) if (entry.until < now) this.#queries.delete(savedKey);
    if (this.#queries.has(key)) return this.#queries.get(key).places;
    if (!this.endpoint || signal?.aborted) return null;
    const previous = this.#pending;
    if (previous?.key === key && !previous.controller.signal.aborted) return previous.promise;
    if (previous && previous.user !== user || now < this.#notBefore && this.#lastOwner !== user) return null;
    if (this.#notBefore - now > 1100) return null;
    previous?.controller.abort();
    const controller = new AbortController();
    const abandoned = () => controller.abort();
    signal?.addEventListener('abort', abandoned, { once: true });
    const url = new URL(this.endpoint);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '12');
    // The header lets Photon fall back to local names when a language is not indexed.
    const photonLanguage = language || (/^[\x20-\x7e]+$/u.test(query) ? 'en' : '');
    const run = async () => {
      try {
        const delay = this.#notBefore - Date.now();
        if (delay > 1100) return null;
        if (delay > 0) await pause(delay, undefined, { signal: controller.signal });
        if (controller.signal.aborted) return null;
        this.#notBefore = Date.now() + 1100;
        this.#lastOwner = user;
        const deadline = AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]);
        const options = {
          signal: deadline, redirect: 'error',
          headers: { Accept: 'application/json', 'User-Agent': 'Tormie Places/1.0 (https://tormie.com/)' }
        };
        const response = await this.fetch(url, { ...options,
          headers: { ...options.headers, ...(photonLanguage ? { 'Accept-Language': photonLanguage } : {}) },
          signal: AbortSignal.any([deadline, AbortSignal.timeout(3200)]) })
          .catch(() => null);
        if (response?.status === 429) {
          const retry = Number(response.headers.get('retry-after'));
          this.#notBefore = Date.now() + (retry > 0 ? Math.min(retry, 300) : 60) * 1000;
        }
        const places = response?.ok ? photonPlaces(await response.json().catch(() => null)) : [];
        const exact = places.some(place => placeNames(place).includes(foldPlace(query)));
        if (!knownMatch && !exact && !deadline.aborted) {
          const fallback = await this.#wikidata(query, language, options).catch(() => []);
          // The structured match carries a stable public identity and more aliases.
          places.unshift(...fallback);
        }
        if (!response?.ok && !places.length) return null;
        if (controller.signal.aborted) return null;
        if (this.#queries.size >= 128) this.#queries.delete(this.#queries.keys().next().value);
        this.#queries.set(key, { places, until: Date.now() + 600000 });
        return places;
      } catch {
        return null;
      }
    };
    const promise = previous ? previous.promise.then(run) : run();
    const entry = { user, key, promise, controller };
    this.#pending = entry;
    try { return await promise; }
    finally {
      signal?.removeEventListener('abort', abandoned);
      if (this.#pending === entry) this.#pending = undefined;
    }
  }
}
