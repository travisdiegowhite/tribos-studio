// Weather API proxy - fetches weather data from OpenWeatherMap
// This avoids CORS issues and keeps API key server-side

import { setupCors } from './utils/cors.js';
import { rateLimitMiddleware } from './utils/rateLimit.js';

export default async function handler(req, res) {
  if (setupCors(req, res, { allowedMethods: ['GET', 'OPTIONS'] })) {
    return;
  }

  // Allow GET for simple weather queries
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rateLimited = await rateLimitMiddleware(req, res, 'weather', 60, 5);
  if (rateLimited !== null) {
    return;
  }

  try {
    const latNum = Number(req.query.lat);
    const lonNum = Number(req.query.lon);

    if (
      req.query.lat === undefined ||
      req.query.lon === undefined ||
      !Number.isFinite(latNum) ||
      !Number.isFinite(lonNum) ||
      latNum < -90 ||
      latNum > 90 ||
      lonNum < -180 ||
      lonNum > 180
    ) {
      return res.status(400).json({ error: 'Valid numeric lat (-90..90) and lon (-180..180) parameters are required' });
    }

    const API_KEY = process.env.OPENWEATHER_API_KEY;

    if (!API_KEY) {
      console.warn('[weather] OpenWeather API key not configured');
      // Return mock data for development
      return res.status(200).json({
        success: true,
        data: getMockWeatherData(latNum, lonNum),
        source: 'mock'
      });
    }

    const params = new URLSearchParams({
      lat: latNum.toFixed(5),
      lon: lonNum.toFixed(5),
      appid: API_KEY,
      units: 'metric',
    });
    const url = `https://api.openweathermap.org/data/2.5/weather?${params.toString()}`;

    console.log(`[weather] Fetching weather for ${latNum.toFixed(4)}, ${lonNum.toFixed(4)}`);

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Accept': 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('[weather] OpenWeather error:', response.status, errorText);

      // Return mock data on API error
      return res.status(200).json({
        success: true,
        data: getMockWeatherData(latNum, lonNum),
        source: 'mock',
        warning: 'Using mock data due to API error'
      });
    }

    const data = await response.json();

    // Transform to our format
    const weatherData = {
      temperature: Math.round(data.main.temp),
      feelsLike: Math.round(data.main.feels_like),
      windSpeed: Math.round(data.wind.speed * 3.6), // m/s to km/h
      windDirection: getWindDirection(data.wind.deg),
      windDegrees: data.wind.deg,
      windGust: data.wind.gust ? Math.round(data.wind.gust * 3.6) : null,
      description: data.weather[0].description,
      icon: data.weather[0].icon,
      conditions: data.weather[0].main.toLowerCase(),
      humidity: data.main.humidity,
      pressure: data.main.pressure,
      visibility: data.visibility ? data.visibility / 1000 : 10,
      cloudCover: data.clouds?.all || 0,
      sunrise: data.sys.sunrise,
      sunset: data.sys.sunset,
      location: data.name,
    };

    console.log(`[weather] Successfully fetched weather: ${weatherData.temperature}°C, ${weatherData.windSpeed}km/h ${weatherData.windDirection}`);

    return res.status(200).json({
      success: true,
      data: weatherData,
      source: 'openweathermap'
    });

  } catch (error) {
    console.error('[weather] Error:', error);
    // Return mock data on any error
    const { lat, lon } = req.query;
    return res.status(200).json({
      success: true,
      data: getMockWeatherData(parseFloat(lat) || 37.7749, parseFloat(lon) || -122.4194),
      source: 'mock',
      warning: 'Using mock data due to error'
    });
  }
}

// Convert wind degrees to cardinal direction
function getWindDirection(degrees) {
  if (degrees === undefined || degrees === null) return 'N';

  const directions = [
    'N', 'NNE', 'NE', 'ENE',
    'E', 'ESE', 'SE', 'SSE',
    'S', 'SSW', 'SW', 'WSW',
    'W', 'WNW', 'NW', 'NNW'
  ];

  const index = Math.round(degrees / 22.5) % 16;
  return directions[index];
}

// Mock weather data for development
function getMockWeatherData(lat, lon) {
  // Generate semi-realistic mock data based on location
  const baseTemp = 20 - Math.abs(lat - 37) * 0.5; // Cooler further from 37 lat
  const windVariation = Math.sin(lon * 0.1) * 5;

  return {
    temperature: Math.round(baseTemp + (Math.random() * 6 - 3)),
    feelsLike: Math.round(baseTemp + (Math.random() * 4 - 2)),
    windSpeed: Math.round(12 + windVariation + (Math.random() * 8)),
    windDirection: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.floor(Math.random() * 8)],
    windDegrees: Math.floor(Math.random() * 360),
    windGust: Math.round(18 + (Math.random() * 10)),
    description: ['partly cloudy', 'clear sky', 'few clouds', 'scattered clouds'][Math.floor(Math.random() * 4)],
    icon: ['02d', '01d', '03d', '04d'][Math.floor(Math.random() * 4)],
    conditions: 'clouds',
    humidity: Math.round(55 + (Math.random() * 20)),
    pressure: Math.round(1010 + (Math.random() * 10)),
    visibility: 10,
    cloudCover: Math.round(20 + (Math.random() * 40)),
    sunrise: Math.floor(Date.now() / 1000) - 21600, // 6 hours ago
    sunset: Math.floor(Date.now() / 1000) + 21600, // 6 hours from now
    location: 'Your Location',
  };
}
