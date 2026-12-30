/**
 * Shared Route Builder Components & Constants
 *
 * Map styles, tokens, waypoint colors, and shared visual components used by
 * Route Builder 2.0, SharedRoute, and Coach Chat previews.
 */

// Map Components
export { default as BikeInfrastructureLayer } from '../BikeInfrastructureLayer.jsx';
export { default as BikeInfrastructureLegend } from '../BikeInfrastructureLegend.jsx';

// Route Display
export { default as RoutePreviewMap } from './RoutePreviewMap.tsx';

// Shared map constants
export const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;

// CyclOSM raster tile style
export const CYCLOSM_STYLE = {
  version: 8,
  name: 'CyclOSM',
  sources: {
    'cyclosm-tiles': {
      type: 'raster',
      tiles: [
        'https://a.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
        'https://b.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
        'https://c.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
      ],
      tileSize: 256,
      attribution: '© <a href="https://www.cyclosm.org">CyclOSM</a> | © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    },
  },
  layers: [
    {
      id: 'cyclosm-layer',
      type: 'raster',
      source: 'cyclosm-tiles',
      minzoom: 0,
      maxzoom: 20,
    },
  ],
};

// Basemap style options
export const BASEMAP_STYLES = [
  { id: 'light', label: 'Light', style: 'mapbox://styles/mapbox/light-v11' },
  { id: 'dark', label: 'Dark', style: 'mapbox://styles/mapbox/dark-v11' },
  { id: 'outdoors', label: 'Outdoors', style: 'mapbox://styles/mapbox/outdoors-v12' },
  { id: 'satellite', label: 'Satellite', style: 'mapbox://styles/mapbox/satellite-streets-v12' },
  { id: 'streets', label: 'Streets', style: 'mapbox://styles/mapbox/streets-v12' },
  { id: 'cyclosm', label: 'CyclOSM', style: CYCLOSM_STYLE },
];

// Route profile options
export const ROUTE_PROFILES = [
  { value: 'road', label: 'Road' },
  { value: 'gravel', label: 'Gravel' },
  { value: 'mountain', label: 'Mountain' },
  { value: 'commuting', label: 'Commuting' },
  { value: 'walking', label: 'Walking' },
];

// Waypoint marker colors
export const WAYPOINT_COLORS = {
  start: '#2B2BFF', // accent blue
  end: '#0A0A14',   // ink
  waypoint: '#0A0A14', // ink
};
