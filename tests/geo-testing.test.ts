import { describe, expect, it } from 'vitest';
import type { GeocodeResult } from '../src/geo/index.js';
import { createFakeGeo, geoContract } from '../src/geo/testing.js';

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

geoContract('createFakeGeo', async () => ({
  geo: createFakeGeo().place(address, boone).unparseable(unparseable),
  unavailable: createFakeGeo().place(address, boone).unavailable(),
  known: { address, result: boone },
  unparseableAddress: unparseable,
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
    expect(geo.calls).toEqual([
      { method: 'geocode', request: { address } },
      { method: 'reverse', request: { latitude: 91, longitude: 0 } },
      { method: 'geocodeMany', request: { items: { a: { address: '' } } } },
      { method: 'reverseMany', request: { items: {} } },
    ]);
  });

  it('records a batch as one call, not one per item', async () => {
    const geo = createFakeGeo();
    await geo.geocodeMany({ items: { a: { address }, b: { address } } });
    expect(geo.calls).toHaveLength(1);
  });

  it('rejects every call once down, as a broken binding does', async () => {
    const geo = createFakeGeo().place(address, boone).down();
    await expect(geo.geocode({ address })).rejects.toThrow();
    await expect(geo.reverse({ latitude: 0, longitude: 0 })).rejects.toThrow();
    await expect(geo.geocodeMany({ items: {} })).rejects.toThrow();
    await expect(geo.reverseMany({ items: {} })).rejects.toThrow();
    expect(geo.calls).toHaveLength(4);
  });
});
