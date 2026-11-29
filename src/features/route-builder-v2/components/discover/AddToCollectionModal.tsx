/**
 * AddToCollectionModal — put a route in one of the rider's collections, or
 * start a new one with it. Any rider can curate; a public collection is
 * listed in Discover near its routes.
 */
import { useEffect, useState } from 'react';
import { Button, Group, Loader, Modal, Stack, Switch, Text, TextInput, UnstyledButton } from '@mantine/core';
import { Check } from '@phosphor-icons/react';
import { RB2, RB2_FONT } from '../brand';
import type { CollectionInput, RouteCollection } from '../../../../utils/discoveryApi';

export interface AddToCollectionModalProps {
  route: { id: string; name: string } | null;
  onClose: () => void;
  loadMine: (routeId: string) => Promise<RouteCollection[]>;
  onAdd: (collectionId: string, routeId: string) => Promise<boolean>;
  onCreate: (input: CollectionInput) => Promise<RouteCollection | null>;
  error?: string | null;
}

export function AddToCollectionModal({ route, onClose, loadMine, onAdd, onCreate, error }: AddToCollectionModalProps) {
  const [list, setList] = useState<RouteCollection[] | null>(null);
  const [name, setName] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  useEffect(() => {
    if (!route) return;
    setList(null);
    setAdded(null);
    void loadMine(route.id).then(setList);
  }, [route, loadMine]);

  if (!route) return null;

  const add = async (c: RouteCollection) => {
    setBusy(c.id);
    if (await onAdd(c.id, route.id)) {
      setAdded(c.name);
      setList(await loadMine(route.id));
    }
    setBusy(null);
  };

  const create = async () => {
    if (!name.trim()) return;
    setBusy('new');
    const c = await onCreate({ name: name.trim(), visibility: isPublic ? 'public' : 'private' });
    if (c && (await onAdd(c.id, route.id))) {
      setAdded(c.name);
      setName('');
      setList(await loadMine(route.id));
    }
    setBusy(null);
  };

  return (
    <Modal opened onClose={onClose} title={`Add “${route.name}” to a collection`} centered>
      <Stack gap="sm" data-testid="rb2-add-to-collection">
        {list == null ? (
          <Group justify="center" py="sm">
            <Loader size="sm" />
          </Group>
        ) : list.length === 0 ? (
          <Text size="sm" c="dimmed">
            You don’t have a collection yet. Start one below.
          </Text>
        ) : (
          <Stack gap={4}>
            {list.map((c) => (
              <UnstyledButton
                key={c.id}
                disabled={!!c.has_route || busy != null}
                onClick={() => void add(c)}
                data-testid={`rb2-add-to-${c.id}`}
                style={{ padding: '8px 10px', border: `1px solid ${RB2.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <Text style={{ fontFamily: RB2_FONT.body, fontWeight: 600 }}>{c.name}</Text>
                <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 11, color: RB2.textTertiary }}>
                  {c.has_route ? (
                    <Check size={14} aria-label="Already in it" />
                  ) : busy === c.id ? (
                    'Adding…'
                  ) : (
                    `${c.route_count} · ${c.visibility === 'public' ? 'Public' : 'Private'}`
                  )}
                </Text>
              </UnstyledButton>
            ))}
          </Stack>
        )}
        <Stack gap={6} pt={6} style={{ borderTop: `1px solid ${RB2.border}` }}>
          <TextInput
            label="New collection"
            placeholder="e.g. Saturday shop rides"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            data-testid="rb2-new-collection-name"
          />
          <Switch
            label="Public: listed in Discover for riders nearby"
            checked={isPublic}
            onChange={(e) => setIsPublic(e.currentTarget.checked)}
          />
          <Group justify="flex-end">
            <Button onClick={() => void create()} disabled={!name.trim()} loading={busy === 'new'} data-testid="rb2-new-collection-create">
              Create and add
            </Button>
          </Group>
        </Stack>
        {added && (
          <Text size="sm" data-testid="rb2-added-to-collection">
            Added to {added}.
          </Text>
        )}
        {error && (
          <Text size="sm" c="pink">
            {error}
          </Text>
        )}
      </Stack>
    </Modal>
  );
}

export default AddToCollectionModal;
