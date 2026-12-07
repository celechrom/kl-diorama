import test from 'node:test';
import assert from 'node:assert/strict';
import { prayerTimes } from '../src/audio/prayer-times.js';

const hm = h => `${Math.floor(h)}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;

/* Mufti Wilayah Persekutuan table, Kuala Lumpur & Putrajaya, 1 Dec 2019:
   Zohor 1:05 pm, Asar 4:27 pm, Maghrib 7:02 pm, Isyak 8:16 pm (muftiwp.gov.my). */
test('KL prayer times match the Mufti WP table within 3 min (1 Dec 2019)', () => {
  const t = prayerTimes(new Date('2019-12-01T04:00:00Z'), 3.1390, 101.6869, 8);
  const ref = { zohor: 13 + 5 / 60, asar: 16 + 27 / 60, maghrib: 19 + 2 / 60, isyak: 20 + 16 / 60 };
  for (const [k, v] of Object.entries(ref)) {
    const dMin = Math.abs(t[k] - v) * 60;
    assert.ok(dMin <= 3, `${k}: got ${hm(t[k])}, table ${hm(v)} (${dMin.toFixed(1)} min)`);
  }
  assert.ok(t.subuh > 5.5 && t.subuh < 6.1, `subuh ${hm(t.subuh)}`);
});
