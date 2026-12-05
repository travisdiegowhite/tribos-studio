import { describe, it, expect } from 'vitest';
import { buildIndex, cityCandidates, geocodeEvent, geocodeSql, parseGazetteer, placeKey, stripLsad } from './eventGeocode.js';

const PLACES = [
  'USPS\tGEOID\tANSICODE\tNAME\tLSAD\tFUNCSTAT\tALAND\tAWATER\tALAND_SQMI\tAWATER_SQMI\tINTPTLAT\tINTPTLONG',
  'KS\t2021275\t1\tEmporia city\t25\tA\t62000000\t0\t0\t0\t38.401900\t-96.191700',
  'UT\t4965330\t1\tSt. George city\t25\tA\t200000000\t0\t0\t0\t37.077000\t-113.577000',
  'ID\t1608830\t1\tBoise City city\t25\tA\t220000000\t0\t0\t0\t43.600000\t-116.230000',
  'UT\t4934970\t1\tHeber city\t25\tA\t20000000\t0\t0\t0\t40.507000\t-111.400000',
  'WV\t5415580\t1\tCharles Town city\t25\tA\t15000000\t0\t0\t0\t39.280000\t-77.850000',
  'MT\t3036550\t1\tHuson CDP\t57\tS\t5000000\t0\t0\t0\t47.040000\t-114.320000',
  'NM\t3561280\t1\tRaton city\t25\tA\t20000000\t0\t0\t0\t36.890000\t-104.430000',
  'AR\t0523290\t1\tGreenwood CDP\t57\tS\t1000000\t0\t0\t0\t35.100000\t-94.100000',
  'AR\t0523300\t1\tGreenwood city\t25\tA\t30000000\t0\t0\t0\t35.210000\t-94.250000',
  'TN\t4752006\t1\tNashville-Davidson metropolitan government (balance)\t00\tA\t1000000000\t0\t0\t0\t36.170000\t-86.780000',
].join('\n');

const COUSUBS = [
  'USPS\tGEOID\tANSICODE\tNAME\tFUNCSTAT\tALAND\tAWATER\tALAND_SQMI\tAWATER_SQMI\tINTPTLAT\tINTPTLONG',
  'VT\t5001936775\t1\tJay town\tA\t90000000\t0\t0\t0\t44.956900\t-72.507500',
  'AR\t0500000001\t1\tGreenwood township\tA\t90000000\t0\t0\t0\t35.000000\t-94.000000',
].join('\n');

const idx = buildIndex(parseGazetteer(PLACES, 'place'), parseGazetteer(COUSUBS, 'cousub'));

describe('placeKey / stripLsad', () => {
  it('folds St./Saint, case and punctuation to one key', () => {
    expect(placeKey('St. George')).toBe(placeKey('Saint George'));
    expect(placeKey('St George')).toBe('saint george');
    expect(placeKey('Coeur d’Alene')).toBe(placeKey("Coeur d'Alene"));
  });
  it('strips Gazetteer suffixes but keeps a capitalized Town in the name', () => {
    expect(stripLsad('Emporia city')).toBe('Emporia');
    expect(stripLsad('Abanda CDP')).toBe('Abanda');
    expect(stripLsad('Charles Town city')).toBe('Charles Town');
    expect(stripLsad('Nashville-Davidson metropolitan government (balance)')).toBe('Nashville-Davidson');
  });
});

describe('cityCandidates', () => {
  it('tries the town before the parenthetical, and skips parks and counties', () => {
    expect(cityCandidates('Chesterfield (Pocahontas SP)')).toEqual(['Chesterfield']);
    expect(cityCandidates('Huson (Missoula)')).toEqual(['Huson', 'Missoula']);
    expect(cityCandidates('Michaux SF (Cumberland Co.)')).toEqual(['Michaux SF']);
  });
  it('treats "A / B" and "A → B" as the start town first', () => {
    expect(cityCandidates('Abbeville / Greenwood')).toEqual(['Abbeville', 'Greenwood']);
    expect(cityCandidates('Ogden → Bear Lake')).toEqual(['Ogden', 'Bear Lake']);
    expect(cityCandidates('Fort Collins start')).toEqual(['Fort Collins']);
    expect(cityCandidates('Maui (Lahaina/Kapalua)')).toEqual(['Maui', 'Lahaina', 'Kapalua']);
  });
  it('returns nothing for an empty city', () => {
    expect(cityCandidates(null)).toEqual([]);
  });
});

describe('geocodeEvent', () => {
  it('matches a place and rounds to 4 decimals', () => {
    expect(geocodeEvent({ city: 'Emporia', state: 'KS' }, idx)).toMatchObject({ lat: 38.4019, lng: -96.1917, via: 'place' });
  });
  it('matches St. and Saint spellings', () => {
    expect(geocodeEvent({ city: 'Saint George', state: 'UT' }, idx)?.lat).toBe(37.077);
  });
  it('matches "X" to "X City" and "X City" to "X"', () => {
    expect(geocodeEvent({ city: 'Boise', state: 'ID' }, idx)?.lat).toBe(43.6);
    expect(geocodeEvent({ city: 'Heber City', state: 'UT' }, idx)?.lat).toBe(40.507);
  });
  it('falls back to county subdivisions (New England towns)', () => {
    expect(geocodeEvent({ city: 'Jay (Jay Peak Resort)', state: 'VT' }, idx)).toMatchObject({ via: 'cousub', lat: 44.9569 });
  });
  it('uses the parenthetical when the first town is unknown', () => {
    expect(geocodeEvent({ city: 'Vermejo Park Ranch (Raton)', state: 'NM' }, idx)?.matched).toBe('Raton');
  });
  it('prefers the incorporated place over a CDP or township of the same name', () => {
    expect(geocodeEvent({ city: 'Greenwood', state: 'AR' }, idx)).toMatchObject({ lat: 35.21, ambiguous: true });
  });
  it('only matches within the event state', () => {
    expect(geocodeEvent({ city: 'Emporia', state: 'VA' }, idx)).toBeNull();
  });
});

describe('geocodeSql', () => {
  it('fills NULL rows only and quotes ids', () => {
    expect(geocodeSql([{ id: "o'brien-ks", lat: 1.5, lng: -2 }])).toBe(
      "UPDATE public.event_catalog SET lat = 1.5, lng = -2 WHERE id = 'o''brien-ks' AND lat IS NULL;",
    );
  });
});
