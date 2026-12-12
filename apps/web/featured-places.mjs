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
