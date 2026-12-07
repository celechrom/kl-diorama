# Dioramai Sound Assets: Provenance, Credits & Licenses

All audio files in `public/audio/` are cut from open-licence field recordings. Dioramai removed the upstream Indonesian recordings. Since 7 Dec 2026 the main city, weather and station beds are **Malaysian** recordings (labelled **Malaysia Verified**: recorded in Malaysia, but not in the Kuala Lumpur diorama area unless stated). The other files are generic proxies, labelled with where they were recorded. No recording is presented as a recording of a place in the diorama.

The cuts are made by `scripts/make-kl-audio.py` (start time, length, high-pass filter, loudness matched to the file each one replaced).

## Malaysia Recordings (Radio Aporee sound map, archive.org)

- `rain_storm.mp3` — **Malaysia Verified** — Stefan Wackerlig, *Heavy Rainfall over George Town*, Lebuh Dickens, George Town, Penang, 7 Jan 2025 (CC BY 3.0) — 180.0–206.0 s — https://archive.org/details/aporee_66464_76848
- `thunder_1.mp3`, `thunder_2.mp3` — **Malaysia Verified** — Ahmad Saufie Jaffar, *Thunder*, Pantai Peringgit, Melaka, 16 Nov 2017 (Public Domain Mark 1.0) — two 8 s rolls at 130.2 s and 244.5 s — https://archive.org/details/aporee_38679_44195
- `reg_park_birds.mp3` — **Malaysia Verified** — photo098, *ambang botanic* (birds, some cars, wind), Bandar Botanik, Klang, Selangor, 8 Jan 2011 (CC BY-SA 3.0) — 45.0–69.0 s — https://archive.org/details/aporee_9012_10860
- `reg_park_dusk.mp3` — **Malaysia Verified** — Ahmad Saufie Jaffar, *Dusk Chorus at Recreational Forest*, Hutan Rekreasi, Melaka, 19 Nov 2017 (Public Domain Mark 1.0) — 205.0–229.0 s — https://archive.org/details/aporee_38699_44216
- `reg_night_cafe.mp3` (night bed) — **Malaysia Verified** — photo098, *Ambang Botanic* (night, 23:28), Bandar Botanik, Klang, Selangor, 29 Dec 2010 (CC BY-SA 3.0) — 60.0–84.0 s — https://archive.org/details/aporee_8947_10790
- `train_station_amb.mp3` (station bed) — **Malaysia Verified** — carsten stabenow, *drone log 22/02/2013*, Medan Gopeng bus terminal, Ipoh, Perak (Public Domain Mark 1.0) — 30.0–52.0 s. A bus terminal, used for the rail-station concourse bed — https://archive.org/details/aporee_16779_19521
- `azan_kl.mp3` (call to prayer) — **Malaysia Verified** — carsten stabenow, *drone log 21/02/2013 b*, Tanah Rata Gardens, afternoon ambience with muezzin, Jalan Masjid, Tanah Rata, Pahang (Public Domain Mark 1.0) — 14.0–84.0 s, high-pass 240 Hz — https://archive.org/details/aporee_16778_19520. Played from the OSM mosques in `city.config.json` (`azan.mosques`) at prayer times computed with the JAKIM method (`src/audio/prayer-times.js`). It is not a recording of those mosques.

Licences: CC BY-SA 3.0 files (`reg_park_birds.mp3`, `reg_night_cafe.mp3`) are shared under the same licence; credit as above.

## Asian Regional Proxies (Southeast / East Asian Urban Equivalents)

- `reg_city_traffic.mp3` — **Asian Regional Proxy** — Radio Aporee (`aporee_22888_26583`): Asian arterial street traffic & scooters (CC / Radio Aporee) — https://archive.org/download/aporee_22888_26583/SoundMap201405041.mp3

## Global Physical Proxies (Honest Origin Documented; Generic)

- `train_krl_roll_a.mp3` — **Global Physical Proxy** (Rudolstadt, Germany) — Radio Aporee (`aporee_12092_14178`): Exterior steel train passby on ballast rails (CC / Radio Aporee) — https://archive.org/download/aporee_12092_14178/RudolstadtBahnhofGterzugDurchfahrt.mp3
- `train_krl_roll_b.mp3` — **Global Physical Proxy** (Basel, Switzerland) — Radio Aporee (`aporee_1782_46960`): Exterior steel train passby on tracks (CC / Radio Aporee) — https://archive.org/download/aporee_1782_46960/Aporee180203001Pasingfreighttrain.mp3
- `train_krl_roll_c.mp3` — **Global Physical Proxy** (Moscow, Russia) — Radio Aporee (`aporee_44779_50891`): Exterior passing train metal rail sing (CC BY-NC-SA / Radio Aporee) — https://archive.org/download/aporee_44779_50891/MoscowGrazhdanskayaTrainStationTrainpassbyMETALRAILSSING2Edited.mp3
- `train_rail_indo.mp3` — **Global Physical Proxy** (Exterior steel rail bridge) — Radio Aporee (`aporee_31411_36098`): Heavy exterior steel train passing bridge (CC / Radio Aporee) — https://archive.org/download/aporee_31411_36098/150720001RD01.mp3
- `train_elev_pass.mp3` — **Global Physical Proxy** (Elbe Bridge, Germany) — Radio Aporee (`aporee_13607_15874`): Fast electric passenger train over viaduct bridge (CC / Radio Aporee) — https://archive.org/download/aporee_13607_15874/schoenhausenElbeBrueckeICE190512.mp3
- `train_mrt_roll.mp3` — **Global Physical Proxy** (Vancouver, Canada) — Radio Aporee (`aporee_53303_60901`): Elevated concrete viaduct metro passby (CC / Radio Aporee) — https://archive.org/download/aporee_53303_60901/vancouverSkytrain20210203.mp3
- `train_diesel_kai.mp3` — **Global Physical Proxy** (Jyvaskyla, Finland) — Wikimedia Commons: ArcticRail Dr16 diesel locomotive idling (CC BY 4.0) — https://upload.wikimedia.org/wikipedia/commons/d/db/ArcticRail_Dr16_idling_Jyv%C3%A4skyl%C3%A4_Railway_Station.opus
- `rail_joint_0..2.mp3` — **Global Physical Proxy** — Trackside steel bogie rail-joint impacts extracted from the Radio Aporee rail recordings above (CC / Radio Aporee)
- `reg_highway.mp3` — **Global Physical Proxy** (Ayalon Bridge) — Radio Aporee (`aporee_30841_35468`): Overhead expressway traffic flow (CC / Radio Aporee) — https://archive.org/download/aporee_30841_35468/AyalonBridge.mp3
- `rain_light.mp3` — **Global Physical Proxy** (Bourne Woods, UK) — Wikimedia Commons: Steady light rain (CC BY-SA 4.0) — https://upload.wikimedia.org/wikipedia/commons/b/ba/Bourne_woods_rain_2020-05-10_0757.mp3
- `thunder_0.mp3` — **Global Physical Proxy** — Wikimedia Commons: Nosferatu thunderclap by Richard Humphries (CC BY 4.0) — https://upload.wikimedia.org/wikipedia/commons/a/ac/Nosferatu_thunderclap_-_Richard_Humphries.wav
- `thunder_3.mp3` — **Global Physical Proxy** (Groningen, Netherlands) — Wikimedia Commons: Lightning Recorded In Groningen 05 (CC BY-SA 4.0) — https://upload.wikimedia.org/wikipedia/commons/9/91/Lightning_Recorded_In_Groningen_2018-05-13_05.wav
- `thunder_4.mp3` — **Global Physical Proxy** — Wikimedia Commons: Booming Thunder 2023-10-09 (CC BY-SA 4.0) — https://upload.wikimedia.org/wikipedia/commons/1/13/Booming_Thunder_2023-10-09_2-07-34_am.ogg
- `jet_flyby_a.mp3` — **Global Physical Proxy** — Wikimedia Commons: InspectorJ Boeing flyby (CC BY 4.0) — https://upload.wikimedia.org/wikipedia/commons/3/3a/428086_inspectorj_airplane-boeing-flyby-right-to-left-a.wav
- `jet_flyby_b.mp3` — **Global Physical Proxy** (Berlin TXL, Germany) — Wikimedia Commons: Airplane Flyover + Wingtip Vortex (CC BY-SA 3.0) — https://upload.wikimedia.org/wikipedia/commons/9/9b/2011-06-05_19-32_Berlin_TXL_Airplane_Flyover_plus_Wingtip_Vortex.ogg
- `heli_heavy.mp3` — **Global Physical Proxy** (London, UK) — Wikimedia Commons: Chinook helicopter over Greenwich (CC0) — https://upload.wikimedia.org/wikipedia/commons/3/3c/Chinook_helicopter_flying_over_Greenwich_in_London.ogg
- `heli_light.mp3` — **Global Physical Proxy** — Radio Aporee (`aporee_36195_51892`): Helicopter fly past (CC / Radio Aporee) — https://archive.org/download/aporee_36195_51892/ZOOM0342.mp3
