/**
 * SharedRoute — public, unauthenticated view of a shared route.
 *
 * Mounted at /r/:routeId with no auth guard (like the OAuth callbacks).
 * Fetches via the unauthenticated get_public_route action, which only
 * returns routes explicitly marked public by their owner. Read-only map +
 * stats, GPX/FIT download (free, no account), and a CTA into the Route
 * Builder — which opens a shared route for guests too, as an unsaved copy,
 * and is where signed-in riders send it to Garmin/Wahoo.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Box, Button, Group, Loader, Text } from '@mantine/core';
import { Check, Code } from '@phosphor-icons/react';
import Map, { Layer, Marker, Source } from 'react-map-gl';
import { getPublicRoute } from '../utils/routesService';
import { MAPBOX_TOKEN } from '../components/RouteBuilder';
import { useAuth } from '../contexts/AuthContext.jsx';
import { MAP_PALETTE, getBaseMapStyle } from '../utils/mapPalette';
import SEO from '../components/SEO';
import TribosMark from '../components/ui/TribosMark';
import { ReportModal, type ReportTarget } from '../features/route-builder-v2/components/discover/ReportModal';
import { stashReturnTo } from '../utils/returnTo';
import { markSignupFromRoute } from '../features/route-builder-v2/telemetry/signupFromRoute';

interface PublicRoute {
  id: string;
  name?: string;
  description?: string | null;
  distance_km?: number | null;
  elevation_gain_m?: number | null;
  estimated_duration_minutes?: number | null;
  geometry?: { type: string; coordinates: number[][] } | null;
  surface_type?: string | null;
  /** The first and last ~300 m are cut off for privacy (api/utils/routePrivacy.js). */
  ends_hidden?: boolean;
}

export const ENDS_HIDDEN_NOTE = 'The start and finish are hidden a little way out, to protect the rider’s privacy.';

const CARD: React.CSSProperties = {
  backgroundColor: 'var(--color-card)',
  border: '1px solid var(--color-border)',
  borderRadius: 0,
};

type DownloadFormat = 'gpx' | 'tcx' | 'fit';

export function buildSharedEmbedSnippet(route: Pick<PublicRoute, 'id' | 'name'>): string {
  const safeTitle = (route.name || 'Route').replace(/["<>]/g, '');
  return `<iframe src="https://www.tribos.studio/r/${encodeURIComponent(route.id)}/embed" width="640" height="420" style="border:0;max-width:100%" loading="lazy" title="${safeTitle} on tribos.studio" allowfullscreen></iframe>`;
}

function buildSharedRouteDescription(route: PublicRoute): string {
  const parts: string[] = [];
  if (route.distance_km != null && route.distance_km > 0) {
    parts.push(`${route.distance_km.toFixed(1)} km`);
  }
  if (route.elevation_gain_m != null && route.elevation_gain_m > 0) {
    parts.push(`↑ ${Math.round(route.elevation_gain_m)} m`);
  }
  if (route.surface_type) {
    parts.push(route.surface_type);
  }
  const stats = parts.length ? `${parts.join(' · ')} — ` : '';
  return `${stats}Free GPX, TCX & FIT download on tribos.studio.`;
}

/**
 * Download the shared route. The export modules load on click so the public
 * page stays light; elevation is filled in the same way the builder does it.
 */
async function downloadSharedRoute(route: PublicRoute, format: DownloadFormat): Promise<void> {
  const coords = route.geometry?.coordinates as [number, number][] | undefined;
  if (!coords || coords.length < 2) return;
  const [{ exportAndDownloadRoute }, { withElevations }] = await Promise.all([
    import('../utils/routeExport'),
    import('../hooks/route-builder/useRoutePersistence'),
  ]);
  const coordinates = await withElevations(coords);
  exportAndDownloadRoute(
    {
      name: route.name || 'Shared Route',
      description: route.description ?? undefined,
      coordinates,
      distanceKm: route.distance_km ?? undefined,
      elevationGainM: route.elevation_gain_m ?? undefined,
    },
    format,
  );
}

function formatDuration(minutes: number | null | undefined): string {
  if (!minutes || minutes <= 0) return '—';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export interface SharedRouteProps {
  /**
   * The chrome-less variant at /r/:routeId/embed, for iframes (embed code and
   * api/oembed.js): the map, one footer line and a link back. No downloads,
   * not indexed.
   */
  embed?: boolean;
}

export default function SharedRoute({ embed = false }: SharedRouteProps = {}) {
  const { routeId } = useParams<{ routeId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth() as { user: { id: string } | null };
  const [route, setRoute] = useState<PublicRoute | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading');
  const [downloading, setDownloading] = useState<DownloadFormat | null>(null);
  const [downloadError, setDownloadError] = useState(false);
  const [copiedEmbed, setCopiedEmbed] = useState(false);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  const handleDownload = async (format: DownloadFormat) => {
    if (!route) return;
    setDownloading(format);
    setDownloadError(false);
    try {
      await downloadSharedRoute(route, format);
    } catch {
      setDownloadError(true);
    } finally {
      setDownloading(null);
    }
  };

  const handleCopyEmbed = async () => {
    if (!route) return;
    const snippet = buildSharedEmbedSnippet(route);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(snippet);
      }
      setCopiedEmbed(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedEmbed(false), 2500);
    } catch {
      // Clipboard blocked in restricted contexts — ignore silently
    }
  };

  const handleGuestSendToDevice = () => {
    if (!route) return;
    stashReturnTo(`/ride/${route.id}`);
    markSignupFromRoute('shared_route_send');
    navigate('/auth?mode=signup');
  };

  useEffect(() => {
    document.title = 'Shared Route — Tribos';
    let cancelled = false;
    if (!routeId) {
      setStatus('not_found');
      return;
    }
    (getPublicRoute as (id: string) => Promise<PublicRoute | null>)(routeId)
      .then((r) => {
        if (cancelled) return;
        if (!r || !Array.isArray(r.geometry?.coordinates) || r.geometry.coordinates.length < 2) {
          setStatus('not_found');
          return;
        }
        setRoute(r);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [routeId]);

  const bounds = useMemo(() => {
    const coords = route?.geometry?.coordinates;
    if (!coords || coords.length < 2) return null;
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    for (const [lng, lat] of coords) {
      if (lng < minLng) minLng = lng;
      if (lat < minLat) minLat = lat;
      if (lng > maxLng) maxLng = lng;
      if (lat > maxLat) maxLat = lat;
    }
    return [
      [minLng, minLat],
      [maxLng, maxLat],
    ] as [[number, number], [number, number]];
  }, [route]);

  if (status === 'loading') {
    return (
      <Box style={{ display: 'flex', justifyContent: 'center', paddingTop: 120 }}>
        <Loader />
      </Box>
    );
  }

  if (status !== 'ready' || !route || !bounds) {
    return (
      <Box style={{ maxWidth: 480, margin: '96px auto', padding: 24, textAlign: 'center', ...CARD }}>
        <Text style={{ fontWeight: 700, fontSize: 18, marginBottom: 8 }}>
          {status === 'error' ? 'Something went wrong' : 'Route not available'}
        </Text>
        <Text style={{ fontSize: 14, color: 'var(--tribos-text-secondary, #6B6B60)', marginBottom: 16 }}>
          {status === 'error'
            ? 'Could not load this route right now — try again in a minute.'
            : 'This route doesn’t exist or is no longer shared.'}
        </Text>
        <Button component={Link} to="/" radius={0}>
          Go to tribos.studio
        </Button>
      </Box>
    );
  }

  const coords = route.geometry!.coordinates;
  const start = coords[0];
  const end = coords[coords.length - 1];

  return (
    <Box style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }} data-testid={embed ? 'shared-route-embed' : 'shared-route'}>
      {embed ? (
        <SEO title={`${route.name || 'Route'} on tribos.studio`} noindex />
      ) : (
        <SEO
          title={`${route.name || 'Shared Route'} — tribos.studio`}
          description={buildSharedRouteDescription(route)}
          url={`https://www.tribos.studio/r/${route.id}`}
          image={`https://www.tribos.studio/api/og-route?id=${encodeURIComponent(route.id)}`}
        />
      )}
      {!embed && (
      <>
      <Box
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '12px 16px',
          flexWrap: 'wrap',
          ...CARD,
        }}
      >
        <Group gap={12} wrap="nowrap" style={{ minWidth: 0 }}>
          <Link to="/" style={{ textDecoration: 'none', display: 'inline-flex', flexShrink: 0 }} aria-label="tribos.studio home">
            <TribosMark size="sm" />
          </Link>
          <Box style={{ minWidth: 0 }}>
            <Text style={{ fontWeight: 700, fontSize: 16 }} truncate>
              {route.name || 'Shared Route'}
            </Text>
            <Text style={{ fontSize: 13, color: 'var(--tribos-text-secondary, #6B6B60)' }}>
              {route.distance_km != null ? `${route.distance_km.toFixed(1)} km` : ''}
              {route.elevation_gain_m != null ? ` · ↑ ${Math.round(route.elevation_gain_m)} m` : ''}
              {` · ${formatDuration(route.estimated_duration_minutes)}`}
              {route.surface_type ? ` · ${route.surface_type}` : ''}
            </Text>
          </Box>
        </Group>
        <Group gap={8} wrap="wrap">
          <Button
            variant="outline"
            color="dark"
            radius={0}
            loading={downloading === 'gpx'}
            disabled={downloading !== null}
            onClick={() => void handleDownload('gpx')}
            data-testid="shared-route-download-gpx"
          >
            Download GPX
          </Button>
          <Button
            variant="outline"
            color="dark"
            radius={0}
            loading={downloading === 'tcx'}
            disabled={downloading !== null}
            onClick={() => void handleDownload('tcx')}
            data-testid="shared-route-download-tcx"
          >
            TCX
          </Button>
          <Button
            variant="outline"
            color="dark"
            radius={0}
            loading={downloading === 'fit'}
            disabled={downloading !== null}
            onClick={() => void handleDownload('fit')}
            data-testid="shared-route-download-fit"
          >
            FIT
          </Button>
          <Button
            variant="outline"
            color="dark"
            radius={0}
            leftSection={copiedEmbed ? <Check size={14} weight="bold" /> : <Code size={14} />}
            onClick={() => void handleCopyEmbed()}
            data-testid="shared-route-copy-embed"
          >
            {copiedEmbed ? 'Copied embed' : 'Copy embed'}
          </Button>
          {!user && (
            <Button
              variant="outline"
              color="dark"
              radius={0}
              onClick={handleGuestSendToDevice}
              data-testid="shared-route-send-device"
            >
              Send to Garmin / Wahoo
            </Button>
          )}
          <Button
            component={Link}
            to={`/ride/${route.id}`}
            radius={0}
            data-testid="shared-route-cta"
          >
            {user ? 'Open in Route Builder · send to device' : 'Open in Route Builder'}
          </Button>
          {user && (
            <Button
              variant="subtle"
              color="gray"
              radius={0}
              onClick={() => setReportTarget({ kind: 'route', id: route.id, name: route.name || 'Shared Route' })}
              data-testid="shared-route-report"
            >
              Report
            </Button>
          )}
        </Group>
      </Box>
      {downloadError && (
        <Text role="alert" style={{ padding: '8px 16px', fontSize: 13 }}>
          The download didn’t work. Try again, or open the route in the builder.
        </Text>
      )}
      {route.description && (
        <Text style={{ padding: '8px 16px', fontSize: 13, color: 'var(--tribos-text-secondary, #6B6B60)' }}>
          {route.description}
        </Text>
      )}
      {route.ends_hidden && (
        <Text data-testid="shared-route-ends-hidden" style={{ padding: '4px 16px 8px', fontSize: 12, color: 'var(--tribos-text-secondary, #6B6B60)' }}>
          {ENDS_HIDDEN_NOTE}
        </Text>
      )}
      <ReportModal target={reportTarget} onClose={() => setReportTarget(null)} />
      </>
      )}
      <Box style={{ flex: 1, minHeight: 0 }}>
        <Map
          mapboxAccessToken={MAPBOX_TOKEN}
          initialViewState={{ bounds, fitBoundsOptions: { padding: 48 } }}
          mapStyle={getBaseMapStyle()}
          style={{ width: '100%', height: '100%' }}
          attributionControl
        >
          <Source
            id="shared-route"
            type="geojson"
            data={{ type: 'Feature', properties: {}, geometry: route.geometry as GeoJSON.Geometry }}
          >
            <Layer
              id="shared-route-casing"
              type="line"
              paint={{ 'line-color': MAP_PALETTE.casing, 'line-width': 6, 'line-opacity': 0.9 }}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            />
            <Layer
              id="shared-route-line"
              type="line"
              paint={{ 'line-color': MAP_PALETTE.route, 'line-width': 3.5 }}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            />
          </Source>
          <Marker longitude={start[0]} latitude={start[1]} anchor="center">
            <div
              style={{
                width: 14,
                height: 14,
                borderRadius: '50%',
                backgroundColor: MAP_PALETTE.accent,
                border: `2px solid ${MAP_PALETTE.casing}`,
              }}
            />
          </Marker>
          <Marker longitude={end[0]} latitude={end[1]} anchor="center">
            <div
              style={{
                width: 14,
                height: 14,
                borderRadius: '50%',
                backgroundColor: MAP_PALETTE.ink,
                border: `2px solid ${MAP_PALETTE.casing}`,
              }}
            />
          </Marker>
        </Map>
      </Box>
      {embed && (
        <Box
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '6px 10px',
            borderTop: '1px solid var(--color-rule, #D6D6E0)',
            background: 'var(--color-bg, #FFFFFF)',
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: 700, minWidth: 0 }} truncate>
            {route.name || 'Route'}
            <Text component="span" style={{ fontWeight: 400, color: 'var(--tribos-text-secondary, #6B6B60)' }}>
              {route.distance_km != null ? ` · ${route.distance_km.toFixed(1)} km` : ''}
              {route.elevation_gain_m != null ? ` · ↑ ${Math.round(route.elevation_gain_m)} m` : ''}
            </Text>
          </Text>
          <Text
            component="a"
            href={`/r/${route.id}`}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="shared-route-embed-link"
            style={{ fontSize: 12, color: 'var(--color-ink, #0A0A14)', textDecoration: 'underline', whiteSpace: 'nowrap' }}
          >
            View on tribos ↗
          </Text>
        </Box>
      )}
    </Box>
  );
}
