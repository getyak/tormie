import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  featuredPlaces, foldPlace, placeCoordinates, placeMentions, placeNames, placeText, PublicPlaceSearch, searchPlaces,
} from './place-search.mjs';
import { fail, sha, validateID } from './store.mjs';
import { capturePlaceSelection } from '../apps/web/note-location.mjs';
import { replyLanguage } from './reply-language.mjs';
import { PlaceCards } from './place-cards.mjs';

const roles = new Set(['captured', 'mentioned']);
const featuredCities = featuredPlaces.filter(place => place.category === 'City');
const featuredByID = new Map(featuredPlaces.map(place => [place.id, place]));
const legacyContext = "json_extract(r.meta,'$.capture_context')";
const recordProjection = `r.id,r.kind,r.captured_at,substr(r.text,1,180) AS title,${legacyContext} AS capture_context`;
const details = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });

export function installPlaces(store) {
  store.db.function('tormie_place_fold', { deterministic: true }, value => foldPlace(placeText(value)));
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS record_places (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('captured','mentioned')),
      place_id TEXT,
      place TEXT,
      search_names TEXT NOT NULL,
      PRIMARY KEY(user_id, record_id, role)
    );
    CREATE INDEX IF NOT EXISTS record_places_place ON record_places(user_id, place_id);
    CREATE INDEX IF NOT EXISTS changes_place_revision ON changes(user_id,seq) WHERE entity='record_place';
  `);
}

function parseContext(value) {
  if (typeof value !== 'string') return null;
  try { return JSON.parse(value); }
  catch { return null; }
}

function capturedPlace(row) {
  const context = parseContext(row.capture_context);
  const selection = capturePlaceSelection(context?.selected_place);
  if (selection) return { ...selection, source: 'capture' };
  const city = placeText(context?.place?.city), district = placeText(context?.place?.district);
  const { latitude, longitude } = placeCoordinates(context?.location?.latitude, context?.location?.longitude);
  if (!city && !district && latitude === null) return null;
  // Historical city/district strings carry no venue-level evidence.
  const area = latitude === null || (Number.isFinite(context.location?.accuracy) && context.location.accuracy > 500)
    || context.location?.precision === 'approximate';
  if (latitude === null && city && !district) {
    const matches = featuredCities.filter(place => placeNames(place).includes(foldPlace(city)));
    if (matches.length === 1) return { ...matches[0], label: city, aliases: [matches[0].label, ...matches[0].aliases] };
  }
  const names = [...new Set([city, district].filter(Boolean))];
  const label = names.join(' · ') || 'Recorded location';
  const id = 'capture:' + sha(JSON.stringify([names.map(foldPlace), latitude, longitude, latitude === null ? row.id : null])).slice(0, 28);
  return { id, label, detail: '', aliases: names, latitude, longitude, precision: area ? 'area' : 'place',
    category: area ? 'Recorded area' : 'Recorded location', source: 'capture' };
}

function noteRef(row, role) {
  const title = placeText(row.title, 100);
  return { id: row.id, title: title || (row.kind === 'audio' ? 'Voice note' : 'Untitled note'), kind: row.kind,
    captured_at: row.captured_at, ...(role ? { role } : {}) };
}

function tokenSignature(session, payload) {
  return createHmac('sha256', session.hash).update('tormie-place-v1:' + payload).digest();
}

function selectionToken(session, place) {
  const payload = Buffer.from(JSON.stringify({ place, until: Date.now() + 15 * 60000 })).toString('base64url');
  return payload + '.' + tokenSignature(session, payload).toString('base64url');
}

function selectedPlace(session, token) {
  if (typeof token === 'string' && token.length <= 24000 && /^[\w-]+\.[\w-]+$/u.test(token)) {
    const [payload, signature] = token.split('.');
    const digest = Buffer.from(signature, 'base64url');
    const expected = tokenSignature(session, payload);
    if (digest.length === expected.length && timingSafeEqual(digest, expected)) {
      const { place, until } = JSON.parse(Buffer.from(payload, 'base64url').toString());
      if (Date.now() <= until) return place;
    }
  }
  fail(400, 'invalid_place_selection', 'Search again and select a place.');
}

function languageTag(value) {
  const language = (value ?? '').split('-')[0].toLowerCase();
  return /^[a-z]{2}$/u.test(language) && details.of(language) ? language : '';
}

function searchLanguage(query, requested) {
  const supplied = languageTag(requested);
  if (supplied) return supplied;
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(query)) return 'ja';
  if (/\p{Script=Hangul}/u.test(query)) return 'ko';
  if (/\p{Script=Han}/u.test(query)) return replyLanguage(query);
  if (/\p{Script=Arabic}/u.test(query)) return 'ar';
  if (/\p{Script=Cyrillic}/u.test(query)) return 'ru';
  if (/\p{Script=Greek}/u.test(query)) return 'el';
  if (/\p{Script=Thai}/u.test(query)) return 'th';
  if (/\p{Script=Devanagari}/u.test(query)) return 'hi';
  if (/\p{Script=Tamil}/u.test(query)) return 'ta';
  if (/\p{Script=Hebrew}/u.test(query)) return 'he';
  return '';
}

export function recordPlaceFilter(user, query) {
  const name = foldPlace(placeText(query));
  if ([...name].length < 2) return null;
  const cityNames = [...new Set([name, ...featuredCities.filter(city => placeNames(city).includes(name)).flatMap(placeNames)])];
  const slots = cityNames.map(() => '?').join(',');
  return {
    sql: `id IN (SELECT linked.record_id FROM record_places linked
        WHERE linked.user_id=? AND linked.place_id IN (
          SELECT known.place_id FROM record_places known, json_each(known.search_names) AS n
          WHERE known.user_id=? AND n.value=?))
      OR (NOT EXISTS(SELECT 1 FROM record_places p WHERE p.user_id=? AND p.record_id=records.id AND p.role='captured')
        AND (tormie_place_fold(json_extract(meta,'$.capture_context.place.city')) IN (${slots})
          OR tormie_place_fold(json_extract(meta,'$.capture_context.place.district'))=?
          OR tormie_place_fold(json_extract(meta,'$.capture_context.selected_place.label'))=?
          OR EXISTS (SELECT 1 FROM json_each(meta,'$.capture_context.selected_place.aliases') AS alias
            WHERE tormie_place_fold(alias.value)=?)
          OR tormie_place_fold(json_extract(meta,'$.capture_context.place_text'))=?
          OR tormie_place_fold(json_extract(meta,'$.capture_context.selected_place.detail'))=?
          OR tormie_place_fold(json_extract(meta,'$.capture_context.selected_place.category'))=?))`,
    parameters: [user, user, name, user, ...cityNames, name, name, name, name, name, name],
  };
}

const placeReferences = place => [place.id, ...(place.source_ids ?? [])];

function distinct(places) {
  const seen = new Set();
  return places.filter(place => {
    const ids = placeReferences(place);
    if (ids.some(id => seen.has(id))) return false;
    ids.forEach(id => seen.add(id));
    return true;
  });
}

function unknownNotes(store, user, recordID) {
  const filter = recordID ? 'AND r.id=?' : 'ORDER BY r.captured_at DESC,r.id DESC LIMIT 60';
  const records = store.db.prepare(`SELECT ${recordProjection} FROM records r
    WHERE r.user_id=? AND r.deleted_at IS NULL AND NOT EXISTS
      (SELECT 1 FROM record_places p WHERE p.user_id=r.user_id AND p.record_id=r.id AND p.place_id IS NOT NULL)
    AND (json_type(r.meta,'$.capture_context.place') IS NULL AND json_type(r.meta,'$.capture_context.location') IS NULL
      AND json_type(r.meta,'$.capture_context.selected_place') IS NULL
      OR EXISTS (SELECT 1 FROM record_places p WHERE p.user_id=r.user_id AND p.record_id=r.id AND p.role='captured' AND p.place_id IS NULL))
    ${filter}`).all(user, ...(recordID ? [recordID] : []));
  return records.map(record => noteRef(record));
}

export class RecordPlaces {
  constructor(store, endpoint, fetchImpl) {
    this.store = store;
    this.discovery = new PublicPlaceSearch(endpoint, fetchImpl);
    this.cards = new PlaceCards(store);
  }

  list(user, recordID) {
    if (recordID) this.store.getCurrentRecord(user, validateID(recordID));
    const places = new Map(), withoutLocation = new Map();
    const found = this.store.db.prepare(`SELECT ${recordProjection},p.role,p.place,p.place_id,
      EXISTS (SELECT 1 FROM record_places c WHERE c.user_id=r.user_id AND c.record_id=r.id AND c.role='captured') AS override_capture
      FROM records r LEFT JOIN record_places p ON p.record_id=r.id AND p.user_id=r.user_id
      WHERE r.user_id=? AND r.deleted_at IS NULL ${recordID ? 'AND r.id=?' : `AND (p.record_id IS NOT NULL OR ${legacyContext} IS NOT NULL)`}
      ORDER BY r.captured_at DESC,r.id DESC`).iterate(user, ...(recordID ? [recordID] : []));
    const add = (place, row, role) => {
      const current = places.get(place.id) ?? { ...(featuredByID.get(place.id) || place), notes: [] };
      current.aliases = [...new Set([...current.aliases, place.label, ...place.aliases])].slice(0, 64);
      current.notes.push(noteRef(row, role));
      places.set(place.id, current);
    };
    const captureSeen = new Set();
    for (const row of found) {
      if (row.place_id) add(JSON.parse(row.place), row, row.role);
      if (!row.override_capture && !captureSeen.has(row.id)) {
        captureSeen.add(row.id);
        const original = capturedPlace(row);
        if (original) add(original, row, 'captured');
        else if (!row.place_id) withoutLocation.set(row.id, noteRef(row));
      }
    }
    const located = new Set([...places.values()].flatMap(place => place.notes.map(note => note.id)));
    for (const note of unknownNotes(this.store, user, recordID)) if (!located.has(note.id)) withoutLocation.set(note.id, note);
    return { places: [...places.values()], unlocated: [...withoutLocation.values()].filter(note => !located.has(note.id))
      .sort((first, second) => second.captured_at.localeCompare(first.captured_at)).slice(0, 60) };
  }

  async search(session, { q, record_id, discover, lang, saved: savedOnly }, signal) {
    const user = session.user_id;
    const query = placeText(q);
    const { places: saved } = this.list(user);
    const own = saved.map(({ notes, ...place }) => place);
    let places = own;
    let discoveryUnavailable = false;
    const record = record_id ? this.store.getCurrentRecord(user, validateID(record_id)) : null;
    if (query) {
      const catalog = savedOnly === '1' ? own : distinct([...own, ...featuredPlaces]);
      places = searchPlaces(catalog, query);
      if (savedOnly !== '1' && discover === '1' && [...foldPlace(query)].length >= 2 && this.discovery.endpoint) {
        const key = foldPlace(query);
        const exact = places.some(place => placeNames(place).includes(key));
        const remote = await this.discovery.lookup(user, query, searchLanguage(query, lang), exact, signal);
        // Preserve the provider's fuzzy matches and public disambiguation
        // even if the input uses an unrecognized transliteration.
        if (!remote) discoveryUnavailable = true;
        else {
          const references = new Map(catalog.flatMap(place => placeReferences(place).map(id => [id, place])));
          const candidates = remote.map(place => {
            const existing = placeReferences(place).map(id => references.get(id)).find(Boolean);
            return existing ? {
              ...existing,
              aliases: [...new Set([...existing.aliases, place.label, ...place.aliases])].slice(0, 64),
              source_ids: [...new Set([...(existing.source_ids ?? []), ...placeReferences(place)])].filter(id => id !== existing.id),
            } : place;
          });
          places = distinct([...searchPlaces([...candidates, ...catalog], query), ...candidates]);
        }
      }
    } else if (record && savedOnly !== '1') {
      const context = capturedPlace({ id: record.id, capture_context: JSON.stringify(record.meta?.capture_context) });
      const current = saved.filter(place => place.notes.some(note => note.id === record.id)).map(({ notes, ...place }) => place);
      const matches = placeMentions(distinct([...own, ...featuredPlaces]), record.text || '');
      places = distinct([...current, ...(context ? [context] : []), ...matches]);
    }
    return { places: places.slice(0, savedOnly === '1' ? 250 : 32).map(place => ({ ...place, selection_token: selectionToken(session, place) })),
      discovery_available: !!this.discovery.endpoint, ...(discoveryUnavailable ? { discovery_unavailable: true } : {}) };
  }

  set(session, id, input) {
    const user = session.user_id;
    const { role, selection_token: token } = input;
    if (!roles.has(role) || !Object.hasOwn(input, 'selection_token')) fail(400, 'invalid_record_place', 'Choose a place and its relationship to the note.');
    const place = token === null ? null : selectedPlace(session, token);
    this.store.transaction(() => {
      this.store.getCurrentRecord(user, id);
      const previous = this.store.db.prepare('SELECT place_id,place FROM record_places WHERE user_id=? AND record_id=? AND role=?').get(user, id, role);
      const serialized = place ? JSON.stringify(place) : null;
      if (previous?.place_id === (place?.id ?? null) && previous.place === serialized) return;
      if (!previous && !place && role === 'mentioned') return;
      if (!place && role === 'mentioned') {
        this.store.db.prepare('DELETE FROM record_places WHERE user_id=? AND record_id=? AND role=?').run(user, id, role);
      } else {
        this.store.db.prepare(`INSERT INTO record_places(user_id,record_id,role,place_id,place,search_names)
          VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,record_id,role)
          DO UPDATE SET place_id=excluded.place_id,place=excluded.place,search_names=excluded.search_names`)
          .run(user, id, role, place?.id ?? null, serialized, JSON.stringify(place ? placeNames(place) : []));
      }
      this.store.event(user, 'record_place', id, { id });
    });
    return this.list(user);
  }
}
