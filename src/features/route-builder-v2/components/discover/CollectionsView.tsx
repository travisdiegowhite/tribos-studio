/**
 * CollectionsView — Discover's "Collections" tab. Public collections near
 * here (any rider, club or shop can curate one) and the rider's own; open
 * one to see its routes. The curator can rename, describe, make it public
 * or private, reorder, remove routes and add notes.
 */
import { useState } from 'react';
import { ActionIcon, Box, Button, Group, Loader, Stack, Switch, Text, TextInput, Textarea, UnstyledButton } from '@mantine/core';
import { ArrowDown, ArrowUp, CaretLeft, Link as LinkIcon, NotePencil, X } from '@phosphor-icons/react';
import { RB2, RB2_FONT } from '../brand';
import { PublicRouteRow } from './PublicRouteRow';
import type { DiscoveredRoute, RouteCollection } from '../../../../utils/discoveryApi';
import type { UseCollectionsReturn } from '../../discover/useCollections';

export const COLLECTIONS_COPY = {
  noneNear: 'No public collections near here yet.',
  noneMine: 'Collect routes you like, for yourself or to share, from any route’s menu.',
  emptyCollection: 'No routes in this collection yet.',
} as const;

export interface CollectionsViewProps {
  collections: UseCollectionsReturn;
  signedIn: boolean;
  isImperial?: boolean;
  onOpenRoute: (id: string) => void;
  onHover?: (route: DiscoveredRoute | null) => void;
  onReport: (target: { kind: 'route' | 'collection'; id: string; name: string }) => void;
  onAddToCollection: (route: DiscoveredRoute) => void;
  onGuestPrompt: () => void;
  /** Copies a share link; returns the URL. */
  copyLink?: (url: string) => Promise<void> | void;
}

const heading = { fontFamily: RB2_FONT.mono, fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase' as const, color: RB2.textTertiary };

function CollectionItem({ c, onOpen }: { c: RouteCollection; onOpen: (id: string) => void }) {
  return (
    <UnstyledButton
      data-testid={`rb2-collection-${c.id}`}
      onClick={() => onOpen(c.id)}
      style={{ padding: '8px 10px', border: `1px solid ${RB2.border}`, backgroundColor: RB2.cardBg, display: 'flex', flexDirection: 'column', gap: 2 }}
    >
      <Text style={{ fontFamily: RB2_FONT.body, fontWeight: 600, color: RB2.textPrimary }}>{c.name}</Text>
      <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 11, color: RB2.textTertiary }}>
        {c.is_owner ? (c.visibility === 'public' ? 'Public' : 'Private') : `by ${c.curator}`} · {c.route_count} route{c.route_count === 1 ? '' : 's'}
        {c.hidden ? ' · hidden from Discover' : ''}
      </Text>
    </UnstyledButton>
  );
}

export function CollectionsView({
  collections,
  signedIn,
  isImperial = false,
  onOpenRoute,
  onHover,
  onReport,
  onAddToCollection,
  onGuestPrompt,
  copyLink,
}: CollectionsViewProps) {
  const { near, mine, open, loading, error } = collections;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ name: '', description: '', isPublic: true });
  const [creating, setCreating] = useState(false);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const [copied, setCopied] = useState(false);

  const startEdit = () => {
    if (!open) return;
    setDraft({ name: open.name, description: open.description ?? '', isPublic: open.visibility === 'public' });
    setEditing(true);
  };

  const saveEdit = async () => {
    const saved = await collections.save({
      id: creating ? undefined : open?.id,
      name: draft.name,
      description: draft.description || null,
      visibility: draft.isPublic ? 'public' : 'private',
    });
    if (saved) {
      setEditing(false);
      if (creating) {
        setCreating(false);
        await collections.openCollection(saved.id);
      }
    }
  };

  const form = (
    <Stack gap={6} data-testid="rb2-collection-form">
      <TextInput label="Name" maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.currentTarget.value })} data-testid="rb2-collection-name" />
      <Textarea label="Description" maxLength={500} autosize minRows={2} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.currentTarget.value })} />
      <Switch label="Public: listed in Discover for riders nearby" checked={draft.isPublic} onChange={(e) => setDraft({ ...draft, isPublic: e.currentTarget.checked })} />
      <Group gap={6} justify="flex-end">
        <Button size="xs" variant="default" onClick={() => { setEditing(false); setCreating(false); }}>
          Cancel
        </Button>
        <Button size="xs" onClick={() => void saveEdit()} disabled={!draft.name.trim()} data-testid="rb2-collection-save">
          Save
        </Button>
      </Group>
    </Stack>
  );

  if (open) {
    const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/c/${open.id}` : `/c/${open.id}`;
    return (
      <Box data-testid="rb2-collection-detail" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Group gap={4}>
          <ActionIcon variant="subtle" color="dark" aria-label="Back to collections" onClick={() => { setEditing(false); void collections.openCollection(null); }}>
            <CaretLeft size={16} />
          </ActionIcon>
          <Text style={heading}>Collection</Text>
        </Group>
        {editing ? (
          form
        ) : (
          <Box>
            <Text style={{ fontFamily: RB2_FONT.heading, fontWeight: 800, fontSize: 16, color: RB2.textPrimary }}>{open.name}</Text>
            <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 11, color: RB2.textTertiary }}>
              {open.is_owner ? (open.visibility === 'public' ? 'Public · yours' : 'Private · yours') : `Curated by ${open.curator}`}
            </Text>
            {open.description && (
              <Text style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textSecondary, marginTop: 4, whiteSpace: 'pre-wrap' }}>{open.description}</Text>
            )}
            <Group gap={6} mt={6}>
              {open.is_owner && (
                <>
                  <Button size="compact-xs" variant="default" onClick={startEdit} data-testid="rb2-collection-edit">
                    Edit
                  </Button>
                  <Button size="compact-xs" variant="default" onClick={() => void collections.remove(open.id)} data-testid="rb2-collection-delete">
                    Delete
                  </Button>
                </>
              )}
              {open.visibility === 'public' && (
                <Button
                  size="compact-xs"
                  variant="default"
                  leftSection={<LinkIcon size={12} />}
                  onClick={async () => {
                    await copyLink?.(shareUrl);
                    setCopied(true);
                  }}
                  data-testid="rb2-collection-copy-link"
                >
                  {copied ? 'Link copied' : 'Copy link'}
                </Button>
              )}
              {!open.is_owner && (
                <Button size="compact-xs" variant="subtle" color="gray" onClick={() => (signedIn ? onReport({ kind: 'collection', id: open.id, name: open.name }) : onGuestPrompt())}>
                  Report
                </Button>
              )}
            </Group>
          </Box>
        )}
        {loading && open.routes.length === 0 ? (
          <Group justify="center" py="sm">
            <Loader size="sm" />
          </Group>
        ) : open.routes.length === 0 ? (
          <Text style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textTertiary }}>{COLLECTIONS_COPY.emptyCollection}</Text>
        ) : (
          <Stack gap={4}>
            {open.routes.map((r, i) => (
              <Box key={r.id}>
                <PublicRouteRow
                  route={r}
                  isImperial={isImperial}
                  onOpen={onOpenRoute}
                  onHover={onHover}
                  onAddToCollection={signedIn ? onAddToCollection : undefined}
                  onReport={!open.is_owner && signedIn ? (x) => onReport({ kind: 'route', id: x.id, name: x.name }) : undefined}
                  actions={
                    open.is_owner ? (
                      <Stack gap={0} justify="center" pr={2}>
                        <ActionIcon size="sm" variant="subtle" color="dark" aria-label="Move up" disabled={i === 0} onClick={() => void collections.moveRoute(open.id, r.id, 'up')}>
                          <ArrowUp size={12} />
                        </ActionIcon>
                        <ActionIcon size="sm" variant="subtle" color="dark" aria-label="Move down" disabled={i === open.routes.length - 1} onClick={() => void collections.moveRoute(open.id, r.id, 'down')}>
                          <ArrowDown size={12} />
                        </ActionIcon>
                        <ActionIcon size="sm" variant="subtle" color="dark" aria-label="Add a note" onClick={() => { setNoteFor(r.id); setNoteText(r.note ?? ''); }}>
                          <NotePencil size={12} />
                        </ActionIcon>
                        <ActionIcon size="sm" variant="subtle" color="dark" aria-label="Remove from collection" onClick={() => void collections.removeRoute(open.id, r.id)}>
                          <X size={12} />
                        </ActionIcon>
                      </Stack>
                    ) : undefined
                  }
                />
                {noteFor === r.id && (
                  <Group gap={4} mt={4} wrap="nowrap">
                    <TextInput size="xs" style={{ flex: 1 }} maxLength={200} placeholder="A note for riders" value={noteText} onChange={(e) => setNoteText(e.currentTarget.value)} data-testid="rb2-collection-note" />
                    <Button size="compact-xs" onClick={async () => { if (await collections.setNote(open.id, r.id, noteText)) setNoteFor(null); }}>
                      Save
                    </Button>
                  </Group>
                )}
              </Box>
            ))}
          </Stack>
        )}
        {error && <Text size="sm" c="pink">{error}</Text>}
      </Box>
    );
  }

  return (
    <Box data-testid="rb2-collections" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Box style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Text style={heading}>Near here</Text>
        {near.length === 0 ? (
          <Text style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textTertiary }}>{COLLECTIONS_COPY.noneNear}</Text>
        ) : (
          near.map((c) => <CollectionItem key={c.id} c={c} onOpen={(id) => void collections.openCollection(id)} />)
        )}
      </Box>
      <Box style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Group justify="space-between">
          <Text style={heading}>Your collections</Text>
          {!creating && (
            <Button
              size="compact-xs"
              variant="default"
              onClick={() => {
                if (!signedIn) return onGuestPrompt();
                setDraft({ name: '', description: '', isPublic: true });
                setCreating(true);
              }}
              data-testid="rb2-collection-new"
            >
              New
            </Button>
          )}
        </Group>
        {creating && form}
        {!signedIn ? (
          <Text style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textTertiary }}>Sign in to curate collections.</Text>
        ) : mine.length === 0 && !creating ? (
          <Text style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textTertiary }}>{COLLECTIONS_COPY.noneMine}</Text>
        ) : (
          mine.map((c) => <CollectionItem key={c.id} c={c} onOpen={(id) => void collections.openCollection(id)} />)
        )}
      </Box>
      {error && <Text size="sm" c="pink">{error}</Text>}
    </Box>
  );
}

export default CollectionsView;
