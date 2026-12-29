import { useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Collapse,
  Group,
  Loader,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { CaretDown, CaretRight } from '@phosphor-icons/react';
import { tokens } from '../../theme';
import { formatSpeed } from '../../utils/units';
import { ConnectWithStravaButton, PoweredByStrava } from '../StravaBranding';
import { PoweredByGarmin } from '../GarminBranding';

export default function ServiceConnection({
  name,
  icon,
  connected,
  username,
  loading,
  onConnect,
  onDisconnect,
  onSync,
  syncing,
  speedProfile,
  onCheckWebhook,
  webhookStatus,
  onRepair,
  repairing,
  onRecover,
  recovering,
  onDiagnose,
  diagnosis,
  onBackfillGps,
  backfillingGps,
  onBackfillStreams,
  backfillingStreams,
  onBackfillHistory,
  backfillingHistory,
  backfillStatus,
  unitsPreference,
}) {
  const isStrava = name === 'Strava';
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);

  if (loading) {
    return (
      <Group justify="space-between">
        <Group>
          <Text size="xl">{icon}</Text>
          <Text style={{ color: 'var(--color-text-primary)' }}>{name}</Text>
        </Group>
        <Loader size="sm" />
      </Group>
    );
  }

  return (
    <Stack gap="xs">
      <Group justify="space-between">
        <Group>
          <Text size="xl">{icon}</Text>
          <Box>
            <Text style={{ color: 'var(--color-text-primary)' }}>{name}</Text>
            {connected && username && (
              <Text size="sm" style={{ color: 'var(--color-text-secondary)' }}>
                Connected as {username}
              </Text>
            )}
          </Box>
        </Group>
        <Group>
          {connected ? (
            <>
              <Badge color="teal" variant="light">
                Connected
              </Badge>
              <Button variant="subtle" color="red" size="sm" onClick={onDisconnect}>
                Disconnect
              </Button>
            </>
          ) : isStrava ? (
            <ConnectWithStravaButton onClick={onConnect} />
          ) : (
            <Button variant="outline" color="teal" size="sm" onClick={onConnect}>
              Connect
            </Button>
          )}
        </Group>
      </Group>

      {/* Garmin on Starter access: PUSH-only, nothing to import by hand */}
      {connected && name === 'Garmin Connect' && !onSync && (
        <Box
          style={{
            backgroundColor: 'var(--color-bg-secondary)',
            padding: tokens.spacing.sm,
            borderRadius: tokens.radius.sm,
            marginLeft: '2.5rem',
          }}
        >
          <Stack gap={4}>
            <Text size="sm" style={{ color: 'var(--color-text-primary)' }}>
              Activity Sync
            </Text>
            <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>
              New activities arrive automatically after your device syncs with Garmin Connect. Garmin does not share activities from before you connected.
            </Text>
            <PoweredByGarmin variant="light" size="sm" />
          </Stack>
        </Box>
      )}

      {/* Sync Activities Button */}
      {connected && onSync && (
        <Box
          style={{
            backgroundColor: 'var(--color-bg-secondary)',
            padding: tokens.spacing.sm,
            borderRadius: tokens.radius.sm,
            marginLeft: '2.5rem',
          }}
        >
          <Group justify="space-between" align="flex-start">
            <Box>
              <Text size="sm" style={{ color: 'var(--color-text-primary)' }}>
                Activity Sync
              </Text>
              {speedProfile ? (
                <Stack gap={4}>
                  <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>
                    {speedProfile.rides_analyzed} rides analyzed • Avg: {formatSpeed(speedProfile.average_speed, unitsPreference === 'imperial')}
                  </Text>
                  {isStrava && <PoweredByStrava variant="light" size="sm" />}
                  {name === 'Garmin Connect' && <PoweredByGarmin variant="light" size="sm" />}
                </Stack>
              ) : (
                <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>
                  {onCheckWebhook ? 'Sync last 90 days of activities' : 'Sync recent activities (for full history, see Activity Maintenance below)'}
                </Text>
              )}
            </Box>
            <Button
              size="xs"
              color="teal"
              variant="light"
              onClick={onSync}
              loading={syncing}
            >
              {syncing ? 'Syncing...' : 'Sync Activities'}
            </Button>
          </Group>
        </Box>
      )}

      {/* GPS Backfill (for Garmin when connected) */}
      {connected && onBackfillGps && (
        <Box
          style={{
            backgroundColor: 'var(--color-bg-secondary)',
            padding: tokens.spacing.sm,
            borderRadius: tokens.radius.sm,
            marginLeft: '2.5rem',
          }}
        >
          <Group justify="space-between" align="flex-start">
            <Box>
              <Text size="sm" style={{ color: 'var(--color-text-primary)' }}>
                GPS Data
              </Text>
              <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>
                Download GPS tracks for activities missing map data
              </Text>
            </Box>
            <Button
              size="xs"
              color="cyan"
              variant="light"
              onClick={onBackfillGps}
              loading={backfillingGps}
            >
              {backfillingGps ? 'Downloading...' : 'Backfill GPS'}
            </Button>
          </Group>
        </Box>
      )}

      {/* Ride Analysis Backfill (for Garmin when connected) */}
      {connected && onBackfillStreams && (
        <Box
          style={{
            backgroundColor: 'var(--color-bg-secondary)',
            padding: tokens.spacing.sm,
            borderRadius: tokens.radius.sm,
            marginLeft: '2.5rem',
          }}
        >
          <Group justify="space-between" align="flex-start">
            <Box>
              <Text size="sm" style={{ color: 'var(--color-text-primary)' }}>
                Ride Analysis
              </Text>
              <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>
                Generate detailed charts and analytics for activities missing ride data
              </Text>
            </Box>
            <Button
              size="xs"
              color="grape"
              variant="light"
              onClick={onBackfillStreams}
              loading={backfillingStreams}
            >
              {backfillingStreams ? 'Analyzing...' : 'Backfill Analysis'}
            </Button>
          </Group>
        </Box>
      )}

      {/* Historical Backfill (for Garmin when connected) */}
      {connected && onBackfillHistory && (
        <Box
          style={{
            backgroundColor: 'var(--color-bg-secondary)',
            padding: tokens.spacing.sm,
            borderRadius: tokens.radius.sm,
            marginLeft: '2.5rem',
          }}
        >
          <Stack gap="xs">
            <Group justify="space-between" align="flex-start">
              <Box>
                <Text size="sm" style={{ color: 'var(--color-text-primary)' }}>
                  Historical Data (2 Years)
                </Text>
                <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>
                  Import all activities from the past 2 years in small chunks
                </Text>
              </Box>
              <Button
                size="xs"
                color="mauve"
                variant="light"
                onClick={onBackfillHistory}
                loading={backfillingHistory}
              >
                {backfillingHistory ? 'Starting...' : 'Import History'}
              </Button>
            </Group>
            {backfillStatus?.initialized && (
              <Box
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  padding: tokens.spacing.xs,
                  borderRadius: tokens.radius.xs,
                  fontSize: '12px',
                }}
              >
                <Stack gap={4}>
                  <Group gap="xs">
                    <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>Progress:</Text>
                    <Text size="xs" style={{ color: backfillStatus.progress?.percentComplete === 100 ? 'var(--color-teal)' : 'var(--color-text-primary)' }}>
                      {backfillStatus.progress?.percentComplete || 0}% ({backfillStatus.progress?.received + backfillStatus.progress?.alreadyProcessed || 0}/{backfillStatus.progress?.total || 0} chunks)
                    </Text>
                  </Group>
                  {backfillStatus.progress?.requested > 0 && (
                    <Group gap="xs">
                      <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>Waiting:</Text>
                      <Text size="xs" style={{ color: '#3A5A8C' }}>
                        {backfillStatus.progress.requested} chunks pending from Garmin
                      </Text>
                    </Group>
                  )}
                  {backfillStatus.progress?.activitiesReceived > 0 && (
                    <Group gap="xs">
                      <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>Activities:</Text>
                      <Text size="xs" style={{ color: 'var(--color-teal)' }}>
                        {backfillStatus.progress.activitiesReceived} received
                      </Text>
                    </Group>
                  )}
                  {backfillStatus.progress?.failed > 0 && (
                    <Text size="xs" style={{ color: 'red' }}>
                      {backfillStatus.progress.failed} chunks failed - retry by clicking Import History again
                    </Text>
                  )}
                </Stack>
              </Box>
            )}
          </Stack>
        </Box>
      )}

      {/* Webhook Status (for Garmin when connected) */}
      {connected && onCheckWebhook && (
        <Box
          style={{
            backgroundColor: 'var(--color-bg-secondary)',
            padding: tokens.spacing.sm,
            borderRadius: tokens.radius.sm,
            marginLeft: '2.5rem',
          }}
        >
          <Stack gap="xs">
            <Group justify="space-between" align="flex-start">
              <Box>
                <Text size="sm" style={{ color: 'var(--color-text-primary)' }}>
                  Webhook Status
                </Text>
                <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>
                  Auto-sync when you complete rides
                </Text>
              </Box>
              <Button
                size="xs"
                color="cyan"
                variant="light"
                onClick={onCheckWebhook}
              >
                Check Status
              </Button>
            </Group>
            {webhookStatus && (
              <Box
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  padding: tokens.spacing.xs,
                  borderRadius: tokens.radius.xs,
                  fontSize: '12px',
                }}
              >
                <Stack gap={4}>
                  <Group gap="xs">
                    <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>Garmin User ID:</Text>
                    <Text size="xs" style={{ color: webhookStatus.integration?.hasGarminUserId ? 'var(--color-teal)' : 'red' }}>
                      {webhookStatus.integration?.hasGarminUserId ? '✓ Set' : '✗ Missing'}
                    </Text>
                  </Group>
                  <Group gap="xs">
                    <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>Token Valid:</Text>
                    <Text size="xs" style={{ color: webhookStatus.integration?.tokenValid ? 'var(--color-teal)' : 'red' }}>
                      {webhookStatus.integration?.tokenValid ? '✓ Yes' : '✗ Expired'}
                    </Text>
                  </Group>
                  <Group gap="xs">
                    <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>Webhooks Received:</Text>
                    <Text size="xs" style={{ color: 'var(--color-text-primary)' }}>
                      {webhookStatus.webhookStats?.totalEvents || 0}
                    </Text>
                  </Group>
                  {webhookStatus.troubleshooting?.length > 0 && (
                    <Box style={{ marginTop: 4 }}>
                      {webhookStatus.troubleshooting.map((tip, i) => (
                        <Text key={i} size="xs" style={{ color: '#3A5A8C' }}>
                          {tip}
                        </Text>
                      ))}
                    </Box>
                  )}
                </Stack>
              </Box>
            )}
          </Stack>
        </Box>
      )}

      {/* Collapsible Advanced Diagnostics (for Garmin when connected) */}
      {connected && (onRepair || onRecover || onDiagnose) && (
        <Box
          style={{
            backgroundColor: 'var(--color-bg-secondary)',
            padding: tokens.spacing.sm,
            borderRadius: tokens.radius.sm,
            marginLeft: '2.5rem',
          }}
        >
          <UnstyledButton
            onClick={() => setDiagnosticsOpen(!diagnosticsOpen)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              width: '100%',
            }}
          >
            {diagnosticsOpen ? (
              <CaretDown size={16} color="var(--color-text-secondary)" />
            ) : (
              <CaretRight size={16} color="var(--color-text-secondary)" />
            )}
            <Text size="sm" style={{ color: 'var(--color-text-primary)' }}>
              Advanced Diagnostics
            </Text>
          </UnstyledButton>
          <Collapse in={diagnosticsOpen}>
            <Stack gap="xs" mt="sm">
              {onRepair && (
                <Button
                  size="xs"
                  variant="outline"
                  color="gold"
                  onClick={onRepair}
                  loading={repairing}
                >
                  🔧 Repair Connection
                </Button>
              )}
              {onRecover && (
                <Button
                  size="xs"
                  variant="outline"
                  color="teal"
                  onClick={onRecover}
                  loading={recovering}
                >
                  🔄 Recover Failed Events
                </Button>
              )}
              {onDiagnose && (
                <Button
                  size="xs"
                  variant="outline"
                  color="mauve"
                  onClick={onDiagnose}
                >
                  🔍 Diagnose Sync Issues
                </Button>
              )}
              {diagnosis && (
                <Box
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    padding: tokens.spacing.sm,
                    borderRadius: tokens.radius.sm,
                    fontSize: '11px',
                    maxHeight: '300px',
                    overflow: 'auto',
                  }}
                >
                  <Text size="xs" fw={600} style={{ color: 'var(--color-text-primary)', marginBottom: 4 }}>
                    Diagnosis Results:
                  </Text>
                  <Text size="xs" style={{ color: 'var(--color-teal)' }}>
                    Activities in DB: {diagnosis.activities?.count || 0}
                  </Text>
                  <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>
                    Webhook Events: {diagnosis.summary?.totalWebhooks || 0}
                  </Text>
                  <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>
                    • PUSH events: {diagnosis.summary?.pushEvents || 0}
                  </Text>
                  <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>
                    • PING events: {diagnosis.summary?.pingEvents || 0}
                  </Text>
                  <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>
                    • With errors: {diagnosis.summary?.withErrors || 0}
                  </Text>
                  <Text size="xs" style={{ color: 'var(--color-text-secondary)' }}>
                    • Imported: {diagnosis.summary?.imported || 0}
                  </Text>
                  {diagnosis.webhookEvents?.analysis?.length > 0 && (
                    <>
                      <Text size="xs" fw={600} style={{ color: 'var(--color-text-primary)', marginTop: 8 }}>
                        Recent Events:
                      </Text>
                      {diagnosis.webhookEvents.analysis.slice(0, 5).map((event, i) => (
                        <Box key={i} style={{ marginTop: 4, paddingLeft: 8, borderLeft: `2px solid ${event.error ? 'red' : 'var(--color-teal)'}` }}>
                          <Text size="xs" style={{ color: 'var(--color-text-primary)' }}>
                            {event.activityName || event.activity_id || 'Unknown'} - {event.activityType || 'N/A'}
                          </Text>
                          <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>
                            {event.dataSource} | {event.distance || 'No distance'}
                          </Text>
                          {event.error && (
                            <Text size="xs" style={{ color: 'red' }}>
                              Error: {event.error}
                            </Text>
                          )}
                        </Box>
                      ))}
                    </>
                  )}
                </Box>
              )}
            </Stack>
          </Collapse>
        </Box>
      )}
    </Stack>
  );
}
