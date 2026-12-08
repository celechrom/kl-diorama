#!/usr/bin/env bash
# Download the raw inputs (runs in GitHub Actions; needs osmium-tool).
set -euo pipefail
RAW=${RAW:-raw}; mkdir -p "$RAW"; cd "$RAW"
# 1) OpenStreetMap: Geofabrik Java extract, cut to the province box, keep the tags we use
if [ ! -s diy.geojsonseq ]; then
  curl -fsSL --retry 4 -o java.osm.pbf https://download.geofabrik.de/asia/indonesia/java-latest.osm.pbf
  osmium extract -b 109.96,-8.24,110.88,-7.47 --strategy=smart -S types=multipolygon,boundary java.osm.pbf -o diy.osm.pbf --overwrite
  osmium tags-filter diy.osm.pbf nwr/building nwr/highway nwr/railway nwr/waterway nwr/natural nwr/landuse \
    nwr/leisure nwr/aeroway nwr/amenity n/place r/boundary=administrative nwr/water nwr/tourism nwr/historic \
    -o diy-f.osm.pbf --overwrite
  osmium export diy-f.osm.pbf -f geojsonseq -a type,id -o diy.geojsonseq --overwrite
  osmium fileinfo -e diy.osm.pbf | grep -E "Timestamp|Number of" | head -8 > osm-info.txt || true
  rm -f java.osm.pbf
fi
# 1b) province border straight from Overpass (used when the extract has no closed border)
if [ ! -s diy-boundary.json ]; then
  for ep in https://overpass-api.de/api/interpreter https://overpass.kumi.systems/api/interpreter https://maps.mail.ru/osm/tools/overpass/api/interpreter; do
    curl -fsS --retry 2 -m 180 --data-urlencode 'data=[out:json][timeout:150];rel(5616105);out geom;' "$ep" -o diy-boundary.json && break || rm -f diy-boundary.json
  done
fi
# 2) Copernicus GLO-30 DEM tiles (public AWS open data)
for la in S07 S08 S09; do for lo in E109 E110; do
  f=Copernicus_DSM_COG_10_${la}_00_${lo}_00_DEM
  [ -s $f.tif ] || curl -fsSL --retry 4 -o $f.tif https://copernicus-dem-30m.s3.amazonaws.com/$f/$f.tif || rm -f $f.tif
done; done
# 3) Merapi 8 m DEM (D-Claw Merapi project, DEMPredict.tt3, UTM 49S)
[ -d dclaw ] || git clone -q --depth 1 https://github.com/khavidsaputra02/D-Claw_for_DebrisFlow_MerapiVolcano.git dclaw
ls -la
