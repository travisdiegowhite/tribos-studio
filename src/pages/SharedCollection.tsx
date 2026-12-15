/**
 * SharedCollection — the public page of a route collection, /c/:collectionId
 * (Phase 3 item 6). Any rider, club or shop can curate one; this is the link
 * they share. No sign-in wall: the API serves only public, unhidden
 * collections and only their public routes. Each route opens its /r/ page.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Box, Button, Group, Loader, Stack, Text } from '@mantine/core';
import { getCollection, type CollectionDetail } from '../utils/discoveryApi';
import { PublicRouteRow } from '../features/route-builder-v2/components/discover/PublicRouteRow';
import { ReportModal, type ReportTarget } from '../features/route-builder-v2/components/discover/ReportModal';
import { useAuth } from '../contexts/AuthContext.jsx';
import SEO from '../components/SEO';
import TribosMark from '../components/ui/TribosMark';

const CARD: React.CSSProperties = {
  backgroundColor: 'var(--color-card)',
  border: '1px solid var(--color-border)',
  borderRadius: 0,
};

export default function SharedCollection() {
  const { collectionId } = useParams<{ collectionId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth() as { user: { id: string } | null };
  const [collection, setCollection] = useState<CollectionDetail | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading');
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!collectionId) {
      setStatus('not_found');
      return;
    }
    getCollection(collectionId)
      .then((c) => {
        if (cancelled) return;
        setCollection(c);
        setStatus('ready');
        document.title = `${c.name} — Tribos`;
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setStatus(e instanceof Error && /not found/i.test(e.message) ? 'not_found' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [collectionId]);

  if (status === 'loading') {
    return (
      <Box style={{ display: 'flex', justifyContent: 'center', paddingTop: 120 }}>
        <Loader />
      </Box>
    );
  }

  if (status !== 'ready' || !collection) {
    return (
      <Box style={{ maxWidth: 480, margin: '96px auto', padding: 24, textAlign: 'center', ...CARD }} data-testid="shared-collection-missing">
        <Text style={{ fontWeight: 700, fontSize: 18, marginBottom: 8 }}>
          {status === 'error' ? 'Something went wrong' : 'Collection not available'}
        </Text>
        <Text style={{ fontSize: 14, color: 'var(--tribos-text-secondary, #6B6B60)', marginBottom: 16 }}>
          {status === 'error'
            ? 'Could not load this collection right now. Try again in a minute.'
            : 'This collection doesn’t exist or is no longer shared.'}
        </Text>
        <Button component={Link} to="/" radius={0}>
          Go to tribos.studio
        </Button>
      </Box>
    );
  }

  return (
    <Box style={{ maxWidth: 640, margin: '0 auto', padding: '24px 16px' }} data-testid="shared-collection">
      <SEO title={`${collection.name} on tribos.studio`} />
      <Box mb={12}>
        <Link to="/" style={{ textDecoration: 'none', display: 'inline-flex' }} aria-label="tribos.studio home">
          <TribosMark size="sm" />
        </Link>
      </Box>
      <Box style={{ ...CARD, padding: '16px', marginBottom: 12 }}>
        <Text style={{ fontWeight: 800, fontSize: 20 }}>{collection.name}</Text>
        <Text style={{ fontSize: 13, color: 'var(--tribos-text-secondary, #6B6B60)' }}>
          Curated by {collection.curator} · {collection.routes.length} route{collection.routes.length === 1 ? '' : 's'}
        </Text>
        {collection.description && (
          <Text style={{ fontSize: 14, marginTop: 8, whiteSpace: 'pre-wrap' }}>{collection.description}</Text>
        )}
        <Group gap={8} mt={10}>
          <Button component={Link} to="/ride/new" radius={0} variant="outline" color="dark">
            Build your own route
          </Button>
          {user && !collection.is_owner && (
            <Button
              variant="subtle"
              color="gray"
              radius={0}
              onClick={() => setReportTarget({ kind: 'collection', id: collection.id, name: collection.name })}
              data-testid="shared-collection-report"
            >
              Report
            </Button>
          )}
        </Group>
      </Box>
      {collection.routes.length === 0 ? (
        <Text style={{ fontSize: 14, color: 'var(--tribos-text-secondary, #6B6B60)' }}>No routes in this collection yet.</Text>
      ) : (
        <Stack gap={4}>
          {collection.routes.map((r) => (
            <PublicRouteRow key={r.id} route={r} onOpen={(id) => navigate(`/r/${id}`)} />
          ))}
        </Stack>
      )}
      <ReportModal target={reportTarget} onClose={() => setReportTarget(null)} />
    </Box>
  );
}
