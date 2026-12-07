/**
 * Minimal GTFS Realtime (protobuf) decoder for VehiclePosition feeds.
 * Only the fields KL Diorama uses are read; unknown fields are skipped.
 * Spec: https://gtfs.org/realtime/reference/
 *
 * FeedMessage { header = 1; repeated entity = 2 }
 * FeedEntity  { id = 1; vehicle = 4 (VehiclePosition) }
 * VehiclePosition { trip = 1; position = 2; timestamp = 5; vehicle = 8 }
 * Position    { latitude = 1 (float); longitude = 2 (float); bearing = 3 (float); speed = 5 (float, m/s) }
 * TripDescriptor { trip_id = 1; route_id = 5 }
 * VehicleDescriptor { id = 1; label = 2; license_plate = 3 }
 */

function reader(buf, start = 0, end = buf.length) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = start;
  const varint = () => {
    let lo = 0, hi = 0, s = 0, b;
    do { b = buf[p++]; if (s < 28) lo |= (b & 0x7f) << s; else if (s < 56) hi |= (b & 0x7f) << (s - 28); s += 7; } while (b & 0x80 && p < end);
    return (lo >>> 0) + hi * 268435456;
  };
  return {
    get pos() { return p; },
    done: () => p >= end,
    tag() { const t = varint(); return [t >>> 3, t & 7]; },
    varint,
    float() { const v = dv.getFloat32(p, true); p += 4; return v; },
    double() { const v = dv.getFloat64(p, true); p += 8; return v; },
    bytes() { const n = varint(); const s = p; p += n; return [s, p]; },
    skip(wt) { if (wt === 0) varint(); else if (wt === 1) p += 8; else if (wt === 2) { const n = varint(); p += n; } else if (wt === 5) p += 4; else throw new Error('wire type ' + wt); },
  };
}

const td = new TextDecoder();
const str = (buf, [a, b]) => td.decode(buf.subarray(a, b));

function readPosition(buf, [a, b]) {
  const r = reader(buf, a, b), o = {};
  while (!r.done()) {
    const [f, wt] = r.tag();
    if (wt === 5 && f === 1) o.lat = r.float();
    else if (wt === 5 && f === 2) o.lon = r.float();
    else if (wt === 5 && f === 3) o.bearing = r.float();
    else if (wt === 5 && f === 5) o.speed = r.float();
    else if (wt === 1 && f === 4) o.odometer = r.double();
    else r.skip(wt);
  }
  return o;
}

function readStrings(buf, [a, b], map) {
  const r = reader(buf, a, b), o = {};
  while (!r.done()) {
    const [f, wt] = r.tag();
    if (wt === 2 && map[f]) o[map[f]] = str(buf, r.bytes()); else r.skip(wt);
  }
  return o;
}

function readVehiclePosition(buf, [a, b]) {
  const r = reader(buf, a, b), o = {};
  while (!r.done()) {
    const [f, wt] = r.tag();
    if (wt === 2 && f === 1) Object.assign(o, readStrings(buf, r.bytes(), { 1: 'tripId', 5: 'routeId' }));
    else if (wt === 2 && f === 2) Object.assign(o, readPosition(buf, r.bytes()));
    else if (wt === 0 && f === 5) o.ts = r.varint();
    else if (wt === 2 && f === 8) { const v = readStrings(buf, r.bytes(), { 1: 'vid', 2: 'label', 3: 'plate' }); Object.assign(o, v); }
    else r.skip(wt);
  }
  return o;
}

/** Decode a VehiclePosition feed. Returns { ts, vehicles: [{ id, lat, lon, bearing, speed, ts, routeId, tripId, label, plate }] }. */
export function decodeVehiclePositions(arrayBuffer) {
  const buf = new Uint8Array(arrayBuffer);
  const r = reader(buf);
  const out = { ts: 0, vehicles: [] };
  while (!r.done()) {
    const [f, wt] = r.tag();
    if (wt === 2 && f === 1) {
      const h = reader(buf, ...r.bytes());
      while (!h.done()) { const [hf, hwt] = h.tag(); if (hwt === 0 && hf === 3) out.ts = h.varint(); else h.skip(hwt); }
    } else if (wt === 2 && f === 2) {
      const [a, b] = r.bytes(), e = reader(buf, a, b);
      let id = '', vp = null;
      while (!e.done()) {
        const [ef, ewt] = e.tag();
        if (ewt === 2 && ef === 1) id = str(buf, e.bytes());
        else if (ewt === 2 && ef === 4) vp = readVehiclePosition(buf, e.bytes());
        else e.skip(ewt);
      }
      if (vp && Number.isFinite(vp.lat) && Number.isFinite(vp.lon)) out.vehicles.push({ id: vp.vid || vp.plate || id, ...vp });
    } else r.skip(wt);
  }
  return out;
}
