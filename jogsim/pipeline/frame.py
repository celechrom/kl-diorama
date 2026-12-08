"""JogSim province frame. 1 unit = 1 m. +x = east, +y = up, +z = south. Origin = Merapi summit."""
import math
LAT_S, LON_S = -7.5407, 110.4457          # Merapi summit (Puncak Garuda)
LAT0 = -7.88                              # reference latitude for the east scale
KX = 111320.0 * math.cos(math.radians(LAT0))
KZ = 110574.0
T = 4000                                  # tile size (m)
X0, Z0 = -52000, -6000                    # grid origin (north-west corner)
NTX, NTZ = 25, 21                         # tiles east, south
X1, Z1 = X0 + NTX * T, Z0 + NTZ * T
FINE = 25                                 # fine height step (m): 161 x 161 samples per tile
COARSE = 100                              # base height step (m)
BBOX = (109.96, -8.24, 110.88, -7.47)      # lon/lat box of the extract (W, S, E, N)

def ll2xz(lon, lat):
    return (lon - LON_S) * KX, -(lat - LAT_S) * KZ

def xz2ll(x, z):
    return LON_S + x / KX, LAT_S - z / KZ
