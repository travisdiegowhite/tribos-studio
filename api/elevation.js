// Elevation API proxy - fetches elevation data from OpenTopoData
// This avoids CORS issues by proxying the request through our server

import { setupCors } from './utils/cors.js';
import { rateLimitMiddleware } from './utils/rateLimit.js';

export default async function handler(req, res) {
  if (setupCors(req, res, { allowedMethods: ['POST', 'OPTIONS'] })) {
    return;
  }

  // Only allow POST requests
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rateLimited = await rateLimitMiddleware(req, res, 'elevation', 60, 5);
  if (rateLimited !== null) {
    return;
  }

  try {
    const { coordinates } = req.body || {};

    if (!coordinates || !Array.isArray(coordinates) || coordinates.length < 2) {
      return res.status(400).json({ error: 'Invalid coordinates' });
    }

    // Limit to 100 points per request (OpenTopoData limit) and validate every pair
    const maxPoints = 100;
    const limitedCoords = coordinates.slice(0, maxPoints);
    const validPairs = [];
    for (const pair of limitedCoords) {
      if (!Array.isArray(pair) || pair.length < 2) {
        return res.status(400).json({ error: 'Invalid coordinate pair' });
      }
      const lon = Number(pair[0]);
      const lat = Number(pair[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        return res.status(400).json({ error: 'Coordinates must be valid finite [lon, lat] numbers' });
      }
      validPairs.push(`${lat.toFixed(6)},${lon.toFixed(6)}`);
    }

    // Format coordinates for OpenTopoData API: lat,lon|lat,lon|...
    const locations = validPairs.join('|');

    const url = `https://api.opentopodata.org/v1/srtm30m?locations=${encodeURIComponent(locations)}`;

    console.log(`[elevation] Fetching ${validPairs.length} points from OpenTopoData`);

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Accept': 'application/json',
      },
      signal: AbortSignal.timeout(12_000),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('[elevation] OpenTopoData error:', response.status, errorText);
      return res.status(response.status).json({
        error: 'Elevation API error',
        details: errorText
      });
    }

    const data = await response.json();

    if (data.status !== 'OK') {
      console.error('[elevation] OpenTopoData returned non-OK status:', data);
      return res.status(500).json({ error: 'Elevation API returned error', details: data });
    }

    // Transform results to our format
    const results = data.results.map(r => ({
      lat: r.location.lat,
      lon: r.location.lng,
      elevation: r.elevation || 0
    }));

    console.log(`[elevation] Successfully fetched ${results.length} elevation points`);

    return res.status(200).json({
      success: true,
      results,
      source: 'opentopodata'
    });

  } catch (error) {
    console.error('[elevation] Error:', error);
    return res.status(500).json({
      error: 'Failed to fetch elevation data',
      message: error.message
    });
  }
}
