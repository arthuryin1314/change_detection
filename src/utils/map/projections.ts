import proj4 from 'proj4'
import { register } from 'ol/proj/proj4.js'

proj4.defs(
  'EPSG:4528',
  '+proj=tmerc +lat_0=0 +lon_0=120 +k=1 +x_0=40500000 +y_0=0 +ellps=GRS80 +units=m +no_defs +type=crs',
)
register(proj4)
