import { describe, expect, it } from 'vitest';
import type { GeocodeResult, RouteResult } from '../src/geo/index.js';
import { createFakeGeo, geoContract, geoRoutingContract } from '../src/geo/testing.js';

const boone: GeocodeResult = {
  latitude: 42.0597,
  longitude: -93.8802,
  accuracy: 1,
  accuracyType: 'rooftop',
  formattedAddress: '100 Example St, Boone, IA 50036',
  addressComponents: { houseNumber: '100', streetName: 'Example', city: 'Boone', state: 'IA' },
  source: 'geocodio',
};
const address = '100 Example St, Boone, IA 50036';
const unparseable = 'asdf qwerty';
const lakeMichigan = { latitude: 43.5, longitude: -87 };

geoContract('createFakeGeo', async () => ({
  geo: createFakeGeo().place(address, boone).unparseable(unparseable).nothingNear(lakeMichigan),
  unavailable: createFakeGeo().place(address, boone).unavailable(),
  known: { address, result: boone },
  unparseableAddress: unparseable,
  pointNothingNear: lakeMichigan,
}));

describe('createFakeGeo', () => {
  it('fills a place’s result from its coordinates', async () => {
    const geo = createFakeGeo().place(' 1 Main St, Ames, IA ', {
      latitude: 42.03,
      longitude: -93.62,
    });
    expect(await geo.geocode({ address: '1 Main St, Ames, IA' })).toEqual({
      ok: true,
      value: {
        latitude: 42.03,
        longitude: -93.62,
        accuracy: 1,
        accuracyType: 'rooftop',
        formattedAddress: '1 Main St, Ames, IA',
        addressComponents: null,
        source: 'geocodio',
      },
    });
  });

  it('records every call it got, in order, refused ones too', async () => {
    const geo = createFakeGeo().place(address, boone);
    await geo.geocode({ address });
    await geo.reverse({ latitude: 91, longitude: 0 });
    await geo.geocodeMany({ items: { a: { address: '' } } });
    await geo.reverseMany({ items: {} });
    await geo.route({ origin: { latitude: 91, longitude: 0 }, destination: scene });
    expect(geo.calls).toEqual([
      { method: 'geocode', request: { address } },
      { method: 'reverse', request: { latitude: 91, longitude: 0 } },
      { method: 'geocodeMany', request: { items: { a: { address: '' } } } },
      { method: 'reverseMany', request: { items: {} } },
      { method: 'route', request: { origin: { latitude: 91, longitude: 0 }, destination: scene } },
    ]);
  });

  it('rejects every call once down, as a broken binding does', async () => {
    const geo = createFakeGeo().place(address, boone).down();
    await expect(geo.geocode({ address })).rejects.toThrow();
    await expect(geo.reverse({ latitude: 0, longitude: 0 })).rejects.toThrow();
    await expect(geo.geocodeMany({ items: {} })).rejects.toThrow();
    await expect(geo.reverseMany({ items: {} })).rejects.toThrow();
    await expect(geo.route({ origin: station, destination: scene })).rejects.toThrow();
    expect(geo.calls).toHaveLength(5);
  });
});

const station = { latitude: 42.0601, longitude: -93.8851 };
const scene = { latitude: 42.0548, longitude: -93.8726 };
const toScene: RouteResult = {
  distanceM: 1450,
  durationS: 160,
  shape: [
    [-93.8851, 42.0601],
    [-93.8851, 42.0548],
    [-93.8726, 42.0548],
  ],
  maneuvers: [
    {
      instruction: 'Drive south on Story Street.',
      streetNames: ['Story Street'],
      distanceM: 590,
      durationS: 70,
      beginShapeIndex: 0,
      endShapeIndex: 1,
    },
    {
      instruction: 'Turn left onto Mamie Eisenhower Avenue.',
      streetNames: ['Mamie Eisenhower Avenue'],
      distanceM: 860,
      durationS: 90,
      beginShapeIndex: 1,
      endShapeIndex: 2,
    },
  ],
  arrivalSide: 'driver',
};
const oneWayEnd = { latitude: 42.0575, longitude: -93.879 };
const unreachable = { latitude: 42.07, longitude: -93.86 };
const omaha = { latitude: 41.2565, longitude: -95.9345 };

function routingFake() {
  return createFakeGeo()
    .placeRoute(station, scene, toScene)
    .placeRoute(station, oneWayEnd, { ...toScene, arrivalSide: 'passenger' })
    .outOfCoverage(omaha);
}

geoRoutingContract('createFakeGeo', async () => ({
  geo: routingFake(),
  unavailable: routingFake().unavailable(),
  known: { request: { origin: station, destination: scene, side: 'driver' }, result: toScene },
  outOfCoverage: omaha,
  noRoute: { origin: station, destination: unreachable },
  oneWay: { origin: station, destination: oneWayEnd, side: 'driver' },
}));
